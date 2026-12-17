'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { LuCopy, LuKeyRound, LuLaptop, LuLink, LuRefreshCw, LuShield, LuShieldCheck, LuTrash2, LuUnlink, LuUser, LuUsers } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, ConnectionTestButton, type ConnectionTestState, PasswordInput, SegmentedNav, TextInput } from '@/components/sk'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import { setTeamDebugOverride } from '@/lib/team/team-debug'
import type { TeamPersonalAccessTokenSummary } from '@/lib/team/types'
import { cn } from '@/lib/utils'

import { useTeamClientBinding } from './useTeamClientBinding'

export function TeamConnectionSettingsCard() {
  const t = useT()
  const notify = useNotification()
  const { isEdge } = useGitDriver()
  const modeHref = useModeHref()
  const { status, debugMode, isTeamAdmin, probeServer, bootstrapAdmin, loginTeam, connectWithToken, syncPolicy, pauseTeam, resumeTeam, disconnect } = useTeamClientBinding()

  const [serverUrl, setServerUrl] = useState('')
  const [probeState, setProbeState] = useState<ConnectionTestState>('idle')
  const [probeTooltip, setProbeTooltip] = useState('')
  const probeResetTimerRef = useRef<number | null>(null)
  const [probedOrigin, setProbedOrigin] = useState('')
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null)
  const [authTab, setAuthTab] = useState<'password' | 'token'>('password')

  const [setupToken, setSetupToken] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [patInput, setPatInput] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [tokens, setTokens] = useState<TeamPersonalAccessTokenSummary[]>([])
  const [newTokenLabel, setNewTokenLabel] = useState('')
  const [lastCreatedRawToken, setLastCreatedRawToken] = useState('')
  const [tokenBusy, setTokenBusy] = useState(false)

  const loadTokens = useCallback(async () => {
    if (!status.connected || debugMode !== 'real') return
    const res = await fetch('/api/team/proxy/team/tokens').catch(() => null)
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; data?: { tokens?: TeamPersonalAccessTokenSummary[] } } | null
    if (body?.ok && Array.isArray(body.data?.tokens)) {
      setTokens(body.data.tokens)
    }
  }, [debugMode, status.connected])

  useEffect(() => {
    return () => {
      if (probeResetTimerRef.current !== null) {
        window.clearTimeout(probeResetTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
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
  }, [debugMode])

  useEffect(() => {
    if (!status.connected && status.serverOrigin && debugMode === 'real') {
      setServerUrl((prev) => prev.trim() || status.serverOrigin || '')
      setProbedOrigin((prev) => prev.trim() || status.serverOrigin || '')
      setNeedsSetup((prev) => (prev === null ? false : prev))
    }
  }, [debugMode, status.connected, status.serverOrigin])

  useEffect(() => {
    if (status.connected && debugMode === 'real') {
      void loadTokens()
    } else {
      setTokens([])
      setLastCreatedRawToken('')
    }
  }, [debugMode, loadTokens, status.connected])

  if (isEdge) return null

  const effectiveNeedsSetup = debugMode === 'needs-setup' ? true : debugMode === 'login' ? false : needsSetup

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
      setProbeState('success')
      setProbeTooltip((t('gitAgent.modelTestConnectedLatencyTooltip') || 'Connected ({ms}ms)').replace('{ms}', String(latencyMs)))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setNeedsSetup(null)
      setProbeState('failure')
      setProbeTooltip(msg || t('gitAgent.modelTestFailedTooltip') || 'Connection test failed')
      notify.error(msg)
    } finally {
      probeResetTimerRef.current = window.setTimeout(() => {
        setProbeState('idle')
        setProbeTooltip('')
        probeResetTimerRef.current = null
      }, 5000)
    }
  }

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (effectiveNeedsSetup === null) {
      await handleProbe()
      return
    }
    const targetOrigin = probedOrigin || serverUrl.trim()
    if (!targetOrigin || submitting) return
    setSubmitting(true)
    try {
      if (effectiveNeedsSetup) {
        await bootstrapAdmin({ serverOrigin: targetOrigin, setupToken, username, password })
      } else if (authTab === 'token') {
        await connectWithToken({ serverOrigin: targetOrigin, token: patInput })
      } else {
        await loginTeam({ serverOrigin: targetOrigin, username, password })
      }
      setTeamDebugOverride('real')
      setPassword('')
      setSetupToken('')
      setPatInput('')
      notify.success(t('gitAgent.teamConnectedSuccess') || 'Connected to Team Server')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleCreatePat = async () => {
    if (tokenBusy) return
    setTokenBusy(true)
    try {
      const res = await fetch('/api/team/proxy/team/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newTokenLabel.trim() || 'External Coding Agent' }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { rawToken?: string } } | null
      if (!res.ok || !body?.ok || !body.data?.rawToken) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      setLastCreatedRawToken(body.data.rawToken)
      setNewTokenLabel('')
      await loadTokens()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setTokenBusy(false)
    }
  }

  const handleCopyMcpSnippet = async (rawToken: string) => {
    if (!status.serverOrigin) return
    const snippet = JSON.stringify(
      {
        mcpServers: {
          'yggit-team': {
            type: 'http',
            url: `${status.serverOrigin}/api/mcp`,
            headers: {
              Authorization: `Bearer ${rawToken}`,
            },
          },
        },
      },
      null,
      2
    )
    await navigator.clipboard?.writeText(snippet)
    notify.success(t('gitAgent.teamPatCopiedToast') || 'Copied Team MCP configuration')
  }

  const handleRevokePat = async (id: string) => {
    await fetch(`/api/team/proxy/team/tokens?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    await loadTokens()
  }

  const hasConfiguredTeam = status.connected || Boolean(status.paused && status.serverOrigin)

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamConnTitle') || 'Team Server Connection'}
      description={t('gitAgent.teamConnDesc') || ''}
      titleAction={
        hasConfiguredTeam || debugMode !== 'real' ? (
          <div className="flex flex-wrap items-center gap-2">
            {hasConfiguredTeam ? (
              <div role="group" aria-label={t('gitAgent.teamViewSwitchLabel') || 'Workspace View'} className="inline-flex rounded-md border border-line bg-paper-2 p-0.5">
                <button
                  type="button"
                  data-testid="team-view-personal-tab"
                  aria-pressed={!status.connected}
                  onClick={() => {
                    if (!status.connected) return
                    if (debugMode !== 'real') {
                      setTeamDebugOverride('personal')
                      return
                    }
                    void pauseTeam().then(() => notify.success(t('gitAgent.teamSwitchedToPersonalToast') || 'Switched to Personal View'))
                  }}
                  className={cn(
                    'inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors',
                    !status.connected ? 'bg-panel text-ink shadow-xs' : 'text-ink-soft hover:text-ink'
                  )}
                >
                  <LuLaptop className="size-3" aria-hidden="true" />
                  <span>{t('gitAgent.teamViewPersonalOption') || 'Personal View'}</span>
                </button>
                <button
                  type="button"
                  data-testid="team-view-team-tab"
                  aria-pressed={status.connected}
                  onClick={() => {
                    if (status.connected) return
                    if (debugMode !== 'real') {
                      setTeamDebugOverride('real')
                      return
                    }
                    void resumeTeam()
                      .then(() => notify.success(t('gitAgent.teamSwitchedToTeamToast') || 'Switched back to Team View'))
                      .catch((err) => notify.error(err instanceof Error ? err.message : String(err)))
                  }}
                  className={cn(
                    'inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors',
                    status.connected ? 'bg-accent/15 font-semibold text-accent shadow-xs' : 'text-ink-soft hover:text-ink'
                  )}
                >
                  <LuUsers className="size-3" aria-hidden="true" />
                  <span>{t('gitAgent.teamViewTeamOption') || 'Team View'}</span>
                </button>
              </div>
            ) : null}
            {debugMode !== 'real' ? (
              <Badge tone="warn" size="mini">
                {t('gitAgent.teamMockPreviewBadge') || 'Debug Preview'}
              </Badge>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {status.connected ? (
        <div className="flex flex-col gap-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent/30 bg-accent/6 px-3.5 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge tone="ok">{t('gitAgent.teamConnectedBadge') || 'Team Connected'}</Badge>
              {status.governance?.teamName || status.teamName ? <span className="truncate font-semibold text-ink">{status.governance?.teamName || status.teamName}</span> : null}
              <span className="truncate font-mono font-medium text-ink-soft">{status.serverOrigin}</span>
              {status.user ? (
                <Badge tone="neutral" dot={false}>
                  @{status.user.username} · {status.user.role}
                </Badge>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {isTeamAdmin ? (
                <Link
                  href={modeHref('/settings/users')}
                  data-testid="team-open-admin-btn"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-accent/40 bg-accent/12 px-2.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
                >
                  <LuShield className="size-3.5" aria-hidden="true" />
                  <span>{t('gitAgent.teamOpenAdminBtn') || 'Team Settings'}</span>
                </Link>
              ) : null}
              <Button
                variant="default"
                size="sm"
                type="button"
                onClick={() => {
                  void syncPolicy().then(() => notify.success(t('gitAgent.teamSyncedSuccess') || 'Synced'))
                }}
              >
                <LuRefreshCw className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamSyncBtn') || 'Sync Policy'}</span>
              </Button>
              <Button
                variant="default"
                size="sm"
                type="button"
                data-testid="team-pause-to-personal-btn"
                onClick={() => {
                  if (debugMode !== 'real') {
                    setTeamDebugOverride('real')
                    return
                  }
                  void pauseTeam().then(() => notify.success(t('gitAgent.teamSwitchedToPersonalToast') || 'Switched to Personal Mode'))
                }}
              >
                <LuLaptop className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamSwitchToPersonalBtn') || 'Switch to Personal Mode'}</span>
              </Button>
              <Button
                variant="default"
                size="sm"
                type="button"
                onClick={() => {
                  if (debugMode !== 'real') {
                    setTeamDebugOverride('real')
                    return
                  }
                  void disconnect().then(() => notify.info(t('gitAgent.teamDisconnectedSuccess') || 'Disconnected'))
                }}
              >
                <LuUnlink className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamDisconnectBtn') || 'Disconnect'}</span>
              </Button>
            </div>
          </div>

          {/* Self-Service Personal Agent Tokens (yggit_pat_*) for External Coding Agents */}
          <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-paper-2/55 p-3.5">
            <div>
              <div className="font-semibold text-ink">{t('gitAgent.teamPatHeading') || 'External Coding Agent Tokens'}</div>
              <div className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">{t('gitAgent.teamPatDesc') || ''}</div>
            </div>

            <div className="flex items-center gap-2">
              <TextInput
                value={newTokenLabel}
                onChange={(e) => setNewTokenLabel(e.target.value)}
                placeholder={t('gitAgent.teamPatNamePlaceholder') || 'Token label'}
                className="flex-1"
              />
              <Button variant="outline-accent" size="md" type="button" loading={tokenBusy} onClick={() => void handleCreatePat()}>
                <LuKeyRound className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamPatCreateBtn') || 'Generate Token'}</span>
              </Button>
            </div>

            {lastCreatedRawToken ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-accent/35 bg-accent/8 px-3 py-2">
                <code className="truncate font-mono text-[11px] text-ink">{lastCreatedRawToken}</code>
                <Button variant="accent" size="xs" type="button" onClick={() => void handleCopyMcpSnippet(lastCreatedRawToken)}>
                  <LuCopy className="size-3" aria-hidden="true" />
                  <span>{t('gitAgent.teamPatCopyMcpBtn') || 'Copy Team MCP Config'}</span>
                </Button>
              </div>
            ) : null}

            {tokens.length > 0 ? (
              <div className="flex flex-col divide-y divide-line/60 rounded-md border border-line bg-panel px-3">
                {tokens.map((tok) => (
                  <div key={tok.id} className="flex items-center justify-between gap-2 py-2 text-[11px]">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-ink">{tok.name}</span>
                      <code className="font-mono text-ink-soft">{tok.tokenPrefix}…</code>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevokePat(tok.id)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-ink-soft transition-colors hover:bg-fail/10 hover:text-fail"
                    >
                      <LuTrash2 className="size-3" aria-hidden="true" />
                      <span>{t('gitAgent.teamPatRevokeBtn') || 'Revoke'}</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : status.paused && status.serverOrigin ? (
        <div className="flex flex-col gap-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-line bg-paper-2/75 px-3.5 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge tone="neutral" dot={false}>
                {t('gitAgent.teamPersonalModeBadge') || 'Personal Mode'}
              </Badge>
              <span className="truncate font-mono font-medium text-ink">{status.serverOrigin}</span>
              {status.savedUser ? (
                <Badge tone="neutral" dot={false}>
                  @{status.savedUser.username} · {status.savedUser.role}
                </Badge>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="accent"
                size="sm"
                type="button"
                data-testid="team-resume-btn"
                onClick={() => {
                  void resumeTeam()
                    .then(() => notify.success(t('gitAgent.teamSwitchedToTeamToast') || 'Switched back to Team Mode'))
                    .catch((err) => notify.error(err instanceof Error ? err.message : String(err)))
                }}
              >
                <LuUsers className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamSwitchToTeamBtn') || 'Switch back to Team Mode'}</span>
              </Button>
              <Button
                variant="default"
                size="sm"
                type="button"
                onClick={() => {
                  void disconnect().then(() => notify.info(t('gitAgent.teamDisconnectedSuccess') || 'Disconnected'))
                }}
              >
                <LuUnlink className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamDisconnectBtn') || 'Disconnect'}</span>
              </Button>
            </div>
          </div>
          <p className="m-0 text-[11px] leading-relaxed text-ink-soft">{t('gitAgent.teamPausedHint')}</p>
        </div>
      ) : (
        <form onSubmit={(e) => void handleConnectSubmit(e)} className="flex flex-col gap-3.5 text-xs">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="team-server-url-input" className="text-xs font-semibold text-ink">
              {t('gitAgent.teamServerUrlLabel') || 'Team Server URL'}
            </label>
            <div className="flex items-center gap-2">
              <TextInput
                id="team-server-url-input"
                data-testid="team-server-url-input"
                value={serverUrl}
                onChange={(e) => {
                  setServerUrl(e.target.value)
                  if (debugMode === 'real') setNeedsSetup(null)
                  if (probeState !== 'idle') {
                    setProbeState('idle')
                    setProbeTooltip('')
                  }
                }}
                placeholder={t('gitAgent.teamServerUrlPlaceholder') || 'http://192.168.1.10:9009'}
                className="flex-1 font-mono"
              />
              <ConnectionTestButton
                data-testid="team-probe-btn"
                state={probeState}
                label={t('gitAgent.teamProbeBtn') || 'Check Server'}
                tooltip={probeTooltip || t('gitAgent.teamProbeBtn') || 'Check Server'}
                waitingTooltip={t('gitAgent.modelTestWaitingTooltip') || 'Testing connection, please wait…'}
                disabled={!serverUrl.trim()}
                onClick={() => void handleProbe()}
              />
            </div>
          </div>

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

              <div className="flex items-center justify-end border-t border-line/60 pt-3">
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
              </div>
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
                    { id: 'token', label: t('gitAgent.teamLoginModeToken') || 'Personal Token (yggit_pat_*)' },
                  ]}
                />
              </div>

              {authTab === 'password' ? (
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

              <div className="flex justify-end border-t border-line/60 pt-3">
                <Button variant="accent" size="md" type="submit" loading={submitting} disabled={authTab === 'password' ? !username.trim() || !password : !patInput.trim()}>
                  <LuLink className="size-3.5" aria-hidden="true" />
                  <span>{authTab === 'password' ? t('gitAgent.teamLoginBtn') : t('gitAgent.teamConnectTokenBtn')}</span>
                </Button>
              </div>
            </div>
          ) : null}
        </form>
      )}
    </SettingsSectionCard>
  )
}
