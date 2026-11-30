'use client'

import { useRouter } from 'next/navigation'
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react'

import type { AuthSessionStatus } from '@/lib/auth/types'

interface AuthSessionContextValue {
  session: AuthSessionStatus
  setSession: React.Dispatch<React.SetStateAction<AuthSessionStatus>>
  refreshSession: () => Promise<AuthSessionStatus | null>
  logout: () => Promise<void>
}

const DEFAULT_AUTH_SESSION: AuthSessionStatus = {
  authEnabled: false,
  envLocked: false,
  authMode: 'builtin',
  signetEnabled: false,
  needsSetup: false,
  storageAvailable: false,
  passwordLoginAvailable: false,
  envAdminConfigured: false,
  user: null,
}

const AuthSessionContext = createContext<AuthSessionContextValue>({
  session: DEFAULT_AUTH_SESSION,
  setSession: () => undefined,
  refreshSession: async () => null,
  logout: async () => undefined,
})

export function AuthSessionProvider({ initialSession, children }: { initialSession: AuthSessionStatus; children: React.ReactNode }) {
  const router = useRouter()
  const [session, setSession] = useState<AuthSessionStatus>(initialSession)

  const refreshSession = useCallback(async (): Promise<AuthSessionStatus | null> => {
    try {
      const res = await fetch('/api/auth/session', { cache: 'no-store' })
      if (!res.ok) return null
      const data = (await res.json()) as { ok?: boolean; session?: AuthSessionStatus }
      if (data.ok && data.session) {
        setSession(data.session)
        return data.session
      }
    } catch {
      // Preserve current session state on transient network failure
    }
    return null
  }, [])

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
    const next = await refreshSession()
    if (next?.authEnabled) {
      router.replace('/login')
    } else {
      router.refresh()
    }
  }, [refreshSession, router])

  const value = useMemo<AuthSessionContextValue>(
    () => ({
      session,
      setSession,
      refreshSession,
      logout,
    }),
    [session, refreshSession, logout]
  )

  return <AuthSessionContext.Provider value={value}>{children}</AuthSessionContext.Provider>
}

export function useAuthSession(): AuthSessionContextValue {
  return useContext(AuthSessionContext)
}
