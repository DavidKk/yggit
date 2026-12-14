'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { clearEdgeGitCredential, getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { listPlatformBranchCiStatuses, type ResolvedRemotePlatformSource, resolvePlatformRepoTarget } from '@/lib/git/platform-api'
import type { BranchCiStatusSummary } from '@/lib/git/platform-mr-types'

const ACTIVE_POLL_INTERVAL_MS = 35_000
const SHARED_CACHE_TTL_MS = 15_000

interface CiBundle {
  branches: Record<string, BranchCiStatusSummary>
  commits: Record<string, BranchCiStatusSummary>
}

const EMPTY_CI_BUNDLE: CiBundle = { branches: {}, commits: {} }

const sharedCiCache = new Map<string, CiBundle & { fetchedAt: number }>()
const inFlightCiRequests = new Map<string, Promise<CiBundle>>()
const ciListeners = new Map<string, Set<(bundle: CiBundle) => void>>()

function notifyListeners(cacheKey: string, bundle: CiBundle) {
  const set = ciListeners.get(cacheKey)
  if (!set) return
  for (const listener of set) listener(bundle)
}

async function fetchCiBundleForTarget(params: {
  mode: 'local' | 'edge'
  repo: string
  remoteUrl?: string
  origin: string
  cacheKey: string
  forceRefresh: boolean
}): Promise<CiBundle> {
  const { mode, repo, remoteUrl, origin, cacheKey, forceRefresh } = params
  if (!forceRefresh) {
    const cached = sharedCiCache.get(cacheKey)
    if (cached && Date.now() - cached.fetchedAt < SHARED_CACHE_TTL_MS) {
      return { branches: cached.branches, commits: cached.commits }
    }
  }

  const existing = inFlightCiRequests.get(cacheKey)
  if (existing) {
    return existing
  }

  const reqPromise = (async (): Promise<CiBundle> => {
    if (mode === 'local') {
      const search = new URLSearchParams({ repo })
      if (remoteUrl) search.set('remoteUrl', remoteUrl)
      if (forceRefresh) search.set('refresh', '1')
      const res = await fetch(`/api/git/mr/ci?${search.toString()}`)
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        branches?: Record<string, BranchCiStatusSummary>
        commits?: Record<string, BranchCiStatusSummary>
      } | null
      return body?.ok ? { branches: body.branches ?? {}, commits: body.commits ?? {} } : EMPTY_CI_BUNDLE
    }

    const cred = await getStoredEdgeGitCredential(origin)
    if (!cred?.password) return EMPTY_CI_BUNDLE
    const res = await listPlatformBranchCiStatuses({
      remoteUrl,
      token: cred.password,
      forceRefresh,
      onUnauthorized: () => void clearEdgeGitCredential(origin),
    })
    return { branches: res.branches, commits: res.commits }
  })()

  inFlightCiRequests.set(cacheKey, reqPromise)
  try {
    const next = await reqPromise
    sharedCiCache.set(cacheKey, { ...next, fetchedAt: Date.now() })
    notifyListeners(cacheKey, next)
    return next
  } finally {
    inFlightCiRequests.delete(cacheKey)
  }
}

/**
 * Fetches latest repository-wide CI/CD pipeline / workflow statuses (indexed by branch name and commit SHA)
 * in a single background async call deferred after initial paint.
 * Shares cached entries & in-flight deduplication across sidebar, commit graph, and commit details,
 * and skips silently when unauthenticated/unsupported so it never forces requests or slows down loading.
 */
export function useBranchCiStatuses({ repo, remoteUrl }: { repo?: string; remoteUrl?: string }) {
  const mode = typeof getDriverMode === 'function' ? getDriverMode() : 'local'
  const target = useMemo(() => resolvePlatformRepoTarget({ remoteUrl }), [remoteUrl])
  const cacheKey = useMemo(() => (repo && target ? `${mode}::${repo}::${target.origin}::${target.repoSlug}` : ''), [mode, repo, target])

  const [bundle, setBundle] = useState<CiBundle>(() => {
    if (!cacheKey) return EMPTY_CI_BUNDLE
    const cached = sharedCiCache.get(cacheKey)
    return cached ? { branches: cached.branches, commits: cached.commits } : EMPTY_CI_BUNDLE
  })
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!cacheKey) return
    let set = ciListeners.get(cacheKey)
    if (!set) {
      set = new Set()
      ciListeners.set(cacheKey, set)
    }
    const listener = (next: CiBundle) => {
      if (mountedRef.current) setBundle(next)
    }
    set.add(listener)
    return () => {
      set?.delete(listener)
      if (set?.size === 0) ciListeners.delete(cacheKey)
    }
  }, [cacheKey])

  const loadCiStatuses = useCallback(
    async (forceRefresh = false) => {
      if (!repo || !target || !cacheKey || process.env.NODE_ENV === 'test') {
        if (mountedRef.current) setBundle(EMPTY_CI_BUNDLE)
        return
      }
      try {
        const next = await fetchCiBundleForTarget({
          mode,
          repo,
          remoteUrl,
          origin: target.origin,
          cacheKey,
          forceRefresh,
        })
        if (mountedRef.current) setBundle(next)
      } catch {
        // Keep previous indicators or empty silently without interrupting workbench flows
      }
    },
    [cacheKey, mode, remoteUrl, repo, target]
  )

  useEffect(() => {
    // Defer initial network request until after main commit graph/panel paint finishes
    const timer = window.setTimeout(() => {
      void loadCiStatuses(false)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadCiStatuses])

  useEffect(() => {
    const onRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ force?: boolean }>).detail
      void loadCiStatuses(Boolean(detail?.force))
    }
    window.addEventListener('yggit:mr_refresh', onRefresh)
    return () => window.removeEventListener('yggit:mr_refresh', onRefresh)
  }, [loadCiStatuses])

  const hasActiveRuns = useMemo(() => Object.values(bundle.branches).some((item) => item.status === 'running' || item.status === 'pending'), [bundle.branches])

  useEffect(() => {
    if (!hasActiveRuns) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadCiStatuses(true)
      }
    }, ACTIVE_POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [hasActiveRuns, loadCiStatuses])

  const ciByBranch = useMemo(() => {
    const map = new Map<string, BranchCiStatusSummary>()
    for (const [key, item] of Object.entries(bundle.branches)) {
      map.set(key, item)
    }
    return map
  }, [bundle.branches])

  const ciBySha = useMemo(() => {
    const map = new Map<string, BranchCiStatusSummary>()
    for (const [key, item] of Object.entries(bundle.commits)) {
      map.set(key.toLowerCase(), item)
    }
    return map
  }, [bundle.commits])

  return {
    ciByBranch,
    ciBySha,
    refreshCi: loadCiStatuses,
  }
}

/**
 * Fetch and aggregate CI status maps across multiple deduplicated platform remotes.
 * Returns a combined `ciByBranch` (preferring primary/newer statuses) plus per-remote-name lookup maps.
 */
export function useMultiRemoteBranchCiStatuses({ repo, sources }: { repo?: string; sources: ResolvedRemotePlatformSource[] }) {
  const mode = typeof getDriverMode === 'function' ? getDriverMode() : 'local'
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const targetsSignature = useMemo(() => sources.map((s) => `${s.remoteName}=${s.id}`).join('|'), [sources])
  const [bundlesByRemoteId, setBundlesByRemoteId] = useState<Record<string, CiBundle>>({})

  const loadAll = useCallback(
    async (forceRefresh = false) => {
      if (!repo || sources.length === 0 || process.env.NODE_ENV === 'test') {
        if (mountedRef.current) setBundlesByRemoteId({})
        return
      }
      const results = await Promise.all(
        sources.map(async (source) => {
          const cacheKey = `${mode}::${repo}::${source.target.origin}::${source.target.repoSlug}`
          try {
            const bundle = await fetchCiBundleForTarget({
              mode,
              repo,
              remoteUrl: source.remoteUrl,
              origin: source.target.origin,
              cacheKey,
              forceRefresh,
            })
            return [source.id, bundle] as const
          } catch {
            return [source.id, EMPTY_CI_BUNDLE] as const
          }
        })
      )
      if (!mountedRef.current) return
      const next: Record<string, CiBundle> = {}
      for (const [id, bundle] of results) next[id] = bundle
      setBundlesByRemoteId(next)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, repo, targetsSignature]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll(false)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadAll])

  useEffect(() => {
    const onRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ force?: boolean }>).detail
      void loadAll(Boolean(detail?.force))
    }
    window.addEventListener('yggit:mr_refresh', onRefresh)
    return () => window.removeEventListener('yggit:mr_refresh', onRefresh)
  }, [loadAll])

  const hasActiveRuns = useMemo(
    () => Object.values(bundlesByRemoteId).some((bundle) => Object.values(bundle.branches).some((item) => item.status === 'running' || item.status === 'pending')),
    [bundlesByRemoteId]
  )

  useEffect(() => {
    if (!hasActiveRuns) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadAll(true)
      }
    }, ACTIVE_POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [hasActiveRuns, loadAll])

  const ciByBranch = useMemo(() => {
    const map = new Map<string, BranchCiStatusSummary>()
    for (const source of sources) {
      const bundle = bundlesByRemoteId[source.id]
      if (!bundle) continue
      for (const [branch, summary] of Object.entries(bundle.branches)) {
        const existing = map.get(branch)
        const summaryActive = summary.status === 'running' || summary.status === 'pending'
        const existingActive = existing?.status === 'running' || existing?.status === 'pending'
        if (
          !existing ||
          (summaryActive && !existingActive && summary.updatedAt >= existing.updatedAt) ||
          (!(existingActive && !summaryActive && existing.updatedAt >= summary.updatedAt) && summary.updatedAt > existing.updatedAt)
        ) {
          map.set(branch, summary)
        }
      }
    }
    return map
  }, [bundlesByRemoteId, sources])

  const ciByRemoteName = useMemo(() => {
    const map = new Map<string, Map<string, BranchCiStatusSummary>>()
    for (const source of sources) {
      const bundle = bundlesByRemoteId[source.id]
      if (!bundle) continue
      const branchMap = new Map<string, BranchCiStatusSummary>(Object.entries(bundle.branches))
      for (const alias of source.aliasNames) {
        map.set(alias, branchMap)
      }
    }
    return map
  }, [bundlesByRemoteId, sources])

  return { ciByBranch, ciByRemoteName, refreshCi: loadAll }
}
