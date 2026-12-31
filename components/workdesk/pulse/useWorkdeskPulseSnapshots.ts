'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { hasUserPlatformTokenForRepo, probeRemoteHostCapability } from '@/lib/git/remote-readonly-client'
import { analyzeRepoMobilePulse } from '@/lib/mobile-app/pulse-analyzer'
import { fetchMobileRepoPulseBundle } from '@/lib/mobile-app/remote-client'
import { recordRecentMobileRepo } from '@/lib/mobile-app/runtime-config'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import {
  buildRepoPulseSnapshot,
  isSnapshotFresh,
  normalizeSnapshotKey,
  persistPulseSnapshots,
  readPulseSnapshots,
  type RepoPulseSummarySnapshot,
  shouldSkipRecomputeForHead,
} from '@/lib/workdesk/pulse-snapshots'
import { upsertRepoBriefs } from '@/lib/workdesk/repo-brief-store'

const SCAN_CONCURRENCY = 2
const MAX_AUTO_SCAN_PER_MOUNT = 12

interface UseWorkdeskPulseSnapshotsOptions {
  enabled: boolean
  repos: MobileRemoteProjectItem[]
  tr: (key: string) => string
}

/**
 * Manages TTL-cached, head-SHA-short-circuited repository pulse summary snapshots.
 * Avoids continuous recalculation by skipping fresh snapshots on mount and short-circuiting unchanged branch heads.
 */
export function useWorkdeskPulseSnapshots({ enabled, repos, tr }: UseWorkdeskPulseSnapshotsOptions) {
  const [snapshots, setSnapshots] = useState<Record<string, RepoPulseSummarySnapshot>>({})
  const [scanningKeys, setScanningKeys] = useState<Set<string>>(() => new Set())
  const [hydrated, setHydrated] = useState(false)

  const attemptedKeysRef = useRef<Set<string>>(new Set())
  const snapshotsRef = useRef<Record<string, RepoPulseSummarySnapshot>>({})
  snapshotsRef.current = snapshots

  useEffect(() => {
    const initial = readPulseSnapshots()
    setSnapshots(initial)
    snapshotsRef.current = initial
    setHydrated(true)
  }, [])

  const upsertSnapshot = useCallback((snapshot: RepoPulseSummarySnapshot) => {
    const key = normalizeSnapshotKey(snapshot.repoKey)
    if (!key) return
    setSnapshots((prev) => {
      const existing = prev[key]
      if (
        existing &&
        existing.headHash === snapshot.headHash &&
        existing.errorCount === snapshot.errorCount &&
        existing.warnCount === snapshot.warnCount &&
        existing.topModules?.[0]?.totalFilesCount !== undefined &&
        Math.abs(existing.scannedAt - snapshot.scannedAt) < 10_000
      ) {
        return prev
      }
      return persistPulseSnapshots({ ...prev, [key]: { ...snapshot, repoKey: key } })
    })
  }, [])

  useEffect(() => {
    if (!enabled || !hydrated || repos.length === 0) return

    const now = Date.now()

    const pending = repos
      .filter((item) => {
        const key = normalizeSnapshotKey(item.httpsUrl || item.repoKey || item.fullPath)
        if (!key || !item.httpsUrl || !/^https?:\/\//i.test(item.httpsUrl)) return false
        if (attemptedKeysRef.current.has(key)) return false
        if (isSnapshotFresh(snapshotsRef.current[key], now)) return false
        return true
      })
      .slice(0, MAX_AUTO_SCAN_PER_MOUNT)

    if (pending.length === 0) return

    let cancelled = false
    const controller = new AbortController()
    let cursor = 0

    const worker = async () => {
      while (!cancelled && cursor < pending.length) {
        const item = pending[cursor++]!
        const key = normalizeSnapshotKey(item.httpsUrl || item.repoKey || item.fullPath)
        if (attemptedKeysRef.current.has(key)) continue
        attemptedKeysRef.current.add(key)

        setScanningKeys((prev) => {
          const next = new Set(prev)
          next.add(key)
          return next
        })

        try {
          const host = new URL(item.httpsUrl).hostname.toLowerCase()
          const [cap, hasToken] = await Promise.all([probeRemoteHostCapability(item.httpsUrl), hasUserPlatformTokenForRepo(item.httpsUrl)])
          const isPublicGitHub = cap.allowed && cap.provider === 'github' && host === 'github.com'
          if (cancelled || !cap.allowed || (!hasToken && !isPublicGitHub)) continue

          const bundleRes = await fetchMobileRepoPulseBundle({ repoUrl: item.httpsUrl, signal: controller.signal })
          if (cancelled) continue

          const headHash = bundleRes.view.commits[0]?.hash || ''
          const existing = snapshotsRef.current[key]

          // Short-circuit: if default branch head SHA is unchanged, bump scannedAt without re-analyzing signals.
          if (shouldSkipRecomputeForHead(existing, headHash)) {
            upsertSnapshot({ ...existing!, scannedAt: Date.now() })
            continue
          }

          const analyzed = analyzeRepoMobilePulse({
            view: bundleRes.view,
            commitChangesByHash: bundleRes.commitChangesByHash,
            teamBranchActivities: bundleRes.teamBranchActivities,
            tr,
          })

          const nextSnap = buildRepoPulseSnapshot({
            item: {
              ...item,
              defaultBranch: bundleRes.view.branch || item.defaultBranch,
            },
            pulse: analyzed,
            headHash,
          })

          upsertSnapshot(nextSnap)
          if (nextSnap.repoDescription) {
            upsertRepoBriefs([
              {
                repoKey: nextSnap.remoteUrl || nextSnap.repoKey,
                repoName: nextSnap.repoName,
                description: nextSnap.repoDescription,
                source: 'platform',
              },
            ])
          }
          recordRecentMobileRepo({
            ...item,
            defaultBranch: nextSnap.defaultBranch,
            updatedAt: bundleRes.view.commits[0]?.date || item.updatedAt,
            flaggedCount: nextSnap.errorCount + nextSnap.warnCount,
          })
        } catch {
          // Ignore transient per-repo background scan failures
        } finally {
          if (!cancelled) {
            setScanningKeys((prev) => {
              if (!prev.has(key)) return prev
              const next = new Set(prev)
              next.delete(key)
              return next
            })
          }
        }
      }
    }

    void Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, pending.length) }, () => worker()))
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [enabled, hydrated, repos, tr, upsertSnapshot])

  const snapshotsList = useMemo(() => Object.values(snapshots), [snapshots])

  return {
    snapshots,
    snapshotsList,
    scanningKeys,
    upsertSnapshot,
  }
}
