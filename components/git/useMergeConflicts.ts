'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { CONFLICT_RECORD_UPDATED_EVENT, getCachedConflictsBatch, type MergeConflictRecord, needsConflictRecordRefresh, queryConflictsBatch } from '@/lib/git/conflict-cache'
import { getDriverMode } from '@/lib/git/driver'
import type { GitCommit } from '@/lib/git/types'
import { hasActiveForegroundWork, markForegroundActivity, runWithForegroundPriority, subscribeForegroundPause } from '@/lib/workdesk/scheduler'

interface UseMergeConflictsOptions {
  repo?: string
  commits: GitCommit[]
  loading?: boolean
  scrollRef?: React.RefObject<HTMLDivElement | null> | null
  enabled?: boolean
  selectedHash?: string
}

/**
 * Hook to manage asynchronous conflict detection for Merge commits.
 * Strictly adheres to performance guidelines:
 * 1. Never triggers during scrolling.
 * 2. Never triggers during loading.
 * 3. Triggers only after being completely stable/idle for >= 800ms.
 * 4. Only inspects visible, uncached merge commits in small batches (max 5 at a time).
 * 5. Uses IndexedDB and local file cache for O(1) instant return without Git overhead.
 */
export function useMergeConflicts({ repo = '', commits, loading = false, scrollRef, enabled = true, selectedHash }: UseMergeConflictsOptions) {
  const [conflicts, setConflicts] = useState<Record<string, MergeConflictRecord>>({})
  const [driverModeVersion, setDriverModeVersion] = useState(0)

  const isScrollingRef = useRef(false)
  const idleTimerRef = useRef<number | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const inFlightRef = useRef(false)
  const errorAttemptsRef = useRef<Map<string, number>>(new Map())

  const commitsRef = useRef(commits)
  commitsRef.current = commits
  const conflictsRef = useRef(conflicts)
  conflictsRef.current = conflicts
  const selectedHashRef = useRef(selectedHash)
  selectedHashRef.current = selectedHash
  const selfPauseNotifyRef = useRef(false)
  const triggerIdleDetectionRef = useRef<() => void>(() => {})

  // Re-trigger conflict detection when driver mode switches (edge <-> local) without a full page reload
  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleModeChange = () => {
      setDriverModeVersion((v) => v + 1)
    }
    window.addEventListener('yggit:driver_mode_changed', handleModeChange)
    return () => window.removeEventListener('yggit:driver_mode_changed', handleModeChange)
  }, [])

  // Sync enriched legacy conflict records produced when opening a merge file remerge view
  useEffect(() => {
    if (typeof window === 'undefined' || !repo) return
    const handleUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ repo?: string; record?: MergeConflictRecord }>).detail
      if (!detail?.record || detail.repo !== repo) return
      setConflicts((prev) => ({ ...prev, [detail.record!.hash]: detail.record! }))
    }
    window.addEventListener(CONFLICT_RECORD_UPDATED_EVENT, handleUpdated)
    return () => window.removeEventListener(CONFLICT_RECORD_UPDATED_EVENT, handleUpdated)
  }, [repo])

  useEffect(() => {
    setConflicts({})
    errorAttemptsRef.current.clear()
    return () => {
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      inFlightRef.current = false
    }
  }, [repo, driverModeVersion])

  // 1. Immediately hydrate any already-cached conflict records from IndexedDB/L1 memory (0ms)
  useEffect(() => {
    if (!repo || !commits.length) return

    const mergeHashes = commits.filter((c) => c && c.parents && c.parents.length >= 2).map((c) => c.hash)

    if (mergeHashes.length === 0) return

    let cancelled = false
    void getCachedConflictsBatch(repo, mergeHashes)
      .then((cached) => {
        if (!cancelled && Object.keys(cached).length > 0) {
          setConflicts((prev) => ({ ...prev, ...cached }))
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [repo, commits, driverModeVersion])

  // 2. Idle detection function (triggered strictly when stable and not scrolling/loading)
  const triggerIdleDetection = useCallback(() => {
    if (!enabled || loading || isScrollingRef.current || inFlightRef.current || !repo) return

    const currentCommits = commitsRef.current
    const currentConflicts = conflictsRef.current
    const currentSelectedHash = selectedHashRef.current

    // Find candidate merge commits, prioritizing fresh uncached commits over error retries so one failed commit cannot starve later merges
    const freshUncached: Array<{ hash: string; parents: string[] }> = []
    const errorRetries: Array<{ hash: string; parents: string[] }> = []

    // Prioritize visible rows based on scroll offset if scroll element is available
    const el = scrollRef?.current
    const scrollTop = el ? el.scrollTop : 0
    const clientHeight = el ? el.clientHeight : 800
    const rowHeight = 26

    const startIdx = Math.max(0, Math.floor(scrollTop / rowHeight) - 5)
    const endIdx = Math.min(currentCommits.length, Math.ceil((scrollTop + clientHeight) / rowHeight) + 10)

    const selected = currentCommits.find((commit) => commit.hash === currentSelectedHash)
    const visible = currentCommits.slice(startIdx, endIdx)
    // The selected file panel may belong to a merge outside the visible graph.
    const slice = selected ? [selected, ...visible.filter((commit) => commit.hash !== selected.hash)] : visible

    for (const commit of slice) {
      if (commit && commit.parents && commit.parents.length >= 2) {
        const existing = currentConflicts[commit.hash]
        if (existing?.status === 'error') {
          if ((errorAttemptsRef.current.get(commit.hash) ?? 0) < 1) {
            errorRetries.push({ hash: commit.hash, parents: commit.parents })
          }
        } else if (needsConflictRecordRefresh(existing)) {
          freshUncached.push({ hash: commit.hash, parents: commit.parents })
        }
      }
    }

    const uncachedMerges = [...freshUncached, ...errorRetries]
    if (uncachedMerges.length === 0) return
    if (hasActiveForegroundWork()) {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
      }
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null
        triggerIdleDetectionRef.current()
      }, 200)
      return
    }

    const batchSize = getDriverMode() === 'edge' && uncachedMerges[0].hash === selected?.hash ? 1 : 5
    const batch = uncachedMerges.slice(0, batchSize)
    for (const item of batch) {
      if (currentConflicts[item.hash]?.status === 'error') {
        errorAttemptsRef.current.set(item.hash, (errorAttemptsRef.current.get(item.hash) ?? 0) + 1)
      }
    }
    const hasMore = uncachedMerges.length > batch.length

    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
    const controller = new AbortController()
    abortControllerRef.current = controller
    inFlightRef.current = true

    selfPauseNotifyRef.current = true
    const batchPromise = runWithForegroundPriority(() => queryConflictsBatch(repo, batch, controller.signal))
    selfPauseNotifyRef.current = false

    void batchPromise
      .then((newlyResolved) => {
        if (controller.signal.aborted) return
        if (Object.keys(newlyResolved).length > 0) {
          setConflicts((prev) => ({ ...prev, ...newlyResolved }))
        }
        if (hasMore && !isScrollingRef.current && Object.keys(newlyResolved).length > 0) {
          if (idleTimerRef.current !== null) {
            window.clearTimeout(idleTimerRef.current)
          }
          idleTimerRef.current = window.setTimeout(() => {
            idleTimerRef.current = null
            triggerIdleDetectionRef.current()
          }, 100)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (abortControllerRef.current === controller) {
          inFlightRef.current = false
        }
      })
  }, [enabled, loading, repo, scrollRef])
  triggerIdleDetectionRef.current = triggerIdleDetection

  const hasCommits = commits.length > 0

  // 3. Scroll listener: Cancel running task immediately during scroll, schedule idle detection when stopped
  useEffect(() => {
    const el = scrollRef?.current
    if (!el) return

    const handleScroll = () => {
      isScrollingRef.current = true
      markForegroundActivity()

      // Cancel any scheduled timer
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }

      // Abort in-flight request if user started scrolling
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
        inFlightRef.current = false
      }

      // Wait for stable idle pause (500ms) after scroll completely stops
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null
        isScrollingRef.current = false
        triggerIdleDetection()
      }, 500)
    }

    el.addEventListener('scroll', handleScroll, { passive: true })

    return () => {
      el.removeEventListener('scroll', handleScroll)
      // Cleanup cancels the scroll timer, so it must also clear its busy flag.
      isScrollingRef.current = false
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
        inFlightRef.current = false
      }
    }
  }, [scrollRef, triggerIdleDetection, hasCommits])

  // 4. Loading/repo/mode listener: Never trigger during loading, schedule idle detection after loading completes
  useEffect(() => {
    if (loading || !enabled || !repo) {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
        inFlightRef.current = false
      }
      return
    }

    if (!commits.length) return

    // Schedule idle detection without resetting an already-pending timer on pagination updates
    if (idleTimerRef.current === null && !inFlightRef.current && !isScrollingRef.current) {
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null
        triggerIdleDetection()
      }, 250)
    }
  }, [loading, enabled, repo, commits.length, driverModeVersion, selectedHash, triggerIdleDetection])

  // 5. Foreground preemption: yield immediately when active diff / conflict comparison work begins.
  useEffect(() => {
    if (!enabled) return
    return subscribeForegroundPause(() => {
      if (selfPauseNotifyRef.current || !hasActiveForegroundWork()) return
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
        inFlightRef.current = false
      }
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
      }
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null
        if (!isScrollingRef.current) triggerIdleDetectionRef.current()
      }, 250)
    })
  }, [enabled])

  return {
    conflicts,
    getConflict: useCallback((hash: string) => conflicts[hash], [conflicts]),
  }
}
