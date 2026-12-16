'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useEffect, useRef, useState } from 'react'
import { LuArrowLeft, LuKeyRound, LuLock, LuShieldCheck, LuUser } from 'react-icons/lu'

import { BrandLogo } from '@/components/BrandLogo'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { WORKSPACE_HEADER_BAR_CLASS, WORKSPACE_HEADER_DIVIDER_CLASS } from '@/components/layout/header-chrome'
import { Button, PasswordInput, TextInput } from '@/components/sk'
import { dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'

const LOGIN_DELAY_MIN_MS = 1000
const LOGIN_DELAY_MAX_MS = 3000

function nextLoginDelayMs(): number {
  return LOGIN_DELAY_MIN_MS + Math.floor(Math.random() * (LOGIN_DELAY_MAX_MS - LOGIN_DELAY_MIN_MS + 1))
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

interface AuthCredentialsFormProps {
  mode: 'login' | 'setup'
  nextPath?: string
  signetEnabled?: boolean
  authEnabled?: boolean
  passwordLoginAvailable?: boolean
}

function resolveSafeNextPath(raw?: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/git'
  if (raw === '/login' || raw === '/setup') return '/git'
  return raw
}

/** Shared login / initial-admin setup form with Signet (vercel-2fa) support, rendered outside WorkspaceShell. */
export function AuthCredentialsForm({ mode, nextPath, signetEnabled = false, authEnabled = false, passwordLoginAvailable = true }: AuthCredentialsFormProps) {
  const t = useT()
  const router = useRouter()
  const passwordInputRef = useRef<HTMLInputElement | null>(null)
  const [username, setUsername] = useState(mode === 'setup' ? 'admin' : '')
  const [displayName, setDisplayName] = useState(mode === 'setup' ? 'Administrator' : '')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(true)
  const [enableAuth, setEnableAuth] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [signetPending, setSignetPending] = useState(false)
  const [error, setError] = useState('')

  const isBusy = submitting || signetPending

  useEffect(() => {
    if (mode !== 'login' || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const err = url.searchParams.get('error')
    if (!err) return

    const mapped =
      err === 'signet_state'
        ? t('gitAgent.authSignetErrState') || 'Signet login state expired or invalid. Please try again.'
        : err === 'signet_verify' || err === 'signet_origin'
          ? t('gitAgent.authSignetErrVerify') || 'Signet token verification failed. Check SIGNET_ORIGIN and try again.'
          : err === 'signet_disabled'
            ? t('gitAgent.authSignetErrDisabled') || 'Signet login is disabled on this server.'
            : err === 'user_disabled'
              ? t('gitAgent.authUserDisabledError') || 'Your user account has been disabled by an administrator.'
              : err === 'rate_limited'
                ? t('gitAgent.authRateLimitedError') || 'Too many login attempts. Please wait a moment and try again.'
                : `Authentication failed (${err})`

    setError(mapped)
    url.searchParams.delete('error')
    window.history.replaceState(window.history.state, '', url.pathname + url.search)
  }, [mode, t])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isBusy) return
    // Always enforce password masking before any submission step
    if (passwordInputRef.current) {
      passwordInputRef.current.type = 'password'
    }
    const trimmedUser = username.trim()
    if (!trimmedUser || !password) {
      setError('Username and password are required')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      if (mode === 'login') {
        await waitMs(nextLoginDelayMs())
      }
      const endpoint = mode === 'setup' ? '/api/auth/setup' : '/api/auth/login'
      const payload =
        mode === 'setup' ? { username: trimmedUser, displayName: displayName.trim() || trimmedUser, password, enableAuth } : { username: trimmedUser, password, rememberMe }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json()) as { ok?: boolean; error?: { message?: string } | string }
      if (!res.ok || !data.ok) {
        const msg = typeof data.error === 'string' ? data.error : data.error?.message || 'Authentication failed'
        setError(msg)
        return
      }
      router.replace(resolveSafeNextPath(nextPath))
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setSubmitting(false)
    }
  }

  const safeRedirect = resolveSafeNextPath(nextPath)
  const signetHref = `/api/auth/signet/start?redirectUrl=${encodeURIComponent(safeRedirect)}&rememberMe=${rememberMe ? '1' : '0'}`

  const handleSignetLogin = async () => {
    if (isBusy) return
    if (passwordInputRef.current) {
      passwordInputRef.current.type = 'password'
    }
    setSignetPending(true)
    setError('')
    try {
      await waitMs(nextLoginDelayMs())
      window.location.assign(new URL(signetHref, window.location.origin).href)
    } catch {
      setSignetPending(false)
    }
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-paper text-ink">
      <header data-desktop-titlebar="" className={WORKSPACE_HEADER_BAR_CLASS}>
        <BrandLogo href="/" className="shrink-0" markClassName="size-7" wordmarkClassName="text-[0.95rem]" />

        <span className={WORKSPACE_HEADER_DIVIDER_CLASS} aria-hidden="true" />

        <div className="flex min-w-0 flex-1 items-center gap-2">
          {!authEnabled ? (
            <Link href={safeRedirect} className={dropdownTriggerClass}>
              <LuArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('gitAgent.backToGraph') || 'Back'}</span>
            </Link>
          ) : null}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ThemeSwitcher compact />
          <LocaleSwitcher compact />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-line bg-panel p-6 shadow-md">
          <div className="mb-5 flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/10 text-accent">
              {mode === 'setup' ? <LuShieldCheck className="size-5" aria-hidden="true" /> : <LuLock className="size-5" aria-hidden="true" />}
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-ink">
                {mode === 'setup' ? t('gitAgent.authSetupTitle') || 'Initialize Administrator' : t('gitAgent.authLoginTitle') || 'Sign in to Yggit'}
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                {mode === 'setup'
                  ? t('gitAgent.authSetupDesc') || 'Create the first administrator account for this private deployment.'
                  : t('gitAgent.authLoginDesc') || 'Sign in with your workspace account to continue.'}
              </p>
            </div>
          </div>

          {!passwordLoginAvailable && !signetEnabled ? (
            <div className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-xs text-ink">
              {t('gitAgent.authStorageUnavailable') || 'Configure YGGIT_ADMIN_USERNAME + YGGIT_ADMIN_PASSWORD or Signet via environment variables in stateless Edge deployments.'}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
              {passwordLoginAvailable ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="yggit-auth-username">
                      <LuUser className="size-3.5 text-ink-soft" aria-hidden="true" />
                      <span>{t('gitAgent.authUsernameLabel') || 'Username'}</span>
                    </label>
                    <TextInput
                      id="yggit-auth-username"
                      autoFocus
                      disabled={isBusy}
                      autoComplete="username"
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value)
                        if (error) setError('')
                      }}
                    />
                  </div>

                  {mode === 'setup' ? (
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-medium text-ink" htmlFor="yggit-auth-displayname">
                        {t('gitAgent.authDisplayNameLabel') || 'Display Name'}
                      </label>
                      <TextInput id="yggit-auth-displayname" disabled={isBusy} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-1.5">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="yggit-auth-password">
                      <LuKeyRound className="size-3.5 text-ink-soft" aria-hidden="true" />
                      <span>{t('gitAgent.authPasswordLabel') || 'Password'}</span>
                    </label>
                    <PasswordInput
                      ref={passwordInputRef}
                      id="yggit-auth-password"
                      disabled={isBusy}
                      autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value)
                        if (error) setError('')
                      }}
                    />
                  </div>
                </>
              ) : null}

              {mode === 'setup' ? (
                <label className="flex cursor-pointer items-start gap-2 rounded-md border border-line/60 bg-paper-2 p-2.5 text-xs text-ink select-none">
                  <input
                    type="checkbox"
                    checked={enableAuth}
                    onChange={(e) => setEnableAuth(e.target.checked)}
                    className="mt-0.5 rounded border-line text-accent focus:ring-accent"
                  />
                  <span>{t('gitAgent.authEnableOnSetupLabel') || 'Require login for all pages and APIs after setup'}</span>
                </label>
              ) : (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-soft select-none">
                  <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="rounded border-line text-accent focus:ring-accent" />
                  <span>{t('gitAgent.authRememberMe') || 'Remember me for 7 days'}</span>
                </label>
              )}

              {error ? <p className="text-xs font-medium text-fail">{error}</p> : null}

              {isBusy && mode === 'login' ? (
                <p className="text-xs text-ink-soft" role="status">
                  {t('gitAgent.authLoginWaiting') || 'Verifying safely (1–3s anti-abuse cooldown)…'}
                </p>
              ) : null}

              {passwordLoginAvailable ? (
                <Button variant="accent" size="lg" type="submit" loading={submitting} disabled={isBusy} className="mt-1 w-full justify-center">
                  {mode === 'setup' ? t('gitAgent.authSetupSubmit') || 'Create Admin & Enable Login' : t('gitAgent.authLoginSubmit') || 'Sign In'}
                </Button>
              ) : null}

              {signetEnabled ? (
                <div className="mt-1 flex flex-col gap-3">
                  {passwordLoginAvailable ? (
                    <div className="relative">
                      <div className="absolute inset-0 flex items-center" aria-hidden="true">
                        <div className="w-full border-t border-line" />
                      </div>
                      <div className="relative flex justify-center text-[11px] font-medium uppercase tracking-wide text-ink-soft">
                        <span className="bg-panel px-2.5">{t('gitAgent.authOrContinueWith') || 'Or continue with'}</span>
                      </div>
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    variant="default"
                    size="lg"
                    loading={signetPending}
                    disabled={isBusy}
                    onClick={() => void handleSignetLogin()}
                    className="w-full justify-center bg-panel-2 hover:border-accent/50 hover:bg-mist"
                  >
                    <LuShieldCheck className="size-4 shrink-0 text-accent" aria-hidden="true" />
                    <span>{t('gitAgent.authSignetLoginBtn') || 'Sign in with Signet'}</span>
                  </Button>
                </div>
              ) : null}
            </form>
          )}
        </div>
      </main>
    </div>
  )
}
