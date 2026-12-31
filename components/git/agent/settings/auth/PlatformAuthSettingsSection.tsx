'use client'

import React, { useMemo, useState } from 'react'
import { LuGithub, LuGitlab, LuKeyRound, LuPlus, LuRefreshCw, LuShieldCheck, LuTrash2 } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, EmptyState } from '@/components/sk'
import { launchDirectTabOAuth, shouldUseDirectTabOAuth } from '@/lib/git/client-pkce-oauth'
import type { ManagedOAuthProviderDefinition, PersonalPlatformCredentialSummary } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'

import { SettingsSectionCard } from '../SettingsSectionCard'
import { DeviceFlowOAuthModal, type DeviceFlowTarget } from './DeviceFlowOAuthModal'
import { PersonalPatModal } from './PersonalPatModal'
import { usePlatformAuthManager } from './usePlatformAuthManager'

export function PlatformAuthSettingsSection() {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const { mode, definitions, credentials, loading, savePersonalPat, revokeAuthorization } = usePlatformAuthManager()

  const [deviceTarget, setDeviceTarget] = useState<DeviceFlowTarget | null>(null)
  const [patModalState, setPatModalState] = useState<{
    open: boolean
    mode: 'add' | 'edit'
    provider: PlatformProvider
    origin?: string
    lockTarget?: boolean
  }>({ open: false, mode: 'add', provider: 'github' })
  const [revokingOrigin, setRevokingOrigin] = useState<string | null>(null)
  const [authorizingOrigin, setAuthorizingOrigin] = useState<string | null>(null)

  const handleDirectTabOAuth = async (def: ManagedOAuthProviderDefinition) => {
    if (!def.clientId || authorizingOrigin) return
    setAuthorizingOrigin(def.origin)
    try {
      const info = await launchDirectTabOAuth({
        provider: def.provider,
        origin: def.origin,
        host: def.host,
        displayName: def.displayName,
        clientId: def.clientId,
        source: def.source,
        oauthFlow: def.oauthFlow,
      })
      notify.success((t('gitAgent.authConnectedSuccess') || 'Authorized {origin} (@{username})').replace('{origin}', info.origin).replace('{username}', info.username))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg !== 'OAUTH_TAB_CLOSED') {
        notify.error(msg)
      }
    } finally {
      setAuthorizingOrigin(null)
    }
  }

  const credentialByOrigin = useMemo(() => {
    const map = new Map<string, PersonalPlatformCredentialSummary>()
    for (const item of credentials) {
      map.set(item.origin.toLowerCase(), item)
    }
    return map
  }, [credentials])

  const builtinProviders = useMemo(() => definitions.filter((d) => d.source === 'builtin'), [definitions])
  const teamProviders = useMemo(() => definitions.filter((d) => d.source === 'team'), [definitions])
  const personalPatList = useMemo(() => credentials.filter((c) => c.source === 'custom' || c.authMethod === 'pat'), [credentials])

  const handleConfirmRevoke = async (provider: PlatformProvider, origin: string) => {
    const title = t('gitAgent.authRevokeConfirmTitle') || 'Clear authorization for this platform?'
    const description = (t('gitAgent.authRevokeConfirmDesc') || 'Clear your authorization for {origin}?').replace('{origin}', origin)
    const ok = confirm
      ? await confirm({
          title,
          description,
          confirmLabel: t('gitAgent.authRevokeConfirmBtn') || 'Clear Authorization',
          confirmVariant: 'fail',
        })
      : true
    if (!ok) return

    setRevokingOrigin(origin)
    try {
      await revokeAuthorization({ provider, origin })
      notify.success((t('gitAgent.authRevokedSuccess') || 'Cleared authorization for {origin}').replace('{origin}', origin))
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to clear authorization')
    } finally {
      setRevokingOrigin(null)
    }
  }

  const renderManagedProviderRow = (def: ManagedOAuthProviderDefinition) => {
    const connected = credentialByOrigin.get(def.origin.toLowerCase())
    const Icon = def.provider === 'gitlab' ? LuGitlab : LuGithub
    const hasOAuthClient = Boolean(def.clientId)
    const isRevoking = revokingOrigin === def.origin

    return (
      <div
        key={def.id}
        data-testid={`managed-auth-row-${def.host}`}
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-paper-2/60 px-3 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink">
            <Icon className="size-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-ink">{def.displayName}</span>
              <Badge tone="neutral" size="mini" dot={false}>
                {def.source === 'team' ? t('gitAgent.authBadgeTeam') : t('gitAgent.authBadgeBuiltin')}
              </Badge>
              {connected ? (
                <>
                  <Badge tone="ok" size="mini">
                    {t('gitAgent.authBadgeConnected')} · @{connected.username}
                  </Badge>
                  <Badge tone="accent" size="mini" dot={false}>
                    {connected.authMethod === 'oauth' ? t('gitAgent.authBadgeOAuth') : t('gitAgent.authBadgePat')}
                  </Badge>
                </>
              ) : (
                <Badge tone="neutral" size="mini">
                  {t('gitAgent.authBadgeUnconnected')}
                </Badge>
              )}
            </div>
            <p className="m-0 mt-0.5 truncate text-[11px] text-ink-soft">
              {def.origin}
              {!hasOAuthClient && !connected ? ` · ${t('gitAgent.authOAuthUnconfiguredHint')}` : ''}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {hasOAuthClient ? (
            <Button
              type="button"
              variant={connected ? 'default' : 'accent'}
              size="sm"
              loading={authorizingOrigin === def.origin}
              data-testid={`oauth-btn-${def.host}`}
              onClick={() => {
                if (shouldUseDirectTabOAuth(def)) {
                  void handleDirectTabOAuth(def)
                  return
                }
                setDeviceTarget({
                  provider: def.provider,
                  origin: def.origin,
                  host: def.host,
                  displayName: def.displayName,
                  clientId: def.clientId,
                  source: def.source,
                  oauthFlow: def.oauthFlow,
                })
              }}
            >
              {connected ? <LuRefreshCw className="size-3.5" aria-hidden /> : <LuShieldCheck className="size-3.5" aria-hidden />}
              <span>{connected ? t('gitAgent.authReauthorizeOAuthBtn') : t('gitAgent.authConnectOAuthBtn')}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant={connected ? 'default' : 'accent'}
              size="sm"
              data-testid={`pat-fallback-btn-${def.host}`}
              onClick={() =>
                setPatModalState({
                  open: true,
                  mode: connected ? 'edit' : 'add',
                  provider: def.provider,
                  origin: def.origin,
                  lockTarget: true,
                })
              }
            >
              <LuKeyRound className="size-3.5" aria-hidden />
              <span>{connected ? t('gitAgent.authUpdatePatBtn') : t('gitAgent.authUsePatInsteadBtn')}</span>
            </Button>
          )}

          {connected ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              loading={isRevoking}
              data-testid={`revoke-btn-${def.host}`}
              className="text-fail hover:enabled:border-fail/40"
              onClick={() => void handleConfirmRevoke(def.provider, def.origin)}
            >
              <LuTrash2 className="size-3.5" aria-hidden />
              <span>{t('gitAgent.authRevokeBtn')}</span>
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div data-testid="platform-auth-settings-section" className="flex flex-col gap-3">
      {/* 1. Official Built-in OAuth Platforms (github.com & gitlab.com) */}
      <SettingsSectionCard
        title={t('gitAgent.authBuiltinCardTitle')}
        description={t('gitAgent.authBuiltinCardDesc')}
        titleAction={
          <Badge tone="neutral" size="mini" dot={false}>
            {mode === 'local' ? t('gitAgent.authRuntimeLocalBadge') : t('gitAgent.authRuntimeEdgeBadge')}
          </Badge>
        }
      >
        <div className="flex flex-col gap-2">{builtinProviders.map(renderManagedProviderRow)}</div>
      </SettingsSectionCard>

      {/* 2. Team-Provisioned Enterprise OAuth Platforms (populated automatically when /admin or team config distributes entries) */}
      {teamProviders.length > 0 ? (
        <SettingsSectionCard title={t('gitAgent.authTeamCardTitle')} description={t('gitAgent.authTeamCardDesc')}>
          <div className="flex flex-col gap-2">{teamProviders.map(renderManagedProviderRow)}</div>
        </SettingsSectionCard>
      ) : null}

      {/* 3. Personal Access Tokens (only method open for manual personal addition) */}
      <SettingsSectionCard
        title={t('gitAgent.authPatCardTitle')}
        description={t('gitAgent.authPatCardDesc')}
        titleAction={
          <Button type="button" variant="accent" size="sm" data-testid="add-personal-pat-btn" onClick={() => setPatModalState({ open: true, mode: 'add', provider: 'github' })}>
            <LuPlus className="size-3.5" aria-hidden />
            <span>{t('gitAgent.authAddPatBtn')}</span>
          </Button>
        }
      >
        {!loading && personalPatList.length === 0 ? (
          <EmptyState
            density="compact"
            className="py-6"
            title={t('gitAgent.authPatEmptyTitle') || 'No Personal Access Tokens Added'}
            message={t('gitAgent.authPatEmptyDesc') || ''}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {personalPatList.map((cred) => {
              const Icon = cred.provider === 'gitlab' ? LuGitlab : LuGithub
              const isRevoking = revokingOrigin === cred.origin
              return (
                <div
                  key={`${cred.provider}:${cred.origin}`}
                  data-testid={`personal-pat-row-${cred.host}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-paper-2/60 px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink">
                      <Icon className="size-4" aria-hidden />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-ink">{cred.host}</span>
                        <Badge tone="ok" size="mini">
                          {t('gitAgent.authBadgeConnected')} · @{cred.username}
                        </Badge>
                        <Badge tone="accent" size="mini" dot={false}>
                          {cred.authMethod === 'oauth' ? t('gitAgent.authBadgeOAuth') : t('gitAgent.authBadgePat')}
                        </Badge>
                      </div>
                      <p className="m-0 mt-0.5 truncate text-[11px] text-ink-soft">{cred.origin}</p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      data-testid={`update-pat-btn-${cred.host}`}
                      onClick={() =>
                        setPatModalState({
                          open: true,
                          mode: 'edit',
                          provider: cred.provider,
                          origin: cred.origin,
                          lockTarget: true,
                        })
                      }
                    >
                      <LuKeyRound className="size-3.5" aria-hidden />
                      <span>{t('gitAgent.authUpdatePatBtn')}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      loading={isRevoking}
                      data-testid={`revoke-pat-btn-${cred.host}`}
                      className="text-fail hover:enabled:border-fail/40"
                      onClick={() => void handleConfirmRevoke(cred.provider, cred.origin)}
                    >
                      <LuTrash2 className="size-3.5" aria-hidden />
                      <span>{t('gitAgent.authRevokeBtn')}</span>
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </SettingsSectionCard>

      <DeviceFlowOAuthModal
        open={Boolean(deviceTarget)}
        target={deviceTarget}
        onClose={() => setDeviceTarget(null)}
        onSwitchToPat={(target) =>
          setPatModalState({
            open: true,
            mode: 'add',
            provider: target.provider,
            origin: target.origin,
            lockTarget: true,
          })
        }
      />

      <PersonalPatModal
        open={patModalState.open}
        mode={patModalState.mode}
        initialProvider={patModalState.provider}
        initialOrigin={patModalState.origin}
        lockTarget={patModalState.lockTarget}
        onClose={() => setPatModalState((prev) => ({ ...prev, open: false }))}
        onSubmitPat={savePersonalPat}
      />
    </div>
  )
}
