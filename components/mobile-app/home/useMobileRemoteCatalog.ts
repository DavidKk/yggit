'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { launchDirectTabOAuth } from '@/lib/git/client-pkce-oauth'
import { listEdgePlatformCredentials } from '@/lib/git/edge-platform-auth'
import { type ManagedOAuthProviderDefinition, resolveManagedOAuthProviders, YGGIT_PLATFORM_AUTH_UPDATED_EVENT } from '@/lib/git/platform-auth-registry'
import { probeRemoteHostCapability } from '@/lib/git/remote-readonly-client'
import { fetchMobileRemoteProjects } from '@/lib/mobile-app/remote-client'
import { readRecentMobileRepos } from '@/lib/mobile-app/runtime-config'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'

export interface UseMobileRemoteCatalogOptions {
  query?: string
  enabled?: boolean
  perPage?: number
}

export function useMobileRemoteCatalog({ query = '', enabled = true, perPage = 20 }: UseMobileRemoteCatalogOptions = {}) {
  const t = useT()
  const notify = useNotification()
  const { status: teamStatus } = useTeamClientBinding()

  const [recentRepos, setRecentRepos] = useState<MobileRemoteProjectItem[]>([])
  const [remoteRepos, setRemoteRepos] = useState<MobileRemoteProjectItem[]>([])
  const [authorizedOrigins, setAuthorizedOrigins] = useState<Set<string>>(new Set())
  const [allowedProviders, setAllowedProviders] = useState<ManagedOAuthProviderDefinition[]>([])
  const [loading, setLoading] = useState(enabled)
  const [authorizingId, setAuthorizingId] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const definitions = useMemo(() => {
    const teamJson = teamStatus.oauthProviders?.length ? JSON.stringify(teamStatus.oauthProviders) : undefined
    return resolveManagedOAuthProviders(teamJson)
  }, [teamStatus.oauthProviders])

  useEffect(() => {
    if (!enabled) return
    setRecentRepos(readRecentMobileRepos())
  }, [enabled, refreshTick])

  useEffect(() => {
    const onAuthUpdated = () => setRefreshTick((n) => n + 1)
    window.addEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onAuthUpdated)
    return () => window.removeEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onAuthUpdated)
  }, [])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const controller = new AbortController()
    const trimmed = query.trim()

    const loadAccessible = async () => {
      setLoading(true)
      try {
        const [creds, capChecks] = await Promise.all([
          listEdgePlatformCredentials(definitions),
          Promise.all(
            definitions.map(async (def) => ({
              def,
              cap: await probeRemoteHostCapability(def.origin),
            }))
          ),
        ])
        if (cancelled) return

        const allowedDefs = capChecks.filter((c) => c.cap.allowed).map((c) => c.def)
        setAllowedProviders(allowedDefs)

        const authedSet = new Set(creds.map((c) => c.origin.toLowerCase()))
        for (const c of capChecks) {
          if (c.cap.allowed && c.cap.hasSessionToken) {
            authedSet.add(c.def.origin.toLowerCase())
          }
        }
        setAuthorizedOrigins(authedSet)

        const targetOrigins = [...new Set(allowedDefs.filter((d) => authedSet.has(d.origin.toLowerCase())).map((d) => d.origin))]
        if (targetOrigins.length === 0) {
          setRemoteRepos([])
          return
        }

        const lists = await Promise.all(
          targetOrigins.map((origin) =>
            fetchMobileRemoteProjects({
              origin,
              search: trimmed || undefined,
              perPage,
              signal: controller.signal,
            }).catch(() => ({ projects: [] as MobileRemoteProjectItem[] }))
          )
        )
        if (cancelled) return

        const merged = lists.flatMap((l) => l.projects)
        merged.sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0))
        setRemoteRepos(merged)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    const timer = window.setTimeout(() => void loadAccessible(), trimmed ? 220 : 0)
    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [definitions, enabled, perPage, query, refreshTick])

  const connectOAuth = useCallback(
    async (def: ManagedOAuthProviderDefinition) => {
      if (!def.clientId || authorizingId) return
      setAuthorizingId(def.id)
      try {
        const fromTeam = Boolean(teamStatus.oauthProviders?.some((p) => p.origin.toLowerCase() === def.origin.toLowerCase() && p.clientId))
        const info = await launchDirectTabOAuth({
          provider: def.provider,
          origin: def.origin,
          host: def.host,
          displayName: def.displayName,
          clientId: def.clientId,
          source: fromTeam ? 'team' : def.source,
          oauthFlow: def.oauthFlow,
        })
        notify.success((t('gitAgent.authConnectedSuccess') || 'Authorized {origin} (@{username})').replace('{origin}', info.origin).replace('{username}', info.username))
        setRefreshTick((n) => n + 1)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg !== 'OAUTH_TAB_CLOSED') notify.error(msg)
      } finally {
        setAuthorizingId(null)
      }
    },
    [authorizingId, notify, t, teamStatus.oauthProviders]
  )

  const unauthedProvidersWithClient = useMemo(
    () => allowedProviders.filter((d) => Boolean(d.clientId) && !authorizedOrigins.has(d.origin.toLowerCase())),
    [allowedProviders, authorizedOrigins]
  )

  return {
    recentRepos,
    remoteRepos,
    loading,
    authorizingId,
    unauthedProvidersWithClient,
    connectOAuth,
    refresh: () => setRefreshTick((n) => n + 1),
  }
}

export function formatMobileRelativeTime(dateStr?: string): string {
  if (!dateStr) return ''
  const ts = Date.parse(dateStr)
  if (!Number.isFinite(ts)) return ''
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000))
  if (diffMin < 1) return 'now'
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  const diffDay = Math.round(diffHr / 24)
  if (diffDay < 30) return `${diffDay}d`
  return `${Math.round(diffDay / 30)}mo`
}
