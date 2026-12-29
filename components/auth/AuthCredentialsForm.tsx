'use client'

import { startAuthentication } from '@simplewebauthn/browser'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useEffect, useRef, useState } from 'react'
import { LuArrowLeft, LuFingerprint, LuKeyRound, LuLock, LuShieldCheck, LuUser } from 'react-icons/lu'

import { BrandLogo } from '@/components/BrandLogo'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { WORKSPACE_HEADER_BAR_CLASS, WORKSPACE_HEADER_DIVIDER_CLASS } from '@/components/layout/header-chrome'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Checkbox, PasswordInput, TextInput } from '@/components/sk'
import { dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { TeamDebug } from '@/components/team/TeamDebug'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { isCloudBuild } from '@/lib/git/route-mode'
import {
  bootstrapAndConnectEdgeTeamServer,
  doesEdgeRequireTeamLogin,
  EdgeTeamTwoFactorRequiredError,
  getEdgeTeamBindingStatus,
  loginAndConnectEdgeTeamServer,
  loginEdgeTeamWithWebAuthn,
  requestEdgeTeamWebAuthnOptions,
} from '@/lib/team/edge-client-binding'

const LOGIN_DELAY_MIN_MS = 800
const LOGIN_DELAY_MAX_MS = 1800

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
  teamServerOrigin?: string
  edgeTeamMode?: boolean
  signetEnabled?: boolean
  authEnabled?: boolean
  passwordLoginAvailable?: boolean
}

function resolveSafeNextPath(raw?: string, fallback = '/git'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return fallback
  if (raw === '/login' || raw === '/setup') return fallback
  return raw
}

function formatAuthFailureToast(raw: string, t: ReturnType<typeof useT>, teamServerOrigin?: string, code?: string): string {
  if (code === 'INVALID_CREDENTIALS' || /invalid username or password|invalid credentials|authentication failed/i.test(raw)) {
    return t('gitAgent.authInvalidCredentialsToast') || 'Invalid username or password'
  }
  if (code === 'USER_DISABLED' || /account has been disabled|user_disabled/i.test(raw)) {
    return t('gitAgent.authUserDisabledError') || 'Your user account has been disabled by an administrator.'
  }
  if (code === 'RATE_LIMITED' || /too many login attempts/i.test(raw)) {
    return t('gitAgent.authRateLimitedError') || 'Too many login attempts. Please wait a moment and try again.'
  }
  if (/fetch failed|econnrefused|enotfound|ehostunreach|failed to fetch|networkerror|network error/i.test(raw)) {
    const origin = teamServerOrigin || (typeof window !== 'undefined' ? window.location.origin : 'localhost')
    return (t('gitAgent.teamServerUnreachableToast') || 'Cannot reach server at {origin}. Ensure it is running and try again.').replace('{origin}', origin)
  }
  return raw
}

/**
 * Compact Calm Ops login / initial-admin setup card aligned with Yggit 12px/32px control chrome.
 * When `teamServerOrigin` is present, authenticates directly against the Client's configured Team Server.
 */
export function AuthCredentialsForm({
  mode,
  nextPath,
  teamServerOrigin,
  edgeTeamMode = false,
  signetEnabled = false,
  authEnabled = false,
  passwordLoginAvailable = true,
}: AuthCredentialsFormProps) {
  const t = useT()
  const notify = useNotification()
  const router = useRouter()
  const passwordInputRef = useRef<HTMLInputElement | null>(null)
  const [setupToken, setSetupToken] = useState('')
  const [username, setUsername] = useState(mode === 'setup' ? 'admin' : '')
  const [displayName, setDisplayName] = useState(mode === 'setup' ? 'Administrator' : '')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [needsTotp, setNeedsTotp] = useState(false)
  const [rememberMe, setRememberMe] = useState(true)
  const [enableAuth, setEnableAuth] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [passkeyPending, setPasskeyPending] = useState(false)
  const [signetPending, setSignetPending] = useState(false)

  const useEdgeTeamStorage = edgeTeamMode || isCloudBuild()
  const [edgeDetectedOrigin, setEdgeDetectedOrigin] = useState<string | undefined>(() => {
    if (!useEdgeTeamStorage || teamServerOrigin || typeof window === 'undefined') return undefined
    const check = doesEdgeRequireTeamLogin()
    return check.required ? check.serverOrigin : getEdgeTeamBindingStatus().serverOrigin
  })

  useEffect(() => {
    if (!useEdgeTeamStorage || typeof window === 'undefined') return
    const edgeStatus = getEdgeTeamBindingStatus()
    if (edgeStatus.connected && (!teamServerOrigin || edgeStatus.serverOrigin === teamServerOrigin)) {
      router.replace(resolveSafeNextPath(nextPath, '/git'))
      return
    }
    if (!teamServerOrigin) {
      const check = doesEdgeRequireTeamLogin()
      setEdgeDetectedOrigin(check.required ? check.serverOrigin : edgeStatus.serverOrigin)
    }
  }, [nextPath, router, teamServerOrigin, useEdgeTeamStorage])

  const effectiveTeamOrigin = teamServerOrigin || edgeDetectedOrigin
  const isBusy = submitting || signetPending || passkeyPending
  const isTeamTarget = Boolean(effectiveTeamOrigin)
  const fallbackNext = isTeamTarget ? (useEdgeTeamStorage ? '/git' : '/local/git') : '/git'
  const [webAuthnSupported, setWebAuthnSupported] = useState(false)

  useEffect(() => {
    setWebAuthnSupported(typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined')
  }, [])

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

    notify.error(mapped)
    url.searchParams.delete('error')
    window.history.replaceState(window.history.state, '', url.pathname + url.search)
  }, [mode, notify, t])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isBusy) return
    if (passwordInputRef.current) {
      passwordInputRef.current.type = 'password'
    }
    const trimmedUser = username.trim()
    if (!trimmedUser || !password) {
      notify.error(t('gitAgent.authCredentialsRequiredToast') || 'Please enter your username and password')
      return
    }
    if (isTeamTarget && mode === 'setup' && !setupToken.trim()) {
      notify.error(t('gitAgent.teamSetupTokenLabel') || 'Setup Token is required')
      return
    }

    setSubmitting(true)
    try {
      if (isTeamTarget && effectiveTeamOrigin) {
        if (useEdgeTeamStorage) {
          try {
            if (mode === 'setup') {
              await bootstrapAndConnectEdgeTeamServer({
                serverOrigin: effectiveTeamOrigin,
                setupToken: setupToken.trim(),
                username: trimmedUser,
                displayName: displayName.trim() || trimmedUser,
                password,
              })
            } else {
              await loginAndConnectEdgeTeamServer({
                serverOrigin: effectiveTeamOrigin,
                username: trimmedUser,
                password,
                ...(needsTotp && totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
              })
            }
          } catch (edgeErr) {
            if (edgeErr instanceof EdgeTeamTwoFactorRequiredError || (edgeErr as { code?: string })?.code === 'TOTP_REQUIRED') {
              setNeedsTotp(true)
              notify.info(t('gitAgent.team2faCodeRequiredPrompt') || 'Please enter your 6-digit 2FA authenticator or recovery code.')
              return
            }
            const msg = edgeErr instanceof Error ? edgeErr.message : 'Authentication failed'
            notify.error(formatAuthFailureToast(msg, t, effectiveTeamOrigin))
            return
          }
          dispatchTeamBindingUpdated()
          notify.success(
            mode === 'setup'
              ? t('gitAgent.authSetupSuccessToast') || 'Administrator created and signed in'
              : t('gitAgent.teamConnectedSuccess') || t('gitAgent.authLoginSuccessToast') || 'Signed in successfully'
          )
          const target = resolveSafeNextPath(nextPath, fallbackNext)
          router.replace(target)
          router.refresh()
          return
        }

        const res = await fetch('/api/team/client', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            mode === 'setup'
              ? {
                  action: 'bootstrap',
                  serverOrigin: effectiveTeamOrigin,
                  setupToken: setupToken.trim(),
                  username: trimmedUser,
                  displayName: displayName.trim() || trimmedUser,
                  password,
                }
              : {
                  action: 'login',
                  serverOrigin: effectiveTeamOrigin,
                  username: trimmedUser,
                  password,
                  ...(needsTotp && totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
                }
          ),
        })
        const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string; message?: string } | string } | null
        if (!res.ok || !data?.ok) {
          const code = typeof data?.error === 'object' ? data.error?.code : undefined
          if (code === 'TOTP_REQUIRED') {
            setNeedsTotp(true)
            notify.info(t('gitAgent.team2faCodeRequiredPrompt') || 'Please enter your 6-digit 2FA authenticator or recovery code.')
            return
          }
          const msg = typeof data?.error === 'string' ? data.error : data?.error?.message || 'Authentication failed'
          notify.error(formatAuthFailureToast(msg, t, effectiveTeamOrigin, code))
          return
        }
        dispatchTeamBindingUpdated()
        notify.success(
          mode === 'setup'
            ? t('gitAgent.authSetupSuccessToast') || 'Administrator created and signed in'
            : t('gitAgent.teamConnectedSuccess') || t('gitAgent.authLoginSuccessToast') || 'Signed in successfully'
        )
        const target = resolveSafeNextPath(nextPath, fallbackNext)
        router.replace(target)
        router.refresh()
        return
      }

      const startedAt = Date.now()
      const minDelay = mode === 'login' ? nextLoginDelayMs() : 0
      const endpoint = mode === 'setup' ? '/api/auth/setup' : '/api/auth/login'
      const payload = mode === 'setup' ? { username: trimmedUser, displayName: displayName.trim(), password, enableAuth } : { username: trimmedUser, password, rememberMe }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const elapsed = Date.now() - startedAt
      if (minDelay > elapsed) {
        await waitMs(minDelay - elapsed)
      }

      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { code?: string; message?: string } | string } | null
      if (!res.ok || !data?.ok) {
        const code = typeof data?.error === 'object' ? data.error?.code : undefined
        const msg = typeof data?.error === 'string' ? data.error : data?.error?.message || 'Authentication failed'
        notify.error(formatAuthFailureToast(msg, t, undefined, code))
        return
      }

      notify.success(
        mode === 'setup' ? t('gitAgent.authSetupSuccessToast') || 'Administrator created and signed in' : t('gitAgent.authLoginSuccessToast') || 'Signed in successfully'
      )
      const target = resolveSafeNextPath(nextPath, fallbackNext)
      router.replace(target)
      router.refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error'
      notify.error(formatAuthFailureToast(msg, t, effectiveTeamOrigin))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSignetStart = () => {
    if (isBusy) return
    setSignetPending(true)
    const target = resolveSafeNextPath(nextPath, fallbackNext)
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API route issues 302 redirect to external Signet OAuth origin
    window.location.assign(`/api/auth/signet/start?next=${encodeURIComponent(target)}`)
  }

  const handleTeamPasskeyLogin = async () => {
    if (isBusy || !effectiveTeamOrigin || !webAuthnSupported) return
    setPasskeyPending(true)
    try {
      const rpId = window.location.hostname
      if (useEdgeTeamStorage) {
        const optData = await requestEdgeTeamWebAuthnOptions({
          serverOrigin: effectiveTeamOrigin,
          rpId,
          ...(username.trim() ? { username: username.trim() } : {}),
        })
        const assertion = await startAuthentication({
          optionsJSON: optData.options as unknown as Parameters<typeof startAuthentication>[0]['optionsJSON'],
        })
        await loginEdgeTeamWithWebAuthn({
          serverOrigin: effectiveTeamOrigin,
          challengeId: optData.challengeId,
          response: assertion,
          expectedOrigin: window.location.origin,
          expectedRPID: rpId,
        })
        dispatchTeamBindingUpdated()
        notify.success(t('gitAgent.teamConnectedSuccess') || t('gitAgent.authLoginSuccessToast') || 'Signed in successfully')
        const target = resolveSafeNextPath(nextPath, fallbackNext)
        router.replace(target)
        router.refresh()
        return
      }

      const optRes = await fetch('/api/team/client', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'webauthn-options',
          serverOrigin: effectiveTeamOrigin,
          rpId,
          ...(username.trim() ? { username: username.trim() } : {}),
        }),
      })
      const optData = (await optRes.json().catch(() => null)) as {
        ok?: boolean
        challengeId?: string
        options?: Parameters<typeof startAuthentication>[0]['optionsJSON']
        error?: { message?: string } | string
      } | null
      if (!optRes.ok || !optData?.ok || !optData.challengeId || !optData.options) {
        throw new Error(typeof optData?.error === 'string' ? optData.error : optData?.error?.message || `HTTP ${optRes.status}`)
      }
      const assertion = await startAuthentication({ optionsJSON: optData.options })
      const loginRes = await fetch('/api/team/client', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'webauthn-login',
          serverOrigin: effectiveTeamOrigin,
          challengeId: optData.challengeId,
          response: assertion,
          expectedOrigin: window.location.origin,
          expectedRPID: rpId,
        }),
      })
      const loginData = (await loginRes.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } | string } | null
      if (!loginRes.ok || !loginData?.ok) {
        throw new Error(typeof loginData?.error === 'string' ? loginData.error : loginData?.error?.message || 'Device passkey login failed')
      }
      dispatchTeamBindingUpdated()
      notify.success(t('gitAgent.teamConnectedSuccess') || t('gitAgent.authLoginSuccessToast') || 'Signed in successfully')
      const target = resolveSafeNextPath(nextPath, fallbackNext)
      router.replace(target)
      router.refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Device passkey login failed'
      notify.error(formatAuthFailureToast(msg, t, effectiveTeamOrigin))
    } finally {
      setPasskeyPending(false)
    }
  }

  const backHref = isTeamTarget ? (useEdgeTeamStorage ? '/settings/team' : '/local/git') : !authEnabled ? resolveSafeNextPath(nextPath, fallbackNext) : null

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-paper text-ink">
      <header className={WORKSPACE_HEADER_BAR_CLASS}>
        <BrandLogo href={backHref || '/'} className="shrink-0" markClassName="size-7" wordmarkClassName="text-[0.95rem]" />
        <span className={WORKSPACE_HEADER_DIVIDER_CLASS} aria-hidden="true" />
        <span className="text-xs font-semibold text-ink">{mode === 'setup' ? t('gitAgent.teamSetupTitle') || t('gitAgent.authSetupTitle') : t('gitAgent.authLoginTitle')}</span>

        {backHref ? (
          <Link href={backHref} className={`${dropdownTriggerClass} ml-2`}>
            <LuArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('gitAgent.backToGraph')}</span>
          </Link>
        ) : null}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ThemeSwitcher compact />
          <LocaleSwitcher compact />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-3">
        <div className="w-full max-w-[340px] rounded-lg border border-line bg-panel p-4 shadow-sm">
          <div className="mb-3.5 flex items-start gap-2.5 border-b border-line/60 pb-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/12 text-accent">
              {mode === 'setup' ? <LuShieldCheck className="size-3.5" aria-hidden="true" /> : <LuLock className="size-3.5" aria-hidden="true" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="m-0 text-xs font-bold text-ink">{mode === 'setup' ? t('gitAgent.teamSetupTitle') || t('gitAgent.authSetupTitle') : t('gitAgent.authLoginTitle')}</h1>
                {effectiveTeamOrigin ? (
                  <Badge tone="accent" size="mini" dot={false}>
                    {effectiveTeamOrigin.replace(/^https?:\/\//, '')}
                  </Badge>
                ) : null}
              </div>
              <p className="m-0 mt-0.5 text-[11px] leading-relaxed text-ink-soft">
                {mode === 'setup' ? (isTeamTarget ? t('gitAgent.teamNeedsSetupHint') : t('gitAgent.authSetupDesc')) : t('gitAgent.authLoginDesc')}
              </p>
            </div>
          </div>

          {!passwordLoginAvailable && !signetEnabled ? (
            <div className="rounded-md border border-warn/40 bg-warn/10 p-2.5 text-xs text-ink">{t('gitAgent.authStorageUnavailable')}</div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-2.5 text-xs">
              {passwordLoginAvailable ? (
                <>
                  {isTeamTarget && mode === 'setup' ? (
                    <div className="flex flex-col gap-1">
                      <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="yggit-auth-setup-token">
                        <LuKeyRound className="size-3.5 text-ink-soft" aria-hidden="true" />
                        <span>{t('gitAgent.teamSetupTokenLabel')}</span>
                      </label>
                      <PasswordInput
                        id="yggit-auth-setup-token"
                        disabled={isBusy}
                        autoComplete="off"
                        value={setupToken}
                        placeholder="yggit_setup_..."
                        className="font-mono"
                        onChange={(e) => setSetupToken(e.target.value)}
                      />
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-1">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="yggit-auth-username">
                      <LuUser className="size-3.5 text-ink-soft" aria-hidden="true" />
                      <span>{t('gitAgent.authUsernameLabel')}</span>
                    </label>
                    <TextInput id="yggit-auth-username" autoFocus disabled={isBusy} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
                  </div>

                  {mode === 'setup' ? (
                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-medium text-ink" htmlFor="yggit-auth-displayname">
                        {t('gitAgent.authDisplayNameLabel')}
                      </label>
                      <TextInput id="yggit-auth-displayname" disabled={isBusy} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-1">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="yggit-auth-password">
                      <LuKeyRound className="size-3.5 text-ink-soft" aria-hidden="true" />
                      <span>{t('gitAgent.authPasswordLabel')}</span>
                    </label>
                    <PasswordInput
                      ref={passwordInputRef}
                      id="yggit-auth-password"
                      disabled={isBusy}
                      autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>

                  {isTeamTarget && mode === 'login' && needsTotp ? (
                    <div className="flex flex-col gap-1">
                      <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="yggit-auth-totp">
                        <LuShieldCheck className="size-3.5 text-accent" aria-hidden="true" />
                        <span>{t('gitAgent.team2faCodeFieldLabel') || '2FA Code / Recovery Code'}</span>
                      </label>
                      <TextInput
                        id="yggit-auth-totp"
                        autoFocus
                        disabled={isBusy}
                        autoComplete="one-time-code"
                        placeholder="000000"
                        maxLength={12}
                        className="font-mono"
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                      />
                    </div>
                  ) : null}
                </>
              ) : null}

              {!isTeamTarget ? (
                mode === 'setup' ? (
                  <div className="rounded-md border border-line/60 bg-paper-2 p-2">
                    <Checkbox size="sm" checked={enableAuth} onCheckedChange={setEnableAuth} label={t('gitAgent.authEnableOnSetupLabel')} />
                  </div>
                ) : (
                  <Checkbox size="sm" checked={rememberMe} onCheckedChange={setRememberMe} label={t('gitAgent.authRememberMe')} />
                )
              ) : null}

              {passwordLoginAvailable ? (
                <Button variant="accent" size="md" type="submit" loading={submitting} disabled={isBusy} className="mt-1 w-full justify-center">
                  {mode === 'setup'
                    ? isTeamTarget
                      ? t('gitAgent.teamBootstrapBtn')
                      : t('gitAgent.authSetupSubmit')
                    : isTeamTarget
                      ? t('gitAgent.teamLoginBtn')
                      : t('gitAgent.authLoginSubmit')}
                </Button>
              ) : null}

              {isTeamTarget && mode === 'login' && webAuthnSupported ? (
                <div className="mt-1 flex flex-col gap-2">
                  <div className="relative">
                    <div className="absolute inset-0 flex items-center" aria-hidden="true">
                      <div className="w-full border-t border-line" />
                    </div>
                    <div className="relative flex justify-center text-[10px] font-medium tracking-wide text-ink-soft uppercase">
                      <span className="bg-panel px-2">{t('gitAgent.authOrContinueWith')}</span>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="default"
                    size="md"
                    loading={passkeyPending}
                    disabled={isBusy}
                    onClick={() => void handleTeamPasskeyLogin()}
                    className="w-full justify-center"
                  >
                    <LuFingerprint className="size-3.5 text-accent" aria-hidden="true" />
                    <span>{t('gitAgent.teamPasskeyLoginBtn') || 'Sign in with Device Passkey'}</span>
                  </Button>
                </div>
              ) : null}

              {signetEnabled && !isTeamTarget ? (
                <div className="mt-1 flex flex-col gap-2.5">
                  {passwordLoginAvailable ? (
                    <div className="relative">
                      <div className="absolute inset-0 flex items-center" aria-hidden="true">
                        <div className="w-full border-t border-line" />
                      </div>
                      <div className="relative flex justify-center text-[10px] font-medium tracking-wide text-ink-soft uppercase">
                        <span className="bg-panel px-2">{t('gitAgent.authOrContinueWith')}</span>
                      </div>
                    </div>
                  ) : null}
                  <Button type="button" variant="default" size="md" loading={signetPending} disabled={isBusy} onClick={handleSignetStart} className="w-full justify-center">
                    <LuShieldCheck className="size-3.5 text-accent" aria-hidden="true" />
                    <span>{t('gitAgent.authSignetLoginBtn')}</span>
                  </Button>
                </div>
              ) : null}
            </form>
          )}
        </div>
      </main>
      {process.env.NODE_ENV === 'development' ? <TeamDebug /> : null}
    </div>
  )
}
