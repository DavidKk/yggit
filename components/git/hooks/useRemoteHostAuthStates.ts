'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { resolvePlatformRepoTarget } from '@/lib/git/platform-api'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import type { GitRemoteSource } from '@/lib/git/types'

export interface RemoteHostAuthState {
  remoteName: string
  remoteUrl: string
  provider: PlatformProvider
  host: string
  origin: string
  authorized: boolean
  username?: string
}

/**
 * Inspect locally stored (file or WebCrypto Vault) host authorization status for each Git remote
 * without issuing external network requests, updating automatically when credentials change.
 */
export function useRemoteHostAuthStates({ remoteUrl, remoteSources }: { remoteUrl?: string; remoteSources?: GitRemoteSource[] }) {
  const mode = typeof getDriverMode === 'function' ? getDriverMode() : 'local'
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const parsedRemotes = useMemo(() => {
    const entries: Array<{ remoteName: string; remoteUrl: string; provider: PlatformProvider; host: string; origin: string }> = []
    for (const source of remoteSources ?? []) {
      const target = resolvePlatformRepoTarget({ remoteUrl: source.url })
      if (!target) continue
      entries.push({
        remoteName: source.name,
        remoteUrl: source.url,
        provider: target.provider,
        host: target.host,
        origin: target.origin,
      })
    }
    if (remoteUrl && !entries.some((item) => item.remoteName === 'origin')) {
      const target = resolvePlatformRepoTarget({ remoteUrl })
      if (target) {
        entries.unshift({
          remoteName: 'origin',
          remoteUrl,
          provider: target.provider,
          host: target.host,
          origin: target.origin,
        })
      }
    }
    return entries
  }, [remoteSources, remoteUrl])

  const hostSignature = useMemo(() => parsedRemotes.map((item) => `${item.remoteName}:${item.provider}:${item.origin}`).join('|'), [parsedRemotes])
  const [authByOriginKey, setAuthByOriginKey] = useState<Record<string, { authorized: boolean; username?: string }>>({})

  const loadStates = useCallback(async () => {
    if (process.env.NODE_ENV === 'test' || parsedRemotes.length === 0) return
    const uniqueHosts = new Map<string, { provider: PlatformProvider; origin: string }>()
    for (const item of parsedRemotes) {
      const key = `${item.provider}::${item.origin.toLowerCase()}`
      if (!uniqueHosts.has(key)) uniqueHosts.set(key, { provider: item.provider, origin: item.origin })
    }

    const results = await Promise.all(
      [...uniqueHosts.entries()].map(async ([key, hostInfo]) => {
        try {
          if (mode === 'local') {
            const search = new URLSearchParams({ host: hostInfo.provider, baseUrl: hostInfo.origin })
            const res = await fetch(`/api/git/credentials?${search.toString()}`)
            const body = (await res.json().catch(() => null)) as { ok?: boolean; hasSavedToken?: boolean; username?: string } | null
            return [key, { authorized: Boolean(body?.ok && body?.hasSavedToken), username: body?.username }] as const
          }
          const cred = await getStoredEdgeGitCredential(hostInfo.origin)
          return [key, { authorized: Boolean(cred?.password), username: cred?.username }] as const
        } catch {
          return [key, { authorized: false }] as const
        }
      })
    )
    if (!mountedRef.current) return
    const next: Record<string, { authorized: boolean; username?: string }> = {}
    for (const [key, val] of results) next[key] = val
    setAuthByOriginKey(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostSignature, mode])

  useEffect(() => {
    void loadStates()
  }, [loadStates])

  useEffect(() => {
    const refresh = () => {
      void loadStates()
    }
    window.addEventListener('yggit:projects_updated', refresh)
    window.addEventListener('yggit:mr_refresh', refresh)
    return () => {
      window.removeEventListener('yggit:projects_updated', refresh)
      window.removeEventListener('yggit:mr_refresh', refresh)
    }
  }, [loadStates])

  return useMemo(() => {
    const map = new Map<string, RemoteHostAuthState>()
    for (const item of parsedRemotes) {
      const key = `${item.provider}::${item.origin.toLowerCase()}`
      const saved = authByOriginKey[key]
      map.set(item.remoteName, {
        ...item,
        authorized: Boolean(saved?.authorized),
        username: saved?.username,
      })
    }
    return map
  }, [authByOriginKey, parsedRemotes])
}
