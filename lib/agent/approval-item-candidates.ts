import type { ClientServerPendingApprovalGenericCandidate } from './local-server-sync'

const FILE_STAGE_TOOLS = new Set(['stage_files', 'unstage_files', 'yggit_stage_git_files', 'yggit_unstage_git_files'])

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
}

function readTagId(args: Record<string, unknown>): string {
  const name = typeof args.name === 'string' ? args.name.trim() : ''
  const remote = typeof args.remote === 'string' ? args.remote.trim() : ''
  if (!name) return ''
  return remote ? `${remote}:${name}` : name
}

function extractFilePaths(args: Record<string, unknown>): string[] {
  const fromPaths = readStringArray(args.paths)
  if (fromPaths.length > 0) return fromPaths
  const fromFiles = readStringArray(args.files)
  if (fromFiles.length > 0) return fromFiles
  const singlePath = typeof args.path === 'string' ? args.path.trim() : ''
  return singlePath ? [singlePath] : []
}

function basenameOfPath(value: string): string {
  const cleaned = value.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || value
}

/**
 * Extracts unified selectable candidates for multi-item approval tools
 * (`file` stage/unstage, `worktree` remove/prune, `tag` delete) across both
 * foreground and background detached Agent runners.
 */
export function extractGenericApprovalCandidates(calls: ReadonlyArray<{ toolName: string; parsedArgs: Record<string, unknown> }>): ClientServerPendingApprovalGenericCandidate[] {
  const seen = new Set<string>()
  const out: ClientServerPendingApprovalGenericCandidate[] = []

  const push = (candidate: ClientServerPendingApprovalGenericCandidate) => {
    const key = `${candidate.kind}:${candidate.id}`
    if (!candidate.id || seen.has(key)) return
    seen.add(key)
    out.push(candidate)
  }

  for (const call of calls) {
    const args = call.parsedArgs || {}

    if (FILE_STAGE_TOOLS.has(call.toolName)) {
      const isStage = call.toolName === 'stage_files' || call.toolName === 'yggit_stage_git_files'
      for (const filePath of extractFilePaths(args)) {
        const base = basenameOfPath(filePath)
        push({
          id: filePath,
          kind: 'file',
          label: base,
          subtitle: base !== filePath ? filePath : undefined,
          badge: isStage ? 'stage' : 'unstage',
          scope: 'local',
        })
      }
      continue
    }

    if (call.toolName === 'yggit_prune_worktrees') {
      for (const id of readStringArray(args.ids)) {
        const base = basenameOfPath(id)
        push({
          id,
          kind: 'worktree',
          label: base,
          subtitle: base !== id ? id : undefined,
          scope: 'local',
        })
      }
      continue
    }

    if (call.toolName === 'yggit_remove_worktree') {
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      if (id) {
        const base = basenameOfPath(id)
        push({
          id,
          kind: 'worktree',
          label: base,
          subtitle: base !== id ? id : undefined,
          scope: 'local',
        })
      }
      continue
    }

    if (call.toolName === 'yggit_delete_tag') {
      const name = typeof args.name === 'string' ? args.name.trim() : ''
      const remote = typeof args.remote === 'string' ? args.remote.trim() : ''
      const tagId = readTagId(args)
      if (name && tagId) {
        push({
          id: tagId,
          kind: 'tag',
          label: name,
          subtitle: remote || undefined,
          scope: remote ? 'remote' : 'local',
        })
      }
    }
  }

  return out
}

/**
 * Applies `selectedIds` filtering for unified file, worktree, and tag approval tools.
 * Returns `{ skip: true }` when every item in the call was unchecked by the user.
 */
export function filterGenericItemCallArgs(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  selectedSet: ReadonlySet<string>
): { skip: boolean; parsedArgs: Record<string, unknown> } {
  if (FILE_STAGE_TOOLS.has(toolName)) {
    const field = Array.isArray(parsedArgs.paths) ? 'paths' : Array.isArray(parsedArgs.files) ? 'files' : null
    if (field) {
      const kept = readStringArray(parsedArgs[field]).filter((p) => selectedSet.has(p))
      if (kept.length === 0) return { skip: true, parsedArgs }
      return { skip: false, parsedArgs: { ...parsedArgs, [field]: kept } }
    }
    if (typeof parsedArgs.path === 'string' && parsedArgs.path.trim() && !selectedSet.has(parsedArgs.path.trim())) {
      return { skip: true, parsedArgs }
    }
    return { skip: false, parsedArgs }
  }

  if (toolName === 'yggit_prune_worktrees' && Array.isArray(parsedArgs.ids)) {
    const kept = readStringArray(parsedArgs.ids).filter((id) => selectedSet.has(id))
    if (kept.length === 0) return { skip: true, parsedArgs }
    return { skip: false, parsedArgs: { ...parsedArgs, ids: kept } }
  }

  if (toolName === 'yggit_remove_worktree' && typeof parsedArgs.id === 'string' && parsedArgs.id.trim()) {
    return { skip: !selectedSet.has(parsedArgs.id.trim()), parsedArgs }
  }

  if (toolName === 'yggit_delete_tag') {
    const tagId = readTagId(parsedArgs)
    if (tagId && !selectedSet.has(tagId)) return { skip: true, parsedArgs }
  }

  return { skip: false, parsedArgs }
}
