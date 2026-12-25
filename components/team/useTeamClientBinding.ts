'use client'

import { useCallback, useEffect, useState } from 'react'

import { ROLE_PERMISSIONS } from '@/lib/auth/types'
import { useGitDriver } from '@/lib/git/driver'
import { dispatchPlatformAuthUpdated } from '@/lib/git/platform-auth-registry'
import { isCloudBuild } from '@/lib/git/route-mode'
import { notifyManagedTeamSkillsUpdated } from '@/lib/skills/storage'
import { syncWorkspaceScopeFromTeamStatus } from '@/lib/team/scoped-user-config'
import { useTeamDebugOverride } from '@/lib/team/team-debug'
import type { ClientTeamBindingStatus, TeamHealthResponse } from '@/lib/team/types'

export const YGGIT_TEAM_BINDING_UPDATED_EVENT = 'yggit:team_binding_updated'

const TEAM_AUTO_SYNC_INTERVAL_MS = 3 * 60 * 1000
const TEAM_FOCUS_SYNC_MIN_GAP_MS = 60 * 1000
let lastAutoSyncAt = 0
let inFlightAutoSync: Promise<void> | null = null
let cachedClientBindingStatus: ClientTeamBindingStatus | null = null
let cachedClientBindingLoaded = false

export function getCachedTeamClientBindingStatus(): ClientTeamBindingStatus | null {
  return cachedClientBindingStatus
}

export function dispatchTeamBindingUpdated(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(YGGIT_TEAM_BINDING_UPDATED_EVENT))
  dispatchPlatformAuthUpdated()
}

type ApiErrorField = string | { code?: string; message?: string } | undefined

function extractApiErrorMessage(error: ApiErrorField, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.trim()) {
    return error.message
  }
  return fallback
}

export function useTeamClientBinding() {
  const { isEdge } = useGitDriver()
  const isAdminPath = typeof window !== 'undefined' && (window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/'))
  const canQueryLocalTeamApi = (!isEdge || isAdminPath) && !isCloudBuild()
  const isTestEnv = process.env.NODE_ENV === 'test'
  const [status, setStatus] = useState<ClientTeamBindingStatus>(() => (!isTestEnv && cachedClientBindingStatus ? cachedClientBindingStatus : { connected: false }))
  const [loading, setLoading] = useState(() => (canQueryLocalTeamApi ? (isTestEnv ? true : !cachedClientBindingLoaded) : false))

  const loadStatus = useCallback(
    async (refresh = false) => {
      const onAdminNow = typeof window !== 'undefined' && (window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/'))
      if ((isEdge && !onAdminNow) || isCloudBuild() || process.env.NODE_ENV === 'test') {
        setLoading(false)
        return
      }
      try {
        const res = await fetch(`/api/team/client${refresh ? '?refresh=1' : ''}`)
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean
          status?: ClientTeamBindingStatus
          data?: { status?: ClientTeamBindingStatus }
        } | null
        const resolvedStatus = body?.status ?? body?.data?.status
        if (res.ok && body?.ok && resolvedStatus) {
          cachedClientBindingStatus = resolvedStatus
          cachedClientBindingLoaded = true
          syncWorkspaceScopeFromTeamStatus(resolvedStatus)
          setStatus(resolvedStatus)
        }
      } finally {
        setLoading(false)
      }
    },
    [isEdge]
  )

  useEffect(() => {
    void loadStatus(false)
    const onUpdated = () => void loadStatus(false)
    window.addEventListener(YGGIT_TEAM_BINDING_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(YGGIT_TEAM_BINDING_UPDATED_EVENT, onUpdated)
  }, [loadStatus])

  const debugMode = useTeamDebugOverride()

  useEffect(() => {
    if (!status.connected || status.paused || debugMode !== 'real' || isEdge || isCloudBuild() || process.env.NODE_ENV === 'test') {
      return
    }
    const triggerBackgroundSync = (minGapMs: number) => {
      const now = Date.now()
      if (inFlightAutoSync || now - lastAutoSyncAt < minGapMs) return
      lastAutoSyncAt = now
      inFlightAutoSync = loadStatus(true)
        .then(() => {
          dispatchTeamBindingUpdated()
        })
        .catch(() => {
          // Keep current cached policy on transient background sync errors
        })
        .finally(() => {
          inFlightAutoSync = null
        })
    }
    const intervalId = window.setInterval(() => triggerBackgroundSync(TEAM_AUTO_SYNC_INTERVAL_MS), 60_000)
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        triggerBackgroundSync(TEAM_FOCUS_SYNC_MIN_GAP_MS)
      }
    }
    window.addEventListener('focus', onFocusOrVisible)
    document.addEventListener('visibilitychange', onFocusOrVisible)
    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', onFocusOrVisible)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
    }
  }, [debugMode, isEdge, loadStatus, status.connected, status.paused])

  const probeProfiles = useCallback(async (): Promise<{ profiles: Record<string, boolean>; origins: Record<string, boolean> }> => {
    const res = await fetch('/api/team/client?probeProfiles=1')
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      profiles?: Record<string, boolean>
      origins?: Record<string, boolean>
      data?: { profiles?: Record<string, boolean>; origins?: Record<string, boolean> }
    } | null
    const profiles = body?.profiles ?? body?.data?.profiles ?? {}
    const origins = body?.origins ?? body?.data?.origins ?? {}
    return { profiles, origins }
  }, [])

  const probeServer = useCallback(async (serverOrigin: string): Promise<{ origin: string; health: TeamHealthResponse }> => {
    const res = await fetch(`/api/team/client?probeOrigin=${encodeURIComponent(serverOrigin.trim())}`)
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      error?: ApiErrorField
      origin?: string
      health?: TeamHealthResponse
      data?: { origin: string; health: TeamHealthResponse }
    } | null
    const resolved = body?.origin && body?.health ? { origin: body.origin, health: body.health } : body?.data
    if (!res.ok || !body?.ok || !resolved) {
      throw new Error(extractApiErrorMessage(body?.error, `HTTP ${res.status}`))
    }
    return resolved
  }, [])

  const postAction = useCallback(async (payload: Record<string, unknown>): Promise<ClientTeamBindingStatus> => {
    const res = await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      error?: ApiErrorField
      status?: ClientTeamBindingStatus
      data?: { status?: ClientTeamBindingStatus; profileId?: string; serverOrigin?: string }
    } | null
    const resolvedStatus = body?.status ?? body?.data?.status
    if (!res.ok || !body?.ok || !resolvedStatus) {
      if (resolvedStatus) {
        if (process.env.NODE_ENV !== 'test') {
          cachedClientBindingStatus = resolvedStatus
          cachedClientBindingLoaded = true
        }
        syncWorkspaceScopeFromTeamStatus(resolvedStatus)
        setStatus(resolvedStatus)
        dispatchTeamBindingUpdated()
      }
      const err = new Error(extractApiErrorMessage(body?.error, `HTTP ${res.status}`)) as Error & {
        code?: string
        profileId?: string
        serverOrigin?: string
      }
      if (body?.error && typeof body.error === 'object' && body.error.code) {
        err.code = body.error.code
      }
      if (body?.data?.profileId) err.profileId = body.data.profileId
      if (body?.data?.serverOrigin) err.serverOrigin = body.data.serverOrigin
      throw err
    }
    if (process.env.NODE_ENV !== 'test') {
      cachedClientBindingStatus = resolvedStatus
      cachedClientBindingLoaded = true
    }
    syncWorkspaceScopeFromTeamStatus(resolvedStatus)
    setStatus(resolvedStatus)
    dispatchTeamBindingUpdated()
    return resolvedStatus
  }, [])

  const disconnect = useCallback(async (profileId?: string) => {
    const res = await fetch(profileId ? `/api/team/client?profileId=${encodeURIComponent(profileId)}` : '/api/team/client', { method: 'DELETE' })
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      status?: ClientTeamBindingStatus
      data?: { status?: ClientTeamBindingStatus }
    } | null
    const resolvedStatus = body?.status ?? body?.data?.status
    if (res.ok && resolvedStatus) {
      if (process.env.NODE_ENV !== 'test') {
        cachedClientBindingStatus = resolvedStatus
        cachedClientBindingLoaded = true
      }
      syncWorkspaceScopeFromTeamStatus(resolvedStatus)
      setStatus(resolvedStatus)
    } else {
      const emptyStatus: ClientTeamBindingStatus = { connected: false, profiles: [] }
      if (process.env.NODE_ENV !== 'test') {
        cachedClientBindingStatus = emptyStatus
        cachedClientBindingLoaded = true
      }
      syncWorkspaceScopeFromTeamStatus(emptyStatus)
      setStatus(emptyStatus)
    }
    dispatchTeamBindingUpdated()
  }, [])

  const effectiveStatus: ClientTeamBindingStatus =
    debugMode === 'needs-setup' || debugMode === 'login'
      ? { connected: false }
      : debugMode === 'personal'
        ? {
            connected: false,
            paused: true,
            serverOrigin: status.serverOrigin || 'http://localhost:9010',
            savedUser: status.user || {
              id: 'debug-personal',
              username: 'personal-preview',
              displayName: 'Personal Mode',
              role: 'developer',
              permissions: [...ROLE_PERMISSIONS.developer],
              source: 'builtin',
              disabled: false,
              createdAt: new Date(0).toISOString(),
              updatedAt: new Date(0).toISOString(),
            },
          }
        : debugMode === 'member' || debugMode === 'member-open'
          ? {
              connected: true,
              paused: false,
              serverOrigin: status.serverOrigin || 'http://localhost:9010',
              user: {
                id: 'debug-member',
                username: status.user?.username || 'member-preview',
                displayName: status.user?.displayName || 'Member Preview',
                role: 'developer',
                permissions: [...ROLE_PERMISSIONS.developer],
                source: 'builtin',
                disabled: false,
                createdAt: new Date(0).toISOString(),
                updatedAt: new Date(0).toISOString(),
              },
              llmGateway: status.llmGateway,
              oauthProviders: status.oauthProviders,
              governance: {
                lockPersonalModels: debugMode === 'member',
                lockPersonalRules: debugMode === 'member',
                mandatorySecretScan: status.governance?.mandatorySecretScan ?? true,
                mandatoryCaseCollisionGuard: status.governance?.mandatoryCaseCollisionGuard ?? true,
                teamSkills: status.governance?.teamSkills || [],
                mrCheckRules: status.governance?.mrCheckRules || [],
              },
            }
          : status

  const isTeamAdmin = Boolean(effectiveStatus.connected && effectiveStatus.user?.role === 'admin')
  const isPersonalModelControlledByTeam = Boolean(effectiveStatus.connected && effectiveStatus.governance?.lockPersonalModels !== false)
  const isPersonalRuleControlledByTeam = Boolean(effectiveStatus.connected && effectiveStatus.governance?.lockPersonalRules !== false)
  const isModelLocked = Boolean(
    effectiveStatus.connected && effectiveStatus.user && effectiveStatus.user.role !== 'admin' && effectiveStatus.governance?.lockPersonalModels !== false
  )
  const isRuleLocked = Boolean(
    effectiveStatus.connected && effectiveStatus.user && effectiveStatus.user.role !== 'admin' && effectiveStatus.governance?.lockPersonalRules !== false
  )

  useEffect(() => {
    if (effectiveStatus.connected) {
      notifyManagedTeamSkillsUpdated(effectiveStatus.governance?.teamSkills || [])
    } else if (!loading) {
      notifyManagedTeamSkillsUpdated([])
    }
  }, [effectiveStatus.connected, effectiveStatus.governance?.teamSkills, loading])

  const getWebAuthnLoginOptions = useCallback(async (params: { serverOrigin: string; rpId: string; username?: string }) => {
    const res = await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'webauthn-options', ...params }),
    })
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      error?: ApiErrorField
      challengeId?: string
      options?: Record<string, unknown>
      data?: { challengeId: string; options: Record<string, unknown> }
    } | null
    const resolved = body?.challengeId && body?.options ? { challengeId: body.challengeId, options: body.options } : body?.data
    if (!res.ok || !body?.ok || !resolved) {
      throw new Error(extractApiErrorMessage(body?.error, `HTTP ${res.status}`))
    }
    return resolved
  }, [])

  return {
    status: effectiveStatus,
    debugMode,
    loading,
    isTeamAdmin,
    isPersonalModelControlledByTeam,
    isPersonalRuleControlledByTeam,
    isModelLocked,
    isRuleLocked,
    probeProfiles,
    probeServer,
    bootstrapAdmin: (params: { serverOrigin: string; setupToken: string; username: string; password: string; label?: string; profileId?: string }) =>
      postAction({ action: 'bootstrap', ...params }),
    loginTeam: (params: { serverOrigin: string; username: string; password: string; totpCode?: string; clientLabel?: string; label?: string; profileId?: string }) =>
      postAction({ action: 'login', ...params }),
    getWebAuthnLoginOptions,
    loginWithWebAuthn: (params: {
      serverOrigin: string
      challengeId: string
      response: unknown
      expectedOrigin: string
      expectedRPID?: string
      clientLabel?: string
      label?: string
      profileId?: string
    }) => postAction({ action: 'webauthn-login', ...params }),
    connectWithToken: (params: { serverOrigin: string; token: string; label?: string; profileId?: string }) => postAction({ action: 'token', ...params }),
    switchProfile: (targetProfileId: string) => postAction({ action: 'switch', targetProfileId }),
    renameProfile: (profileId: string, label: string) => postAction({ action: 'rename-profile', profileId, label }),
    logoutProfile: (profileId: string) => postAction({ action: 'logout-profile', profileId }),
    removeProfile: (profileId: string) => postAction({ action: 'remove-profile', profileId }),
    syncPolicy: () => postAction({ action: 'sync' }),
    pauseTeam: () => postAction({ action: 'pause' }),
    resumeTeam: () => postAction({ action: 'resume' }),
    logoutTeam: () => postAction({ action: 'logout' }),
    disconnect,
  }
}
