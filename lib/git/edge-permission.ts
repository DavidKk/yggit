import { getDirectoryHandle, isFileSystemAccessSupported, requestHandlePermission, saveDirectoryHandle, verifyHandlePermission } from '@/lib/git/indexeddb-handles'

export const EDGE_HANDLE_UPDATED_EVENT = 'yggit:edge_handle_updated'

const PROTECTED_GIT_SINGLE_FILES = new Set(['hooks', 'modules', 'commondir', 'worktrees', 'info'])

/**
 * Identify `.git/*` metadata paths that Chromium's File System Access API
 * permanently blocks from browser writes (`config*`, `hooks`, `modules`, `info`, `objects/info`, `commondir`, `worktrees`).
 */
export function isBrowserProtectedGitPath(filepath: string): boolean {
  const parts = filepath.replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean)
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== '.git') continue
    const next = parts[i + 1]
    if (!next) continue
    if (next === 'config' || next.startsWith('config.')) return true
    if (PROTECTED_GIT_SINGLE_FILES.has(next)) return true
    if (next === 'objects' && parts[i + 2] === 'info') return true
  }
  return false
}

/**
 * Check whether an error came from Chromium blocking a protected `.git` metadata
 * write (such as `.git/config`), which cannot be unlocked by re-authorizing the folder.
 */
export function isBrowserGitPolicyBlockedError(error: unknown): boolean {
  if (!error) return false
  const text = (error instanceof Error ? error.message : String(error)).toLowerCase()
  if (text.includes('git_policy_blocked')) return true
  return text.includes('break through the security policy') && (text.includes('.git/config') || text.includes('.git/hooks'))
}

const PERMISSION_ERROR_PATTERNS = [
  'resource_unresolved',
  'permission_required',
  'notallowederror',
  'securityerror',
  'break through the security policy',
  'write permission needed',
  'read permission needed',
  'not allowed by the user agent',
  'eacces',
  'eperm',
]

/**
 * Determine whether an Edge Git error resulted from missing, expired, or
 * recoverable File System Access permissions (excluding immutable `.git/config` policy blocks).
 */
export function isEdgePermissionError(error: unknown): boolean {
  if (!error || isBrowserGitPolicyBlockedError(error)) return false
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return true
  }
  const errObj = error as { name?: unknown; code?: unknown; message?: unknown }
  if (errObj.name === 'NotAllowedError' || errObj.name === 'SecurityError') return true
  if (errObj.code === 'EACCES' || errObj.code === 'EPERM') return true
  const text = (error instanceof Error ? error.message : String(error)).toLowerCase()
  return PERMISSION_ERROR_PATTERNS.some((pattern) => text.includes(pattern))
}

/**
 * Ensure `readwrite` permission is granted for an already-selected Edge
 * directory handle before mutating refs, index, or worktree files.
 */
export async function ensureEdgeWritePermission(handle: FileSystemDirectoryHandle): Promise<void> {
  if (await verifyHandlePermission(handle, 'readwrite')) return
  const granted = await requestHandlePermission(handle, 'readwrite')
  if (!granted) {
    const err = new Error(`PERMISSION_REQUIRED: Write permission needed for directory "${handle.name}".`) as Error & { code?: string }
    err.code = 'EACCES'
    throw err
  }
}

async function pickDirectoryForReauth(existingHandle: FileSystemDirectoryHandle | null, mode: 'read' | 'readwrite'): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemAccessSupported() || !window.showDirectoryPicker) {
    return null
  }
  try {
    return await window.showDirectoryPicker(existingHandle ? { mode, startIn: existingHandle } : { mode })
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return null
    }
    if (existingHandle) {
      try {
        return await window.showDirectoryPicker({ mode })
      } catch {
        return null
      }
    }
    return null
  }
}

function notifyHandleUpdated(repoId: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(EDGE_HANDLE_UPDATED_EVENT, { detail: { repoId } }))
}

/**
 * Re-request browser File System Access permission for a repository handle.
 * Must be invoked directly from a user interaction so Chrome preserves user activation.
 * Falls back to `showDirectoryPicker` and persists the refreshed handle when Chrome rejects `requestPermission`.
 */
export async function reauthorizeEdgeDirectoryHandle(
  repoId: string,
  mode: 'read' | 'readwrite' = 'readwrite',
  options?: { forcePicker?: boolean; allowWorktreeFile?: boolean; parentRepoId?: string; worktreeEntryName?: string }
): Promise<boolean> {
  const existingHandle = await getDirectoryHandle(repoId)
  if (existingHandle && !options?.forcePicker) {
    const alreadyGranted = await verifyHandlePermission(existingHandle, mode)
    if (!alreadyGranted && (await requestHandlePermission(existingHandle, mode))) {
      notifyHandleUpdated(repoId)
      return true
    }
  }

  const picked = await pickDirectoryForReauth(existingHandle, mode)
  if (!picked) return false

  if (!(await verifyHandlePermission(picked, mode)) && !(await requestHandlePermission(picked, mode))) {
    return false
  }

  let targetHandle: FileSystemDirectoryHandle = picked
  const sameEntry = existingHandle && typeof picked.isSameEntry === 'function' ? await picked.isSameEntry(existingHandle).catch(() => false) : false
  if (!sameEntry) {
    let validGitRoot = false
    try {
      await picked.getDirectoryHandle('.git')
      validGitRoot = true
    } catch {
      if (options?.allowWorktreeFile) {
        try {
          await picked.getFileHandle('.git')
          validGitRoot = true
        } catch {
          validGitRoot = false
        }
      }
    }
    if (!validGitRoot && options?.allowWorktreeFile) {
      // User may have selected the workspace parent folder (e.g. `sl-backend`) to authorize a linked worktree.
      const { discoverEdgeGitWorkspace } = await import('@/lib/git/driver/edge-discover')
      const workspace = await discoverEdgeGitWorkspace(picked)
      const targetEntryLower = options.worktreeEntryName?.toLowerCase()
      const foundWt = workspace.repos
        .flatMap((repo) => repo.worktrees || [])
        .find((wt) => (targetEntryLower ? wt.entryName.toLowerCase() === targetEntryLower || wt.name.toLowerCase() === targetEntryLower : false))
      if (foundWt) {
        targetHandle = foundWt.handle
        validGitRoot = true
      }
    }
    if (!validGitRoot) return false
  }

  const worktreeMeta =
    options?.allowWorktreeFile && options.parentRepoId && options.worktreeEntryName
      ? { isLinkedWorktree: true as const, parentRepoId: options.parentRepoId, worktreeEntryName: options.worktreeEntryName }
      : undefined
  await saveDirectoryHandle(repoId, targetHandle, targetHandle.name, undefined, worktreeMeta)
  notifyHandleUpdated(repoId)
  return true
}
