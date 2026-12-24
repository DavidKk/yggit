import { formatReferencedUserMessage } from './message-reference'
import { COMPACT_SPLIT_CONTEXT_THRESHOLD, resolveEffectiveContextWindow } from './model-context-window'
import type { AgentChatMessage, EphemeralAgentConfig } from './types'

export type ModelBudgetTier = 'compact' | 'standard' | 'large'

export interface ContextBudgetSpec {
  tier: ModelBudgetTier
  maxToolResultChars: number
  maxContextChars: number
  keepVerbatimToolMessages: number
}

export const TRACE_PREVIEW_MAX_CHARS = 8_192

export function resolveModelBudgetTier(
  config: Pick<EphemeralAgentConfig, 'provider' | 'model' | 'baseUrl' | 'contextWindow' | 'isSmallModel'>,
  effectiveContextWindowOverride?: number
): ModelBudgetTier {
  if (config.isSmallModel === true) {
    return 'compact'
  }
  const effectiveWindow = effectiveContextWindowOverride ?? resolveEffectiveContextWindow(config)
  if (effectiveWindow <= COMPACT_SPLIT_CONTEXT_THRESHOLD) {
    return 'compact'
  }
  if (effectiveWindow <= 64_000) {
    return 'standard'
  }
  return 'large'
}

export function getContextBudgetSpec(tier: ModelBudgetTier): ContextBudgetSpec {
  if (tier === 'compact') {
    return { tier, maxToolResultChars: 3_200, maxContextChars: 7_500, keepVerbatimToolMessages: 2 }
  }
  if (tier === 'large') {
    return { tier, maxToolResultChars: 14_000, maxContextChars: 80_000, keepVerbatimToolMessages: 6 }
  }
  return { tier, maxToolResultChars: 7_500, maxContextChars: 36_000, keepVerbatimToolMessages: 4 }
}

/** Clip raw trace output preview to avoid retaining oversized payloads in memory. */
export function compactTracePreview(raw: string, maxChars = TRACE_PREVIEW_MAX_CHARS): string {
  if (raw.length <= maxChars) return raw
  return `${raw.slice(0, maxChars)}\n... [truncated ${raw.length - maxChars} chars]`
}

/**
 * Compact a tool result before inserting into model conversation history, preserving summary counters
 * and sample entries while avoiding token explosion on large repositories.
 */
export function compactToolResultForModel(rawResult: unknown, maxChars: number): string {
  // Preserve full compact `list_projects` catalogs (up to ~250 projects / 28 KB) without indentation bloat
  // so project grouping & platform audits never lose `name`/`group`/`host`/`remote` fields.
  if (rawResult && typeof rawResult === 'object' && Array.isArray((rawResult as { projects?: unknown }).projects)) {
    const compactProjectsJson = JSON.stringify(rawResult)
    if (compactProjectsJson.length <= Math.max(maxChars, 28_000)) return compactProjectsJson
  }
  const rawStr = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult ?? '', null, 2)
  if (rawStr.length <= maxChars) return rawStr

  const trimmed = rawStr.trim()
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      if ('groupedSummary' in parsed && parsed.plan && typeof parsed.plan === 'object') {
        const rawPlan = parsed.plan as Record<string, unknown>
        const compactPlanPayload = {
          message: parsed.message,
          totalProjects: parsed.totalProjects ?? rawPlan.totalProjects,
          sourceGroupName: rawPlan.sourceGroupName,
          newGroupsToCreate: parsed.newGroupsToCreate ?? rawPlan.newGroupsToCreate,
          actionsCount: Array.isArray(rawPlan.actions) ? rawPlan.actions.length : 0,
          groupStats: parsed.groupStats,
        }
        const withSummaryStr = JSON.stringify({ ...compactPlanPayload, groupedSummary: parsed.groupedSummary })
        if (withSummaryStr.length <= maxChars) return withSummaryStr
        const statsOnlyStr = JSON.stringify(compactPlanPayload)
        if (statsOnlyStr.length <= maxChars) return statsOnlyStr
      }
      for (const arrayKey of ['items', 'commits', 'merges', 'branches', 'mergedBranches', 'unmergedBranches', 'projects', 'files', 'entries', 'stashes', 'results'] as const) {
        const rawList = parsed[arrayKey]
        if (!Array.isArray(rawList)) continue
        const isBranchList = arrayKey === 'mergedBranches' || arrayKey === 'unmergedBranches'
        const list = isBranchList
          ? rawList.map((entry) => {
              if (!entry || typeof entry !== 'object') return entry
              const rec = entry as Record<string, unknown>
              const latest = rec.latestCommit && typeof rec.latestCommit === 'object' ? (rec.latestCommit as Record<string, unknown>) : null
              const mergeCommit = rec.mergeCommit && typeof rec.mergeCommit === 'object' ? (rec.mergeCommit as Record<string, unknown>) : null
              return {
                name: rec.name,
                isRemote: rec.isRemote,
                ...(typeof rec.unmergedCommitsCount === 'number' ? { ahead: rec.unmergedCommitsCount } : {}),
                ...(typeof latest?.shortHash === 'string' && latest.shortHash ? { commit: latest.shortHash } : {}),
                ...(typeof latest?.date === 'string' && latest.date ? { date: latest.date.slice(0, 16) } : {}),
                ...(typeof mergeCommit?.shortHash === 'string' && mergeCommit.shortHash ? { mergeNode: mergeCommit.shortHash } : {}),
                ...(typeof mergeCommit?.date === 'string' && mergeCommit.date ? { mergedAt: mergeCommit.date.slice(0, 16) } : {}),
              }
            })
          : rawList
        const kept: unknown[] = []
        const baseMeta: Record<string, unknown> = { ...parsed }
        delete baseMeta[arrayKey]
        delete baseMeta.sidebarSpotlightTargets
        delete baseMeta.spotlightTargets
        if (isBranchList && Array.isArray(baseMeta.recentMerges)) {
          baseMeta.recentMerges = baseMeta.recentMerges.slice(0, 5).map((rawMerge) => {
            if (!rawMerge || typeof rawMerge !== 'object') return rawMerge
            const m = rawMerge as Record<string, unknown>
            return {
              shortHash: m.shortHash,
              ...(typeof m.mergedBranch === 'string' && m.mergedBranch ? { mergedBranch: m.mergedBranch } : {}),
              subject: m.subject,
              author: m.author,
              date: m.date,
            }
          })
        }
        // Trim oversized summary prose only when it alone starves the array item budget.
        const maxMetaChars = Math.floor(maxChars * 0.55)
        if (typeof baseMeta.summary === 'string' && JSON.stringify(baseMeta).length > maxMetaChars) {
          const overhead = JSON.stringify({ ...baseMeta, summary: '' }).length
          const allowedSummary = Math.max(120, maxMetaChars - overhead - 4)
          if (baseMeta.summary.length > allowedSummary) {
            baseMeta.summary = `${baseMeta.summary.slice(0, allowedSummary)}...`
          }
        }
        const total =
          typeof parsed.total === 'number'
            ? parsed.total
            : typeof parsed.totalMergedCount === 'number'
              ? parsed.totalMergedCount
              : typeof parsed.totalUnmergedCount === 'number'
                ? parsed.totalUnmergedCount
                : list.length
        for (const entry of list) {
          const candidate = JSON.stringify({
            ...baseMeta,
            total,
            shown: kept.length + 1,
            truncatedForContext: true,
            [arrayKey]: [...kept, entry],
          })
          if (candidate.length > maxChars) break
          kept.push(entry)
        }
        // If verbose objects got truncated early (e.g. 40+ audited stashes in compact mode), cap verbose head items and preserve concise 1-line digest rows for ALL remaining entries.
        let effectiveKept = kept
        let compactDigest: string[] | undefined
        if (kept.length < list.length) {
          const allDigestRows = list
            .map((entry) => {
              if (!entry || typeof entry !== 'object') return String(entry)
              const rec = entry as Record<string, unknown>
              if (arrayKey === 'projects') {
                return [rec.id, rec.name, rec.group, rec.host, rec.remote, rec.dir].map((v) => (typeof v === 'string' ? v : '')).join('|')
              }
              const id = typeof rec.id === 'string' ? rec.id : typeof rec.name === 'string' ? rec.name : typeof rec.hash === 'string' ? String(rec.hash).slice(0, 8) : ''
              const age = typeof rec.ageDays === 'number' ? `${rec.ageDays}d` : ''
              const date = typeof rec.date === 'string' ? rec.date : ''
              const subj = typeof rec.subject === 'string' ? rec.subject.slice(0, 14) : ''
              return [id, date, age, subj].filter(Boolean).join('|')
            })
            .filter(Boolean)
          if (allDigestRows.length > kept.length) {
            const headKept = kept.slice(0, Math.min(kept.length, 2))
            const headLen = JSON.stringify({
              ...baseMeta,
              total,
              shown: headKept.length,
              truncatedForContext: true,
              [arrayKey]: headKept,
            }).length
            const digestBudget = Math.max(0, maxChars - headLen - 40)
            const picked: string[] = []
            let used = 0
            for (const row of allDigestRows) {
              if (used + row.length + 4 > digestBudget) break
              picked.push(row)
              used += row.length + 4
            }
            if (picked.length > kept.length) {
              effectiveKept = headKept
              compactDigest = picked
            }
          }
        }
        const coveredCount = compactDigest ? Math.max(effectiveKept.length, compactDigest.length) : effectiveKept.length
        const allCoveredByDigest = Boolean(compactDigest && compactDigest.length >= list.length)
        return JSON.stringify({
          ...baseMeta,
          total,
          shown: allCoveredByDigest ? list.length : coveredCount,
          truncatedForContext: allCoveredByDigest ? false : coveredCount < list.length,
          [arrayKey]: effectiveKept,
          ...(compactDigest ? { compactSummaryRows: compactDigest } : {}),
        })
      }
    } catch {
      // Fall back to prefix/tail slice below
    }
  }

  const head = Math.max(400, Math.floor(maxChars * 0.72))
  const tail = Math.max(120, maxChars - head - 64)
  return `${rawStr.slice(0, head)}\n... [clipped ${rawStr.length - head - tail} chars] ...\n${rawStr.slice(-tail)}`
}

function summarizeCompactedToolMessage(msg: AgentChatMessage, isOffScope = false): string {
  const name = msg.name || 'tool'
  const scopeNote = isOffScope && msg.scopeLabel ? ` [${msg.scopeLabel}]` : ''
  const compact = compactToolResultForModel(msg.content || '', isOffScope ? 180 : 260)
    .replace(/\s+/g, ' ')
    .trim()
  return `[Compacted prior result from ${name}${scopeNote}]: ${compact}`
}

/**
 * Remove broken/partial error turns and ensure every `assistant.tool_calls` is backed
 * by complete `tool` responses (and vice-versa), recovering missing `tool.name` when possible.
 */
function stripUiOnlyMessageMetadata(msg: AgentChatMessage): AgentChatMessage {
  if (!msg.spotlightTargets && !msg.sidebarSpotlightTargets && !msg.spotlightRepo && !msg.scopeKey && !msg.scopeLabel) return msg
  const { spotlightTargets: _st, sidebarSpotlightTargets: _sst, spotlightRepo: _sr, scopeKey: _sk, scopeLabel: _sl, ...rest } = msg
  return rest
}

function sanitizeConversationForModelWithMeta(messages: AgentChatMessage[]): Array<{ msg: AgentChatMessage; scopeKey?: string; scopeLabel?: string }> {
  const sanitized: Array<{ msg: AgentChatMessage; scopeKey?: string; scopeLabel?: string }> = []
  let i = 0
  while (i < messages.length) {
    const rawMsg = messages[i]
    if (!rawMsg) {
      i += 1
      continue
    }
    const scopeTag = rawMsg.scopeKey
    const scopeLabel = rawMsg.scopeLabel
    const msg = stripUiOnlyMessageMetadata(rawMsg)
    if (msg.isError) {
      i += 1
      continue
    }
    if (msg.role === 'tool') {
      // Orphaned tool result without preceding matching assistant(tool_calls)
      i += 1
      continue
    }
    if (msg.role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      const expectedIds = new Map(msg.tool_calls.map((tc) => [tc.id, tc.function?.name || '']))
      const matchingTools: AgentChatMessage[] = []
      const matchingToolScopes: Array<{ scopeKey?: string; scopeLabel?: string }> = []
      let j = i + 1
      while (j < messages.length && messages[j]?.role === 'tool') {
        const tm = messages[j]
        if (tm.tool_call_id && expectedIds.has(tm.tool_call_id)) {
          const cleanToolMsg = stripUiOnlyMessageMetadata(tm)
          const recoveredName = cleanToolMsg.name || expectedIds.get(cleanToolMsg.tool_call_id!) || undefined
          matchingTools.push(recoveredName && recoveredName !== cleanToolMsg.name ? { ...cleanToolMsg, name: recoveredName } : cleanToolMsg)
          matchingToolScopes.push({ scopeKey: tm.scopeKey ?? scopeTag, scopeLabel: tm.scopeLabel ?? scopeLabel })
        }
        j += 1
      }
      const respondedIds = new Set(matchingTools.map((tm) => tm.tool_call_id))
      const allMatched = msg.tool_calls.every((tc) => respondedIds.has(tc.id))
      if (allMatched) {
        sanitized.push({ msg, scopeKey: scopeTag, scopeLabel }, ...matchingTools.map((tm, k) => ({ msg: tm, ...matchingToolScopes[k] })))
      } else if (msg.content?.trim() || msg.approvalCard || msg.suggestionCard) {
        // Keep visible assistant prose/card while stripping broken partial tool_calls so OpenAI/Gemini don't reject with 400
        const { tool_calls: _dropped, ...rest } = msg
        sanitized.push({ msg: rest, scopeKey: scopeTag, scopeLabel })
      }
      i = j
      continue
    }
    if (msg.role === 'assistant' && !msg.content?.trim() && !msg.approvalCard && !msg.suggestionCard) {
      i += 1
      continue
    }
    sanitized.push({ msg, scopeKey: scopeTag, scopeLabel })
    i += 1
  }
  return sanitized
}

/**
 * Apply sliding-window & scope-aware compaction to multi-round histories so neither LLM context limits
 * nor cross-module unified sessions bloat across 10+ steps or repository switches.
 */
export function compactHistoryForModel(messages: AgentChatMessage[], tier: ModelBudgetTier, currentScopeKey?: string): AgentChatMessage[] {
  const budget = getContextBudgetSpec(tier)
  const systemMsgs = messages.filter((m) => m.role === 'system').map(stripUiOnlyMessageMetadata)
  const nonSystemMeta = sanitizeConversationForModelWithMeta(messages.filter((m) => m.role !== 'system'))

  const isOffScope = (entry: { scopeKey?: string } | undefined): boolean => Boolean(currentScopeKey && entry?.scopeKey && entry.scopeKey !== currentScopeKey)

  // Identify the most recent N in-scope (or unscoped) tool messages to preserve verbatim
  const recentToolIndices = new Set<number>()
  let remainingVerbatim = budget.keepVerbatimToolMessages
  for (let i = nonSystemMeta.length - 1; i >= 0 && remainingVerbatim > 0; i -= 1) {
    const entry = nonSystemMeta[i]
    if (entry?.msg.role === 'tool' && !isOffScope(entry)) {
      recentToolIndices.add(i)
      remainingVerbatim -= 1
    }
  }

  const compactedNonSystem = nonSystemMeta.map((entry, idx) => {
    const { msg } = entry
    const offScope = isOffScope(entry)
    if (msg.role === 'user' && msg.quotedMessage?.content) {
      const { quotedMessage, ...message } = msg
      return { ...message, content: formatReferencedUserMessage(message.content, quotedMessage) }
    }
    if (msg.role === 'assistant' && msg.approvalCard) {
      const card = msg.approvalCard
      const note = `[Approval Card (${card.status}): ${card.approval.summary}${card.resultSummary ? ` -> ${card.resultSummary}` : ''}]`
      const baseContent = msg.content || ''
      if (!baseContent.includes(card.approval.summary)) {
        return { ...msg, content: baseContent ? `${baseContent}\n${note}` : note }
      }
      return msg
    }
    if (msg.role === 'assistant' && msg.suggestionCard) {
      const card = msg.suggestionCard
      const labels = card.actions.map((a) => a.label).join(', ')
      const note = `[Suggestion Card (${card.status}): ${card.title}${labels ? ` (${labels})` : ''}]`
      const baseContent = msg.content || ''
      if (!baseContent.includes(note)) {
        return { ...msg, content: baseContent ? `${baseContent}\n${note}` : note }
      }
      return msg
    }
    if (msg.role !== 'tool') return msg
    if (!offScope && recentToolIndices.has(idx)) {
      const content = compactToolResultForModel(msg.content, budget.maxToolResultChars)
      return content === msg.content ? msg : { ...msg, content }
    }
    return { ...msg, content: summarizeCompactedToolMessage({ ...msg, scopeLabel: entry.scopeLabel }, offScope) }
  })

  const measureChars = (list: AgentChatMessage[]) => list.reduce((sum, m) => sum + (m.content?.length || 0), 0)
  const result = [...systemMsgs, ...compactedNonSystem]

  // If total payload still exceeds budget, fold oldest non-pinned turns (keeping first user message + newest tail)
  if (measureChars(result) > budget.maxContextChars && compactedNonSystem.length > 4) {
    const headUserIdx = compactedNonSystem.findIndex((m) => m.role === 'user')
    const pinnedStart = headUserIdx >= 0 ? [compactedNonSystem[headUserIdx]] : []
    const tail: AgentChatMessage[] = []
    let budgetUsed = measureChars(systemMsgs) + measureChars(pinnedStart)
    for (let i = compactedNonSystem.length - 1; i > headUserIdx; i -= 1) {
      const candidate = compactedNonSystem[i]
      const len = candidate.content?.length || 0
      if (tail.length >= 2 && budgetUsed + len > budget.maxContextChars) break
      tail.unshift(candidate)
      budgetUsed += len
    }
    const cleanTail = sanitizeConversationForModelWithMeta(tail).map((entry) => entry.msg)
    return [...systemMsgs, ...pinnedStart, ...cleanTail]
  }

  return result
}
