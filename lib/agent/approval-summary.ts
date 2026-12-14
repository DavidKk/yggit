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

/**
 * Produces human-readable operation summaries and refined risk classification
 * for tools that would otherwise fall back to generic `Execute <toolName>`.
 */
export function summarizeStructuredToolCall(toolName: string, args: Record<string, unknown>): SummarizedAgentToolCall | null {
  const argPreview = formatCompactArgs(args)
  const commandPreview = argPreview ? `${toolName}(${argPreview})` : `${toolName}()`

  if (toolName === 'yggit_manage_workdesk_card') {
    const action = readStr(args, 'action') || 'manage'
    const cardId = readStr(args, 'cardId')
    const itemId = readStr(args, 'itemId')
    const laneId = readStr(args, 'laneId')
    const target = itemId || cardId || 'current'

    if (action === 'open_evidence_repo') {
      return {
        risk: 'readonly',
        scope: 'local',
        category: 'read_status_log',
        commandPreview,
        summary: `Open related repository from Workdesk (${target})`,
      }
    }
    if (action === 'dismiss') {
      return {
        risk: 'write',
        scope: 'local',
        category: 'branch_create_rename',
        commandPreview,
        summary: `Dismiss Workdesk card "${target}"`,
      }
    }
    if (action === 'undo_dismiss') {
      return {
        risk: 'write',
        scope: 'local',
        category: 'branch_create_rename',
        commandPreview,
        summary: `Restore Workdesk card "${target}"`,
      }
    }
    if (action === 'move_lane') {
      return {
        risk: 'write',
        scope: 'local',
        category: 'branch_create_rename',
        commandPreview,
        summary: `Move Workdesk card "${target}" to lane "${laneId || 'default'}"`,
      }
    }
  }

  if (toolName === 'yggit_manage_workdesk_custom_task') {
    const action = readStr(args, 'action') || 'manage'
    const label = readStr(args, 'title') || readStr(args, 'taskId') || readStr(args, 'presetId') || 'watch rule'
    return {
      risk: action === 'run' || action === 'list' ? 'readonly' : 'write',
      scope: 'local',
      category: action === 'run' || action === 'list' ? 'read_status_log' : 'branch_create_rename',
      commandPreview,
      summary: `Workdesk watch (${action}): ${label}`,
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
      summary: project ? `Move project "${project}" to group "${folder}"` : `Create project group "${folder}"`,
    }
  }

  if (toolName === 'create_skill' || toolName === 'update_skill' || toolName === 'delete_skill') {
    const title = readStr(args, 'title') || readStr(args, 'name') || readStr(args, 'id') || 'skill'
    return {
      risk: toolName === 'delete_skill' ? 'destructive' : 'write',
      scope: 'local',
      category: toolName === 'delete_skill' ? 'branch_delete' : 'branch_create_rename',
      commandPreview,
      summary: `${toolName.replace('_skill', '')} Skill "${title}"`,
    }
  }

  if (toolName === 'checkout_branch' || toolName === 'create_branch' || toolName === 'delete_branch' || toolName === 'merge_branch') {
    const branch = readStr(args, 'branch') || readStr(args, 'name') || readStr(args, 'source') || 'branch'
    const isDelete = toolName === 'delete_branch'
    return {
      risk: isDelete ? 'destructive' : 'write',
      scope: 'local',
      category: isDelete ? 'branch_delete' : toolName === 'merge_branch' ? 'branch_merge_rebase' : toolName === 'checkout_branch' ? 'branch_checkout' : 'branch_create_rename',
      commandPreview,
      summary: `${toolName.replace('_branch', '')} branch "${branch}"`,
    }
  }

  if (toolName === 'commit_changes') {
    const msg = readStr(args, 'message').split('\n')[0]?.slice(0, 60)
    return {
      risk: 'write',
      scope: 'local',
      category: 'commit_changes',
      commandPreview,
      summary: msg ? `Commit changes: "${msg}"` : 'Commit staged changes',
    }
  }

  if (toolName === 'stage_files' || toolName === 'unstage_files') {
    const paths = Array.isArray(args.paths) ? args.paths.length : readStr(args, 'path') ? 1 : 0
    return {
      risk: 'write',
      scope: 'local',
      category: 'stage_unstage',
      commandPreview,
      summary: `${toolName === 'stage_files' ? 'Stage' : 'Unstage'} ${paths > 0 ? `${paths} file(s)` : 'selected files'}`,
    }
  }

  if (toolName === 'yggit_list_merge_requests') {
    const scope = readStr(args, 'scope') || 'open'
    return {
      risk: 'readonly',
      scope: 'local',
      category: 'read_status_log',
      commandPreview,
      summary: `List ${scope} merge/pull requests`,
    }
  }

  if (toolName === 'yggit_approve_merge_request') {
    const itemCount = Array.isArray(args.items) ? args.items.length : Array.isArray(args.numbers) ? args.numbers.length : 1
    const unapprove = args.unapprove === true
    const verb = unapprove ? 'Revoke approval on' : 'Approve'
    const singleNumber = typeof args.number === 'number' || typeof args.number === 'string' ? String(args.number).trim() : ''
    const detail = itemCount > 1 ? `${itemCount} MR/PR items` : singleNumber ? `#${singleNumber.replace(/^[#!]/, '')}` : 'current branch MR/PR'
    return {
      risk: 'write',
      scope: 'remote',
      category: 'remote_push',
      commandPreview,
      summary: `${verb} ${detail}`,
    }
  }

  if (toolName === 'yggit_read_mr_comments') {
    const number = typeof args.number === 'number' || typeof args.number === 'string' ? String(args.number).trim() : ''
    const filePath = readStr(args, 'filePath')
    const targetLabel = number ? `#${number.replace(/^[#!]/, '')}` : 'current branch MR/PR'
    return {
      risk: 'readonly',
      scope: 'local',
      category: 'read_status_log',
      commandPreview,
      summary: filePath ? `Read MR/PR comments for ${targetLabel} (${filePath})` : `Read MR/PR comments for ${targetLabel}`,
    }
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
    return {
      risk: 'write',
      scope: 'remote',
      category: 'remote_push',
      commandPreview,
      summary: `Post MR/PR comment on ${targetLabel} (${detail})`,
    }
  }

  return null
}
