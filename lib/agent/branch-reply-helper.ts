import { resolveFallbackAssistantContent, type TranslateFn } from './agent-reply-fallback'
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

const SINGLE_SHOT_READONLY_BRANCH_TOOLS = new Set(['get_merged_branches', 'get_unmerged_branches', 'get_today_merges', 'check_branch_containment'])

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

export function buildDirectBranchQueryReply(report: BranchQueryReport): string {
  if (report.totalCount === 0 && report.localBranchNames.length === 0 && report.remoteSampleNames.length === 0 && !report.recentMerges?.length) {
    return report.summary || ''
  }

  const lines: string[] = []
  if (report.summary) {
    lines.push(report.summary)
  } else {
    const verb = report.toolName === 'get_merged_branches' ? '已合并到' : '尚未合并到'
    lines.push(`共查询到 ${report.totalCount} 个${verb} \`${report.targetBranch}\` 的分支（本地 ${report.localCount} 个，远程 ${report.remoteCount} 个）：`)
  }

  if (report.recentMerges && report.recentMerges.length > 0) {
    lines.push('')
    lines.push('**最近合并节点：**')
    for (const node of report.recentMerges) {
      const meta = [node.mergedBranch ? `分支 \`${node.mergedBranch}\`` : '', node.targetRef ? `合入 \`${node.targetRef}\`` : '', node.author || '', node.date || '']
        .filter(Boolean)
        .join(' · ')
      lines.push(`- \`${node.shortHash}\` ${node.subject}${meta ? `（${meta}）` : ''}`)
    }
  }

  if (report.localBranchNames.length > 0) {
    lines.push('')
    lines.push(`**本地分支（${report.localCount || report.localBranchNames.length} 个）：**`)
    for (const name of report.localBranchNames) {
      lines.push(`- \`${name}\``)
    }
  }

  if (report.remoteSampleNames.length > 0) {
    lines.push('')
    const sampleNote = report.remoteCount > report.remoteSampleNames.length ? `（展示前 ${report.remoteSampleNames.length} 个）` : ''
    lines.push(`**远程分支（${report.remoteCount || report.remoteSampleNames.length} 个）${sampleNote}：**`)
    for (const name of report.remoteSampleNames) {
      lines.push(`- \`${name}\``)
    }
  }

  return lines.join('\n')
}

/** Ensure compact models cannot silently drop queried branch names behind a one-line acknowledgment. */
export function ensureCompleteBranchQueryReply(reply: string, report: BranchQueryReport): string {
  if (!reply.trim()) return buildDirectBranchQueryReply(report)
  const expectedNames = [...report.localBranchNames, ...report.remoteSampleNames]
  const mentionsAnyBranch = expectedNames.some((name) => reply.includes(name))
  const mentionsAnyMerge = Boolean(report.recentMerges?.some((m) => (m.shortHash && reply.includes(m.shortHash)) || (m.mergedBranch && reply.includes(m.mergedBranch))))
  if ((expectedNames.length === 0 && !report.recentMerges?.length) || mentionsAnyBranch || mentionsAnyMerge) return reply
  const appendix = buildDirectBranchQueryReply(report)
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
    if (dataTools.length === 1 && dataTools[0].name === BRANCH_AUDIT_TOOL_NAME) {
      return { cleanedContent: params.auditReply, isFallbackReply: false }
    }
  }
  const strippedContent = stripToolCodeBlocks(params.rawContent || '')
  const isEmptyModelReply = !strippedContent.trim()
  const resolvedFromStashAudit = !params.hasDeferredApproval && isEmptyModelReply && params.latestAuditedStashes.length > 0
  const resolvedFromBranchQuery = !params.hasDeferredApproval && isEmptyModelReply && !resolvedFromStashAudit && Boolean(params.latestBranchReport)
  const isFallbackReply = !params.hasDeferredApproval && isEmptyModelReply && !resolvedFromStashAudit && !resolvedFromBranchQuery

  let cleanedContent = params.hasDeferredApproval
    ? params.deferredProse.trim() || params.t('gitAgent.approvalCardPrompt') || 'Please confirm the operation in the card below.'
    : resolvedFromStashAudit
      ? buildDirectStashAuditReply(params.latestAuditedStashes, params.t)
      : resolvedFromBranchQuery && params.latestBranchReport
        ? buildDirectBranchQueryReply(params.latestBranchReport)
        : !isEmptyModelReply
          ? params.latestAuditedStashes.length > 0
            ? ensureCompleteStashAuditReply(strippedContent, params.latestAuditedStashes, params.t)
            : strippedContent
          : resolveFallbackAssistantContent({ rawContent: params.rawContent, toolExecutions: params.toolExecutions, hitToolLimit: params.hitLoopGuard }, params.t)

  if (!params.hasDeferredApproval && !isEmptyModelReply && params.latestBranchReport) {
    cleanedContent = ensureCompleteBranchQueryReply(cleanedContent, params.latestBranchReport)
  }

  return { cleanedContent, isFallbackReply }
}

export function withForcedSynthesisPrompt(messages: AgentChatMessage[], forceSynth: boolean): AgentChatMessage[] {
  if (!forceSynth) return messages
  return [
    {
      id: 'force_synth_sys',
      role: 'system',
      content:
        'Do NOT output any tool_code or JSON tool call. Present the complete queried branch counts and concrete branch names concisely in the user language based on the tool result above.',
      createdAt: 0,
    },
    ...messages,
  ]
}
