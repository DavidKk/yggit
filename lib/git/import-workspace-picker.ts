import { getYggitDesktopBridge } from '@/lib/desktop-bridge'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { discoverEdgeGitWorkspace } from '@/lib/git/driver/edge-discover'
import { findDirectoryHandleId, isFileSystemAccessSupported, saveDirectoryHandle } from '@/lib/git/indexeddb-handles'
import type { GitProjectView } from '@/lib/git/types'

export type ImportWorkspaceResult =
  | { status: 'cancelled' }
  | { status: 'empty' }
  | { status: 'orphaned_worktree'; name: string; mainRepoName: string }
  | { status: 'error'; message: string }
  | { status: 'imported'; count: number; mergedWorktrees: number; projects: GitProjectView[] }

/**
 * Open the native/browser directory picker and import discovered Git repositories
 * (collapsing linked worktrees under their main repo in both Edge and Local modes).
 */
export async function importGitWorkspaceFromPicker(prompt: string): Promise<ImportWorkspaceResult> {
  if (getDriverMode() === 'edge' && isFileSystemAccessSupported() && window.showDirectoryPicker) {
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
      if (!handle) return { status: 'cancelled' }

      const { repos, orphanedWorktrees } = await discoverEdgeGitWorkspace(handle)
      if (repos.length === 0) {
        if (orphanedWorktrees.length > 0) {
          return { status: 'orphaned_worktree', name: orphanedWorktrees[0].name, mainRepoName: orphanedWorktrees[0].mainRepoName }
        }
        return { status: 'empty' }
      }

      const driver = getGitDriver('edge')
      const importedProjects: GitProjectView[] = []
      let mergedWorktrees = 0

      for (const repo of repos) {
        try {
          const project = await driver.addProject({
            pathOrUrl: repo.relativePath,
            handle: repo.handle,
            name: repo.name,
          })
          for (const wt of repo.worktrees || []) {
            const existingWtId = await findDirectoryHandleId(wt.handle).catch(() => undefined)
            const wtId = existingWtId || `edge_wt_${crypto.randomUUID()}`
            await saveDirectoryHandle(wtId, wt.handle, wt.name, project.group, {
              isLinkedWorktree: true,
              parentRepoId: project.id,
              worktreeEntryName: wt.entryName,
            }).catch(() => {})
            mergedWorktrees++
          }
          importedProjects.push(project)
        } catch {
          // Skip individual invalid or duplicate repo entries.
        }
      }

      if (importedProjects.length === 0) return { status: 'empty' }
      return { status: 'imported', count: importedProjects.length, mergedWorktrees, projects: importedProjects }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return { status: 'cancelled' }
      return { status: 'error', message: err instanceof Error ? err.message : String(err) }
    }
  }

  // Local mode: prefer desktop bridge dialog, fall back to `/api/pick`.
  try {
    const bridge = getYggitDesktopBridge()
    let paths: string[] = []
    if (bridge?.pickDirectory) {
      const picked = await bridge.pickDirectory({ prompt, multiple: true })
      paths = Array.isArray(picked) ? picked.filter(Boolean) : picked ? [picked] : []
    } else {
      const pickRes = await fetch('/api/pick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, multiple: true }),
      })
      const pickData = (await pickRes.json().catch(() => ({}))) as { paths?: string[]; path?: string; error?: string }
      if (!pickRes.ok) {
        return { status: 'error', message: pickData.error || 'Failed to open directory picker' }
      }
      paths = Array.isArray(pickData.paths) ? pickData.paths.filter(Boolean) : pickData.path ? [pickData.path] : []
    }
    if (paths.length === 0) return { status: 'cancelled' }

    const res = await fetch('/api/git/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, discover: true }),
    })
    const data = (await res.json().catch(() => ({}))) as { projects?: GitProjectView[]; added?: number; error?: string }
    if (!res.ok) {
      return { status: 'error', message: data.error || 'Failed to import repositories' }
    }
    const count = typeof data.added === 'number' ? data.added : (data.projects?.length ?? 0)
    if (count === 0) return { status: 'empty' }
    return { status: 'imported', count, mergedWorktrees: 0, projects: data.projects || [] }
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : String(err) }
  }
}
