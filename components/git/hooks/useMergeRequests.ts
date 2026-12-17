'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { clearEdgeGitCredential, clearEdgeOAuthAppConfig, defaultGitAuthUsername, getStoredEdgeGitCredential, requestEdgeGitAuth, saveEdgeGitCredential } from '@/lib/git/edge-auth'
import {
  buildMrDetailCacheKey,
  buildMrListCacheKey,
  clearMrClientCache,
  deduplicateMrDetailRequest,
  isMrDetailCacheFresh,
  isMrListCacheFresh,
  readCachedMrDetail,
  readCachedMrList,
  writeCachedMrDetail,
  writeCachedMrList,
} from '@/lib/git/mr-client-cache'
import {
  clearPlatformApiCache,
  getPlatformMergeRequestDetail,
  listPlatformMergeRequests,
  PlatformApiError,
  probePlatformStatus,
  resolvePlatformRepoTarget,
} from '@/lib/git/platform-api'
import { dispatchPlatformAuthUpdated, YGGIT_PLATFORM_AUTH_UPDATED_EVENT } from '@/lib/git/platform-auth-registry'
import type { MrListScope, PlatformAuthStatus, PlatformMergeRequestDetail, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import { useGitUiPref } from '@/lib/git/ui-prefs'

function isMrListScope(value: unknown): value is MrListScope {
  return value === 'current' || value === 'mine' || value === 'open'
}

export interface UseMergeRequestsOptions {
  repo?: string
  remoteUrl?: string
  remoteName?: string
  currentBranch?: string
  scopeOverride?: MrListScope
  queryOverride?: string
  /** Lazy load trigger: only fetches remote PR/MR list when true (e.g. sidebar section expanded). */
  enabled?: boolean
}

export function useMergeRequests({ repo, remoteUrl, remoteName, currentBranch, scopeOverride, queryOverride, enabled = false }: UseMergeRequestsOptions) {
  const mode = getDriverMode()
  const [status, setStatus] = useState<PlatformAuthStatus>({ state: 'unsupported', reason: 'local_only' })
  const [items, setItems] = useState<PlatformMergeRequestSummary[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [internalScope, setScope] = useGitUiPref<MrListScope>('git.mr.scope', 'current', isMrListScope)
  const [internalQuery, setQuery] = useState('')
  const scope = scopeOverride ?? internalScope
  const query = queryOverride !== undefined ? queryOverride : internalQuery
  const mountedRef = useRef(true)
  const statusStateRef = useRef<PlatformAuthStatus['state']>(status.state)
  statusStateRef.current = status.state

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const target = useMemo(() => resolvePlatformRepoTarget({ remoteUrl }), [remoteUrl])

  const loadList = useCallback(
    async (opts?: { forceRefresh?: boolean; nextScope?: MrListScope }) => {
      if (!repo || process.env.NODE_ENV === 'test') return
      const activeScope = opts?.nextScope ?? scope
      const cacheKey = buildMrListCacheKey({ mode, repo, scope: activeScope, branch: currentBranch, query, remoteUrl })
      const cached = readCachedMrList(cacheKey)
      if (cached && mountedRef.current) {
        setStatus(cached.status)
        setItems(cached.items)
        setTotalCount(cached.totalCount)
        setError('')
        setLoading(false)
      }
      if (!opts?.forceRefresh && cached && isMrListCacheFresh(cached)) {
        return
      }
      if (!target) {
        if (mountedRef.current) {
          setStatus({ state: 'unsupported', reason: remoteUrl ? 'unknown_remote' : 'local_only' })
          setItems([])
          setTotalCount(0)
        }
        return
      }

      if (!cached && mountedRef.current) setLoading(true)
      setError('')
      try {
        if (mode === 'local') {
          const search = new URLSearchParams({ repo, scope: activeScope })
          if (remoteUrl) search.set('remoteUrl', remoteUrl)
          if (activeScope === 'current' && currentBranch) search.set('branch', currentBranch)
          if (query.trim()) search.set('q', query.trim())
          if (opts?.forceRefresh) search.set('refresh', '1')
          const res = await fetch(`/api/git/mr/list?${search.toString()}`)
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean
            status?: PlatformAuthStatus
            items?: PlatformMergeRequestSummary[]
            totalCount?: number
            errorMessage?: string
            error?: { message?: string }
          } | null
          if (!mountedRef.current) return
          if (body?.status) setStatus(body.status)
          if (!res.ok || !body?.ok) {
            setError(body?.error?.message || `HTTP ${res.status}`)
            return
          }
          if (body.errorMessage) {
            setItems([])
            setTotalCount(0)
            setError(body.errorMessage)
            return
          }
          const rawItems = Array.isArray(body.items) ? body.items : []
          const nextItems = rawItems.map((item) => ({
            ...item,
            ...(remoteUrl && !item.remoteUrl ? { remoteUrl } : {}),
            ...(remoteName && !item.remoteName ? { remoteName } : {}),
          }))
          const nextTotal = typeof body.totalCount === 'number' ? body.totalCount : nextItems.length
          setItems(nextItems)
          setTotalCount(nextTotal)
          if (body.status?.state === 'ready') {
            writeCachedMrList(cacheKey, { status: body.status, items: nextItems, totalCount: nextTotal })
          } else if (body.status?.state === 'unauthenticated') {
            clearMrClientCache(repo)
          }
          return
        }

        const cred = await getStoredEdgeGitCredential(target.origin)
        const nextStatus = await probePlatformStatus({
          remoteUrl,
          token: cred?.password,
          onUnauthorized: () => void clearEdgeGitCredential(target.origin),
        })
        if (!mountedRef.current) return
        setStatus(nextStatus)
        if (nextStatus.state !== 'ready') {
          setItems([])
          setTotalCount(0)
          if (nextStatus.state === 'unauthenticated') clearMrClientCache(repo)
          return
        }

        const needsTotalQuery = activeScope !== 'open' || Boolean(query.trim())
        const [{ items: remoteItems }, allOpen] = await Promise.all([
          listPlatformMergeRequests({
            remoteUrl,
            token: cred?.password,
            scope: activeScope,
            branch: activeScope === 'current' ? currentBranch : undefined,
            query: query.trim() || undefined,
            username: nextStatus.username,
            forceRefresh: opts?.forceRefresh,
            onUnauthorized: () => void clearEdgeGitCredential(target.origin),
          }),
          needsTotalQuery
            ? listPlatformMergeRequests({
                remoteUrl,
                token: cred?.password,
                scope: 'open',
                state: 'open',
                forceRefresh: opts?.forceRefresh,
                onUnauthorized: () => void clearEdgeGitCredential(target.origin),
              }).catch(() => null)
            : Promise.resolve(null),
        ])
        if (mountedRef.current) {
          const taggedItems = remoteItems.map((item) => ({
            ...item,
            ...(remoteUrl ? { remoteUrl } : {}),
            ...(remoteName ? { remoteName } : {}),
          }))
          const nextTotal = allOpen ? allOpen.items.length : taggedItems.length
          setItems(taggedItems)
          setTotalCount(nextTotal)
          writeCachedMrList(cacheKey, { status: nextStatus, items: taggedItems, totalCount: nextTotal })
        }
      } catch (err) {
        if (!mountedRef.current) return
        if (err instanceof PlatformApiError && err.code === 'RATE_LIMITED' && target) {
          setStatus({
            state: 'rate_limited',
            provider: target.provider,
            host: target.host,
            retryAfterSec: err.retryAfterSec ?? 60,
            resetAt: err.resetAt ?? Date.now() + 60_000,
          })
          return
        }
        setError(err instanceof Error ? err.message : 'Failed to load PR/MR list')
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    },
    [repo, scope, target, mode, currentBranch, query, remoteUrl, remoteName]
  )

  useEffect(() => {
    if (!enabled) return
    void loadList()
    const onProjectsUpdated = () => {
      clearMrClientCache(repo)
      void loadList({ forceRefresh: true })
    }
    const onMrRefresh = (event: Event) => {
      const force = Boolean((event as CustomEvent<{ force?: boolean }>).detail?.force)
      if (force) clearMrClientCache(repo)
      void loadList({ forceRefresh: force })
    }
    const autoInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && statusStateRef.current === 'ready') {
        // Revalidate via server cache / ETag without bypassing rate-limit protection.
        void loadList({ forceRefresh: false })
      }
    }, 300_000)
    window.addEventListener('yggit:projects_updated', onProjectsUpdated)
    window.addEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onProjectsUpdated)
    window.addEventListener('yggit:mr_refresh', onMrRefresh)
    return () => {
      window.clearInterval(autoInterval)
      window.removeEventListener('yggit:projects_updated', onProjectsUpdated)
      window.removeEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onProjectsUpdated)
      window.removeEventListener('yggit:mr_refresh', onMrRefresh)
    }
  }, [enabled, loadList, repo])

  const loadDetail = useCallback(
    async (lookup: {
      number?: number
      commitHash?: string
      branch?: string
      remoteUrl?: string
      remoteName?: string
      forceRefresh?: boolean
    }): Promise<PlatformMergeRequestDetail | null> => {
      const effectiveRemoteUrl = lookup.remoteUrl ?? remoteUrl
      const effectiveRemoteName = lookup.remoteName ?? remoteName
      const effectiveTarget = effectiveRemoteUrl ? resolvePlatformRepoTarget({ remoteUrl: effectiveRemoteUrl }) : target
      if (!repo || !effectiveTarget || process.env.NODE_ENV === 'test') return null
      const detailKey = buildMrDetailCacheKey({
        mode,
        repo,
        remoteUrl: effectiveRemoteUrl,
        commitHash: lookup.commitHash,
        number: lookup.number,
        branch: lookup.branch,
      })
      const cached = readCachedMrDetail(detailKey)
      if (!lookup.forceRefresh && cached && isMrDetailCacheFresh(cached)) {
        return cached.detail
      }
      return deduplicateMrDetailRequest(lookup.forceRefresh ? `${detailKey}:force` : detailKey, async () => {
        try {
          if (mode === 'local') {
            const search = new URLSearchParams({ repo })
            if (effectiveRemoteUrl) search.set('remoteUrl', effectiveRemoteUrl)
            if (lookup.number) search.set('number', String(lookup.number))
            if (lookup.commitHash) search.set('commit', lookup.commitHash)
            if (lookup.branch) search.set('branch', lookup.branch)
            if (lookup.forceRefresh) search.set('refresh', '1')
            const res = await fetch(`/api/git/mr/detail?${search.toString()}`)
            const body = (await res.json().catch(() => null)) as {
              ok?: boolean
              status?: PlatformAuthStatus
              detail?: PlatformMergeRequestDetail | null
            } | null
            if (body?.status && mountedRef.current && (!lookup.remoteUrl || lookup.remoteUrl === remoteUrl)) setStatus(body.status)
            const nextDetail = body?.detail
              ? {
                  ...body.detail,
                  ...(effectiveRemoteUrl && !body.detail.remoteUrl ? { remoteUrl: effectiveRemoteUrl } : {}),
                  ...(effectiveRemoteName && !body.detail.remoteName ? { remoteName: effectiveRemoteName } : {}),
                }
              : null
            if (body?.ok && body?.status?.state === 'ready') {
              writeCachedMrDetail(detailKey, nextDetail)
            } else if (body?.status?.state === 'unauthenticated') {
              clearMrClientCache(repo)
            }
            return nextDetail
          }

          const cred = await getStoredEdgeGitCredential(effectiveTarget.origin)
          if (!cred?.password) return null
          const { detail } = await getPlatformMergeRequestDetail({
            remoteUrl: effectiveRemoteUrl,
            token: cred.password,
            number: lookup.number,
            commitHash: lookup.commitHash,
            branch: lookup.branch,
            forceRefresh: lookup.forceRefresh,
            onUnauthorized: () => void clearEdgeGitCredential(effectiveTarget.origin),
          })
          const taggedDetail = detail
            ? {
                ...detail,
                ...(effectiveRemoteUrl ? { remoteUrl: effectiveRemoteUrl } : {}),
                ...(effectiveRemoteName ? { remoteName: effectiveRemoteName } : {}),
              }
            : null
          writeCachedMrDetail(detailKey, taggedDetail)
          return taggedDetail
        } catch {
          return cached?.detail ?? null
        }
      })
    },
    [repo, target, mode, remoteUrl, remoteName]
  )

  const revokeAuthorization = useCallback(async (): Promise<boolean> => {
    if (!target) return false
    try {
      if (typeof window !== 'undefined') {
        localStorage.removeItem(`yggit.mr.oauth.clientId:${target.host}`)
        localStorage.removeItem(`yggit.git.auth.username:${target.host}`)
      }
    } catch {
      // Ignore storage failures
    }
    if (mode === 'local') {
      const search = new URLSearchParams({ host: target.provider, baseUrl: target.origin })
      const [credRes] = await Promise.all([
        fetch(`/api/git/credentials?${search.toString()}`, { method: 'DELETE' }),
        fetch(`/api/git/mr/oauth/config?provider=${encodeURIComponent(target.provider)}&origin=${encodeURIComponent(target.origin)}&mode=local`, {
          method: 'DELETE',
        }).catch(() => undefined),
      ])
      if (!credRes.ok) return false
    } else {
      await clearEdgeGitCredential(target.origin)
      await clearEdgeOAuthAppConfig(target.origin).catch(() => undefined)
    }
    clearPlatformApiCache(`${target.origin}::`)
    clearMrClientCache(repo)
    dispatchPlatformAuthUpdated(target.origin)
    setError('')
    await loadList({ forceRefresh: true })
    return true
  }, [target, mode, repo, loadList])

  const authorize = useCallback(
    async (reasonHint?: string, onError?: (message: string) => void, onSwitchToOAuth?: () => void, authorized = statusStateRef.current === 'ready'): Promise<boolean> => {
      if (!target) return false
      const response = await requestEdgeGitAuth({
        id: `platform-mr-${target.host}-${Date.now()}`,
        mode,
        protocol: target.origin.startsWith('http://') ? 'http' : 'https',
        operation: 'fetch',
        remoteName: remoteName || 'origin',
        remoteUrl: remoteUrl || target.origin,
        origin: target.origin,
        host: target.host,
        path: target.repoSlug,
        defaultUsername: defaultGitAuthUsername(target.host),
        isRetry: false,
        reason: reasonHint,
        canSwitchToOAuth: Boolean(onSwitchToOAuth),
        authorized,
        onRevoke: revokeAuthorization,
      })
      if (response.cancelled) {
        if (response.switchToOAuth) onSwitchToOAuth?.()
        return false
      }
      if (!response.reuseSaved && !response.password.trim()) return false

      if (mode === 'local') {
        const res = await fetch('/api/git/credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            host: target.provider,
            baseUrl: target.origin,
            token: response.password.trim(),
            username: response.username.trim(),
            reuseSaved: Boolean(response.reuseSaved),
            hostOnly: true,
          }),
        })
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
          const msg = body?.error?.message || 'Authorization failed'
          setError(msg)
          onError?.(msg)
          return false
        }
      } else {
        await saveEdgeGitCredential(target.origin, { username: response.username, password: response.password }, response.remember)
      }

      clearPlatformApiCache(`${target.origin}::`)
      clearMrClientCache(repo)
      await loadList({ forceRefresh: true })
      return true
    },
    [target, mode, remoteUrl, remoteName, repo, loadList, revokeAuthorization]
  )

  return {
    supported: Boolean(target),
    target,
    status,
    items,
    totalCount,
    loading,
    error,
    scope,
    setScope,
    query,
    setQuery,
    refresh: () => loadList({ forceRefresh: true }),
    loadDetail,
    authorize,
    revokeAuthorization,
  }
}
