import { openEdgeHandleReauthModal } from '@/lib/git/edge-permission-ui'
import { findLinkedWorktreeHandle, verifyHandlePermission } from '@/lib/git/indexeddb-handles'
import type { GitSelection, GitWorktreeEntry } from '@/lib/git/types'

export interface SwitchEdgeWorktreeParams {
  mainRepoId: string
  worktreePath: string
  worktrees: GitWorktreeEntry[]
  onSelect: (selection: GitSelection) => void
  onAuthorizedInfo: (name: string, branch: string) => void
  permissionReason: (name: string) => string
}

/**
 * Permission-checked worktree switch for Edge mode.
 * Verifies the linked worktree's stored directory handle first; if missing or expired,
 * opens `EdgeHandleReauthModal` (accepting either the worktree folder or workspace root)
 * before switching focus to the worktree's branch/HEAD.
 */
export async function switchEdgeWorktreeWithAuth(params: SwitchEdgeWorktreeParams): Promise<void> {
  const { mainRepoId, worktreePath, worktrees, onSelect, onAuthorizedInfo, permissionReason } = params
  const entry = worktrees.find((wt) => wt.path === worktreePath)
  const wtName = worktreePath.replace(/\\/g, '/').split('/').filter(Boolean).pop() || worktreePath
  const targetSelection: GitSelection = entry?.branch ? { kind: 'local', name: entry.branch } : { kind: 'worktree', path: worktreePath }

  const stored = await findLinkedWorktreeHandle(mainRepoId, worktreePath).catch(() => null)
  if (stored && (await verifyHandlePermission(stored.handle, 'read').catch(() => false))) {
    onSelect(targetSelection)
    onAuthorizedInfo(wtName, entry?.branch || entry?.head?.slice(0, 7) || '')
    return
  }

  openEdgeHandleReauthModal({
    repoId: stored?.id || `edge_wt_${crypto.randomUUID()}`,
    repoName: wtName,
    mode: 'readwrite',
    allowWorktreeFile: true,
    parentRepoId: mainRepoId,
    worktreeEntryName: stored?.worktreeEntryName || wtName,
    reason: permissionReason(wtName),
    onRetry: () => {
      onSelect(targetSelection)
      onAuthorizedInfo(wtName, entry?.branch || entry?.head?.slice(0, 7) || '')
    },
  })
}

export interface DispatchWorktreeSwitchParams {
  driverMode: 'edge' | 'local'
  mainRepoId: string
  worktreePath: string
  worktrees: GitWorktreeEntry[]
  loadLocal: (worktreePath: string) => void
  onSelectEdge: (selection: GitSelection) => void
  notifyInfo: (msg: string) => void
  t: (key: string, params?: Record<string, string | number>) => string
}

/** Route sidebar worktree switches to permission-checked Edge focus or native Local worktree reload. */
export function dispatchWorktreeSwitch(params: DispatchWorktreeSwitchParams): void {
  if (params.driverMode !== 'edge') {
    params.loadLocal(params.worktreePath)
    return
  }
  void switchEdgeWorktreeWithAuth({
    mainRepoId: params.mainRepoId,
    worktreePath: params.worktreePath,
    worktrees: params.worktrees,
    onSelect: params.onSelectEdge,
    onAuthorizedInfo: (name, branch) => params.notifyInfo(params.t('git.errors.worktreeSwitched', { name, branch }) || `Focused worktree "${name}"${branch ? ` (${branch})` : ''}`),
    permissionReason: (name) => params.t('git.errors.worktreePermissionRequired', { name }) || `Worktree "${name}" needs local directory authorization before switching.`,
  })
}
