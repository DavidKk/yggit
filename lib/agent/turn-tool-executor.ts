import type { ClientServerPendingApproval } from './local-server-sync'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig, assessTransactionBatch, runWithAgentBatchPreapproval } from './permissions'
import type { ToolExecutionResponse } from './tools'

const WEBMCP_SELF_CONFIRMED_WRITE_TOOLS = new Set([
  'yggit_save_stash',
  'yggit_apply_stash',
  'yggit_pop_stash',
  'yggit_drop_stash',
  'yggit_edit_stash_message',
  'yggit_create_tag',
  'yggit_delete_tag',
  'yggit_create_worktree',
  'yggit_remove_worktree',
  'yggit_prune_worktrees',
  'yggit_pull_branch',
  'yggit_push_branch',
  'yggit_merge_branch',
  'yggit_rebase_branch',
  'yggit_rebase_continue',
  'yggit_rebase_abort',
  'yggit_cherry_pick',
  'yggit_cherry_pick_continue',
  'yggit_cherry_pick_abort',
  'yggit_revert_commit',
  'yggit_reset_branch',
  'yggit_rename_branch',
  'yggit_delete_branch',
  'yggit_checkout_git_branch',
  'yggit_create_git_branch',
  'yggit_stage_git_files',
  'yggit_unstage_git_files',
  'yggit_commit_git_changes',
])

export interface TurnBatchCallInput {
  toolName: string
  parsedArgs: Record<string, unknown>
}

export type TurnToolExecOptions = {
  permissionMode: AgentPermissionMode
  permissionConfig: AgentRuntimePermissionConfig
  approved: boolean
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
  requestApproval: (approval: ClientServerPendingApproval) => Promise<boolean>
  executeCall: (call: TurnBatchCallInput, index: number, options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse[]> {
  const { calls, navigated, permissionConfig, requestApproval, executeCall } = params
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

  const singleSelfConfirmedWebMcp = calls.length === 1 && WEBMCP_SELF_CONFIRMED_WRITE_TOOLS.has(calls[0].toolName)
  const needsBatchGate = batch.requiresApproval && !singleSelfConfirmedWebMcp

  let batchApproved = !batch.requiresApproval
  if (needsBatchGate) {
    const primaryAsk = batch.items.find((item) => item.decision === 'ask') ?? batch.items[0]
    batchApproved = await requestApproval({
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
      createdAt: Date.now(),
    })
    if (!batchApproved) {
      return calls.map(() => ({ ok: false, result: 'User declined permission for this transaction batch.' }))
    }
  }

  const execOptions: TurnToolExecOptions = {
    permissionMode: permissionConfig.mode,
    permissionConfig,
    approved: batchApproved,
  }

  const runSteps = async () => {
    const results: ToolExecutionResponse[] = []
    for (let i = 0; i < calls.length; i += 1) {
      results.push(await executeCall(calls[i], i, execOptions))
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
  requestApproval: (approval: ClientServerPendingApproval) => Promise<boolean>
  executeTool: (options: TurnToolExecOptions) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse> {
  const results = await executeTurnBatchWithApproval({
    calls: [{ toolName: params.toolName, parsedArgs: params.parsedArgs }],
    navigated: params.navigated,
    permissionConfig: params.permissionConfig,
    requestApproval: params.requestApproval,
    executeCall: (_call, _idx, options) => params.executeTool(options),
  })
  return results[0] ?? { ok: false, result: 'No tool result returned.' }
}
