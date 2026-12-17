'use client'

import { useCallback, useEffect, useState } from 'react'

import { useGitDriver } from '@/lib/git/driver'
import { dispatchPlatformAuthUpdated } from '@/lib/git/platform-auth-registry'
import type { ClientTeamBindingStatus, TeamHealthResponse } from '@/lib/team/types'

export const YGGIT_TEAM_BINDING_UPDATED_EVENT = 'yggit:team_binding_updated'

export function dispatchTeamBindingUpdated(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(YGGIT_TEAM_BINDING_UPDATED_EVENT))
  dispatchPlatformAuthUpdated()
}

export function useTeamClientBinding() {
  const { isEdge } = useGitDriver()
  const [status, setStatus] = useState<ClientTeamBindingStatus>({ connected: false })
  const [loading, setLoading] = useState(!isEdge)

  const loadStatus = useCallback(
    async (refresh = false) => {
      if (isEdge || process.env.NODE_ENV === 'test') {
        setLoading(false)
        return
      }
      try {
        const res = await fetch(`/api/team/client${refresh ? '?refresh=1' : ''}`)
        const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { status?: ClientTeamBindingStatus } } | null
        if (res.ok && body?.ok && body.data?.status) {
          setStatus(body.data.status)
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
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { origin: string; health: TeamHealthResponse } } | null
    if (!res.ok || !body?.ok || !body.data) {
      throw new Error(body?.error || `HTTP ${res.status}`)
    }
    return body.data
  }, [])

  const postAction = useCallback(async (payload: Record<string, unknown>): Promise<ClientTeamBindingStatus> => {
    const res = await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { status?: ClientTeamBindingStatus } } | null
    if (!res.ok || !body?.ok || !body.data?.status) {
      throw new Error(body?.error || `HTTP ${res.status}`)
    }
    setStatus(body.data.status)
    dispatchTeamBindingUpdated()
    return body.data.status
  }, [])

  const disconnect = useCallback(async () => {
    const res = await fetch('/api/team/client', { method: 'DELETE' })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { status?: ClientTeamBindingStatus } } | null
    if (res.ok && body?.data?.status) {
      setStatus(body.data.status)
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
