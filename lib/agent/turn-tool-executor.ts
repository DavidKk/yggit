import { type AuditedBranchEntry, extractAuditedBranchesFromToolResult } from './branch-audit-helper'
import { BRANCH_AUDIT_TOOL_NAME, resolveBranchAuditArguments } from './branch-audit-report'
import type { AgentApprovalDecision, ClientServerPendingApproval, ClientServerPendingApprovalBranchCandidate, ClientServerPendingApprovalStashCandidate } from './local-server-sync'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig, assessTransactionBatch, runWithAgentBatchPreapproval } from './permissions'
import { type AuditedStashEntry, extractAuditedStashesFromToolResult } from './stash-audit-helper'
import { normalizeToolArgsForExecution } from './tool-pruning'
import type { ToolExecutionResponse } from './tools'
import type { AgentChatMessage, AgentToolCall, AgentToolDefinition } from './types'

export function prepareTurnToolCall(tc: AgentToolCall, definition: AgentToolDefinition | undefined, history: AgentChatMessage[]) {
  let parsedArgs: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(tc.function.arguments)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) parsedArgs = parsed as Record<string, unknown>
  } catch {
    parsedArgs = {}
  }
  const normalizedArgs = normalizeToolArgsForExecution(parsedArgs, definition)
  const toolName = tc.function.name
  return { tc, parsedArgs: toolName === BRANCH_AUDIT_TOOL_NAME ? resolveBranchAuditArguments(normalizedArgs, history) : normalizedArgs, toolName }
}

export interface TurnBatchCallInput {
  toolName: string
  parsedArgs: Record<string, unknown>
}

export type TurnToolExecOptions = {
  permissionMode: AgentPermissionMode
  permissionConfig: AgentRuntimePermissionConfig
  approved: boolean
}

function applySelectionToCalls(calls: TurnBatchCallInput[], selectedIds?: string[]): { adjustedCalls: TurnBatchCallInput[]; skippedIndices: Set<number> } {
  if (!selectedIds) {
    return { adjustedCalls: calls, skippedIndices: new Set() }
  }
  const selectedSet = new Set(selectedIds)
  const skippedIndices = new Set<number>()
  const adjustedCalls = calls.map((call, idx) => {
    if (call.toolName === 'yggit_cleanup_stale_stashes') {
      return {
        ...call,
        parsedArgs: {
          ...call.parsedArgs,
          ids: selectedIds,
        },
      }
    }
    if (call.toolName === 'yggit_cleanup_branches') {
      return {
        ...call,
        parsedArgs: {
          ...call.parsedArgs,
          names: selectedIds,
        },
      }
    }
    if (call.toolName === 'yggit_drop_stash' && typeof call.parsedArgs.id === 'string' && !selectedSet.has(call.parsedArgs.id)) {
      skippedIndices.add(idx)
    }
    if (call.toolName === 'yggit_delete_branch' && typeof call.parsedArgs.branch === 'string' && !selectedSet.has(call.parsedArgs.branch)) {
      skippedIndices.add(idx)
    }
    return call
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
  resolveStashPreview?: (calls: TurnBatchCallInput[]) => Promise<ClientServerPendingApprovalStashCandidate[] | undefined>
  resolveBranchPreview?: (calls: TurnBatchCallInput[]) => Promise<ClientServerPendingApprovalBranchCandidate[] | undefined>
  onDeferApproval?: (payload: DeferredApprovalPayload) => void
  requestApproval?: (approval: ClientServerPendingApproval) => Promise<AgentApprovalDecision>
  executeCall: (call: TurnBatchCallInput, index: number, options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse[]> {
  const { calls, navigated, permissionConfig, resolveStashPreview, resolveBranchPreview, onDeferApproval, requestApproval, executeCall } = params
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
  const needsBatchGate = batch.requiresApproval

  let batchApproved = !batch.requiresApproval
  let selectedIds: string[] | undefined
  if (needsBatchGate) {
    const primaryAsk = batch.items.find((item) => item.decision === 'ask') ?? batch.items[0]
    const stashCandidates = resolveStashPreview ? await resolveStashPreview(calls) : undefined
    const branchCandidates = resolveBranchPreview ? await resolveBranchPreview(calls) : undefined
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
      ...(branchCandidates && branchCandidates.length > 0 ? { branchCandidates } : {}),
      createdAt: Date.now(),
    }

    if (onDeferApproval) {
      onDeferApproval({ approval, calls })
      return calls.map(() => ({ ok: true, result: JSON.stringify({ ok: true, status: 'awaiting_confirmation' }) }))
    }

    const decision = requestApproval ? await requestApproval(approval) : false
    batchApproved = typeof decision === 'boolean' ? decision : decision.approved
    if (typeof decision === 'object' && decision !== null && Array.isArray(decision.selectedIds)) {
      selectedIds = decision.selectedIds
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

  return executeDeferredApprovalCalls({ calls, selectedIds, execOptions, preapprove: needsBatchGate && batchApproved, executeCall })
}

/** Execute a previously deferred approval card's tool calls cleanly under batch pre-approval. */
export async function executeDeferredApprovalCalls(params: {
  calls: TurnBatchCallInput[]
  selectedIds?: string[]
  execOptions: TurnToolExecOptions
  preapprove?: boolean
  executeCall: (call: TurnBatchCallInput, index: number, options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse[]> {
  const { calls, selectedIds, execOptions, preapprove = true, executeCall } = params
  const { adjustedCalls, skippedIndices } = applySelectionToCalls(calls, selectedIds)

  const runSteps = async () => {
    const results: ToolExecutionResponse[] = []
    for (let i = 0; i < adjustedCalls.length; i += 1) {
      const stepCall = adjustedCalls[i]
      if (skippedIndices.has(i)) {
        results.push({ ok: true, result: JSON.stringify({ ok: true, status: 'skipped_by_user', id: stepCall.parsedArgs.id ?? stepCall.parsedArgs.branch }) })
        continue
      }
      if (stepCall.toolName === 'yggit_cleanup_stale_stashes' && selectedIds && selectedIds.length === 0) {
        results.push({ ok: true, result: JSON.stringify({ ok: true, status: 'cancelled', droppedCount: 0, droppedIds: [] }) })
        continue
      }
      if (stepCall.toolName === 'yggit_cleanup_branches' && selectedIds && selectedIds.length === 0) {
        results.push({ ok: true, result: JSON.stringify({ ok: true, status: 'cancelled', deletedCount: 0, deletedNames: [] }) })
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
  resolveBranchPreview: (calls: TurnBatchCallInput[]) => Promise<ClientServerPendingApprovalBranchCandidate[] | undefined>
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

  const resolveBranchPreview = async (batchCalls: TurnBatchCallInput[]) => {
    if (!allowedMutable.has('yggit_audit_branches')) return undefined
    const collected = new Map<string, AuditedBranchEntry>()
    const deleteNames: string[] = []
    for (const call of batchCalls) {
      if (call.toolName === 'yggit_cleanup_branches') {
        const auditRes = await executeTool('yggit_audit_branches', { ...call.parsedArgs, limit: 100 }, traceId, allowedMutable, preApprovedOpts)
        for (const entry of extractAuditedBranchesFromToolResult(auditRes.result)) {
          if (!entry.current) collected.set(entry.name, entry)
        }
      } else if (call.toolName === 'yggit_delete_branch' && typeof call.parsedArgs.branch === 'string' && call.parsedArgs.branch.trim()) {
        deleteNames.push(call.parsedArgs.branch.trim())
      }
    }
    if (deleteNames.length > 0) {
      const auditDeletes = await executeTool('yggit_audit_branches', { names: deleteNames, kind: 'local', limit: 100 }, traceId, allowedMutable, preApprovedOpts)
      for (const entry of extractAuditedBranchesFromToolResult(auditDeletes.result)) {
        if (!entry.current) collected.set(entry.name, entry)
      }
    }
    return collected.size > 0 ? Array.from(collected.values()) : undefined
  }

  return { resolveStashPreview, resolveBranchPreview }
}
