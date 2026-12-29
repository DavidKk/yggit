'use client'

import { startAuthentication } from '@simplewebauthn/browser'
import { useRouter } from 'next/navigation'
import React, { useEffect, useRef, useState } from 'react'
import { LuArrowLeft, LuFingerprint, LuKeyRound, LuLink, LuSave, LuShield, LuShieldCheck, LuUser } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, ConnectionTestButton, type ConnectionTestState, FormField, FormSection, PasswordInput, SegmentedNav, TextInput } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import { setTeamDebugOverride } from '@/lib/team/team-debug'

import { useTeamClientBinding } from './useTeamClientBinding'

export interface TeamProfileEditorProps {
  mode: 'new' | 'edit' | 'inline'
  profileId?: string
  showBackToList?: boolean
}

function formatTeamConnectError(raw: string, t: ReturnType<typeof useT>, serverOrigin?: string): string {
  if (/invalid username or password|invalid credentials|authentication failed/i.test(raw)) {
    return t('gitAgent.authInvalidCredentialsToast') || 'Invalid username or password'
  }
  if (/account has been disabled|user_disabled/i.test(raw)) {
    return t('gitAgent.authUserDisabledError') || 'Your user account has been disabled by an administrator.'
  }
  if (/too many login attempts/i.test(raw)) {
    return t('gitAgent.authRateLimitedError') || 'Too many login attempts. Please wait a moment and try again.'
  }
  if (/fetch failed|econnrefused|enotfound|ehostunreach|failed to fetch|networkerror|network error|cannot reach team server/i.test(raw)) {
    const origin = serverOrigin?.trim() || 'localhost'
    return (t('gitAgent.teamServerUnreachableToast') || 'Cannot reach Team Server at {origin}. Ensure it is running and try again.').replace('{origin}', origin)
  }
  return raw
}

export function TeamProfileEditor({ mode, profileId, showBackToList = false }: TeamProfileEditorProps) {
  const t = useT()
  const notify = useNotification()
  const router = useRouter()
  const modeHref = useModeHref()
  const { status, debugMode, probeServer, bootstrapAdmin, loginTeam, getWebAuthnLoginOptions, loginWithWebAuthn, connectWithToken, renameProfile } = useTeamClientBinding()

  const targetProfile = mode === 'edit' && profileId ? status.profiles?.find((p) => p.id === profileId) : undefined

  const [serverUrl, setServerUrl] = useState(targetProfile?.serverOrigin || '')
  const [label, setLabel] = useState(targetProfile?.label || '')
  const [probeState, setProbeState] = useState<ConnectionTestState>('idle')
  const [probeTooltip, setProbeTooltip] = useState('')
  const probeResetTimerRef = useRef<number | null>(null)
  const [probedOrigin, setProbedOrigin] = useState(targetProfile?.serverOrigin || '')
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null)
  const [reauthenticating, setReauthenticating] = useState(false)
  const syncedProfileIdRef = useRef<string | null>(targetProfile?.id || null)

  useEffect(() => {
    if (mode !== 'edit' || !targetProfile) return
    if (syncedProfileIdRef.current === targetProfile.id) return
    syncedProfileIdRef.current = targetProfile.id
    setServerUrl((prev) => prev || targetProfile.serverOrigin || '')
    setLabel((prev) => prev || targetProfile.label || '')
    setProbedOrigin((prev) => prev || targetProfile.serverOrigin || '')
  }, [mode, targetProfile])
  const [authTab, setAuthTab] = useState<'password' | 'passkey' | 'token'>('password')

  const [setupToken, setSetupToken] = useState('')
  const [username, setUsername] = useState(targetProfile?.user?.username || '')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [needsTotp, setNeedsTotp] = useState(false)
  const [patInput, setPatInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [savingAlias, setSavingAlias] = useState(false)
  const [webAuthnSupported, setWebAuthnSupported] = useState(false)

  useEffect(() => {
    setWebAuthnSupported(typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined')
  }, [])

  useEffect(() => {
    return () => {
      if (probeResetTimerRef.current !== null) {
        window.clearTimeout(probeResetTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (mode === 'edit' && targetProfile) {
      setServerUrl((prev) => prev || targetProfile.serverOrigin)
      setProbedOrigin((prev) => prev || targetProfile.serverOrigin)
      setLabel((prev) => prev || targetProfile.label)
      if (!username && targetProfile.user?.username) {
        setUsername(targetProfile.user.username)
      }
    }
  }, [mode, targetProfile, username])

  useEffect(() => {
    if (mode !== 'inline') return
    if (debugMode === 'needs-setup') {
      setServerUrl((prev) => prev.trim() || 'http://localhost:9010')
      setProbedOrigin((prev) => prev.trim() || 'http://localhost:9010')
      setNeedsSetup(true)
      setProbeState('success')
    } else if (debugMode === 'login') {
      setServerUrl((prev) => prev.trim() || 'http://localhost:9010')
      setProbedOrigin((prev) => prev.trim() || 'http://localhost:9010')
      setNeedsSetup(false)
      setProbeState('success')
    }
  }, [debugMode, mode])

  const handleProbe = async () => {
    if (!serverUrl.trim() || probeState === 'loading') return
    if (debugMode === 'needs-setup' || debugMode === 'login') {
      setTeamDebugOverride('real')
    }
    if (probeResetTimerRef.current !== null) {
      window.clearTimeout(probeResetTimerRef.current)
      probeResetTimerRef.current = null
    }
    setProbeState('loading')
    setProbeTooltip(t('gitAgent.modelTestWaitingTooltip') || 'Testing connection, please wait…')
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    try {
      const res = await probeServer(serverUrl)
      const latencyMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt))
      setProbedOrigin(res.origin)
      setNeedsSetup(res.health.needsSetup)
      if (!label.trim() && res.health.teamName) {
        setLabel(res.health.teamName)
      }
      setProbeState('success')
      setProbeTooltip((t('gitAgent.modelTestConnectedLatencyTooltip') || 'Connected ({ms}ms)').replace('{ms}', String(latencyMs)))
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err)
      const localizedMsg = formatTeamConnectError(rawMsg, t, serverUrl)
      setNeedsSetup(null)
      setProbeState('failure')
      setProbeTooltip(localizedMsg || t('gitAgent.modelTestFailedTooltip') || 'Connection test failed')
      notify.error(localizedMsg)
    } finally {
      probeResetTimerRef.current = window.setTimeout(() => {
        setProbeState('idle')
        setProbeTooltip('')
        probeResetTimerRef.current = null
      }, 5000)
    }
  }

  const handleSaveAliasOnly = async () => {
    if (mode !== 'edit' || !profileId || !label.trim() || savingAlias) return
    setSavingAlias(true)
    try {
      await renameProfile(profileId, label.trim())
      notify.success(t('gitAgent.teamProfileRenamedToast') || 'Updated Team alias')
      if (showBackToList) {
        router.push(modeHref('/settings/team'))
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingAlias(false)
    }
  }

  const isConnectedEditProfile = mode === 'edit' && Boolean(targetProfile?.hasToken)
  const showReauthPanel = mode === 'edit' && (!targetProfile?.hasToken || reauthenticating)
  const effectiveNeedsSetup =
    mode === 'inline' && debugMode === 'needs-setup'
      ? true
      : mode === 'inline' && debugMode === 'login'
        ? false
        : mode === 'edit'
          ? showReauthPanel
            ? (needsSetup ?? false)
            : null
          : needsSetup

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isConnectedEditProfile && !reauthenticating) {
      await handleSaveAliasOnly()
      return
    }
    if (effectiveNeedsSetup === null) {
      await handleProbe()
      return
    }
    const targetOrigin = probedOrigin || serverUrl.trim()
    if (!targetOrigin || submitting) return
    setSubmitting(true)
    try {
      const cleanLabel = label.trim() || undefined
      const targetProfileId = mode === 'edit' ? profileId : undefined
      if (effectiveNeedsSetup) {
        await bootstrapAdmin({ serverOrigin: targetOrigin, setupToken, username, password, label: cleanLabel, profileId: targetProfileId })
      } else if (authTab === 'passkey') {
        const rpId = window.location.hostname
        const { challengeId, options } = await getWebAuthnLoginOptions({
          serverOrigin: targetOrigin,
          rpId,
          username: username.trim() || undefined,
        })
        const response = await startAuthentication({ optionsJSON: options as unknown as Parameters<typeof startAuthentication>[0]['optionsJSON'] })
        await loginWithWebAuthn({
          serverOrigin: targetOrigin,
          challengeId,
          response,
          expectedOrigin: window.location.origin,
          expectedRPID: rpId,
          label: cleanLabel,
          profileId: targetProfileId,
        })
      } else if (authTab === 'token') {
        await connectWithToken({ serverOrigin: targetOrigin, token: patInput, label: cleanLabel, profileId: targetProfileId })
      } else {
        await loginTeam({
          serverOrigin: targetOrigin,
          username,
          password,
          totpCode: needsTotp ? totpCode : undefined,
          label: cleanLabel,
          profileId: targetProfileId,
        })
      }
      setTeamDebugOverride('real')
      setPassword('')
      setTotpCode('')
      setNeedsTotp(false)
      setSetupToken('')
      setPatInput('')
      setReauthenticating(false)
      notify.success(t('gitAgent.teamConnectedSuccess') || 'Connected to Team Server')
      if (mode !== 'inline') {
        router.push(modeHref('/settings/team'))
      }
    } catch (err) {
      if ((err as { code?: string })?.code === 'TOTP_REQUIRED') {
        setNeedsTotp(true)
        notify.info(t('gitAgent.team2faCodeRequiredPrompt') || 'Please enter your 6-digit 2FA authenticator or recovery code.')
      } else {
        const rawMsg = err instanceof Error ? err.message : String(err)
        notify.error(formatTeamConnectError(rawMsg, t, targetOrigin))
      }
    } finally {
      setSubmitting(false)
    }
  }

  const cardTitle =
    mode === 'edit'
      ? (t('gitAgent.teamEditServerTitle') || 'Manage Team: {name}').replace('{name}', targetProfile?.label || profileId || '')
      : t('gitAgent.teamNewServerTitle') || 'Add Team Server'
  const cardDesc = mode === 'edit' ? t('gitAgent.teamEditServerDesc') : t('gitAgent.teamNewServerDesc')

  const formContent = (
    <form onSubmit={handleConnectSubmit} className="flex flex-col gap-3">
      <FormSection divided>
        <FormField
          layout="horizontal"
          controlWidth="wide"
          htmlFor="team-server-url-field"
          label={t('gitAgent.teamServerUrlLabel') || 'Team Server URL'}
          description={t('gitAgent.teamServerUrlPlaceholder') || 'e.g. http://127.0.0.1:9010'}
        >
          <div className="flex items-center gap-2">
            <TextInput
              id="team-server-url-field"
              data-testid="team-server-url-input"
              value={serverUrl}
              disabled={mode === 'edit'}
              onChange={(e) => {
                setServerUrl(e.target.value)
                setNeedsSetup(null)
              }}
              placeholder={t('gitAgent.teamServerUrlPlaceholder') || 'http://127.0.0.1:9010'}
              className="flex-1 font-mono"
            />
            <ConnectionTestButton
              state={probeState}
              label={t('gitAgent.teamProbeBtn') || 'Detect'}
              tooltip={probeTooltip || t('gitAgent.teamProbeBtn') || 'Detect Server'}
              disabled={!serverUrl.trim()}
              data-testid="team-probe-btn"
              onClick={() => void handleProbe()}
            />
          </div>
        </FormField>

        <FormField
          layout="horizontal"
          controlWidth="wide"
          htmlFor="team-profile-label-field"
          label={t('gitAgent.teamProfileLabelField') || 'Workspace Alias (Optional)'}
          description={t('gitAgent.teamProfileLabelPlaceholder') || 'Auto-detected from Team Name or Server Host'}
        >
          <div className="flex items-center gap-2">
            <TextInput
              id="team-profile-label-field"
              data-testid="team-profile-label-input"
              value={label}
              maxLength={64}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t('gitAgent.teamProfileLabelPlaceholder') || 'Core Platform Team'}
              className="flex-1"
            />
            {mode === 'edit' && profileId && showReauthPanel ? (
              <Button variant="default" size="md" type="button" loading={savingAlias} disabled={!label.trim()} onClick={() => void handleSaveAliasOnly()}>
                <LuSave className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamSaveAliasBtn') || 'Save Alias'}</span>
              </Button>
            ) : null}
          </div>
        </FormField>
      </FormSection>

      {effectiveNeedsSetup === true ? (
        <div data-testid="team-setup-panel" className="flex flex-col gap-2.5 rounded-lg border border-accent/30 bg-paper-2/75 p-3">
          <div className="flex items-start gap-2.5 border-b border-line/60 pb-2.5">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/12 text-accent">
              <LuShieldCheck className="size-3.5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-ink">{t('gitAgent.teamSetupTitle') || 'Initialize First Team Administrator'}</span>
                <Badge tone="accent" size="mini" dot={false}>
                  {t('gitAgent.teamSetupBadge') || 'Day-0 Setup'}
                </Badge>
              </div>
              <p className="m-0 mt-0.5 text-[11px] leading-relaxed text-ink-soft">{t('gitAgent.teamNeedsSetupHint')}</p>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="team-setup-token-field" className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <LuKeyRound className="size-3.5 text-ink-soft" aria-hidden="true" />
              <span>{t('gitAgent.teamSetupTokenLabel') || 'Day-0 Setup Token'}</span>
            </label>
            <PasswordInput
              id="team-setup-token-field"
              data-testid="team-setup-token-input"
              value={setupToken}
              onChange={(e) => setSetupToken(e.target.value)}
              placeholder="yggit_setup_..."
              autoComplete="off"
              className="font-mono"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="team-setup-user-field" className="flex items-center gap-1.5 text-xs font-medium text-ink">
                <LuUser className="size-3.5 text-ink-soft" aria-hidden="true" />
                <span>{t('gitAgent.teamAdminUserLabel') || 'Admin username'}</span>
              </label>
              <TextInput id="team-setup-user-field" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" autoComplete="username" />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="team-setup-pass-field" className="flex items-center gap-1.5 text-xs font-medium text-ink">
                <LuShield className="size-3.5 text-ink-soft" aria-hidden="true" />
                <span>{t('gitAgent.teamAdminPassLabel') || 'Password'}</span>
              </label>
              <PasswordInput
                id="team-setup-pass-field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('gitAgent.teamSetupPassPlaceholder') || 'At least 8 characters'}
                autoComplete="new-password"
              />
            </div>
          </div>
        </div>
      ) : isConnectedEditProfile && !reauthenticating ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-paper-2/60 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent">
              <LuUser className="size-3.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink">
                <span className="truncate">{targetProfile?.user?.displayName || targetProfile?.user?.username || targetProfile?.label}</span>
                {targetProfile?.user?.username ? <span className="font-mono text-[11px] text-ink-soft">@{targetProfile.user.username}</span> : null}
                <Badge tone="ok" size="mini" dot={false}>
                  {t('gitAgent.teamConnectedBadge') || 'Connected'}
                </Badge>
              </div>
              <p className="m-0 mt-0.5 text-[11px] text-ink-soft">{t('gitAgent.teamEditConnectionSecurityHint') || 'Password updates belong in Account Security.'}</p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => {
              setNeedsSetup(false)
              setReauthenticating(true)
            }}
          >
            <LuKeyRound className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamSwitchAccountBtn') || 'Switch Account'}</span>
          </Button>
        </div>
      ) : effectiveNeedsSetup === false ? (
        <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-paper-2/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <SegmentedNav
              size="sm"
              aria-label={t('gitAgent.teamConnTitle') || 'Authentication Mode'}
              value={authTab}
              onChange={setAuthTab}
              items={[
                { id: 'password', label: t('gitAgent.teamLoginModePassword') || 'Username & Password' },
                ...(webAuthnSupported ? [{ id: 'passkey' as const, label: t('gitAgent.teamLoginModePasskey') || 'Device Passkey' }] : []),
                { id: 'token', label: t('gitAgent.teamLoginModeToken') || 'Personal Token (yggit_pat_*)' },
              ]}
            />
            {isConnectedEditProfile && reauthenticating ? (
              <Button variant="ghost" size="sm" type="button" onClick={() => setReauthenticating(false)}>
                <span>{t('common.cancel') || 'Cancel'}</span>
              </Button>
            ) : null}
          </div>

          {authTab === 'password' ? (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="team-login-user-field" className="text-xs font-medium text-ink">
                    {t('gitAgent.teamAdminUserLabel') || 'Username'}
                  </label>
                  <TextInput
                    id="team-login-user-field"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('gitAgent.teamAdminUserLabel') || 'Username'}
                    autoComplete="username"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="team-login-pass-field" className="text-xs font-medium text-ink">
                    {t('gitAgent.teamAdminPassLabel') || 'Password'}
                  </label>
                  <PasswordInput
                    id="team-login-pass-field"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('gitAgent.teamAdminPassLabel') || 'Password'}
                    autoComplete="current-password"
                  />
                </div>
              </div>
              {needsTotp ? (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="team-login-totp-field" className="text-xs font-medium text-ink">
                    {t('gitAgent.team2faCodeFieldLabel') || '2FA Authenticator / Recovery Code'}
                  </label>
                  <TextInput
                    id="team-login-totp-field"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="000000"
                    autoComplete="one-time-code"
                    maxLength={12}
                    className="font-mono"
                    autoFocus
                  />
                </div>
              ) : null}
            </div>
          ) : authTab === 'passkey' ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="team-login-passkey-user" className="text-xs font-medium text-ink">
                {t('gitAgent.teamPasskeyUsernameHintLabel') || 'Username (Optional for discoverable passkey)'}
              </label>
              <TextInput
                id="team-login-passkey-user"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t('gitAgent.teamAdminUserLabel') || 'Username'}
                autoComplete="username webauthn"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="team-login-pat-field" className="text-xs font-medium text-ink">
                {t('gitAgent.teamLoginModeToken') || 'Personal Token'}
              </label>
              <PasswordInput
                id="team-login-pat-field"
                value={patInput}
                onChange={(e) => setPatInput(e.target.value)}
                placeholder="yggit_pat_..."
                autoComplete="off"
                className="font-mono"
              />
            </div>
          )}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-3">
        {showBackToList ? (
          <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamBackToListBtn') || 'Back to List'}</span>
          </Button>
        ) : (
          <span />
        )}

        {isConnectedEditProfile && !reauthenticating ? (
          <Button variant="accent" size="md" type="button" loading={savingAlias} disabled={!label.trim()} onClick={() => void handleSaveAliasOnly()}>
            <LuSave className="size-3.5" aria-hidden="true" />
            <span>{t('common.save') || 'Save'}</span>
          </Button>
        ) : effectiveNeedsSetup === true ? (
          <Button
            variant="accent"
            size="md"
            type="submit"
            data-testid="team-bootstrap-submit-btn"
            loading={submitting}
            disabled={!setupToken.trim() || !username.trim() || password.length < 8}
          >
            <LuShieldCheck className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamBootstrapBtn') || 'Initialize & Connect as Admin'}</span>
          </Button>
        ) : effectiveNeedsSetup === false ? (
          <Button
            variant="accent"
            size="md"
            type="submit"
            data-testid="team-login-submit-btn"
            loading={submitting}
            disabled={authTab === 'password' ? !username.trim() || !password || (needsTotp && !totpCode.trim()) : authTab === 'token' ? !patInput.trim() : false}
          >
            {authTab === 'passkey' ? <LuFingerprint className="size-3.5" aria-hidden="true" /> : <LuLink className="size-3.5" aria-hidden="true" />}
            <span>
              {authTab === 'passkey'
                ? t('gitAgent.teamPasskeyLoginBtn') || 'Sign in with Device Passkey'
                : authTab === 'password'
                  ? t('gitAgent.teamLoginBtn')
                  : t('gitAgent.teamConnectTokenBtn')}
            </span>
          </Button>
        ) : null}
      </div>
    </form>
  )

  if (mode === 'inline') {
    return formContent
  }

  return (
    <SettingsSectionCard title={cardTitle} description={cardDesc}>
      {formContent}
    </SettingsSectionCard>
  )
}
