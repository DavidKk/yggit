'use client'

import { useCallback, useEffect, useState } from 'react'

import { readApiErrorMessage } from '@/lib/api-error'
import { useGitDriver } from '@/lib/git/driver'
import { listEdgePlatformCredentials, revokeEdgePlatformAuthorization, verifyAndSaveEdgePlatformPat } from '@/lib/git/edge-platform-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import {
  dispatchPlatformAuthUpdated,
  type ManagedOAuthProviderDefinition,
  normalizePlatformOriginInput,
  type PersonalPlatformCredentialSummary,
  resolveManagedOAuthProviders,
  YGGIT_PLATFORM_AUTH_UPDATED_EVENT,
} from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { getEdgeTeamBindingStatus } from '@/lib/team/edge-client-binding'

export function usePlatformAuthManager() {
  const { mode } = useGitDriver()
  const [definitions, setDefinitions] = useState<ManagedOAuthProviderDefinition[]>(() => resolveManagedOAuthProviders())
  const [credentials, setCredentials] = useState<PersonalPlatformCredentialSummary[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/git/auth/credentials').catch(() => null)
      const body = res?.ok
        ? ((await res.json().catch(() => null)) as {
            ok?: boolean
            definitions?: ManagedOAuthProviderDefinition[]
            credentials?: PersonalPlatformCredentialSummary[]
          } | null)
        : null

      const edgeTeamStatus = mode === 'edge' ? getEdgeTeamBindingStatus() : null
      const resolvedDefs =
        mode === 'edge' && edgeTeamStatus?.connected && edgeTeamStatus.oauthProviders?.length
          ? resolveManagedOAuthProviders(JSON.stringify(edgeTeamStatus.oauthProviders))
          : Array.isArray(body?.definitions) && body.definitions.length > 0
            ? body.definitions
            : resolveManagedOAuthProviders()
      setDefinitions(resolvedDefs)

      if (mode === 'edge') {
        const edgeCreds = await listEdgePlatformCredentials(resolvedDefs)
        setCredentials(edgeCreds)
      } else {
        setCredentials(Array.isArray(body?.credentials) ? body.credentials : [])
      }
    } finally {
      setLoading(false)
    }
  }, [mode])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const onUpdated = () => {
      void refresh()
    }
    window.addEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onUpdated)
  }, [refresh])

  const savePersonalPat = useCallback(
    async (params: { provider: PlatformProvider; origin: string; token: string }): Promise<{ origin: string; username: string }> => {
      const { origin } = normalizePlatformOriginInput(params.origin, params.provider)
      const cleanToken = params.token.trim()
      if (!cleanToken) {
        throw new Error('Personal Access Token is required')
      }

      if (mode === 'edge') {
        const saved = await verifyAndSaveEdgePlatformPat({
          provider: params.provider,
          origin,
          token: cleanToken,
        })
        await refresh()
        return { origin: saved.origin, username: saved.username }
      }

      const res = await fetch('/api/git/auth/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: params.provider, origin, token: cleanToken }),
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        error?: unknown
        origin?: string
        username?: string
        credentials?: PersonalPlatformCredentialSummary[]
      } | null
      if (!res.ok || !body?.ok) {
        throw new Error(readApiErrorMessage(body, `Failed to verify or save credential (${res.status})`))
      }
      if (Array.isArray(body.credentials)) {
        setCredentials(body.credentials)
      } else {
        await refresh()
      }
      clearPlatformApiCache(`${origin}::`)
      clearMrClientCache()
      dispatchPlatformAuthUpdated(origin)
      return { origin: body.origin || origin, username: body.username || origin }
    },
    [mode, refresh]
  )

  const revokeAuthorization = useCallback(
    async (params: { provider?: PlatformProvider; origin: string }): Promise<void> => {
      const { origin } = normalizePlatformOriginInput(params.origin, params.provider)
      if (mode === 'edge') {
        await revokeEdgePlatformAuthorization(origin)
        await refresh()
        return
      }

      const qs = new URLSearchParams({ origin })
      if (params.provider) qs.set('provider', params.provider)
      const res = await fetch(`/api/git/auth/credentials?${qs.toString()}`, { method: 'DELETE' })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        error?: unknown
        credentials?: PersonalPlatformCredentialSummary[]
      } | null
      if (!res.ok || !body?.ok) {
        throw new Error(readApiErrorMessage(body, `Failed to clear authorization (${res.status})`))
      }
      if (Array.isArray(body.credentials)) {
        setCredentials(body.credentials)
      } else {
        await refresh()
      }
      clearPlatformApiCache(`${origin}::`)
      clearMrClientCache()
      dispatchPlatformAuthUpdated(origin)
    },
    [mode, refresh]
  )

  return {
    mode,
    definitions,
    credentials,
    loading,
    refresh,
    savePersonalPat,
    revokeAuthorization,
  }
}
