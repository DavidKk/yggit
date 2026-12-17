'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useState } from 'react'
import { LuCopy, LuKeyRound, LuLink, LuRefreshCw, LuShield, LuTrash2, LuUnlink } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Spinner } from '@/components/sk'
import { FORM_CONTROL_H, formControlChrome } from '@/components/sk/control'
import { useGitDriver } from '@/lib/git/driver'
import type { TeamPersonalAccessTokenSummary } from '@/lib/team/types'
import { cn } from '@/lib/utils'

import { useTeamClientBinding } from './useTeamClientBinding'

export function TeamConnectionSettingsCard() {
  const t = useT()
  const notify = useNotification()
  const { isEdge } = useGitDriver()
  const { status, isTeamAdmin, probeServer, bootstrapAdmin, loginTeam, connectWithToken, syncPolicy, disconnect } = useTeamClientBinding()

  const [serverUrl, setServerUrl] = useState('')
  const [probing, setProbing] = useState(false)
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
    if (!status.connected) return
    const res = await fetch('/api/team/proxy/team/tokens').catch(() => null)
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; data?: { tokens?: TeamPersonalAccessTokenSummary[] } } | null
    if (body?.ok && Array.isArray(body.data?.tokens)) {
      setTokens(body.data.tokens)
    }
  }, [status.connected])

  useEffect(() => {
    if (status.connected) {
      void loadTokens()
    } else {
      setTokens([])
      setLastCreatedRawToken('')
    }
  }, [loadTokens, status.connected])

  if (isEdge) return null

  const handleProbe = async () => {
    if (!serverUrl.trim() || probing) return
    setProbing(true)
    try {
      const res = await probeServer(serverUrl)
      setProbedOrigin(res.origin)
      setNeedsSetup(res.health.needsSetup)
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setProbing(false)
    }
  }

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const targetOrigin = probedOrigin || serverUrl.trim()
    if (!targetOrigin || submitting) return
    setSubmitting(true)
    try {
      if (needsSetup) {
        await bootstrapAdmin({ serverOrigin: targetOrigin, setupToken, username, password })
      } else if (authTab === 'token') {
        await connectWithToken({ serverOrigin: targetOrigin, token: patInput })
      } else {
        await loginTeam({ serverOrigin: targetOrigin, username, password })
      }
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

  return (
    <SettingsSectionCard title={t('gitAgent.teamConnTitle') || 'Team Server Connection'} description={t('gitAgent.teamConnDesc') || ''}>
      {status.connected ? (
        <div className="flex flex-col gap-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent/30 bg-accent/6 p-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Badge tone="ok">{t('gitAgent.teamConnectedBadge') || 'Team Connected'}</Badge>
              <span className="truncate font-mono font-medium text-ink">{status.serverOrigin}</span>
              {status.user ? (
                <Badge tone="neutral">
                  @{status.user.username} · {status.user.role}
                </Badge>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {isTeamAdmin ? (
                <Link
                  href="/admin"
                  data-testid="team-open-admin-btn"
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-accent/40 bg-accent/12 px-2 text-[11px] font-medium text-accent transition-colors hover:bg-accent/20"
                >
                  <LuShield className="size-3" aria-hidden="true" />
                  <span>{t('gitAgent.teamOpenAdminBtn') || 'Team Admin (/admin)'}</span>
                </Link>
              ) : null}
              <Button
                variant="neutral"
                size="xs"
                type="button"
                onClick={() => {
                  void syncPolicy().then(() => notify.success(t('gitAgent.teamSyncedSuccess') || 'Synced'))
                }}
              >
                <LuRefreshCw className="size-3 mr-1" aria-hidden="true" />
                <span>{t('gitAgent.teamSyncBtn') || 'Sync Policy'}</span>
              </Button>
              <Button
                variant="neutral"
                size="xs"
                type="button"
                onClick={() => {
                  void disconnect().then(() => notify.info(t('gitAgent.teamDisconnectedSuccess') || 'Disconnected'))
                }}
              >
                <LuUnlink className="size-3 mr-1" aria-hidden="true" />
                <span>{t('gitAgent.teamDisconnectBtn') || 'Disconnect'}</span>
              </Button>
            </div>
          </div>

          {/* Self-Service Personal Agent Tokens (yggit_pat_*) for External Coding Agents */}
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-3">
            <div>
              <div className="font-semibold text-ink">{t('gitAgent.teamPatHeading') || 'External Coding Agent Tokens'}</div>
              <div className="mt-0.5 text-[11px] text-ink-soft">{t('gitAgent.teamPatDesc') || ''}</div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newTokenLabel}
                onChange={(e) => setNewTokenLabel(e.target.value)}
                placeholder={t('gitAgent.teamPatNamePlaceholder') || 'Token label'}
                className={cn(FORM_CONTROL_H, formControlChrome, 'flex-1 px-2.5 text-xs text-ink outline-none')}
              />
              <Button variant="outline-accent" size="sm" type="button" disabled={tokenBusy} onClick={() => void handleCreatePat()}>
                <LuKeyRound className="size-3.5 mr-1" aria-hidden="true" />
                <span>{t('gitAgent.teamPatCreateBtn') || 'Generate Token'}</span>
              </Button>
            </div>

            {lastCreatedRawToken ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-accent/35 bg-accent/8 px-2.5 py-2">
                <code className="truncate font-mono text-[11px] text-ink">{lastCreatedRawToken}</code>
                <Button variant="accent" size="xs" type="button" onClick={() => void handleCopyMcpSnippet(lastCreatedRawToken)}>
                  <LuCopy className="size-3 mr-1" aria-hidden="true" />
                  <span>{t('gitAgent.teamPatCopyMcpBtn') || 'Copy Team MCP Config'}</span>
                </Button>
              </div>
            ) : null}

            {tokens.length > 0 ? (
              <div className="flex flex-col divide-y divide-line/60">
                {tokens.map((tok) => (
                  <div key={tok.id} className="flex items-center justify-between gap-2 py-1.5 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-medium text-ink">{tok.name}</span>
                      <code className="font-mono text-ink-soft">{tok.tokenPrefix}…</code>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevokePat(tok.id)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-soft hover:bg-danger/10 hover:text-danger cursor-pointer"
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
      ) : (
        <form onSubmit={(e) => void handleConnectSubmit(e)} className="flex flex-col gap-3 text-xs">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="team-server-url-input" className="text-[11px] font-semibold text-ink-soft">
              {t('gitAgent.teamServerUrlLabel') || 'Team Server URL'}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="team-server-url-input"
                data-testid="team-server-url-input"
                type="text"
                value={serverUrl}
                onChange={(e) => {
                  setServerUrl(e.target.value)
                  setNeedsSetup(null)
                }}
                placeholder={t('gitAgent.teamServerUrlPlaceholder') || 'http://192.168.1.10:9009'}
                className={cn(FORM_CONTROL_H, formControlChrome, 'flex-1 px-2.5 text-xs text-ink outline-none')}
              />
              <Button variant="neutral" size="sm" type="button" data-testid="team-probe-btn" disabled={!serverUrl.trim() || probing} onClick={() => void handleProbe()}>
                {probing ? <Spinner className="size-3.5 mr-1" /> : <LuLink className="size-3.5 mr-1" aria-hidden="true" />}
                <span>{probing ? t('gitAgent.teamProbing') : t('gitAgent.teamProbeBtn')}</span>
              </Button>
            </div>
          </div>

          {needsSetup === true ? (
            <div className="flex flex-col gap-2.5 rounded-lg border border-accent/35 bg-accent/6 p-3">
              <p className="m-0 text-[11px] text-ink leading-relaxed">{t('gitAgent.teamNeedsSetupHint')}</p>
              <input
                type="password"
                data-testid="team-setup-token-input"
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder={t('gitAgent.teamSetupTokenLabel') || 'Day-0 Setup Token'}
                className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={t('gitAgent.teamAdminUserLabel') || 'Admin username'}
                  className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('gitAgent.teamAdminPassLabel') || 'Password (>= 8 chars)'}
                  className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
                />
              </div>
              <div className="flex justify-end">
                <Button
                  variant="accent"
                  size="sm"
                  type="submit"
                  data-testid="team-bootstrap-submit-btn"
                  disabled={submitting || !setupToken.trim() || !username.trim() || password.length < 8}
                >
                  {submitting ? <Spinner className="size-3.5 mr-1 text-current" /> : <LuShield className="size-3.5 mr-1" aria-hidden="true" />}
                  <span>{t('gitAgent.teamBootstrapBtn') || 'Initialize & Connect as Admin'}</span>
                </Button>
              </div>
            </div>
          ) : needsSetup === false ? (
            <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel p-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAuthTab('password')}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer',
                    authTab === 'password' ? 'bg-accent/12 text-accent' : 'text-ink-soft hover:text-ink'
                  )}
                >
                  {t('gitAgent.teamLoginModePassword') || 'Username & Password'}
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('token')}
                  className={cn('rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer', authTab === 'token' ? 'bg-accent/12 text-accent' : 'text-ink-soft hover:text-ink')}
                >
                  {t('gitAgent.teamLoginModeToken') || 'Personal Token'}
                </button>
              </div>

              {authTab === 'password' ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('gitAgent.teamAdminUserLabel') || 'Username'}
                    className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
                  />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('gitAgent.teamAdminPassLabel') || 'Password'}
                    className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
                  />
                </div>
              ) : (
                <input
                  type="password"
                  value={patInput}
                  onChange={(e) => setPatInput(e.target.value)}
                  placeholder="yggit_pat_..."
                  className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
                />
              )}

              <div className="flex justify-end">
                <Button variant="accent" size="sm" type="submit" disabled={submitting || (authTab === 'password' ? !username.trim() || !password : !patInput.trim())}>
                  {submitting ? <Spinner className="size-3.5 mr-1 text-current" /> : <LuLink className="size-3.5 mr-1" aria-hidden="true" />}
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
