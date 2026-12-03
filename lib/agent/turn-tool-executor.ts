import type { ClientServerPendingApproval } from './local-server-sync'
import { type AgentPermissionMode, assessAgentToolCall, shouldRequireAgentApproval } from './permissions'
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

/** Execute a single client-turn tool call while enforcing global Agent permission gates. */
export async function executeTurnToolWithApproval(params: {
  toolName: string
  parsedArgs: Record<string, unknown>
  navigated: boolean
  permissionMode: AgentPermissionMode
  requestApproval: (approval: ClientServerPendingApproval) => Promise<boolean>
  executeTool: (options: { permissionMode: AgentPermissionMode; approved: boolean }) => Promise<ToolExecutionResponse>
}): Promise<ToolExecutionResponse> {
  const { toolName, parsedArgs, navigated, permissionMode, requestApproval, executeTool } = params
  const assessment = assessAgentToolCall(toolName, parsedArgs)

  if (assessment.risk === 'blocked') {
    return { ok: false, result: assessment.summary }
  }
  if (navigated) {
    return { ok: false, result: 'The active page changed. Start a new request on the destination page.' }
  }

  const needsTurnGate = !WEBMCP_SELF_CONFIRMED_WRITE_TOOLS.has(toolName) && shouldRequireAgentApproval(permissionMode, assessment.risk)
  if (!needsTurnGate) {
    return executeTool({ permissionMode, approved: false })
  }

  const approved = await requestApproval({
    id: `client_approval_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tool: toolName,
    args: parsedArgs,
    commandPreview: assessment.commandPreview,
    risk: assessment.risk,
    summary: assessment.summary,
    createdAt: Date.now(),
  })
  if (!approved) {
    return { ok: false, result: 'User declined permission for this operation.' }
  }

  return executeTool({ permissionMode, approved: true })
}
