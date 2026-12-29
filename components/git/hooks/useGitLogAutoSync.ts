'use client'

import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'

import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { invalidateCachedRepoLog, setCachedRepoLog } from '@/lib/git/log-view-cache'
import { areCommitListsEquivalent, hasGitLogViewMetadataChanged, reconcileCommitsPreservingRefs } from '@/lib/git/refresh-diff'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView, type GitSelection } from '@/lib/git/types'

const AUTO_FETCH_MIN_INTERVAL_MS = 45_000
const AUTO_FETCH_BASE_BACKOFF_MS = 120_000
const AUTO_FETCH_MAX_BACKOFF_MS = 900_000
const FOCUS_REFRESH_MIN_INTERVAL_MS = 1500

export function computeAutoFetchBackoffMs(failureCount: number): number {
  if (failureCount <= 0) return 0
  return Math.min(AUTO_FETCH_MAX_BACKOFF_MS, AUTO_FETCH_BASE_BACKOFF_MS * Math.pow(2, failureCount - 1))
}

export function useGitLogAutoSync({
  busy,
  view,
  viewRef,
  scopeRef,
  startIndexRef,
  commitsRef,
  selectedHashRef,
  selectedFileRef,
  isMainOverview,
  setView,
  setCommits,
  setHasMore,
  setHasPrev,
  setStartIndex,
  setSelectedFile,
  setSelectedStatus,
  setConflictViewActive,
  setSelectedHash,
  setSelection,
}: {
  busy: boolean
  view: GitLogView | null
  viewRef: MutableRefObject<GitLogView | null>
  scopeRef: MutableRefObject<string>
  startIndexRef: MutableRefObject<number>
  commitsRef: MutableRefObject<GitCommit[]>
  selectedHashRef: MutableRefObject<string>
  selectedFileRef: MutableRefObject<string>
  isMainOverview: boolean
  setView: Dispatch<SetStateAction<GitLogView | null>>
  setCommits: Dispatch<SetStateAction<GitCommit[]>>
  setHasMore: Dispatch<SetStateAction<boolean>>
  setHasPrev: Dispatch<SetStateAction<boolean>>
  setStartIndex: Dispatch<SetStateAction<number>>
  setSelectedFile: Dispatch<SetStateAction<string>>
  setSelectedStatus: Dispatch<SetStateAction<string>>
  setConflictViewActive: Dispatch<SetStateAction<boolean>>
  setSelectedHash: Dispatch<SetStateAction<string>>
  setSelection: (next: GitSelection) => void
}) {
  const [driverMode, setDriverMode] = useState<'edge' | 'local'>(() => getDriverMode())
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onModeChanged = () => {
      setDriverMode(getDriverMode())
    }
    window.addEventListener('yggit:driver_mode_changed', onModeChanged)
    return () => window.removeEventListener('yggit:driver_mode_changed', onModeChanged)
  }, [])

  const silentRefreshPromiseRef = useRef<Promise<void> | null>(null)
  const lastRefreshCompletedAtRef = useRef<number>(0)
  const lastSyncCompletedAtRef = useRef<number>(0)

  const silentRefresh = useCallback(
    async (options?: { force?: boolean }) => {
      if (silentRefreshPromiseRef.current) {
        if (!options?.force) return silentRefreshPromiseRef.current
        await silentRefreshPromiseRef.current.catch(() => {})
      }
      if (busy && !options?.force) return
      const currentRepo = viewRef.current?.repo
      if (!currentRepo) return

      const activeScope = scopeRef.current
      let task: Promise<void> | undefined = undefined
      task = (async () => {
        try {
          const modeNow = getDriverMode()
          if (options?.force) {
            invalidateCachedRepoLog(currentRepo, modeNow)
          }
          const driver = getGitDriver()
          if (driver.prepareRefresh) {
            await Promise.resolve(driver.prepareRefresh(currentRepo))
          } else {
            driver.clearCache?.(currentRepo)
          }
          const next = await driver.readLog({ repo: currentRepo })
          if (viewRef.current?.repo !== currentRepo || scopeRef.current !== activeScope || driverMode !== getDriverMode()) return
          setCachedRepoLog(currentRepo, next, driverMode)

          setView((prev) => {
            if (!prev) return next
            if (!hasGitLogViewMetadataChanged(prev, next)) return prev
            return {
              ...prev,
              head: next.head,
              headOid: next.headOid,
              branch: next.branch,
              primaryBranch: next.primaryBranch,
              branches: next.branches,
              remotes: next.remotes,
              remoteSources: next.remoteSources,
              remoteUrl: next.remoteUrl,
              remoteKey: next.remoteKey,
              tags: next.tags,
              stashes: next.stashes,
              worktrees: next.worktrees,
              submodules: next.submodules,
              marks: next.marks,
              worktree: next.worktree,
            }
          })

          if (startIndexRef.current === 0) {
            if (commitsRef.current.length <= next.commits.length) {
              if (!areCommitListsEquivalent(commitsRef.current, next.commits)) {
                setCommits((prev) => reconcileCommitsPreservingRefs(prev, next.commits))
                setHasMore(next.hasMore)
                setHasPrev(Boolean(next.hasPrev))
                setStartIndex(next.startIndex ?? 0)
              }
            } else {
              setCommits((prev) => {
                if (prev.length <= next.commits.length) {
                  return areCommitListsEquivalent(prev, next.commits) ? prev : next.commits
                }
                if (areCommitListsEquivalent(prev.slice(0, next.commits.length), next.commits)) {
                  return prev
                }
                const freshHashes = new Set(next.commits.map((c) => c.hash))
                const tailHash = next.commits[next.commits.length - 1]?.hash
                const overlapIdx = tailHash ? prev.findIndex((c) => c.hash === tailHash) : -1
                if (overlapIdx >= 0) {
                  const olderTail = prev.slice(overlapIdx + 1).filter((c) => !freshHashes.has(c.hash))
                  return [...next.commits, ...olderTail]
                }
                const prevHashes = new Set(prev.map((c) => c.hash))
                const brandNew = next.commits.filter((c) => !prevHashes.has(c.hash))
                return brandNew.length > 0 ? [...brandNew, ...prev] : prev
              })
            }
          }

          const worktreeClean = !next.worktree || next.worktree.files === 0
          const isWorktree = selectedHashRef.current === GIT_WORKTREE_HASH || (!selectedHashRef.current && Boolean(viewRef.current?.worktree))
          if (activeScope === '*' && worktreeClean && isWorktree) {
            if (selectedFileRef.current) {
              setSelectedFile('')
              setSelectedStatus('')
              setConflictViewActive(false)
            }
            const currentBranchName = next.head || next.branch || 'main'
            const currentBranchObj = next.branches.find((b) => b.name === currentBranchName || b.current)
            const headHash = currentBranchObj?.tip || next.commits.find((c) => c.refs.some((r) => r.includes(currentBranchName)))?.hash || next.commits[0]?.hash || ''
            if (headHash) {
              setSelectedHash(headHash)
              setSelection({ kind: 'local', name: currentBranchName })
            }
          }
        } catch {
          // Keep background revalidation non-intrusive
        } finally {
          lastRefreshCompletedAtRef.current = Date.now()
          if (silentRefreshPromiseRef.current === task) {
            silentRefreshPromiseRef.current = null
          }
        }
      })()

      silentRefreshPromiseRef.current = task
      return task
    },
    [
      busy,
      commitsRef,
      driverMode,
      scopeRef,
      selectedFileRef,
      selectedHashRef,
      setCommits,
      setConflictViewActive,
      setHasMore,
      setHasPrev,
      setSelectedFile,
      setSelectedHash,
      setSelectedStatus,
      setSelection,
      setStartIndex,
      setView,
      startIndexRef,
      viewRef,
    ]
  )

  const lastFetchTimeRef = useRef<number>(0)
  const lastFetchRepoRef = useRef<string | null>(null)
  const fetchFailuresRef = useRef<number>(0)
  const nextFetchAllowedAtRef = useRef<number>(0)
  const isFetchingRef = useRef<boolean>(false)

  const autoFetch = useCallback(
    async (force = false) => {
      const currentRepo = viewRef.current?.repo
      if (!currentRepo || isFetchingRef.current || busy) return
      if (getDriverMode() !== driverMode) return
      if (lastFetchRepoRef.current !== currentRepo) {
        lastFetchRepoRef.current = currentRepo
        lastFetchTimeRef.current = 0
        fetchFailuresRef.current = 0
        nextFetchAllowedAtRef.current = 0
      }
      const now = Date.now()
      if (!force && (now - lastFetchTimeRef.current < AUTO_FETCH_MIN_INTERVAL_MS || now < nextFetchAllowedAtRef.current)) return

      isFetchingRef.current = true
      lastFetchTimeRef.current = now
      try {
        const driver = getGitDriver()
        // In Edge mode, avoid background-fetching all remote branches/tags on every open (large repos hold the exclusive Web Lock).
        const fetchAll = getDriverMode() !== 'edge'
        await driver.fetch(currentRepo, { all: fetchAll, prune: true })
        fetchFailuresRef.current = 0
        nextFetchAllowedAtRef.current = 0
        lastSyncCompletedAtRef.current = Date.now()
        await silentRefresh()
      } catch {
        // Apply exponential backoff after background fetch failures instead of hammering failing remotes or triggering full log refreshes.
        fetchFailuresRef.current += 1
        nextFetchAllowedAtRef.current = Date.now() + computeAutoFetchBackoffMs(fetchFailuresRef.current)
      } finally {
        isFetchingRef.current = false
      }
    },
    [busy, driverMode, silentRefresh, viewRef]
  )

  const isMainOverviewRef = useRef(isMainOverview)
  isMainOverviewRef.current = isMainOverview

  useEffect(() => {
    const repoName = view?.repo
    if (!repoName) return
    if (lastRefreshCompletedAtRef.current === 0) {
      lastRefreshCompletedAtRef.current = Date.now()
    }

    const IDLE_DELAY_MS = 8000
    const EDGE_POLL_MS = 15_000
    const REMOTE_FETCH_MS = 300_000

    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    let idleTimer: ReturnType<typeof setTimeout> | null = null
    let isIdle = process.env.NODE_ENV === 'test'
    let pendingWatchRefresh = false
    let eventSource: EventSource | null = null

    const flushPendingIfReady = () => {
      if (pendingWatchRefresh && isIdle && isMainOverviewRef.current && document.visibilityState === 'visible') {
        pendingWatchRefresh = false
        void silentRefresh()
      }
    }

    const scheduleIdle = () => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => {
        isIdle = true
        flushPendingIfReady()
      }, IDLE_DELAY_MS)
    }

    const handleUserActivity = () => {
      isIdle = false
      scheduleIdle()
    }

    const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel'] as const
    for (const evt of activityEvents) {
      window.addEventListener(evt, handleUserActivity, { capture: true, passive: true })
    }
    scheduleIdle()

    const initTimer = setTimeout(() => {
      if (isMainOverviewRef.current) {
        void autoFetch()
      }
    }, 2000)

    const mode = getDriverMode()
    let realtimeObserverActive = false
    let edgePollInterval: number | null = null

    const startEdgeFallbackPoll = () => {
      if (mode !== 'edge' || realtimeObserverActive || edgePollInterval !== null) return
      edgePollInterval = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          void silentRefresh()
        }
      }, EDGE_POLL_MS)
    }

    const handleTrigger = () => {
      if (document.visibilityState !== 'visible') return
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        if (document.visibilityState !== 'visible') return
        const now = Date.now()
        // Always scan local changes on focus/visibility return regardless of observer status,
        // open diff panes, or remote autoFetch backoff (critical for Edge mode).
        if (pendingWatchRefresh || now - lastRefreshCompletedAtRef.current >= FOCUS_REFRESH_MIN_INTERVAL_MS) {
          pendingWatchRefresh = false
          void silentRefresh()
        }
        if (isMainOverviewRef.current && now - lastFetchTimeRef.current >= AUTO_FETCH_MIN_INTERVAL_MS && now >= nextFetchAllowedAtRef.current) {
          void autoFetch()
        }
      }, 250)
    }

    window.addEventListener('focus', handleTrigger)
    document.addEventListener('visibilitychange', handleTrigger)

    let unsubscribeEdgeChanges: (() => void) | undefined
    if (mode === 'local' && isMainOverview && typeof EventSource !== 'undefined') {
      realtimeObserverActive = true
      eventSource = new EventSource(`/api/git/watch?repo=${encodeURIComponent(repoName)}`)
      eventSource.addEventListener('change', () => {
        if (document.visibilityState !== 'visible' || !isMainOverviewRef.current) {
          pendingWatchRefresh = true
          return
        }
        if (isFetchingRef.current || Date.now() - lastSyncCompletedAtRef.current < 3500) return
        if (isIdle) {
          void silentRefresh()
        } else {
          pendingWatchRefresh = true
        }
      })
    } else if (mode === 'edge') {
      const driver = getGitDriver('edge')
      startEdgeFallbackPoll()
      unsubscribeEdgeChanges = driver.subscribeRepoChanges?.(
        repoName,
        (evt) => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('yggit:worktree_changed', { detail: { repo: repoName, paths: evt.paths, metadataChanged: evt.metadataChanged } }))
          }
          if (!evt.metadataChanged && evt.worktree !== undefined) {
            setView((prev) => (prev ? { ...prev, worktree: evt.worktree ?? null } : prev))
            lastRefreshCompletedAtRef.current = Date.now()
            return
          }
          if (evt.metadataChanged && document.visibilityState === 'visible' && isMainOverviewRef.current) {
            void silentRefresh()
          }
        },
        (active) => {
          realtimeObserverActive = active
          if (active && edgePollInterval !== null) {
            window.clearInterval(edgePollInterval)
            edgePollInterval = null
          } else if (!active) {
            startEdgeFallbackPoll()
          }
        }
      )
    }

    const fetchInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && isIdle && isMainOverviewRef.current) {
        void autoFetch()
      }
    }, REMOTE_FETCH_MS)

    return () => {
      clearTimeout(initTimer)
      if (debounceTimer) clearTimeout(debounceTimer)
      if (idleTimer) clearTimeout(idleTimer)
      if (edgePollInterval !== null) window.clearInterval(edgePollInterval)
      window.clearInterval(fetchInterval)
      unsubscribeEdgeChanges?.()
      if (eventSource) {
        eventSource.close()
      }
      for (const evt of activityEvents) {
        window.removeEventListener(evt, handleUserActivity, true)
      }
      window.removeEventListener('focus', handleTrigger)
      document.removeEventListener('visibilitychange', handleTrigger)
    }
  }, [silentRefresh, autoFetch, view?.repo, isMainOverview, driverMode, setView])

  const forceRefresh = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
    }
    return silentRefresh({ force: true })
  }, [silentRefresh])

  const refreshAfterMutation = useCallback(
    async (isActive: () => boolean) => {
      await silentRefreshPromiseRef.current
      if (isActive()) await silentRefresh({ force: true })
    },
    [silentRefresh]
  )

  return { silentRefresh, forceRefresh, autoFetch, refreshAfterMutation }
}
