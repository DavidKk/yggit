'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { clearEdgeGitCredential, getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { getPlatformBranchGovernance, type ResolvedRemotePlatformSource } from '@/lib/git/platform-api'
import type { PlatformAuthStatus, PlatformBranchGovernance } from '@/lib/git/platform-mr-types'

const CLIENT_GOVERNANCE_CACHE_TTL_MS = 3 * 60_000

const sharedGovernanceCache = new Map<string, { governance: PlatformBranchGovernance; expiresAt: number }>()
const inFlightGovernanceRequests = new Map<string, Promise<PlatformBranchGovernance | null>>()

export function clearBranchGovernanceClientCache(prefix?: string): void {
  if (!prefix) {
    sharedGovernanceCache.clear()
    return
  }
  for (const key of sharedGovernanceCache.keys()) {
    if (key.startsWith(prefix)) sharedGovernanceCache.delete(key)
  }
}

async function fetchGovernanceForTarget(params: {
  mode: string
  repo: string
  remoteUrl: string
  origin: string
  cacheKey: string
  forceRefresh?: boolean
}): Promise<PlatformBranchGovernance | null> {
  const { mode, repo, remoteUrl, origin, cacheKey, forceRefresh } = params
  if (!forceRefresh) {
    const cached = sharedGovernanceCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.governance
    }
  }

  const existing = inFlightGovernanceRequests.get(cacheKey)
  if (existing && !forceRefresh) return existing

  const reqPromise = (async (): Promise<PlatformBranchGovernance | null> => {
    try {
      if (mode === 'local') {
        const search = new URLSearchParams({ repo })
        if (remoteUrl) search.set('remoteUrl', remoteUrl)
        if (forceRefresh) search.set('refresh', '1')
        const res = await fetch(`/api/git/mr/governance?${search.toString()}`)
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean
          status?: PlatformAuthStatus
          governance?: PlatformBranchGovernance | null
        } | null
        if (!res.ok || !body?.ok || !body.governance) {
          return null
        }
        sharedGovernanceCache.set(cacheKey, {
          governance: body.governance,
          expiresAt: Date.now() + CLIENT_GOVERNANCE_CACHE_TTL_MS,
        })
        return body.governance
      }

      const cred = await getStoredEdgeGitCredential(origin)
      if (!cred?.password) return null
      const { governance } = await getPlatformBranchGovernance({
        remoteUrl,
        token: cred.password,
        forceRefresh,
        onUnauthorized: () => void clearEdgeGitCredential(origin),
      })
      if (!governance) return null
      sharedGovernanceCache.set(cacheKey, {
        governance,
        expiresAt: Date.now() + CLIENT_GOVERNANCE_CACHE_TTL_MS,
      })
      return governance
    } catch {
      return null
    }
  })().finally(() => {
    inFlightGovernanceRequests.delete(cacheKey)
  })

  inFlightGovernanceRequests.set(cacheKey, reqPromise)
  return reqPromise
}

/**
 * Fetch remote repository branch governance metadata (default branch and protected branch rules)
 * across deduplicated hosting remotes when platform authorization is available.
 * Never prompts for credentials or surfaces errors on unauthenticated/forbidden remotes.
 */
export function useMultiRemoteBranchGovernance({ repo, sources }: { repo?: string; sources: ResolvedRemotePlatformSource[] }) {
  const mode = typeof getDriverMode === 'function' ? getDriverMode() : 'local'
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const targetsSignature = useMemo(() => sources.map((s) => `${s.remoteName}=${s.id}`).join('|'), [sources])
  const [governanceByRemoteId, setGovernanceByRemoteId] = useState<Record<string, PlatformBranchGovernance | null>>({})

  const loadAll = useCallback(
    async (forceRefresh = false) => {
      if (!repo || sources.length === 0 || process.env.NODE_ENV === 'test') {
        if (mountedRef.current) setGovernanceByRemoteId({})
        return
      }

      const results = await Promise.all(
        sources.map(async (source) => {
          const cacheKey = `${mode}::${repo}::${source.target.origin}::${source.target.repoSlug}`
          try {
            const governance = await fetchGovernanceForTarget({
              mode,
              repo,
              remoteUrl: source.remoteUrl,
              origin: source.target.origin,
              cacheKey,
              forceRefresh,
            })
            return [source.id, governance] as const
          } catch {
            return [source.id, null] as const
          }
        })
      )

      if (!mountedRef.current) return
      const next: Record<string, PlatformBranchGovernance | null> = {}
      for (const [id, governance] of results) next[id] = governance
      setGovernanceByRemoteId(next)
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

  const governanceByRemoteName = useMemo(() => {
    const map = new Map<string, PlatformBranchGovernance>()
    for (const source of sources) {
      const governance = governanceByRemoteId[source.id]
      if (!governance) continue
      for (const alias of source.aliasNames) {
        map.set(alias, governance)
      }
    }
    return map
  }, [governanceByRemoteId, sources])

  return { governanceByRemoteName, refreshGovernance: loadAll }
}
