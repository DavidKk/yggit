import type { AgentChatMessage, EphemeralAgentConfig } from './types'

export type ModelBudgetTier = 'compact' | 'standard' | 'large'

export interface ContextBudgetSpec {
  tier: ModelBudgetTier
  maxToolResultChars: number
  maxContextChars: number
  keepVerbatimToolMessages: number
}

const COMPACT_MODEL_PATTERN = /(?:gemini-nano|nano\b|:\s*(?:0\.5|1|1\.5|2|3|4|7|8)b\b|\bqwen.*(?:3b|4b|7b)|\bllama.*(?:1b|3b|7b|8b)|\bphi-[234])/i
const LARGE_MODEL_PATTERN = /(?:claude-3|claude-sonnet-4|claude-opus-4|gpt-4|gpt-5|o1|o3|o4|gemini-2|deepseek-r1|deepseek-v3)/i

export const TRACE_PREVIEW_MAX_CHARS = 8_192

export function resolveModelBudgetTier(config: Pick<EphemeralAgentConfig, 'provider' | 'model'>): ModelBudgetTier {
  if (config.provider === 'browser-ai' || config.provider === 'browser-local') {
    return 'compact'
  }
  if (COMPACT_MODEL_PATTERN.test(config.model || '')) {
    return 'compact'
  }
  if (config.provider.endsWith('-cli') || LARGE_MODEL_PATTERN.test(config.model || '')) {
    return 'large'
  }
  return 'standard'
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
  const rawStr = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult ?? '', null, 2)
  if (rawStr.length <= maxChars) return rawStr

  const trimmed = rawStr.trim()
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      for (const arrayKey of ['items', 'commits', 'branches', 'mergedBranches', 'unmergedBranches', 'projects', 'files', 'entries', 'stashes', 'results'] as const) {
        const list = parsed[arrayKey]
        if (!Array.isArray(list)) continue
        const kept: unknown[] = []
        const baseMeta: Record<string, unknown> = { ...parsed }
        delete baseMeta[arrayKey]
        delete baseMeta.sidebarSpotlightTargets
        for (const entry of list) {
          const candidate = JSON.stringify({
            ...baseMeta,
            total: typeof parsed.total === 'number' ? parsed.total : list.length,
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
              total: typeof parsed.total === 'number' ? parsed.total : list.length,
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
        const allCoveredByDigest = Boolean(compactDigest && compactDigest.length >= list.length)
        return JSON.stringify({
          ...baseMeta,
          total: typeof parsed.total === 'number' ? parsed.total : list.length,
          shown: allCoveredByDigest ? list.length : effectiveKept.length,
          truncatedForContext: allCoveredByDigest ? false : effectiveKept.length < list.length,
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

function summarizeCompactedToolMessage(msg: AgentChatMessage): string {
  const name = msg.name || 'tool'
  const compact = compactToolResultForModel(msg.content || '', 260)
    .replace(/\s+/g, ' ')
    .trim()
  return `[Compacted prior result from ${name}]: ${compact}`
}

/**
 * Remove broken/partial error turns and ensure every `assistant.tool_calls` is backed
 * by complete `tool` responses (and vice-versa), recovering missing `tool.name` when possible.
 */
function sanitizeConversationForModel(messages: AgentChatMessage[]): AgentChatMessage[] {
  const sanitized: AgentChatMessage[] = []
  let i = 0
  while (i < messages.length) {
    const msg = messages[i]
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
      let j = i + 1
      while (j < messages.length && messages[j]?.role === 'tool') {
        const tm = messages[j]
        if (tm.tool_call_id && expectedIds.has(tm.tool_call_id)) {
          const recoveredName = tm.name || expectedIds.get(tm.tool_call_id) || undefined
          matchingTools.push(recoveredName && recoveredName !== tm.name ? { ...tm, name: recoveredName } : tm)
        }
        j += 1
      }
      const respondedIds = new Set(matchingTools.map((tm) => tm.tool_call_id))
      const allMatched = msg.tool_calls.every((tc) => respondedIds.has(tc.id))
      if (allMatched) {
        sanitized.push(msg, ...matchingTools)
      } else if (msg.content?.trim() || msg.approvalCard || msg.suggestionCard) {
        // Keep visible assistant prose/card while stripping broken partial tool_calls so OpenAI/Gemini don't reject with 400
        const { tool_calls: _dropped, ...rest } = msg
        sanitized.push(rest)
      }
      i = j
      continue
    }
    if (msg.role === 'assistant' && !msg.content?.trim() && !msg.approvalCard && !msg.suggestionCard) {
      i += 1
      continue
    }
    sanitized.push(msg)
    i += 1
  }
  return sanitized
}

/**
 * Apply sliding-window compaction to multi-round tool histories so neither LLM context limits
 * nor client/server working memory explode across 10+ sequential tool steps.
 */
export function compactHistoryForModel(messages: AgentChatMessage[], tier: ModelBudgetTier): AgentChatMessage[] {
  const budget = getContextBudgetSpec(tier)
  const systemMsgs = messages.filter((m) => m.role === 'system')
  const nonSystem = sanitizeConversationForModel(messages.filter((m) => m.role !== 'system'))

  // Identify the most recent N tool messages to preserve verbatim
  const recentToolIndices = new Set<number>()
  let remainingVerbatim = budget.keepVerbatimToolMessages
  for (let i = nonSystem.length - 1; i >= 0 && remainingVerbatim > 0; i -= 1) {
    if (nonSystem[i]?.role === 'tool') {
      recentToolIndices.add(i)
      remainingVerbatim -= 1
    }
  }

  const compactedNonSystem = nonSystem.map((msg, idx) => {
    if (msg.role === 'user' && msg.quotedMessage?.content) {
      const quotedPreview = msg.quotedMessage.content.trim().slice(0, 600)
      if (quotedPreview && !msg.content.includes(quotedPreview)) {
        return {
          ...msg,
          content: `[Quoted ${msg.quotedMessage.role} message]:\n${quotedPreview}\n\n${msg.content}`,
        }
      }
      return msg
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
    if (recentToolIndices.has(idx)) {
      const content = compactToolResultForModel(msg.content, budget.maxToolResultChars)
      return content === msg.content ? msg : { ...msg, content }
    }
    return { ...msg, content: summarizeCompactedToolMessage(msg) }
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
    return [...systemMsgs, ...pinnedStart, ...sanitizeConversationForModel(tail)]
  }

  return result
}
