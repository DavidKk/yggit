'use client'

import { useRouter } from 'next/navigation'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { installAuthFetchInterceptor } from '@/lib/auth/client-guard'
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
  const notify = useNotification()
  const t = useT()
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

  useEffect(() => {
    return installAuthFetchInterceptor({
      onLoginRequired: ({ nextPath }) => {
        notify.warning(t('gitAgent.authLoginRequiredToast') || 'Not signed in or session expired. Redirecting to sign in...')
        const safeNext = nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//') ? `?next=${encodeURIComponent(nextPath)}` : ''
        router.replace(`/login${safeNext}`)
      },
      onPermissionDenied: ({ requiredPermission }) => {
        const msg = requiredPermission
          ? t('gitAgent.authPermissionDeniedDetailToast', { permission: requiredPermission }) || `Insufficient permission (${requiredPermission})`
          : t('gitAgent.authPermissionDeniedToast') || 'You do not have permission to perform this action'
        notify.error(msg)
      },
      onAccountDisabled: () => {
        notify.error(t('gitAgent.authAccountDisabledToast') || 'This account has been disabled')
      },
    })
  }, [notify, router, t])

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
