import { getWorkdeskBatchTaskCapability } from '@/lib/workdesk/task-registry'

import { APPROVAL_COPY, resolveApprovalCopyLocale } from './approval-summary-copy'
import type { AgentOperationRisk, AgentOperationScope, AgentPermissionCategory } from './permissions'

export interface SummarizedAgentToolCall {
  risk: AgentOperationRisk
  scope: AgentOperationScope
  category: AgentPermissionCategory
  commandPreview: string
  summary: string
}

function readStr(args: Record<string, unknown>, key: string): string {
  const val = args[key]
  return typeof val === 'string' ? val.trim() : ''
}

function readStrArray(args: Record<string, unknown>, key: string): string[] {
  const val = args[key]
  return Array.isArray(val) ? val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()) : []
}

function formatCompactArgs(args: Record<string, unknown>): string {
  const parts: string[] = []
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === null || v === '') continue
    const serialized = typeof v === 'string' ? v : Array.isArray(v) ? `[${v.length}]` : typeof v === 'object' ? '{...}' : String(v)
    parts.push(`${k}=${serialized.slice(0, 48)}`)
    if (parts.length >= 4) break
  }
  return parts.join(', ')
}

function copyForArgs(args: Record<string, unknown>) {
  return APPROVAL_COPY[resolveApprovalCopyLocale(readStr(args, 'locale'))]
}

export function formatReadonlyApprovalSummary(locale?: string): string {
  return APPROVAL_COPY[resolveApprovalCopyLocale(locale)].readonlyInspect
}

export function formatGenericApprovalSummary(category: AgentPermissionCategory, args: Record<string, unknown> = {}): string {
  const c = copyForArgs(args)
  switch (category) {
    case 'read_status_log':
    case 'stash_read':
    case 'tag_read':
    case 'worktree_read':
    case 'submodule_read':
      return c.readonlyInspect
    case 'stage_unstage':
      return c.stageFiles(true, 0)
    case 'commit_changes':
      return c.commitChanges('')
    case 'stash_save':
    case 'stash_apply_pop':
    case 'stash_drop':
      return c.dropStashes('')
    case 'branch_create_rename':
      return c.genericAction
    case 'branch_checkout':
      return c.branchAction('checkout', readStr(args, 'branch') || c.defaultBranch)
    case 'branch_merge_rebase':
      return c.branchAction('merge', readStr(args, 'branch') || readStr(args, 'targetBranch') || c.defaultBranch)
    case 'branch_delete':
      return c.branchAction('delete', readStr(args, 'branch') || c.defaultBranch)
    case 'tag_create':
      return c.createTag(readStr(args, 'name') || 'tag')
    case 'tag_delete':
      return c.deleteTag(readStr(args, 'remote'), readStr(args, 'name') || 'tag')
    case 'worktree_create':
      return c.worktreeAction('create', readStr(args, 'path') || 'worktree')
    case 'worktree_remove':
      return c.worktreeAction('remove', readStr(args, 'path') || 'worktree')
    case 'remote_fetch_pull':
      return c.pullBranch(readStr(args, 'branch') || c.defaultBranch)
    case 'remote_push':
    case 'remote_force_delete':
      return c.pushBranch(category === 'remote_force_delete', readStr(args, 'branch') || c.defaultBranch)
    default:
      return c.genericAction
  }
}

/**
 * Produces localized, user-friendly operation summaries and refined risk classification
 * without exposing raw internal tool names or JSON payloads on approval cards.
 */
export function summarizeStructuredToolCall(toolName: string, args: Record<string, unknown>): SummarizedAgentToolCall | null {
  const argPreview = formatCompactArgs(args)
  const commandPreview = argPreview ? `${toolName}(${argPreview})` : `${toolName}()`
  const c = copyForArgs(args)

  if (toolName === 'yggit_scan_workdesk') {
    return {
      risk: 'readonly',
      scope: 'local',
      category: 'read_status_log',
      commandPreview,
      summary: c.scanWorkdesk,
    }
  }

  if (toolName === 'execute_workdesk_batch') {
    const taskId = readStr(args, 'taskId') || 'sync-default-branches'
    const isDryRun = args.dryRun === true
    const aliasRegistry = (globalThis as typeof globalThis & { __yggitWorkdeskRepoAliases?: Map<string, string> }).__yggitWorkdeskRepoAliases
    const repoIds = Array.isArray(args.repoIds) ? args.repoIds.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())) : []
    const repoNames = repoIds.map((id) => aliasRegistry?.get(id) || id.split('/').filter(Boolean).pop() || id)
    const repoScope = repoNames.length === 0 ? '' : repoNames.length <= 3 ? ` (${repoNames.join(', ')})` : ` (${c.reposCount(repoNames.length)})`
    const capability = getWorkdeskBatchTaskCapability(taskId)
    const taskLabel = capability ? c[capability.labelKey] : c.workdeskTask(taskId)
    return {
      risk: isDryRun ? 'readonly' : capability?.risk || 'write',
      scope: isDryRun ? 'local' : capability?.scope || 'remote',
      category: isDryRun ? 'read_status_log' : capability?.approvalCategory || 'remote_fetch_pull',
      commandPreview,
      summary: isDryRun ? c.batchPreflight(taskLabel, repoScope) : c.batchRun(taskLabel, repoScope),
    }
  }

  if (toolName === 'sync_branch') {
    const branch = readStr(args, 'branch') || c.defaultBranch
    const remote = readStr(args, 'remote')
    const repo = readStr(args, 'repo')
    const repoName = repo ? repo.split('/').filter(Boolean).pop() || repo : ''
    return {
      risk: 'write',
      scope: 'remote',
      category: 'remote_fetch_pull',
      commandPreview,
      summary: c.syncBranch(branch, remote, repoName),
    }
  }

  if (toolName === 'check_repo_operability') {
    const targetBranch = readStr(args, 'targetBranch')
    return {
      risk: 'readonly',
      scope: 'local',
      category: 'read_status_log',
      commandPreview,
      summary: c.checkOperability(targetBranch),
    }
  }

  if (toolName === 'run_subtask') {
    const count = Array.isArray(args.tasks) ? args.tasks.length : 1
    const isQueue = args.mode === 'queue'
    return {
      risk: 'readonly',
      scope: 'local',
      category: 'read_status_log',
      commandPreview,
      summary: c.runSubtasks(count, isQueue),
    }
  }

  if (toolName === 'yggit_manage_workdesk_card') {
    const action = readStr(args, 'action') || 'manage'
    const cardId = readStr(args, 'cardId')
    const itemId = readStr(args, 'itemId')
    const laneId = readStr(args, 'laneId')
    const target = itemId || cardId || 'current'

    if (action === 'open_evidence_repo') {
      return { risk: 'readonly', scope: 'local', category: 'read_status_log', commandPreview, summary: c.openRepoFromWorkdesk(target) }
    }
    if (action === 'dismiss') {
      return { risk: 'write', scope: 'local', category: 'branch_create_rename', commandPreview, summary: c.dismissWorkdeskCard(target) }
    }
    if (action === 'undo_dismiss') {
      return { risk: 'write', scope: 'local', category: 'branch_create_rename', commandPreview, summary: c.restoreWorkdeskCard(target) }
    }
    if (action === 'move_lane') {
      return { risk: 'write', scope: 'local', category: 'branch_create_rename', commandPreview, summary: c.moveWorkdeskCard(target, laneId || 'default') }
    }
  }

  if (toolName === 'yggit_mark_workdesk_project_state') {
    const taskId = readStr(args, 'taskId') || 'workdesk'
    const state = readStr(args, 'state') || 'ignored'
    const repoIds = readStrArray(args, 'repoIds')
    const scope = repoIds.length > 0 ? repoIds.slice(0, 3).join(', ') : c.workdeskTask(taskId)
    const stateLabel = state === 'active' ? 'Restore' : state === 'invalid' ? 'Mark Invalid' : 'Ignore'
    return {
      risk: 'write',
      scope: 'local',
      category: 'branch_create_rename',
      commandPreview,
      summary: `${stateLabel} (${c.workdeskTask(taskId)}): ${scope}`,
    }
  }

  if (toolName === 'yggit_manage_workdesk_custom_task') {
    const action = readStr(args, 'action') || 'manage'
    const label = readStr(args, 'title') || readStr(args, 'taskId') || readStr(args, 'presetId') || 'watch rule'
    if (action === 'open_settings') {
      return { risk: 'readonly', scope: 'local', category: 'read_status_log', commandPreview, summary: c.workdeskWatchOpenSettings }
    }
    if (action === 'run' || action === 'list') {
      return {
        risk: 'readonly',
        scope: 'local',
        category: 'read_status_log',
        commandPreview,
        summary: action === 'run' ? c.workdeskWatchRun(label) : c.workdeskWatchList,
      }
    }
    return {
      risk: 'write',
      scope: 'local',
      category: 'branch_create_rename',
      commandPreview,
      summary: c.workdeskWatchManage(action, label),
    }
  }

  if (toolName === 'yggit_create_project_folder' || toolName === 'yggit_move_project_to_group') {
    const folder = readStr(args, 'groupName') || readStr(args, 'name') || readStr(args, 'targetGroup') || 'group'
    const project = readStr(args, 'projectName') || readStr(args, 'projectId')
    return {
      risk: 'write',
      scope: 'local',
      category: 'branch_create_rename',
      commandPreview,
      summary: project ? c.moveProjectGroup(project, folder) : c.createProjectGroup(folder),
    }
  }

  if (toolName === 'create_skill' || toolName === 'update_skill' || toolName === 'delete_skill') {
    const title = readStr(args, 'title') || readStr(args, 'name') || readStr(args, 'id') || 'skill'
    const action = toolName === 'delete_skill' ? 'delete' : toolName === 'update_skill' ? 'update' : 'create'
    return {
      risk: toolName === 'delete_skill' ? 'destructive' : 'write',
      scope: 'local',
      category: toolName === 'delete_skill' ? 'branch_delete' : 'branch_create_rename',
      commandPreview,
      summary: c.skillAction(action, title),
    }
  }

  if (
    toolName === 'checkout_branch' ||
    toolName === 'yggit_checkout_git_branch' ||
    toolName === 'create_branch' ||
    toolName === 'yggit_create_git_branch' ||
    toolName === 'delete_branch' ||
    toolName === 'yggit_delete_branch' ||
    toolName === 'yggit_rename_branch' ||
    toolName === 'merge_branch' ||
    toolName === 'yggit_merge_branch' ||
    toolName === 'yggit_rebase_branch' ||
    toolName === 'yggit_cherry_pick' ||
    toolName === 'yggit_cherry_pick_commit' ||
    toolName === 'yggit_revert_commit' ||
    toolName === 'yggit_reset_branch'
  ) {
    const branch = readStr(args, 'newName') || readStr(args, 'branch') || readStr(args, 'name') || readStr(args, 'source') || readStr(args, 'target') || c.defaultBranch
    const isDelete = toolName === 'delete_branch' || toolName === 'yggit_delete_branch'
    const isReset = toolName === 'yggit_reset_branch'
    const isCheckout = toolName === 'checkout_branch' || toolName === 'yggit_checkout_git_branch'
    const isCreate = toolName === 'create_branch' || toolName === 'yggit_create_git_branch'
    const isRename = toolName === 'yggit_rename_branch'
    const isRebase = toolName === 'yggit_rebase_branch'
    const isCherryPick = toolName === 'yggit_cherry_pick' || toolName === 'yggit_cherry_pick_commit'
    const isRevert = toolName === 'yggit_revert_commit'
    const actionKey = isDelete
      ? 'delete'
      : isReset
        ? 'reset'
        : isCheckout
          ? 'checkout'
          : isCreate
            ? 'create'
            : isRename
              ? 'rename'
              : isRebase
                ? 'rebase'
                : isCherryPick
                  ? 'cherry_pick'
                  : isRevert
                    ? 'revert'
                    : 'merge'
    return {
      risk: isDelete || isReset ? 'destructive' : 'write',
      scope: 'local',
      category: isDelete
        ? 'branch_delete'
        : isReset
          ? 'workspace_reset_clean'
          : isCheckout
            ? 'branch_checkout'
            : isCreate || isRename
              ? 'branch_create_rename'
              : 'branch_merge_rebase',
      commandPreview,
      summary: c.branchAction(actionKey, branch),
    }
  }

  if (toolName === 'commit_changes' || toolName === 'yggit_commit_git_changes') {
    const msg = readStr(args, 'message').split('\n')[0]?.slice(0, 60)
    return {
      risk: 'write',
      scope: 'local',
      category: 'commit_changes',
      commandPreview,
      summary: c.commitChanges(msg),
    }
  }

  if (toolName === 'stage_files' || toolName === 'unstage_files' || toolName === 'yggit_stage_git_files' || toolName === 'yggit_unstage_git_files') {
    const isStage = toolName === 'stage_files' || toolName === 'yggit_stage_git_files'
    const paths = Array.isArray(args.files) ? args.files.length : Array.isArray(args.paths) ? args.paths.length : readStr(args, 'path') ? 1 : 0
    return {
      risk: 'write',
      scope: 'local',
      category: 'stage_unstage',
      commandPreview,
      summary: c.stageFiles(isStage, paths),
    }
  }

  if (toolName === 'yggit_pull_branch') {
    const branch = readStr(args, 'branch') || c.defaultBranch
    return { risk: 'write', scope: 'remote', category: 'remote_fetch_pull', commandPreview, summary: c.pullBranch(branch) }
  }

  if (toolName === 'execute_rollback_strategy' || toolName === 'yggit_execute_rollback_strategy') {
    const mode = readStr(args, 'mode') || readStr(args, 'strategy') || 'safe'
    return { risk: 'destructive', scope: 'local', category: 'workspace_reset_clean', commandPreview, summary: c.rollbackExec(mode) }
  }

  if (toolName === 'yggit_create_tag') {
    return { risk: 'write', scope: 'local', category: 'tag_create', commandPreview, summary: c.createTag(readStr(args, 'name') || 'tag') }
  }

  if (toolName === 'yggit_create_worktree' || toolName === 'yggit_remove_worktree' || toolName === 'yggit_prune_worktrees') {
    const action = toolName === 'yggit_prune_worktrees' ? 'prune' : toolName === 'yggit_remove_worktree' ? 'remove' : 'create'
    const target = readStr(args, 'path') || readStr(args, 'branch') || 'worktree'
    return {
      risk: action === 'create' ? 'write' : 'destructive',
      scope: 'local',
      category: action === 'create' ? 'worktree_create' : 'worktree_remove',
      commandPreview,
      summary: c.worktreeAction(action, target),
    }
  }

  if (toolName === 'yggit_list_merge_requests') {
    const scope = readStr(args, 'scope') || 'open'
    return { risk: 'readonly', scope: 'local', category: 'read_status_log', commandPreview, summary: c.listMrs(scope) }
  }

  if (toolName === 'yggit_inspect_remote_repo' || toolName === 'yggit_discover_tools') {
    return { risk: 'readonly', scope: 'local', category: 'read_status_log', commandPreview, summary: c.readonlyInspect }
  }

  if (toolName === 'yggit_approve_merge_request') {
    const itemCount = Array.isArray(args.items) ? args.items.length : Array.isArray(args.numbers) ? args.numbers.length : 1
    const unapprove = args.unapprove === true
    const singleNumber = typeof args.number === 'number' || typeof args.number === 'string' ? String(args.number).trim() : ''
    const detail = itemCount > 1 ? `${itemCount} MR/PR items` : singleNumber ? `#${singleNumber.replace(/^[#!]/, '')}` : 'current branch MR/PR'
    return { risk: 'write', scope: 'remote', category: 'remote_push', commandPreview, summary: c.approveMr(unapprove, detail) }
  }

  if (toolName === 'yggit_read_mr_comments') {
    const number = typeof args.number === 'number' || typeof args.number === 'string' ? String(args.number).trim() : ''
    const filePath = readStr(args, 'filePath')
    const targetLabel = number ? `#${number.replace(/^[#!]/, '')}` : 'current branch MR/PR'
    return { risk: 'readonly', scope: 'local', category: 'read_status_log', commandPreview, summary: c.readMrComments(targetLabel, filePath) }
  }

  if (toolName === 'yggit_post_mr_comment') {
    const number = typeof args.number === 'number' || typeof args.number === 'string' ? String(args.number).trim() : ''
    const targetLabel = number ? `#${number.replace(/^[#!]/, '')}` : 'current branch MR/PR'
    const filePath = readStr(args, 'filePath')
    const line = typeof args.line === 'number' ? args.line : Number(args.line)
    const replyTo = readStr(args, 'replyToThreadId')
    const detail = replyTo
      ? `reply to thread ${replyTo.slice(0, 12)}`
      : filePath && Number.isFinite(line) && line > 0
        ? `inline at ${filePath}:${Math.trunc(line)}`
        : 'general discussion'
    return { risk: 'write', scope: 'remote', category: 'remote_push', commandPreview, summary: c.postMrComment(targetLabel, detail) }
  }

  return null
}
