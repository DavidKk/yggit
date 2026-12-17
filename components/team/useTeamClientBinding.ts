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
  const [status, setStatus] = useState<ClientTeamBindingStatus>({ connected: false })
  const [loading, setLoading] = useState(canQueryLocalTeamApi)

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
      data?: { status?: ClientTeamBindingStatus }
    } | null
    const resolvedStatus = body?.status ?? body?.data?.status
    if (!res.ok || !body?.ok || !resolvedStatus) {
      throw new Error(extractApiErrorMessage(body?.error, `HTTP ${res.status}`))
    }
    syncWorkspaceScopeFromTeamStatus(resolvedStatus)
    setStatus(resolvedStatus)
    dispatchTeamBindingUpdated()
    return resolvedStatus
  }, [])

  const disconnect = useCallback(async () => {
    const res = await fetch('/api/team/client', { method: 'DELETE' })
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      status?: ClientTeamBindingStatus
      data?: { status?: ClientTeamBindingStatus }
    } | null
    const resolvedStatus = body?.status ?? body?.data?.status
    if (res.ok && resolvedStatus) {
      syncWorkspaceScopeFromTeamStatus(resolvedStatus)
      setStatus(resolvedStatus)
    } else {
      syncWorkspaceScopeFromTeamStatus({ connected: false })
      setStatus({ connected: false })
    }
    dispatchTeamBindingUpdated()
  }, [])

  const debugMode = useTeamDebugOverride()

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

  return {
    status: effectiveStatus,
    debugMode,
    loading,
    isTeamAdmin,
    isModelLocked,
    isRuleLocked,
    probeServer,
    bootstrapAdmin: (params: { serverOrigin: string; setupToken: string; username: string; password: string }) => postAction({ action: 'bootstrap', ...params }),
    loginTeam: (params: { serverOrigin: string; username: string; password: string }) => postAction({ action: 'login', ...params }),
    connectWithToken: (params: { serverOrigin: string; token: string }) => postAction({ action: 'token', ...params }),
    syncPolicy: () => postAction({ action: 'sync' }),
    pauseTeam: () => postAction({ action: 'pause' }),
    resumeTeam: () => postAction({ action: 'resume' }),
    logoutTeam: () => postAction({ action: 'logout' }),
    disconnect,
  }
}
