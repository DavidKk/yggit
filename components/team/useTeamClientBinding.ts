'use client'

import { useCallback, useEffect, useState } from 'react'

import { useGitDriver } from '@/lib/git/driver'
import { dispatchPlatformAuthUpdated } from '@/lib/git/platform-auth-registry'
import { isCloudBuild } from '@/lib/git/route-mode'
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
      setStatus(resolvedStatus)
    } else {
      setStatus({ connected: false })
    }
    dispatchTeamBindingUpdated()
  }, [])

  const isTeamAdmin = Boolean(status.connected && status.user?.role === 'admin')
  const isModelLocked = Boolean(status.connected && status.user && status.user.role !== 'admin' && status.governance?.lockPersonalModels !== false)
  const isRuleLocked = Boolean(status.connected && status.user && status.user.role !== 'admin' && status.governance?.lockPersonalRules !== false)

  return {
    status,
    loading,
    isTeamAdmin,
    isModelLocked,
    isRuleLocked,
    probeServer,
    bootstrapAdmin: (params: { serverOrigin: string; setupToken: string; username: string; password: string }) => postAction({ action: 'bootstrap', ...params }),
    loginTeam: (params: { serverOrigin: string; username: string; password: string }) => postAction({ action: 'login', ...params }),
    connectWithToken: (params: { serverOrigin: string; token: string }) => postAction({ action: 'token', ...params }),
    syncPolicy: () => postAction({ action: 'sync' }),
    disconnect,
  }
}
