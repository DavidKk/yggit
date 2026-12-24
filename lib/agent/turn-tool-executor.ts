import { tNow } from '@/lib/i18n/current'
import type { WorkdeskBatchProgressSnapshot } from '@/lib/workdesk/batch-queue-types'

import { extractGenericApprovalCandidates, filterGenericItemCallArgs } from './approval-item-candidates'
import { BRANCH_AUDIT_TOOL_NAME } from './branch-audit-capability'
import { BRANCH_CLEANUP_SELECTION, type BranchCleanupArgs, branchCleanupCandidateId, extractAuditedBranchesFromToolResult } from './branch-audit-helper'
import type {
  AgentApprovalDecision,
  ClientServerPendingApproval,
  ClientServerPendingApprovalBranchCandidate,
  ClientServerPendingApprovalProjectCandidate,
  ClientServerPendingApprovalStashCandidate,
} from './local-server-sync'
import {
  type AgentPermissionMode,
  type AgentRuntimePermissionConfig,
  assessTransactionBatch,
  evaluateBranchCleanupDecision,
  isToolCoveredByBatchGrant,
  runWithAgentBatchPreapproval,
  type ScopedBatchApprovalGrant,
} from './permissions'
import { extractProjectCandidatesFromBatchReport } from './project-batch-card'
import { type AuditedStashEntry, extractAuditedStashesFromToolResult } from './stash-audit-helper'
import { normalizeToolArgsForExecution } from './tool-pruning'
import type { ToolExecutionResponse } from './tools'
import type { AgentProjectGroupingCardData } from './types'
import type { AgentApprovalCardCall, AgentToolCall, AgentToolDefinition } from './types'

export function prepareTurnToolCall(tc: AgentToolCall, definition: AgentToolDefinition | undefined) {
  let parsedArgs: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(tc.function.arguments)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a tool argument object.')
    parsedArgs = parsed as Record<string, unknown>
  } catch {
    if (tc.function.name === BRANCH_AUDIT_TOOL_NAME || tc.function.name === 'yggit_cleanup_branches') parsedArgs = { invalidArguments: true }
  }
  const normalizedArgs = normalizeToolArgsForExecution(parsedArgs, definition)
  const toolName = tc.function.name
  return { tc, parsedArgs: normalizedArgs, toolName }
}

export type TurnBatchCallInput = AgentApprovalCardCall

export type TurnToolExecOptions = {
  permissionMode: AgentPermissionMode
  permissionConfig: AgentRuntimePermissionConfig
  approved: boolean
  signal?: AbortSignal
  onBatchProgress?: (progress: WorkdeskBatchProgressSnapshot) => void
}

/** Build a unified grouping preview payload for both foreground and background approval banners. */
export function resolveGroupingPreviewFromArgs(
  args: Record<string, unknown>,
  resolveProjectMeta?: (projectId: string) => { name?: string; group?: string } | undefined
): AgentProjectGroupingCardData | undefined {
  const rawMoves = Array.isArray(args.moves) ? args.moves : []
  if (rawMoves.length === 0) return undefined
  const items = rawMoves
    .filter((m): m is { projectId: string; targetGroup: string } =>
      Boolean(m && typeof m === 'object' && typeof (m as { projectId?: unknown }).projectId === 'string' && typeof (m as { targetGroup?: unknown }).targetGroup === 'string')
    )
    .map((m, index) => {
      const meta = resolveProjectMeta?.(m.projectId)
      return {
        projectId: m.projectId,
        projectName: meta?.name?.trim() || m.projectId,
        currentGroup: meta?.group || '',
        targetGroup: m.targetGroup,
        originalTargetGroup: m.targetGroup,
        originalIndex: index,
        excluded: false,
      }
    })
  return items.length > 0 ? { totalProjects: items.length, items } : undefined
}

export function filterApplyProjectGroupingArgs(args: Record<string, unknown>, selectedIds: string[]): Record<string, unknown> {
  const allowed = new Set(selectedIds)
  const rawMoves = Array.isArray(args.moves) ? args.moves : []
  const moves = rawMoves.filter(
    (m) => m && typeof m === 'object' && typeof (m as { projectId?: unknown }).projectId === 'string' && allowed.has((m as { projectId: string }).projectId)
  )
  const neededGroups = new Set(
    moves
      .map((m) => (m && typeof m === 'object' ? (m as { targetGroup?: unknown }).targetGroup : undefined))
      .filter((g): g is string => typeof g === 'string' && Boolean(g.trim()))
      .map((g) => g.trim())
  )
  const rawGroups = Array.isArray(args.groupsToCreate) ? args.groupsToCreate : []
  const groupsToCreate = rawGroups.filter((g): g is string => typeof g === 'string' && neededGroups.has(g.trim()))
  return {
    ...args,
    groupsToCreate,
    moves,
  }
}

export function applySelectionToCalls(
  calls: TurnBatchCallInput[],
  selectedIds?: string[],
  batchControl?: { pilotLimit?: number; resumeRepoIds?: string[]; resumeItemIds?: string[] }
): { adjustedCalls: TurnBatchCallInput[]; skippedIndices: Set<number> } {
  const selectedSet = new Set(selectedIds)
  const skippedIndices = new Set<number>()
  const adjustedCalls = calls.map((call, idx) => {
    if (call.toolName === 'yggit_cleanup_branches') {
      const approvedBranchTargets = call.branchCandidates?.filter((candidate) => selectedSet.has(candidate.id)) ?? []
      if (approvedBranchTargets.length === 0) skippedIndices.add(idx)
      const parsedArgs: BranchCleanupArgs = { ...call.parsedArgs, [BRANCH_CLEANUP_SELECTION]: approvedBranchTargets }
      return { ...call, parsedArgs }
    }
    if (call.toolName === 'execute_workdesk_batch') {
      const hasCandidates = Array.isArray(call.projectCandidates) && call.projectCandidates.length > 0
      const resumeIds = batchControl?.resumeRepoIds?.filter(Boolean)
      const resumeItemIds = batchControl?.resumeItemIds?.filter(Boolean)
      const pilotLimit = batchControl?.pilotLimit && batchControl.pilotLimit > 0 ? Math.trunc(batchControl.pilotLimit) : undefined
      let repoIds: string[] | undefined
      let itemIds: string[] | undefined
      if (resumeItemIds && resumeItemIds.length > 0) {
        itemIds = Array.from(new Set(resumeItemIds))
        repoIds = resumeIds && resumeIds.length > 0 ? Array.from(new Set(resumeIds)) : undefined
      } else if (resumeIds && resumeIds.length > 0) {
        repoIds = Array.from(new Set(resumeIds))
        if (hasCandidates && selectedIds) {
          const matchingItems = call.projectCandidates!.filter((candidate) => selectedSet.has(candidate.id)).flatMap((candidate) => candidate.itemIds ?? [])
          if (matchingItems.length > 0) itemIds = Array.from(new Set(matchingItems))
        }
      } else if (hasCandidates && selectedIds) {
        const approvedProjectTargets = call.projectCandidates!.filter((candidate) => selectedSet.has(candidate.id))
        if (approvedProjectTargets.length === 0) {
          skippedIndices.add(idx)
          return call
        }
        repoIds = Array.from(new Set(approvedProjectTargets.map((candidate) => candidate.repoId).filter(Boolean)))
        const collectedItems = approvedProjectTargets.flatMap((candidate) => candidate.itemIds ?? []).filter(Boolean)
        if (collectedItems.length > 0 && approvedProjectTargets.length < call.projectCandidates!.filter((c) => c.operable !== false).length) {
          itemIds = Array.from(new Set(collectedItems))
        }
      }
      return {
        ...call,
        parsedArgs: {
          ...call.parsedArgs,
          ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
          ...(itemIds && itemIds.length > 0 ? { itemIds } : {}),
          ...(pilotLimit ? { pilotLimit } : {}),
        },
      }
    }
    if (!selectedIds) return call
    if (call.toolName === 'yggit_cleanup_stale_stashes') {
      const ids = selectedIds.filter((id) => /^stash@\{\d+\}$/.test(id))
      return {
        ...call,
        parsedArgs: {
          ...call.parsedArgs,
          ids,
        },
      }
    }
    if (call.toolName === 'apply_project_grouping') {
      return {
        ...call,
        parsedArgs: filterApplyProjectGroupingArgs(call.parsedArgs, selectedIds),
      }
    }
    if (call.toolName === 'yggit_drop_stash' && typeof call.parsedArgs.id === 'string' && !selectedSet.has(call.parsedArgs.id)) {
      skippedIndices.add(idx)
    }
    if (call.toolName === 'yggit_delete_branch' && typeof call.parsedArgs.branch === 'string' && !selectedSet.has(call.parsedArgs.branch)) {
      skippedIndices.add(idx)
      return call
    }
    const genericFiltered = filterGenericItemCallArgs(call.toolName, call.parsedArgs, selectedSet)
    if (genericFiltered.skip) {
      skippedIndices.add(idx)
      return call
    }
    return genericFiltered.parsedArgs === call.parsedArgs ? call : { ...call, parsedArgs: genericFiltered.parsedArgs }
  })
  return { adjustedCalls, skippedIndices }
}

export interface DeferredApprovalPayload {
  approval: ClientServerPendingApproval
  calls: TurnBatchCallInput[]
}

/**
 * Execute an entire turn's tool calls under atomic transactional pre-flight approval.
 * When `onDeferApproval` is provided, operations requiring user approval are attached as an async UI action card
 * so the Agent turn finishes immediately without leaving a hung Promise.
 */
export async function executeTurnBatchWithApproval(params: {
  calls: TurnBatchCallInput[]
  navigated: boolean
  permissionConfig: AgentRuntimePermissionConfig
  batchGrant?: ScopedBatchApprovalGrant
  withApprovalLock?: <T>(fn: () => Promise<T>) => Promise<T>
  resolveStashPreview?: (calls: TurnBatchCallInput[]) => Promise<ClientServerPendingApprovalStashCandidate[] | undefined>
  resolveBranchPreview?: (call: TurnBatchCallInput) => Promise<ClientServerPendingApprovalBranchCandidate[] | undefined>
  resolveProjectPreview?: (call: TurnBatchCallInput) => Promise<ClientServerPendingApprovalProjectCandidate[] | undefined>
  onDeferApproval?: (payload: DeferredApprovalPayload) => void
  requestApproval?: (approval: ClientServerPendingApproval) => Promise<AgentApprovalDecision>
  preApproved?: boolean
  executeCall: (call: TurnBatchCallInput, index: number, options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse[]> {
  const {
    calls,
    navigated,
    permissionConfig,
    batchGrant,
    withApprovalLock,
    resolveStashPreview,
    resolveBranchPreview,
    resolveProjectPreview,
    onDeferApproval,
    requestApproval,
    preApproved = false,
    executeCall,
  } = params
  if (calls.length === 0) return []
  if (navigated) {
    return calls.map(() => ({ ok: false, result: 'The active page changed. Start a new request on the destination page.' }))
  }

  const batch = assessTransactionBatch(
    calls.map((c) => ({ toolName: c.toolName, args: c.parsedArgs })),
    permissionConfig
  )

  if (batch.hasBlockedOrDenied && batch.deniedItem) {
    const reason =
      batch.deniedItem.risk === 'blocked'
        ? batch.deniedItem.summary
        : `Transaction aborted before step 1: "${batch.deniedItem.tool}" (${batch.deniedItem.category}) is blocked by Agent permission policy.`
    return calls.map(() => ({ ok: false, result: reason }))
  }

  // Always gate Agent write/destructive operations through the inline approval card (`onDeferApproval` or `requestApproval`),
  // then mark steps pre-approved (`runWithAgentBatchPreapproval`) so underlying WebMCP handlers never pop up blocking modals.
  const hasBranchCleanup = calls.some((call) => call.toolName === 'yggit_cleanup_branches')
  const hasGroupingApply = calls.some((call) => call.toolName === 'apply_project_grouping')
  const grantCoversBatch =
    Boolean(batchGrant) &&
    !hasBranchCleanup &&
    !hasGroupingApply &&
    batch.items.every((item) => item.decision !== 'ask' || isToolCoveredByBatchGrant(batchGrant, permissionConfig, item.tool, item))
  const effectiveRequiresApproval = batch.requiresApproval && !grantCoversBatch
  const needsBatchGate = !preApproved && (effectiveRequiresApproval || hasBranchCleanup || hasGroupingApply)
  const preparedCalls: TurnBatchCallInput[] = []
  const branchesById = new Map<string, ClientServerPendingApprovalBranchCandidate>()
  const projectsById = new Map<string, ClientServerPendingApprovalProjectCandidate>()
  for (const call of calls) {
    if (call.toolName === 'yggit_cleanup_branches') {
      const candidates = await resolveBranchPreview?.(call)
      if (!candidates) return calls.map(() => ({ ok: false, result: tNow('gitAgent.branchAudit.cleanupPreviewUnavailable') }))
      preparedCalls.push({ ...call, branchCandidates: candidates })
      for (const candidate of candidates) branchesById.set(candidate.id, candidate)
      continue
    }
    if (call.toolName === 'execute_workdesk_batch' && call.parsedArgs.dryRun !== true && needsBatchGate) {
      const projectCandidates = await resolveProjectPreview?.(call).catch(() => undefined)
      if (projectCandidates && projectCandidates.length > 0) {
        preparedCalls.push({ ...call, projectCandidates })
        for (const candidate of projectCandidates) projectsById.set(candidate.id, candidate)
        continue
      }
    }
    preparedCalls.push(call)
  }
  if (hasBranchCleanup && branchesById.size === 0) {
    return calls.map(() => ({ ok: true, result: tNow('gitAgent.branchAudit.cleanupNoCandidates') }))
  }

  let batchApproved = !effectiveRequiresApproval
  let selectedIds: string[] | undefined
  if (needsBatchGate) {
    const runGate = async () => {
      // Re-check after acquiring lock in case an earlier parallel worker in the same batch already obtained approval.
      const coveredAfterLock =
        Boolean(batchGrant) &&
        !hasBranchCleanup &&
        !hasGroupingApply &&
        batch.items.every((item) => item.decision !== 'ask' || isToolCoveredByBatchGrant(batchGrant, permissionConfig, item.tool, item))
      if (coveredAfterLock) {
        batchApproved = true
        return true
      }

      const primaryAsk = batch.items.find((item) => item.decision === 'ask') ?? batch.items[0]
      const stashCandidates = resolveStashPreview ? await resolveStashPreview(calls) : undefined
      const branchCandidates = [...branchesById.values()]
      const projectCandidates = [...projectsById.values()]
      const itemCandidates = extractGenericApprovalCandidates(calls)
      const groupingCall = calls.find((c) => c.toolName === 'apply_project_grouping')
      const groupingPreview = groupingCall ? resolveGroupingPreviewFromArgs(groupingCall.parsedArgs) : undefined
      const approval: ClientServerPendingApproval = {
        id: `client_approval_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: primaryAsk?.tool ?? calls[0].toolName,
        args: primaryAsk?.args ?? calls[0].parsedArgs,
        commandPreview: batch.commandPreview,
        risk: batch.highestRisk,
        scope: batch.effectiveScope,
        category: primaryAsk?.category,
        summary: batch.summary,
        steps: batch.items.map((item) => ({
          tool: item.tool,
          commandPreview: item.commandPreview,
          risk: item.risk,
          scope: item.scope,
          category: item.category,
          decision: item.decision,
          summary: item.summary,
        })),
        ...(stashCandidates && stashCandidates.length > 0 ? { stashCandidates } : {}),
        ...(branchCandidates.length > 0 ? { branchCandidates } : {}),
        ...(projectCandidates.length > 0 ? { projectCandidates } : {}),
        ...(itemCandidates.length > 0 ? { itemCandidates } : {}),
        ...(groupingPreview ? { groupingPreview } : {}),
        createdAt: Date.now(),
      }

      if (onDeferApproval) {
        onDeferApproval({ approval, calls: preparedCalls })
        return 'deferred' as const
      }

      const decision = requestApproval ? await requestApproval(approval) : false
      batchApproved = typeof decision === 'boolean' ? decision : decision.approved
      if (typeof decision === 'object' && decision !== null && Array.isArray(decision.selectedIds)) {
        selectedIds = decision.selectedIds
      }
      if (batchApproved && batchGrant) {
        for (const item of batch.items) {
          if (item.decision === 'ask' && item.risk !== 'destructive') {
            batchGrant.allowedTools.add(item.tool)
            batchGrant.allowedCategories.add(item.category)
          }
        }
      }
      return batchApproved
    }

    const gateOutcome = withApprovalLock ? await withApprovalLock(runGate) : await runGate()
    if (gateOutcome === 'deferred') {
      return calls.map(() => ({ ok: true, result: JSON.stringify({ ok: true, status: 'awaiting_confirmation' }) }))
    }
    if (!batchApproved) {
      return calls.map(() => ({ ok: false, result: 'User declined permission for this transaction batch.' }))
    }
  }

  const execOptions: TurnToolExecOptions = {
    permissionMode: permissionConfig.mode,
    permissionConfig,
    approved: batchApproved,
  }

  return executeDeferredApprovalCalls({ calls: preparedCalls, selectedIds, execOptions, preapprove: needsBatchGate && batchApproved, executeCall })
}

/** Execute a previously deferred approval card's tool calls cleanly under batch pre-approval. */
export async function executeDeferredApprovalCalls(params: {
  calls: TurnBatchCallInput[]
  selectedIds?: string[]
  pilotLimit?: number
  resumeRepoIds?: string[]
  resumeItemIds?: string[]
  execOptions: TurnToolExecOptions
  preapprove?: boolean
  executeCall: (call: TurnBatchCallInput, index: number, options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse[]> {
  const { calls, selectedIds, pilotLimit, resumeRepoIds, resumeItemIds, execOptions, preapprove = true, executeCall } = params
  const { adjustedCalls, skippedIndices } = applySelectionToCalls(calls, selectedIds, { pilotLimit, resumeRepoIds, resumeItemIds })

  const runSteps = async () => {
    const results: ToolExecutionResponse[] = []
    for (let i = 0; i < adjustedCalls.length; i += 1) {
      const stepCall = adjustedCalls[i]
      if (stepCall.toolName === 'yggit_cleanup_stale_stashes' && selectedIds && Array.isArray(stepCall.parsedArgs.ids) && stepCall.parsedArgs.ids.length === 0) {
        results.push({ ok: true, result: JSON.stringify({ ok: true, status: 'cancelled', droppedCount: 0, droppedIds: [] }) })
        continue
      }
      if (stepCall.toolName === 'yggit_cleanup_branches' && evaluateBranchCleanupDecision(execOptions.permissionConfig, stepCall.parsedArgs) === 'deny') {
        results.push({ ok: false, result: tNow('gitAgent.branchAudit.cleanupPreviewUnavailable') })
        continue
      }
      if (skippedIndices.has(i)) {
        results.push({ ok: true, result: JSON.stringify({ ok: true, status: 'skipped_by_user', id: stepCall.parsedArgs.id ?? stepCall.parsedArgs.branch }) })
        continue
      }
      results.push(await executeCall(stepCall, i, execOptions))
    }
    return results
  }

  return preapprove ? runWithAgentBatchPreapproval(runSteps) : runSteps()
}

/** Execute a single client-turn tool call while enforcing fine-grained Local vs Remote Agent permission rules. */
export async function executeTurnToolWithApproval(params: {
  toolName: string
  parsedArgs: Record<string, unknown>
  navigated: boolean
  permissionConfig: AgentRuntimePermissionConfig
  resolveStashPreview?: (calls: TurnBatchCallInput[]) => Promise<ClientServerPendingApprovalStashCandidate[] | undefined>
  requestApproval: (approval: ClientServerPendingApproval) => Promise<AgentApprovalDecision>
  executeTool: (options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse> {
  const results = await executeTurnBatchWithApproval({
    calls: [{ toolName: params.toolName, parsedArgs: params.parsedArgs }],
    navigated: params.navigated,
    permissionConfig: params.permissionConfig,
    resolveStashPreview: params.resolveStashPreview,
    requestApproval: params.requestApproval,
    executeCall: (_call, _idx, options) => params.executeTool(options),
  })
  return results[0] ?? { ok: false, result: 'No tool result returned.' }
}

/**
 * Shared factory for resolving stash & branch candidate previews before rendering a batch approval card.
 * Reused across live Agent turns and suggestion-card action triggers to prevent duplicated lookup logic.
 */
export function buildApprovalPreviewResolvers(params: {
  allowedToolNames: ReadonlySet<string>
  traceId: string
  permissionConfig: AgentRuntimePermissionConfig
  executeTool: (name: string, args: Record<string, unknown>, traceId: string, allowedToolNames: Set<string>, options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): {
  resolveStashPreview: (calls: TurnBatchCallInput[]) => Promise<ClientServerPendingApprovalStashCandidate[] | undefined>
  resolveBranchPreview: (call: TurnBatchCallInput) => Promise<ClientServerPendingApprovalBranchCandidate[] | undefined>
  resolveProjectPreview: (call: TurnBatchCallInput) => Promise<ClientServerPendingApprovalProjectCandidate[] | undefined>
} {
  const { allowedToolNames, traceId, permissionConfig, executeTool } = params
  const allowedMutable = new Set(allowedToolNames)
  const preApprovedOpts: TurnToolExecOptions = { permissionMode: 'skip_all', permissionConfig, approved: true }

  const resolveStashPreview = async (batchCalls: TurnBatchCallInput[]) => {
    if (!allowedMutable.has('yggit_audit_stashes')) return undefined
    const collected = new Map<string, AuditedStashEntry>()
    const dropIds: string[] = []
    for (const call of batchCalls) {
      if (call.toolName === 'yggit_cleanup_stale_stashes') {
        const auditRes = await executeTool('yggit_audit_stashes', { ...call.parsedArgs, limit: 100 }, traceId, allowedMutable, preApprovedOpts)
        for (const entry of extractAuditedStashesFromToolResult(auditRes.result)) {
          collected.set(entry.id, entry)
        }
      } else if (call.toolName === 'yggit_drop_stash' && typeof call.parsedArgs.id === 'string' && /^stash@\{\d+\}$/.test(call.parsedArgs.id)) {
        dropIds.push(call.parsedArgs.id)
      }
    }
    if (dropIds.length > 0) {
      const auditDrops = await executeTool('yggit_audit_stashes', { ids: dropIds, limit: 100 }, traceId, allowedMutable, preApprovedOpts)
      for (const entry of extractAuditedStashesFromToolResult(auditDrops.result)) {
        collected.set(entry.id, entry)
      }
    }
    return collected.size > 0 ? Array.from(collected.values()) : undefined
  }

  const resolveBranchPreview = async (call: TurnBatchCallInput) => {
    if (!allowedMutable.has(call.toolName)) return undefined
    const previewArgs: BranchCleanupArgs = { ...call.parsedArgs, [BRANCH_CLEANUP_SELECTION]: 'preview' }
    const preview = await executeTool(call.toolName, previewArgs, traceId, allowedMutable, preApprovedOpts)
    if (!preview.ok || !preview.result || typeof preview.result !== 'object' || !('items' in preview.result) || !Array.isArray(preview.result.items)) return undefined
    const items = extractAuditedBranchesFromToolResult(preview.result)
    if (items.length !== preview.result.items.length || items.some((item) => item.current || item.id !== branchCleanupCandidateId(item))) return undefined
    return items
  }

  const resolveProjectPreview = async (call: TurnBatchCallInput) => {
    if (call.toolName !== 'execute_workdesk_batch' || !allowedMutable.has('execute_workdesk_batch')) return undefined
    const previewArgs = { ...call.parsedArgs, dryRun: true }
    const preview = await executeTool('execute_workdesk_batch', previewArgs, traceId, allowedMutable, preApprovedOpts)
    if (!preview.ok || !preview.result || typeof preview.result !== 'object') return undefined
    const candidates = extractProjectCandidatesFromBatchReport(preview.result)
    return candidates.length > 0 ? candidates : undefined
  }

  return { resolveStashPreview, resolveBranchPreview, resolveProjectPreview }
}
