import {
  FABRICATED_ACTION_NUDGE_SYSTEM_PROMPT,
  isFabricatedExecutionReply,
  isStallPlaceholderReply,
  resolveFallbackAssistantContent,
  STALL_NUDGE_SYSTEM_PROMPT,
  stripPseudoCardMarkers,
  type ToolExecutionSummary,
  type TranslateFn,
} from './agent-reply-fallback'
import { BRANCH_AUDIT_TOOL_NAME } from './branch-audit-report'
import { stripToolCodeBlocks } from './fallback-tool-parser'
import { assessAgentToolCall } from './permissions'
import { type AuditedStashEntry, buildDirectStashAuditReply, ensureCompleteStashAuditReply } from './stash-audit-helper'
import type { AgentTraceToolExecution } from './trace-logger'
import type { AgentChatMessage } from './types'

export interface BranchMergeNodeReport {
  shortHash: string
  subject: string
  mergedBranch?: string
  targetRef?: string
  author?: string
  date?: string
}

export interface BranchQueryReport {
  toolName: 'get_merged_branches' | 'get_unmerged_branches'
  targetBranch: string
  totalCount: number
  localCount: number
  remoteCount: number
  localBranchNames: string[]
  remoteSampleNames: string[]
  recentMerges?: BranchMergeNodeReport[]
  summary?: string
}

const SINGLE_SHOT_READONLY_BRANCH_TOOLS = new Set([
  'get_merged_branches',
  'get_unmerged_branches',
  'get_today_merges',
  'check_branch_containment',
  'find_commits',
  'yggit_get_history_state',
  'yggit_search_commits',
  'yggit_get_merge_lineage',
  'yggit_read_git_diff',
  'yggit_list_git_branches',
  'yggit_list_loaded_commits',
])

export function extractBranchQueryReportFromToolResult(toolName: string, result: unknown): BranchQueryReport | null {
  if (toolName !== 'get_merged_branches' && toolName !== 'get_unmerged_branches') return null
  if (!result || typeof result !== 'object') return null
  const rec = result as Record<string, unknown>
  if (rec.ok === false) return null

  const isMerged = toolName === 'get_merged_branches'
  const totalCount = Number(isMerged ? (rec.totalMergedCount ?? rec.total ?? 0) : (rec.totalUnmergedCount ?? rec.total ?? 0))
  const localCount = Number(isMerged ? (rec.localMergedCount ?? 0) : (rec.localUnmergedCount ?? 0))
  const remoteCount = Number(isMerged ? (rec.remoteMergedCount ?? 0) : (rec.remoteUnmergedCount ?? 0))
  const scopedToReturned = rec.sortBy === 'recent' || typeof rec.limitUsed === 'number'

  const rawLocalList = isMerged ? rec.localMergedBranches : rec.localUnmergedBranches
  const localBranchNames = !scopedToReturned && Array.isArray(rawLocalList) ? rawLocalList.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : []

  const rawEntries = isMerged ? rec.mergedBranches : rec.unmergedBranches
  const remoteSampleNames: string[] = []
  if (Array.isArray(rawEntries)) {
    for (const item of rawEntries) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      const name = typeof entry.name === 'string' ? entry.name.trim() : ''
      if (!name) continue
      if (entry.isRemote === true || name.startsWith('origin/')) {
        remoteSampleNames.push(name)
      } else if (!localBranchNames.includes(name)) {
        localBranchNames.push(name)
      }
    }
  }

  const recentMerges: BranchMergeNodeReport[] = []
  if (Array.isArray(rec.recentMerges)) {
    for (const rawNode of rec.recentMerges.slice(0, 5)) {
      if (!rawNode || typeof rawNode !== 'object') continue
      const node = rawNode as Record<string, unknown>
      const shortHash = typeof node.shortHash === 'string' ? node.shortHash.trim() : typeof node.hash === 'string' ? node.hash.slice(0, 7) : ''
      const subject = typeof node.subject === 'string' ? node.subject.trim() : ''
      if (!shortHash && !subject) continue
      recentMerges.push({
        shortHash,
        subject,
        ...(typeof node.mergedBranch === 'string' && node.mergedBranch ? { mergedBranch: node.mergedBranch } : {}),
        ...(typeof node.targetRef === 'string' && node.targetRef ? { targetRef: node.targetRef } : {}),
        ...(typeof node.author === 'string' && node.author ? { author: node.author } : {}),
        ...(typeof node.date === 'string' && node.date ? { date: node.date } : {}),
      })
    }
  }

  if (!Number.isFinite(totalCount) && localBranchNames.length === 0 && remoteSampleNames.length === 0 && recentMerges.length === 0) {
    return null
  }

  return {
    toolName,
    targetBranch: typeof rec.resolvedTargetBranch === 'string' && rec.resolvedTargetBranch ? rec.resolvedTargetBranch : String(rec.targetBranch || 'master'),
    totalCount: Number.isFinite(totalCount) ? totalCount : localBranchNames.length + remoteSampleNames.length,
    localCount: Number.isFinite(localCount) ? localCount : localBranchNames.length,
    remoteCount: Number.isFinite(remoteCount) ? remoteCount : remoteSampleNames.length,
    localBranchNames,
    remoteSampleNames,
    ...(recentMerges.length > 0 ? { recentMerges } : {}),
    summary: typeof rec.summary === 'string' && rec.summary.trim() ? rec.summary.trim() : undefined,
  }
}

export function buildDirectBranchQueryReply(report: BranchQueryReport, t?: TranslateFn): string {
  if (report.totalCount === 0 && report.localBranchNames.length === 0 && report.remoteSampleNames.length === 0 && !report.recentMerges?.length) {
    return report.summary || ''
  }

  const lines: string[] = []
  if (report.summary) {
    lines.push(report.summary)
  } else {
    const summaryKey = report.toolName === 'get_merged_branches' ? 'gitAgent.branchAudit.mergedQuerySummary' : 'gitAgent.branchAudit.unmergedQuerySummary'
    const fallbackVerb = report.toolName === 'get_merged_branches' ? 'merged into' : 'not merged into'
    lines.push(
      t?.(summaryKey, { total: report.totalCount, target: `\`${report.targetBranch}\``, local: report.localCount, remote: report.remoteCount }) ||
        `Found ${report.totalCount} branch(es) ${fallbackVerb} \`${report.targetBranch}\` (${report.localCount} local, ${report.remoteCount} remote):`
    )
  }

  if (report.recentMerges && report.recentMerges.length > 0) {
    lines.push('')
    lines.push(`**${t?.('gitAgent.branchAudit.recentMergesHeader') || 'Recent merges:'}**`)
    for (const node of report.recentMerges) {
      const meta = [node.mergedBranch ? `\`${node.mergedBranch}\`` : '', node.targetRef ? `-> \`${node.targetRef}\`` : '', node.author || '', node.date || '']
        .filter(Boolean)
        .join(' · ')
      lines.push(`- \`${node.shortHash}\` ${node.subject}${meta ? ` (${meta})` : ''}`)
    }
  }

  if (report.localBranchNames.length > 0) {
    const count = report.localCount || report.localBranchNames.length
    lines.push('')
    lines.push(`**${t?.('gitAgent.branchAudit.localBranchesHeader', { count }) || `Local branches (${count}):`}**`)
    for (const name of report.localBranchNames) {
      lines.push(`- \`${name}\``)
    }
  }

  if (report.remoteSampleNames.length > 0) {
    const count = report.remoteCount || report.remoteSampleNames.length
    const sample =
      report.remoteCount > report.remoteSampleNames.length
        ? t?.('gitAgent.branchAudit.remoteSampleNote', { shown: report.remoteSampleNames.length }) || `, showing ${report.remoteSampleNames.length}`
        : ''
    lines.push('')
    lines.push(`**${t?.('gitAgent.branchAudit.remoteBranchesHeader', { count, sample }) || `Remote branches (${count}${sample}):`}**`)
    for (const name of report.remoteSampleNames) {
      lines.push(`- \`${name}\``)
    }
  }

  return lines.join('\n')
}

/** Build a localized, structured Markdown reply for a `check_branch_containment` tool result. */
export function buildDirectBranchContainmentReply(result: unknown, args: Record<string, unknown>, t: TranslateFn): string | null {
  if (!result || typeof result !== 'object') return null
  const rec = result as Record<string, unknown>
  if (typeof rec.contained !== 'boolean') return null

  const source = (typeof rec.sourceBranch === 'string' && rec.sourceBranch.trim()) || (typeof args.sourceBranch === 'string' && args.sourceBranch.trim()) || ''
  const target = (typeof rec.targetBranch === 'string' && rec.targetBranch.trim()) || (typeof args.targetBranch === 'string' && args.targetBranch.trim()) || ''
  const sourceSpan = source ? `\`${source}\`` : '`source`'
  const targetSpan = target ? `\`${target}\`` : '`target`'

  const rawCommits = Array.isArray(rec.unmergedCommits) ? rec.unmergedCommits : []
  const commits = rawCommits
    .filter((item): item is { hash?: unknown; subject?: unknown; author?: unknown } => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      shortHash: typeof item.hash === 'string' ? item.hash.slice(0, 7) : '',
      subject: typeof item.subject === 'string' ? item.subject.trim() : '',
      author: typeof item.author === 'string' ? item.author.trim() : '',
    }))
    .filter((item) => item.shortHash || item.subject)

  const unmergedCount = typeof rec.unmergedCommitsCount === 'number' && Number.isFinite(rec.unmergedCommitsCount) ? rec.unmergedCommitsCount : commits.length
  const commonAncestor = typeof rec.commonAncestor === 'string' && rec.commonAncestor.trim() ? rec.commonAncestor.trim().slice(0, 7) : ''

  const lines: string[] = []
  if (rec.contained) {
    lines.push(t('gitAgent.branchAudit.containmentContained', { target: targetSpan, source: sourceSpan }) || `Branch ${targetSpan} fully contains all commits from ${sourceSpan}.`)
  } else if (unmergedCount > 0) {
    lines.push(
      t('gitAgent.branchAudit.containmentNotContained', { target: targetSpan, source: sourceSpan, count: unmergedCount }) ||
        `Branch ${targetSpan} does NOT contain ${unmergedCount} commit(s) from ${sourceSpan}:`
    )
  } else {
    lines.push(
      t('gitAgent.branchAudit.containmentInSync', { target: targetSpan, source: sourceSpan }) || `Branch ${targetSpan} and ${sourceSpan} have no unmerged commit differences.`
    )
  }

  if (commonAncestor) {
    lines.push('')
    lines.push(t('gitAgent.branchAudit.containmentCommonAncestor', { hash: `\`${commonAncestor}\`` }) || `Common ancestor: \`${commonAncestor}\``)
  }

  const shown = commits.slice(0, 10)
  if (!rec.contained && shown.length > 0) {
    lines.push('')
    for (const commit of shown) {
      const meta = commit.author ? ` (${commit.author})` : ''
      lines.push(`- ${commit.shortHash ? `\`${commit.shortHash}\` ` : ''}${commit.subject}${meta}`)
    }
    if (unmergedCount > shown.length) {
      lines.push('')
      lines.push(t('gitAgent.branchAudit.containmentMoreCommits', { count: unmergedCount, shown: shown.length }) || `Showing ${shown.length} of ${unmergedCount} unmerged commits.`)
    }
  }

  return lines.join('\n')
}

/** Ensure compact models cannot silently drop queried branch names behind a one-line acknowledgment. */
export function ensureCompleteBranchQueryReply(reply: string, report: BranchQueryReport, t?: TranslateFn): string {
  if (!reply.trim()) return buildDirectBranchQueryReply(report, t)
  const expectedNames = [...report.localBranchNames, ...report.remoteSampleNames]
  const mentionsAnyBranch = expectedNames.some((name) => reply.includes(name))
  const mentionsAnyMerge = Boolean(report.recentMerges?.some((m) => (m.shortHash && reply.includes(m.shortHash)) || (m.mergedBranch && reply.includes(m.mergedBranch))))
  if ((expectedNames.length === 0 && !report.recentMerges?.length) || mentionsAnyBranch || mentionsAnyMerge) return reply
  const appendix = buildDirectBranchQueryReply(report, t)
  return appendix ? `${reply.trimEnd()}\n\n${appendix}` : reply
}

/** Return true when a model re-emits an already-executed call signature while already providing a visible answer. */
export function shouldShortCircuitDuplicateToolRound(params: { seenSignatures: Set<string>; currentSig: string; cleanedContent: string }): boolean {
  return params.seenSignatures.has(params.currentSig) && params.cleanedContent.trim().length > 0
}

/**
 * Record the current round's signature and clear prior read-only signatures when any executed tool
 * successfully mutated workspace/repository state so post-mutation verification checks are never suppressed.
 */
export function recordCompletedRoundSignature(params: {
  seenSignatures: Set<string>
  currentSig: string
  executedCalls: Array<{ toolName: string; args?: Record<string, unknown>; ok: boolean }>
}): boolean {
  const mutated = params.executedCalls.some((c) => c.ok && assessAgentToolCall(c.toolName, c.args).risk !== 'readonly')
  if (mutated) params.seenSignatures.clear()
  params.seenSignatures.add(params.currentSig)
  return mutated
}

/**
 * Determine whether follow-up round on a model turn should switch directly to tool-free synthesis
 * because a tool loop signature repeated or all needed compact/split read-only tools completed.
 */
export function shouldForceCompactSynthesis(params: {
  isSplit: boolean
  isCompactTier: boolean
  plannedTaskCount?: number
  intent?: 'read_only' | 'mutate' | 'cleanup_or_delete' | 'chat'
  currentSig: string
  seenSignatures: Set<string>
  roundCalls: Array<{ toolName: string; ok: boolean }>
}): boolean {
  if (params.seenSignatures.has(params.currentSig)) return true
  if (!params.isCompactTier && !params.isSplit) return false
  if (params.intent === 'cleanup_or_delete' || params.intent === 'mutate') return false
  if (
    params.isSplit &&
    (params.plannedTaskCount ?? 0) <= 1 &&
    params.roundCalls.length > 0 &&
    params.roundCalls.every((c) => c.ok && SINGLE_SHOT_READONLY_BRANCH_TOOLS.has(c.toolName))
  ) {
    return true
  }
  return false
}

export function resolveFinalAgentReplyText(params: {
  rawContent: string | undefined
  hasDeferredApproval: boolean
  deferredProse: string
  latestAuditedStashes: AuditedStashEntry[]
  latestBranchReport: BranchQueryReport | null
  auditReply?: string
  toolExecutions: AgentTraceToolExecution[]
  hitLoopGuard: boolean
  t: TranslateFn
}): { cleanedContent: string; isFallbackReply: boolean } {
  if (!params.hasDeferredApproval && params.auditReply) {
    const dataTools = params.toolExecutions.filter(({ name }) => name !== 'propose_follow_up_actions')
    if (dataTools.length > 0 && dataTools.every((tool) => tool.name === BRANCH_AUDIT_TOOL_NAME)) {
      return { cleanedContent: params.auditReply, isFallbackReply: false }
    }
  }
  const strippedToolBlocks = stripToolCodeBlocks(params.rawContent || '')
  const isFabricatedReply = !params.hasDeferredApproval && isFabricatedExecutionReply(strippedToolBlocks, params.toolExecutions)
  const strippedContent = stripPseudoCardMarkers(strippedToolBlocks)
  const isStalledReply = isStallPlaceholderReply(strippedContent) || isFabricatedReply
  const isEmptyModelReply = !strippedContent.trim() || isStalledReply
  const resolvedFromStashAudit = !params.hasDeferredApproval && isEmptyModelReply && params.latestAuditedStashes.length > 0
  const resolvedFromBranchQuery = !params.hasDeferredApproval && isEmptyModelReply && !resolvedFromStashAudit && Boolean(params.latestBranchReport)
  const isFallbackReply = !params.hasDeferredApproval && isEmptyModelReply && !resolvedFromStashAudit && !resolvedFromBranchQuery

  let cleanedContent = params.hasDeferredApproval
    ? params.deferredProse.trim() || params.t('gitAgent.approvalCardPrompt') || 'Please confirm the operation in the card below.'
    : resolvedFromStashAudit
      ? buildDirectStashAuditReply(params.latestAuditedStashes, params.t)
      : resolvedFromBranchQuery && params.latestBranchReport
        ? buildDirectBranchQueryReply(params.latestBranchReport, params.t)
        : !isEmptyModelReply
          ? params.latestAuditedStashes.length > 0
            ? ensureCompleteStashAuditReply(strippedContent, params.latestAuditedStashes, params.t)
            : strippedContent
          : isStalledReply
            ? `${params.t('gitAgent.agentFallbackStalled') || 'Sorry, the request hit an issue and could not proceed. Please try again later.'}${params.toolExecutions.length > 0 ? `\n\n(${params.toolExecutions.map((e) => e.name).join(', ')})` : ''}`
            : resolveFallbackAssistantContent({ rawContent: params.rawContent, toolExecutions: params.toolExecutions, hitToolLimit: params.hitLoopGuard }, params.t)

  if (!params.hasDeferredApproval && !isEmptyModelReply && params.latestBranchReport) {
    cleanedContent = ensureCompleteBranchQueryReply(cleanedContent, params.latestBranchReport, params.t)
  }

  return { cleanedContent, isFallbackReply }
}

/** Detect whether a no-tool assistant reply should be nudged back for either stall filler or fabricated execution. */
export function resolveNoToolRetryNudge(content: string | undefined, toolExecutions: readonly ToolExecutionSummary[]): { shouldRetry: boolean; nudgePrompt?: string } {
  if (isFabricatedExecutionReply(content, toolExecutions)) {
    return { shouldRetry: true, nudgePrompt: FABRICATED_ACTION_NUDGE_SYSTEM_PROMPT }
  }
  if (isStallPlaceholderReply(content)) {
    return { shouldRetry: true, nudgePrompt: STALL_NUDGE_SYSTEM_PROMPT }
  }
  return { shouldRetry: false }
}

export function appendStallNudgeMessages(history: AgentChatMessage[], stalledContent: string | undefined, nudgePrompt: string = STALL_NUDGE_SYSTEM_PROMPT): AgentChatMessage[] {
  const cleaned = stripPseudoCardMarkers(stripToolCodeBlocks(stalledContent || '')).trim()
  const now = Date.now()
  return [
    ...history,
    ...(cleaned ? [{ id: `stall_asst_${now}`, role: 'assistant' as const, content: cleaned, createdAt: now }] : []),
    { id: `stall_nudge_${now}`, role: 'system' as const, content: nudgePrompt, createdAt: now + 1 },
  ]
}

export function withForcedSynthesisPrompt(messages: AgentChatMessage[], forceSynth: boolean): AgentChatMessage[] {
  if (!forceSynth) return messages
  return [
    {
      id: 'force_synth_sys',
      role: 'system',
      content:
        'Do NOT output any tool_code or JSON tool call. Directly answer the latest User question concisely in the user query language (or the active supported UI language if unclear/unsupported) based strictly on the tool result above — cite exact commit SHAs/subjects (using previousCommits/parentCommits when asked for the previous/parent commit) or complete branch counts and concrete branch names as requested.',
      createdAt: 0,
    },
    ...messages,
  ]
}
