'use client'

import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import type { useT } from '@/components/i18n/LocaleProvider'
import { readApiErrorMessage } from '@/lib/api-error'
import { getYggitDesktopBridge } from '@/lib/desktop-bridge'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import type { AddRemoteProjectOptions } from '@/lib/git/driver/types'
import { normalizeRemote } from '@/lib/git/identity'
import { isFileSystemAccessSupported } from '@/lib/git/indexeddb-handles'
import { executeWithLocalRecovery, openWorkspaceProjectMenu, requestLocalPermissionResolution } from '@/lib/git/local-action-recovery'
import {
  applyOptimisticClearFolder,
  applyOptimisticCreateFolder,
  applyOptimisticDeleteFolder,
  applyOptimisticMoveProject,
  applyOptimisticRemoveProject,
  applyOptimisticRenameFolder,
  applyOptimisticSetProjectLabel,
} from '@/lib/git/optimistic-updates'
import { buildLocalDriverError, LocalActionRecoveryError } from '@/lib/git/recovery-types'
import { parseRepoSlug } from '@/lib/git/resolver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import type { GitCommit, GitLogView, GitProjectCatalog, GitProjectView, GitSelection } from '@/lib/git/types'
import { logError, logInfo } from '@/lib/logger'

function readCurrentUrlCommitTarget(): string | undefined {
  if (typeof window === 'undefined') return undefined
  const params = new URLSearchParams(window.location.search)
  const parts = stripLocalPrefix(window.location.pathname).split('/').filter(Boolean)
  const parsed = parts[0] === 'git' && parts.length > 1 ? parseRepoSlug(parts.slice(1), params.get('remote') || undefined) : null
  return (parsed?.resourceType === 'commit' ? parsed.resourceId : undefined) || params.get('commit') || params.get('hash') || undefined
}

export function useGitProjectActions({
  view,
  scope,
  t,
  notification,
  applyCatalog,
  projectsRef,
  foldersRef,
  refreshProjects,
  closeMenu,
  load,
  setPicking,
  setBusy,
  setProgressStage,
  setError,
  setView,
  setCommits,
  setHasMore,
  setSelection,
  setSelectedHash,
  setSelectedFile,
}: {
  view: GitLogView | null
  scope: string
  t: ReturnType<typeof useT>
  notification: { success: (msg: string) => void; error: (msg: string) => void }
  applyCatalog: (body: { projects?: GitProjectView[]; folders?: string[] }) => void
  projectsRef?: MutableRefObject<GitProjectView[]>
  foldersRef?: MutableRefObject<string[]>
  refreshProjects: () => Promise<void>
  closeMenu: () => void
  load: (repo: string, options?: { locate?: string; worktreeSwitch?: boolean }) => Promise<void>
  setPicking: Dispatch<SetStateAction<boolean>>
  setBusy: Dispatch<SetStateAction<boolean>>
  setProgressStage: Dispatch<SetStateAction<string>>
  setError: Dispatch<SetStateAction<string>>
  setView: Dispatch<SetStateAction<GitLogView | null>>
  setCommits: Dispatch<SetStateAction<GitCommit[]>>
  setHasMore: Dispatch<SetStateAction<boolean>>
  setSelection: (next: GitSelection) => void
  setSelectedHash: Dispatch<SetStateAction<string>>
  setSelectedFile: Dispatch<SetStateAction<string>>
}) {
  function reportError(message: string) {
    setError(message)
    if (message) notification.error(message)
  }

  async function pickFolders(prompt: string, multiple = false): Promise<string[]> {
    if (getDriverMode() === 'edge') {
      reportError(t('git.errors.unsupportedFileSystemAccess'))
      return []
    }
    const desktop = getYggitDesktopBridge()
    if (desktop?.pickDirectory) {
      setPicking(true)
      try {
        const res = await desktop.pickDirectory({ prompt, multiple })
        if (res.cancelled) return []
        const paths = Array.isArray(res.paths) ? res.paths.map((item) => String(item || '').trim()).filter(Boolean) : []
        if (res.ok && paths.length > 0) return paths
        if (res.error) reportError(res.error)
        return []
      } catch {
        reportError(t('git.errors.openFolder'))
        return []
      } finally {
        setPicking(false)
      }
    }

    const requestServerPick = async (): Promise<string[]> => {
      setPicking(true)
      try {
        const response = await fetch('/api/pick', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'folder', prompt, multiple }),
        })
        const body = (await response.json()) as { ok?: boolean; path?: string; paths?: string[]; cancelled?: boolean; error?: unknown }
        if (body.cancelled) return []
        const paths = Array.isArray(body.paths)
          ? body.paths.map((item) => String(item || '').trim()).filter(Boolean)
          : String(body.path || '').trim()
            ? [String(body.path).trim()]
            : []
        if (!response.ok || body.ok === false || paths.length === 0) {
          throw buildLocalDriverError(body, t('git.errors.openFolder'))
        }
        return paths
      } finally {
        setPicking(false)
      }
    }

    try {
      return await requestServerPick()
    } catch (err) {
      if (err instanceof LocalActionRecoveryError && err.code === 'LOCAL_PERMISSION_REQUIRED' && err.details.kind === 'local_permission') {
        const res = await requestLocalPermissionResolution(err.details, err.message)
        if (res.action === 'retry') {
          try {
            return await requestServerPick()
          } catch (retryErr) {
            reportError(retryErr instanceof Error ? retryErr.message : t('git.errors.openFolder'))
            return []
          }
        }
        if (res.action === 'manual_path') return [res.manualPath]
        if (res.action === 'switch_project') openWorkspaceProjectMenu()
        return []
      }
      reportError(err instanceof Error ? err.message : t('git.errors.openFolder'))
      return []
    }
  }

  async function pickFolder(prompt: string) {
    const paths = await pickFolders(prompt, false)
    return paths[0] || ''
  }

  async function chooseFolder() {
    setError('')
    if (getDriverMode() === 'edge') {
      if (isFileSystemAccessSupported() && window.showDirectoryPicker) {
        try {
          const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
          if (handle) {
            setBusy(true)
            setProgressStage('Scanning Git repositories...')
            const { discoverEdgeGitWorkspace } = await import('@/lib/git/driver/edge-discover')
            const { findDirectoryHandleId, saveDirectoryHandle } = await import('@/lib/git/indexeddb-handles')
            const { repos: discovered, orphanedWorktrees } = await discoverEdgeGitWorkspace(handle)
            if (discovered.length === 0) {
              if (orphanedWorktrees.length > 0) {
                const wt = orphanedWorktrees[0]
                reportError(
                  t('git.errors.worktreeNeedsMainRepo', { name: wt.name, mainRepo: wt.mainRepoName }) ||
                    `"${wt.name}" is a linked worktree of "${wt.mainRepoName}". Please select the workspace folder or "${wt.mainRepoName}".`
                )
              } else {
                reportError(t('git.errors.noReposFound'))
              }
              return
            }

            const driver = getGitDriver('edge')
            let firstProject: GitProjectView | null = null
            const importedProjects: GitProjectView[] = []
            let importedCount = 0
            let mergedWorktreeCount = 0

            for (const repo of discovered) {
              try {
                const project = await driver.addProject({
                  pathOrUrl: repo.relativePath,
                  handle: repo.handle,
                  name: repo.name,
                })
                // Persist discovered linked worktrees attached to the main repo (migrating any legacy standalone records).
                for (const wt of repo.worktrees || []) {
                  const existingWtId = await findDirectoryHandleId(wt.handle).catch(() => undefined)
                  const wtId = existingWtId || `edge_wt_${crypto.randomUUID()}`
                  await saveDirectoryHandle(wtId, wt.handle, wt.name, project.group, {
                    isLinkedWorktree: true,
                    parentRepoId: project.id,
                    worktreeEntryName: wt.entryName,
                  }).catch(() => {})
                  mergedWorktreeCount++
                }
                if (!firstProject) firstProject = project
                importedProjects.push(project)
                importedCount++
              } catch {
                // Skip individual invalid or duplicate repo entries
              }
            }

            if (!firstProject) {
              reportError(t('git.errors.noReposFound'))
              return
            }

            await refreshProjects()
            closeMenu()
            if (importedCount > 1 || mergedWorktreeCount > 0) {
              notification.success(
                mergedWorktreeCount > 0
                  ? t('git.errors.importedReposWithWorktrees', { count: importedCount, worktrees: mergedWorktreeCount }) ||
                      `Imported ${importedCount} repositories (merged ${mergedWorktreeCount} linked worktrees)`
                  : t('git.project.importedCount', { count: importedCount }) || `Imported ${importedCount} Git repositories`
              )
            }
            const parsedDeepLink =
              typeof window !== 'undefined'
                ? (() => {
                    const parts = stripLocalPrefix(window.location.pathname).split('/').filter(Boolean)
                    if (parts[0] !== 'git' || parts.length <= 1) return null
                    const remoteParam = new URLSearchParams(window.location.search).get('remote') || undefined
                    return parseRepoSlug(parts.slice(1), remoteParam)
                  })()
                : null
            const targetIdentityKey = parsedDeepLink?.remoteUrl ? normalizeRemote(parsedDeepLink.remoteUrl)?.key : parsedDeepLink?.repoKey?.toLowerCase()
            const matchedProject = targetIdentityKey
              ? importedProjects.find((p) => {
                  const pKey = p.httpsUrl ? normalizeRemote(p.httpsUrl)?.key : undefined
                  return pKey === targetIdentityKey || (parsedDeepLink?.repo && p.name.toLowerCase() === parsedDeepLink.repo.toLowerCase())
                })
              : undefined
            const targetProject = matchedProject || firstProject
            const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
            const locateCommit =
              (parsedDeepLink?.resourceType === 'commit' ? parsedDeepLink.resourceId : undefined) || searchParams?.get('commit') || searchParams?.get('hash') || undefined
            await load(targetProject.id || targetProject.name, locateCommit ? { locate: locateCommit } : undefined)
            return
          }
        } catch (e: unknown) {
          if (e instanceof Error && e.name === 'AbortError') return
          reportError(e instanceof Error ? e.message : t('git.errors.openFolder'))
          return
        } finally {
          setBusy(false)
          setProgressStage('')
        }
      } else {
        const picked = await pickFolders(t('git.pickFolder.multi'), true)
        if (picked.length === 0) return
        setBusy(true)
        try {
          const response = await fetch('/api/git/projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths: picked, discover: true }),
          })
          const body = (await response.json()) as {
            ok?: boolean
            projects?: GitProjectView[]
            folders?: string[]
            openPath?: string
            count?: number
          }
          if (!response.ok || body.ok === false || !body.openPath) {
            reportError(readApiErrorMessage(body, t('git.errors.noReposFound')))
            return
          }
          applyCatalog(body)
          closeMenu()
          const locateCommit = readCurrentUrlCommitTarget()
          await load(body.openPath, locateCommit ? { locate: locateCommit } : undefined)
        } catch {
          reportError(t('git.errors.unsupportedFileSystemAccess'))
        } finally {
          setBusy(false)
        }
        return
      }
      return
    }

    const picked = await pickFolders(t('git.pickFolder.multi'), true)
    if (picked.length === 0) return
    setBusy(true)
    try {
      const response = await fetch('/api/git/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: picked, discover: true }),
      })
      const body = (await response.json()) as {
        ok?: boolean
        projects?: GitProjectView[]
        folders?: string[]
        openPath?: string
        count?: number
      }
      if (!response.ok || body.ok === false || !body.openPath) {
        setError(readApiErrorMessage(body, t('git.errors.noReposFound')))
        return
      }
      applyCatalog(body)
      closeMenu()
      await load(body.openPath)
    } catch {
      setError(t('git.errors.noReposFound'))
    } finally {
      setBusy(false)
    }
  }

  async function addRemote(input: AddRemoteProjectOptions) {
    setBusy(true)
    try {
      const driver = getGitDriver()
      const catalog = await driver.addRemoteProject(input)
      applyCatalog(catalog)
      logInfo('git', `Added remote repository ${input.url}`)
      return ''
    } catch (err) {
      logError('git', `Failed to add remote repository ${input.url}`, err)
      return err instanceof Error ? err.message : t('git.errors.addRemoteFailed')
    } finally {
      setBusy(false)
    }
  }

  function snapshotCatalog(): GitProjectCatalog | null {
    if (!projectsRef || !foldersRef) return null
    return { projects: projectsRef.current, folders: foldersRef.current }
  }

  async function runOptimisticCatalog(
    transform: (catalog: GitProjectCatalog) => GitProjectCatalog,
    execute: () => Promise<GitProjectCatalog>,
    errorFallback: string
  ): Promise<string> {
    const snapshot = snapshotCatalog()
    if (snapshot) {
      applyCatalog(transform(snapshot))
    }
    try {
      const catalog = await execute()
      applyCatalog(catalog)
      return ''
    } catch (err) {
      if (snapshot) {
        applyCatalog(snapshot)
      }
      return err instanceof Error ? err.message : errorFallback
    }
  }

  async function createFolder(name: string) {
    return runOptimisticCatalog(
      (catalog) => applyOptimisticCreateFolder(catalog, name),
      () => getGitDriver().createFolder(name),
      t('git.errors.createFolderFailed')
    )
  }

  async function moveProject(id: string, group: string, beforeId?: string) {
    return runOptimisticCatalog(
      (catalog) => applyOptimisticMoveProject(catalog, id, group, beforeId),
      () => getGitDriver().moveProject(id, group, beforeId),
      t('git.errors.moveFailed')
    )
  }

  async function deleteFolder(name: string) {
    const snapshot = snapshotCatalog()
    let optimisticCount: number | undefined
    if (snapshot) {
      const next = applyOptimisticDeleteFolder(snapshot, name)
      optimisticCount = next.removedCount
      applyCatalog(next.catalog)
    }
    try {
      const result = await getGitDriver().deleteFolder(name)
      applyCatalog(result.catalog)
      return { error: '', removedCount: result.removedCount ?? optimisticCount }
    } catch (err) {
      if (snapshot) {
        applyCatalog(snapshot)
      }
      return { error: err instanceof Error ? err.message : t('git.errors.deleteFolderFailed') }
    }
  }

  async function renameFolder(oldName: string, newName: string) {
    return runOptimisticCatalog(
      (catalog) => applyOptimisticRenameFolder(catalog, oldName, newName),
      () => getGitDriver().renameFolder(oldName, newName),
      t('git.errors.renameFolderFailed')
    )
  }

  async function clearFolder(name: string) {
    return runOptimisticCatalog(
      (catalog) => applyOptimisticClearFolder(catalog, name),
      () => getGitDriver().clearFolder(name),
      t('git.errors.clearFolderFailed')
    )
  }

  async function setProjectLabel(id: string, label: string) {
    return runOptimisticCatalog(
      (catalog) => applyOptimisticSetProjectLabel(catalog, id, label),
      () => getGitDriver().setProjectLabel(id, label),
      t('git.errors.setLabelFailed')
    )
  }

  async function removeProject(id: string) {
    const snapshot = snapshotCatalog()
    if (snapshot) {
      applyCatalog(applyOptimisticRemoveProject(snapshot, id))
    }
    try {
      const driver = getGitDriver()
      const catalog = await driver.removeProject(id)
      applyCatalog(catalog)
      logInfo('git', `Removed repository ${id}`)
      if (view?.repo === id || scope === id) {
        setView(null)
        setCommits([])
        setHasMore(false)
        setSelection({ kind: 'all' })
        setSelectedHash('')
        setSelectedFile('')
        setError('')
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', '/git')
        }
      }
      return ''
    } catch (err) {
      if (snapshot) {
        applyCatalog(snapshot)
      }
      return err instanceof Error ? err.message : t('git.errors.removeProjectFailed')
    }
  }

  async function cloneProject(project: GitProjectView) {
    if (getDriverMode() === 'edge') {
      setError(t('git.errors.cloneEdgeUnsupported'))
      return ''
    }
    const parent = await pickFolder(t('git.pickFolder.clone'))
    if (!parent) return ''
    setBusy(true)
    try {
      const body = await executeWithLocalRecovery(async (ephemeralCredentialId) => {
        const response = await fetch('/api/git/clone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: project.id, parent, ...(ephemeralCredentialId ? { ephemeralCredentialId } : {}) }),
        })
        const parsed = (await response.json()) as { ok?: boolean; path?: string; projects?: GitProjectView[]; folders?: string[]; error?: unknown }
        if (!response.ok || parsed.ok === false || !parsed.path) {
          throw buildLocalDriverError(parsed, t('git.errors.cloneFailed'))
        }
        return parsed
      }, {})
      applyCatalog(body)
      closeMenu()
      logInfo('git', `Cloned repository ${project.name} to ${body.path}`)
      await load(body.path!)
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : t('git.errors.cloneFailed')
    } finally {
      setBusy(false)
    }
  }

  return {
    chooseFolder,
    addRemote,
    createFolder,
    moveProject,
    deleteFolder,
    renameFolder,
    clearFolder,
    setProjectLabel,
    removeProject,
    cloneProject,
  }
}
