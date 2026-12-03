import type { AgentApprovalDecision, ClientServerPendingApproval, ClientServerPendingApprovalStashCandidate } from './local-server-sync'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig, assessTransactionBatch, runWithAgentBatchPreapproval } from './permissions'
import type { ToolExecutionResponse } from './tools'

export interface TurnBatchCallInput {
  toolName: string
  parsedArgs: Record<string, unknown>
}

export type TurnToolExecOptions = {
  permissionMode: AgentPermissionMode
  permissionConfig: AgentRuntimePermissionConfig
  approved: boolean
}

function applyStashSelectionToCalls(calls: TurnBatchCallInput[], selectedIds?: string[]): { adjustedCalls: TurnBatchCallInput[]; skippedDropIndices: Set<number> } {
  if (!selectedIds) {
    return { adjustedCalls: calls, skippedDropIndices: new Set() }
  }
  const selectedSet = new Set(selectedIds)
  const skippedDropIndices = new Set<number>()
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
    if (call.toolName === 'yggit_drop_stash' && typeof call.parsedArgs.id === 'string' && !selectedSet.has(call.parsedArgs.id)) {
      skippedDropIndices.add(idx)
    }
    return call
  })
  return { adjustedCalls, skippedDropIndices }
}

/**
 * Execute an entire turn's tool calls under atomic transactional pre-flight approval.
 * Any blocked/denied step aborts the whole batch before Step 1; any step requiring confirmation
 * triggers one unified approval prompt before Step 1 runs.
 */
export async function executeTurnBatchWithApproval(params: {
  calls: TurnBatchCallInput[]
  navigated: boolean
  permissionConfig: AgentRuntimePermissionConfig
  resolveStashPreview?: (calls: TurnBatchCallInput[]) => Promise<ClientServerPendingApprovalStashCandidate[] | undefined>
  requestApproval: (approval: ClientServerPendingApproval) => Promise<AgentApprovalDecision>
  executeCall: (call: TurnBatchCallInput, index: number, options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse[]> {
  const { calls, navigated, permissionConfig, resolveStashPreview, requestApproval, executeCall } = params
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

  // Always gate Agent write/destructive operations through the inline approval card (`requestApproval`),
  // then mark steps pre-approved (`runWithAgentBatchPreapproval`) so underlying WebMCP handlers never pop up blocking modals.
  const needsBatchGate = batch.requiresApproval

  let batchApproved = !batch.requiresApproval
  let selectedIds: string[] | undefined
  if (needsBatchGate) {
    const primaryAsk = batch.items.find((item) => item.decision === 'ask') ?? batch.items[0]
    const stashCandidates = resolveStashPreview ? await resolveStashPreview(calls) : undefined
    const decision = await requestApproval({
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
      createdAt: Date.now(),
    })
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

  const { adjustedCalls, skippedDropIndices } = applyStashSelectionToCalls(calls, selectedIds)

  const runSteps = async () => {
    const results: ToolExecutionResponse[] = []
    for (let i = 0; i < adjustedCalls.length; i += 1) {
      const stepCall = adjustedCalls[i]
      if (skippedDropIndices.has(i)) {
        results.push({ ok: true, result: JSON.stringify({ ok: true, status: 'skipped_by_user', id: stepCall.parsedArgs.id }) })
        continue
      }
      if (stepCall.toolName === 'yggit_cleanup_stale_stashes' && selectedIds && selectedIds.length === 0) {
        results.push({ ok: true, result: JSON.stringify({ ok: true, status: 'cancelled', droppedCount: 0, droppedIds: [] }) })
        continue
      }
      results.push(await executeCall(stepCall, i, execOptions))
    }
    return results
  }

  return needsBatchGate && batchApproved ? runWithAgentBatchPreapproval(runSteps) : runSteps()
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
