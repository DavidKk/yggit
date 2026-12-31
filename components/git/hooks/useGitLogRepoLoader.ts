'use client'

import { type Dispatch, type SetStateAction, useEffect, useLayoutEffect, useRef } from 'react'

import { repoName } from '@/components/git/log-page/gitLogUtils'
import type { useT } from '@/components/i18n/LocaleProvider'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { getDriverMode } from '@/lib/git/driver'
import { isEdgePermissionError, reauthorizeEdgeDirectoryHandle } from '@/lib/git/edge-permission'
import { saveLastGitUrl } from '@/lib/git/last-git-url'
import { hasLocalPermissionHandler, openWorkspaceProjectMenu, promptMissingLocalRepoRecovery, requestLocalPermissionResolution } from '@/lib/git/local-action-recovery'
import { syncLocalWorktreePref } from '@/lib/git/local-worktree-pref'
import { fetchRepoLogDeduplicated, getCachedRepoLog, hasGitLogViewChanged, isAbortError, prefetchTopCommitDiff, repoLogCacheKey, setCachedRepoLog } from '@/lib/git/log-view-cache'
import { YGGIT_PLATFORM_AUTH_UPDATED_EVENT } from '@/lib/git/platform-auth-registry'
import { extractMissingLocalRepoPath, LocalActionRecoveryError, looksLikeLocalFilesystemPath } from '@/lib/git/recovery-types'
import { areCommitListsEquivalent, reconcileCommitsPreservingRefs } from '@/lib/git/refresh-diff'
import { clearRemoteCapabilityCache } from '@/lib/git/remote-readonly-client'
import { type GitShareViewMode, makeShareUrl, parseRepoSlug } from '@/lib/git/resolver'
import { stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'
import { addTemporaryRepo, parseRemoteUrl } from '@/lib/git/temporary-store'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView, type GitProjectView, type GitSelection } from '@/lib/git/types'
import { createScopedLogger } from '@/lib/logger'

export function useGitLogRepoLoader({
  view,
  projects,
  initialCommitHash,
  selectedHash,
  selectedFile,
  markedLines,
  shareView,
  worktreeScope,
  branchQuery,
  applyView,
  onLoadStart,
  setView,
  setCommits,
  setHasMore,
  setSelection,
  setSelectedHash,
  setSelectedFile,
  setSelectedStatus,
  setLineageHashes,
  setConflictViewActive,
  setError,
  onError,
  setBusy,
  setProgressStage,
  t,
}: {
  view: GitLogView | null
  projects: GitProjectView[]
  initialCommitHash?: string
  selectedHash: string
  selectedFile: string
  markedLines?: string
  shareView?: GitShareViewMode
  worktreeScope?: 'unstaged' | 'staged'
  branchQuery?: string
  applyView: (next: GitLogView, options?: { locate?: string }) => void
  onLoadStart: (repo: string) => void
  setView: Dispatch<SetStateAction<GitLogView | null>>
  setCommits: Dispatch<SetStateAction<GitCommit[]>>
  setHasMore: Dispatch<SetStateAction<boolean>>
  setSelection: (next: GitSelection) => void
  setSelectedHash: Dispatch<SetStateAction<string>>
  setSelectedFile: Dispatch<SetStateAction<string>>
  setSelectedStatus: Dispatch<SetStateAction<string>>
  setLineageHashes: Dispatch<SetStateAction<string[] | null>>
  setConflictViewActive: Dispatch<SetStateAction<boolean>>
  setError: Dispatch<SetStateAction<string>>
  onError?: (message: string) => void
  setBusy: Dispatch<SetStateAction<boolean>>
  setProgressStage: Dispatch<SetStateAction<string>>
  t: ReturnType<typeof useT>
}) {
  const loadGenRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const lastFailedRepoRef = useRef('')
  const lastFailedOptionsRef = useRef<{ locate?: string; worktreeSwitch?: boolean; spotlight?: boolean } | undefined>(undefined)
  const viewRef = useRef(view)
  viewRef.current = view
  const selectedFileRef = useRef(selectedFile)
  selectedFileRef.current = selectedFile
  const maybePrefetchTopDiff = (nextView: GitLogView, locate?: string) => {
    if (selectedFileRef.current) return
    if (locate && nextView.commits[0]?.hash && !nextView.commits[0].hash.toLowerCase().startsWith(locate.toLowerCase())) return
    prefetchTopCommitDiff(nextView)
  }
  const spotlight = useOptionalSpotlight()
  const setSpotlightTargetsRef = useRef(spotlight?.setSpotlightTargets)
  setSpotlightTargetsRef.current = spotlight?.setSpotlightTargets

  const maybeActivateSpotlightForLocate = (nextView: GitLogView, rawLocate?: string, shouldSpotlight?: boolean) => {
    if (!shouldSpotlight || !rawLocate || !setSpotlightTargetsRef.current) return
    const needle = rawLocate.trim().toLowerCase()
    const matched = nextView.commits.find((c) => c.hash.toLowerCase() === needle || c.short.toLowerCase() === needle || c.hash.toLowerCase().startsWith(needle))
    const targetHash = matched?.hash || rawLocate.trim()
    const shortHash = matched?.short || targetHash.slice(0, 7)
    setSpotlightTargetsRef.current(
      [
        {
          hash: targetHash,
          shortHash,
          role: 'primary',
          evidenceGrade: 'Fact',
          reason: matched?.subject || shortHash,
          ...(matched?.subject ? { subject: matched.subject } : {}),
          ...(matched?.author ? { author: matched.author } : {}),
          ...(matched?.date ? { date: matched.date } : {}),
        },
      ],
      { notify: false }
    )
  }

  useLayoutEffect(
    () => () => {
      loadGenRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
    },
    []
  )

  async function load(repo: string, loadOptions?: { locate?: string; worktreeSwitch?: boolean; spotlight?: boolean }) {
    const mode = getDriverMode()
    lastFailedRepoRef.current = ''
    lastFailedOptionsRef.current = undefined
    const currentView = viewRef.current
    const targetWt = loadOptions?.worktreeSwitch && currentView ? currentView.worktrees.find((w) => w.path === repo) : undefined
    if (targetWt && currentView) {
      loadGenRef.current += 1
      const gen = loadGenRef.current
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      const cached = getCachedRepoLog(repo, mode)
      const targetBranch = targetWt.branch || currentView.branch
      const targetDisplayPath = cached?.view.displayPath || targetWt.path
      const optimisticView: GitLogView = {
        ...currentView,
        repo: targetWt.path,
        displayPath: targetDisplayPath,
        head: targetWt.branch || targetWt.head.slice(0, 7) || currentView.head,
        headOid: targetWt.head || currentView.headOid,
        branch: targetBranch,
        branches: currentView.branches.map((b) => ({ ...b, current: Boolean(targetWt.branch && b.name === targetWt.branch) })),
        worktrees: currentView.worktrees.map((w) => ({ ...w, current: w.path === targetWt.path })),
        worktree: cached?.view.worktree ?? null,
      }

      setError('')
      setBusy(false)
      setProgressStage('')
      setConflictViewActive(false)
      setSelectedFile('')
      setSelectedStatus('')
      setLineageHashes(null)
      setView(optimisticView)
      if (cached?.view.commits.length) {
        setCommits((prev) => reconcileCommitsPreservingRefs(prev, cached.view.commits))
        setHasMore(cached.view.hasMore)
      }
      if (optimisticView.worktree && optimisticView.worktree.files > 0) {
        setSelection({ kind: 'worktree', path: targetWt.path })
        setSelectedHash(GIT_WORKTREE_HASH)
      } else {
        setSelection(targetWt.branch ? { kind: 'local', name: targetWt.branch } : { kind: 'worktree', path: targetWt.path })
        setSelectedHash(targetWt.head || '')
      }

      try {
        const fresh = await fetchRepoLogDeduplicated(repo, { mode, signal: controller.signal })
        if (gen !== loadGenRef.current || mode !== getDriverMode()) return
        syncLocalWorktreePref(fresh)
        setView(fresh)
        setCommits((prev) => reconcileCommitsPreservingRefs(prev, fresh.commits))
        setHasMore(fresh.hasMore)
        if (fresh.worktree && fresh.worktree.files > 0) {
          setSelection({ kind: 'worktree', path: fresh.repo })
          setSelectedHash(GIT_WORKTREE_HASH)
        } else if (fresh.branch) {
          setSelection({ kind: 'local', name: fresh.branch })
          setSelectedHash(fresh.headOid || targetWt.head || '')
        }
        prefetchTopCommitDiff(fresh)
      } catch (switchError) {
        if (gen !== loadGenRef.current || mode !== getDriverMode() || isAbortError(switchError)) return
        const msg = switchError instanceof Error ? switchError.message : t('git.errors.readGit')
        const missingWtPath = mode === 'local' ? extractMissingLocalRepoPath(switchError) : null
        if (missingWtPath && looksLikeLocalFilesystemPath(missingWtPath) && hasLocalPermissionHandler()) {
          void promptMissingLocalRepoRecovery({
            targetPath: missingWtPath,
            message: msg,
          }).then((res) => {
            if (res.action === 'manual_path') void loadRef.current(res.manualPath, loadOptions)
            else if (res.action === 'retry') void loadRef.current(repo, loadOptions)
          })
        } else {
          onError?.(msg)
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null
      }
      return
    }

    onLoadStart(repo)
    loadGenRef.current += 1
    const gen = loadGenRef.current
    abortRef.current?.abort()
    abortRef.current = null
    const locateHash = loadOptions?.locate?.trim() || undefined

    if (!repo || !repo.trim()) {
      setView(null)
      setCommits([])
      setHasMore(false)
      setSelection({ kind: 'all' })
      setSelectedHash('')
      setSelectedFile('')
      setError('')
      setBusy(false)
      setProgressStage('')
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href)
        url.searchParams.delete('repo')
        url.searchParams.delete('url')
        url.searchParams.delete('hash')
        url.searchParams.delete('file')
        window.history.replaceState(null, '', stripLocalPrefix(url.pathname).includes('/git') ? withDriverModePath('/git', getDriverMode()) : url.pathname)
      }
      return
    }

    const controller = new AbortController()
    abortRef.current = controller
    const loadLog = createScopedLogger('git')

    const cached = getCachedRepoLog(repo, mode)
    const cacheHasLocate =
      !locateHash || Boolean(cached?.view.commits.some((c) => c.hash.toLowerCase() === locateHash.toLowerCase() || c.hash.toLowerCase().startsWith(locateHash.toLowerCase())))
    if (cached && cacheHasLocate) {
      setError('')
      setBusy(false)
      setProgressStage('')
      applyView(cached.view, locateHash ? { locate: locateHash } : undefined)
      maybeActivateSpotlightForLocate(cached.view, locateHash, loadOptions?.spotlight)
      maybePrefetchTopDiff(cached.view, locateHash)
      // Silently revalidate in the background so switching feels instant
      void fetchRepoLogDeduplicated(repo, { mode, locate: locateHash, signal: controller.signal })
        .then((fresh) => {
          if (gen !== loadGenRef.current || mode !== getDriverMode()) return
          if (hasGitLogViewChanged(cached.view, fresh)) {
            applyView(fresh, locateHash ? { locate: locateHash } : undefined)
          }
          maybePrefetchTopDiff(fresh, locateHash)
        })
        .catch(() => {
          // Keep cached view when background refresh is aborted or transiently fails
        })
        .finally(() => {
          if (abortRef.current === controller) abortRef.current = null
        })
      return
    }

    setBusy(true)
    setError('')
    setProgressStage(t('git.page.preparingRepo') || 'Preparing repository...')
    let backgroundHydrating = false
    try {
      const body = await fetchRepoLogDeduplicated(repo, {
        mode,
        locate: locateHash,
        fast: true,
        signal: controller.signal,
        onProgress: (stage) => {
          if (gen === loadGenRef.current) setProgressStage(stage)
        },
      })
      if (gen !== loadGenRef.current || mode !== getDriverMode()) return
      applyView(body, locateHash ? { locate: locateHash } : undefined)
      maybeActivateSpotlightForLocate(body, locateHash, loadOptions?.spotlight)
      setBusy(false)
      setProgressStage('')
      maybePrefetchTopDiff(body, locateHash)
      loadLog.info(`Loaded repository ${body.displayPath || body.repo}`, {
        mode: getDriverMode(),
        branch: body.branch,
        commits: body.commits?.length ?? 0,
        fastFirstPaint: Boolean(body.dehydrated),
      })

      if (body.dehydrated) {
        backgroundHydrating = true
        void fetchRepoLogDeduplicated(repo, {
          mode,
          locate: locateHash,
          fast: false,
          signal: controller.signal,
        })
          .then((fresh) => {
            if (gen !== loadGenRef.current || mode !== getDriverMode()) return
            if (areCommitListsEquivalent(body.commits, fresh.commits)) {
              setView((curr) =>
                curr && curr.repo === fresh.repo
                  ? {
                      ...curr,
                      dehydrated: undefined,
                      primaryBranch: fresh.primaryBranch ?? curr.primaryBranch,
                      branches: fresh.branches,
                      stashes: fresh.stashes,
                      worktrees: fresh.worktrees,
                      submodules: fresh.submodules,
                      marks: fresh.marks,
                      worktree: fresh.worktree,
                    }
                  : curr
              )
            } else if (hasGitLogViewChanged(body, fresh)) {
              applyView(fresh, locateHash ? { locate: locateHash } : undefined)
            }
          })
          .catch(() => {
            // Keep fast-first-paint graph view if background enrichment is aborted
          })
          .finally(() => {
            if (abortRef.current === controller) abortRef.current = null
          })
      }
    } catch (loadError) {
      if (gen !== loadGenRef.current || mode !== getDriverMode() || isAbortError(loadError)) return
      loadLog.error(`Failed to load repository ${repo}`, loadError)
      const isEdgePermErr = mode === 'edge' && isEdgePermissionError(loadError)
      const isLocalPermErr =
        mode === 'local' && loadError instanceof LocalActionRecoveryError && loadError.code === 'LOCAL_PERMISSION_REQUIRED' && loadError.details.kind === 'local_permission'
      const missingRepoTarget = mode === 'local' ? extractMissingLocalRepoPath(loadError) : null
      const matchedMissingProject = missingRepoTarget
        ? projects.find(
            (p) =>
              Boolean(p.localPath) &&
              (p.localPath === repo ||
                p.localPath === missingRepoTarget ||
                p.id === repo ||
                p.id === missingRepoTarget ||
                p.name.toLowerCase() === repo.toLowerCase() ||
                (p.httpsUrl && p.httpsUrl.replace(/\.git$/i, '').toLowerCase() === repo.replace(/\.git$/i, '').toLowerCase()))
          )
        : undefined
      const isMissingLocalRepoErr = Boolean(missingRepoTarget && (matchedMissingProject?.localPath || looksLikeLocalFilesystemPath(missingRepoTarget)))
      const isRecoverablePermErr = isEdgePermErr || isLocalPermErr || isMissingLocalRepoErr
      setView(null)
      setCommits([])
      setHasMore(false)
      setSelection({ kind: 'all' })
      // Preserve deep-linked commit/file selection across recoverable authorization prompts
      if (!isRecoverablePermErr) {
        setSelectedHash('')
        setSelectedFile('')
      }
      const msg = loadError instanceof Error ? loadError.message : t('git.errors.readGit')
      lastFailedRepoRef.current = repo
      lastFailedOptionsRef.current = loadOptions
      setError(msg)
      if (isEdgePermErr) {
        // Full-screen `GitLogNoRepoState` already renders the missing-handle vs expired-permission guide;
        // avoid stacking `EdgeHandleReauthModal` on top of it.
        return
      } else if (isLocalPermErr) {
        if (hasLocalPermissionHandler()) {
          void requestLocalPermissionResolution(loadError.details, msg).then((res) => {
            if (res.action === 'retry') void loadRef.current(repo, loadOptions)
            else if (res.action === 'manual_path') void loadRef.current(res.manualPath, loadOptions)
            else if (res.action === 'switch_project') openWorkspaceProjectMenu()
          })
        } else {
          onError?.(msg)
        }
      } else if (isMissingLocalRepoErr && missingRepoTarget) {
        if (hasLocalPermissionHandler()) {
          void promptMissingLocalRepoRecovery({
            targetPath: matchedMissingProject?.localPath || missingRepoTarget,
            message: msg,
            projectId: matchedMissingProject?.id,
            projectName: matchedMissingProject?.label || matchedMissingProject?.name,
            remoteUrl: matchedMissingProject?.httpsUrl || undefined,
          }).then((res) => {
            if (res.action === 'manual_path') {
              void loadRef.current(res.manualPath, loadOptions)
            } else if (res.action === 'retry') {
              void loadRef.current(repo, loadOptions)
            } else if (res.action === 'unlink_local') {
              if (matchedMissingProject?.httpsUrl) {
                void loadRef.current(matchedMissingProject.httpsUrl, loadOptions)
              } else {
                void loadRef.current('')
                openWorkspaceProjectMenu()
              }
            } else if (res.action === 'switch_project') {
              openWorkspaceProjectMenu()
            }
          })
        } else {
          onError?.(msg)
        }
      } else {
        onError?.(msg)
      }
    } finally {
      if (!backgroundHydrating && abortRef.current === controller) abortRef.current = null
      if (gen === loadGenRef.current) {
        setBusy(false)
        setProgressStage('')
      }
    }
  }

  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    if (view && view.repo) {
      const parsed = parseRemoteUrl(view.repo)
      if (parsed) {
        const isSaved = projects.some((p) => (p.httpsUrl && p.httpsUrl === parsed.remoteUrl) || p.name === parsed.name)
        if (!isSaved) {
          addTemporaryRepo(parsed)
        }
      }
    }
  }, [view, projects])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const targetUrl = params.get('url') || params.get('repo')
    const initialLocate = initialCommitHash || params.get('commit') || params.get('hash') || undefined
    if (targetUrl) {
      const parsed = parseRemoteUrl(targetUrl)
      if (!parsed && getDriverMode() === 'local' && view?.repo && repoLogCacheKey(view.repo) === repoLogCacheKey(targetUrl)) {
        setCachedRepoLog(targetUrl, view)
        setBusy(false)
        return
      }
      const locateOpts = initialLocate ? { locate: initialLocate } : undefined
      if (parsed) {
        const existing = projects.find((p) => (p.httpsUrl && p.httpsUrl === parsed.remoteUrl) || p.name === parsed.name)
        if (existing?.localPath) {
          void loadRef.current(existing.localPath, locateOpts)
        } else {
          addTemporaryRepo(parsed)
          void loadRef.current(parsed.remoteUrl, locateOpts)
        }
      } else {
        void loadRef.current(targetUrl, locateOpts)
      }
    } else if (view?.repo && !view.repo.startsWith('/') && getDriverMode() !== 'edge') {
      // Remote repository already resolved on SSR; keep it and warm the in-memory cache.
      setCachedRepoLog(view.repo, view)
      setBusy(false)
    } else if (getDriverMode() === 'edge') {
      const pathParts = stripLocalPrefix(window.location.pathname).split('/').filter(Boolean)
      if (pathParts[0] === 'repo' && pathParts[1]) {
        void loadRef.current(pathParts[1])
      } else if (pathParts[0] === 'git' && pathParts.length > 1) {
        const parsedSlug = parseRepoSlug(pathParts.slice(1), params.get('remote') || undefined)
        const target =
          parsedSlug?.remoteUrl ||
          (parsedSlug?.owner && parsedSlug?.repo ? `https://github.com/${parsedSlug.owner}/${parsedSlug.repo}` : parsedSlug?.repoKey) ||
          pathParts.slice(1).join('/')
        const targetCommit = initialCommitHash || (parsedSlug?.resourceType === 'commit' ? parsedSlug.resourceId : undefined)
        void loadRef.current(target, { locate: targetCommit })
      } else if (view?.repo && view.repo.startsWith('/')) {
        const name = view.displayPath || repoName(view.repo)
        if (name) void loadRef.current(name)
        else setBusy(false)
      } else {
        setBusy(false)
      }
    } else {
      setBusy(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || !view?.repo) return
    syncLocalWorktreePref({ repo: view.repo, remoteUrl: view.remoteUrl, remoteSources: view.remoteSources, worktrees: view.worktrees })
    const params = new URLSearchParams(window.location.search)
    if (abortRef.current && (params.has('repo') || params.has('url'))) return
    const canonicalUrl = makeShareUrl(view.repo, {
      hash: selectedHash || undefined,
      remoteUrl: view.remoteUrl,
      file: selectedFile || undefined,
      view: shareView,
      markedLines: selectedFile ? markedLines || undefined : undefined,
      scope: worktreeScope,
      branch: branchQuery || undefined,
    })
    saveLastGitUrl(canonicalUrl)
    const current = window.location.pathname + window.location.search
    if (current !== canonicalUrl) {
      window.history.replaceState(window.history.state, '', canonicalUrl)
    }
  }, [branchQuery, markedLines, selectedHash, selectedFile, shareView, worktreeScope, view?.repo, view?.remoteUrl, view?.remoteSources, view?.worktrees])

  useEffect(() => {
    function onOpenProject(e: Event) {
      const customEvent = e as CustomEvent<{ target: string; url?: string; locate?: string; spotlight?: boolean }>
      const target = customEvent.detail?.target
      const locate = customEvent.detail?.locate?.trim() || undefined
      const shouldSpotlight = Boolean(customEvent.detail?.spotlight)
      if (target) {
        void loadRef.current(target, locate ? { locate, spotlight: shouldSpotlight } : undefined)
      }
    }
    window.addEventListener('yggit:open_project', onOpenProject)
    return () => window.removeEventListener('yggit:open_project', onOpenProject)
  }, [])

  useEffect(() => {
    function onUiNavigate(e: Event) {
      const customEvent = e as CustomEvent<{ target: string }>
      const target = customEvent.detail?.target
      if (target === 'panel_commit') {
        setSelectedHash(GIT_WORKTREE_HASH)
        setSelectedFile('')
        setSelectedStatus('')
        setLineageHashes(null)
        setConflictViewActive(false)
      } else if (target === 'panel_conflicts') {
        setConflictViewActive(true)
      }
    }
    window.addEventListener('yggit:ui_navigate', onUiNavigate)
    return () => window.removeEventListener('yggit:ui_navigate', onUiNavigate)
  }, [setConflictViewActive, setLineageHashes, setSelectedFile, setSelectedHash, setSelectedStatus])

  useEffect(() => {
    function onPlatformAuthUpdated() {
      if (!view && lastFailedRepoRef.current) {
        clearRemoteCapabilityCache()
        void loadRef.current(lastFailedRepoRef.current, lastFailedOptionsRef.current)
      }
    }
    window.addEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onPlatformAuthUpdated)
    return () => window.removeEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onPlatformAuthUpdated)
  }, [view])

  async function reauthorizeFailedRepo(): Promise<boolean> {
    const failedRepo = lastFailedRepoRef.current
    const failedOptions = lastFailedOptionsRef.current
    if (!failedRepo) return false
    const currentMode = getDriverMode()
    if (currentMode === 'local') {
      if (!hasLocalPermissionHandler()) return false
      const matched = projects.find(
        (p) =>
          Boolean(p.localPath) &&
          (p.localPath === failedRepo ||
            p.id === failedRepo ||
            p.name.toLowerCase() === failedRepo.toLowerCase() ||
            (p.httpsUrl && p.httpsUrl.replace(/\.git$/i, '').toLowerCase() === failedRepo.replace(/\.git$/i, '').toLowerCase()))
      )
      const targetPath = matched?.localPath || (looksLikeLocalFilesystemPath(failedRepo) ? failedRepo : '')
      if (!targetPath) return false
      const res = await promptMissingLocalRepoRecovery({
        targetPath,
        projectId: matched?.id,
        projectName: matched?.label || matched?.name,
        remoteUrl: matched?.httpsUrl || undefined,
      })
      if (res.action === 'manual_path') {
        await loadRef.current(res.manualPath, failedOptions)
        return true
      }
      if (res.action === 'retry') {
        await loadRef.current(failedRepo, failedOptions)
        return true
      }
      if (res.action === 'unlink_local') {
        if (matched?.httpsUrl) {
          await loadRef.current(matched.httpsUrl, failedOptions)
        } else {
          await loadRef.current('')
          openWorkspaceProjectMenu()
        }
        return true
      }
      return true
    }
    if (currentMode !== 'edge') return false
    const granted = await reauthorizeEdgeDirectoryHandle(failedRepo, 'readwrite')
    if (granted) {
      await loadRef.current(failedRepo, failedOptions)
    }
    return granted
  }

  return { load, loadRef, reauthorizeFailedRepo }
}
