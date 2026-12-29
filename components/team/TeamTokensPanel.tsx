'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuArrowLeft, LuKeyRound, LuLogIn, LuPencil, LuPlus, LuTrash2 } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { SettingsSectionSkeleton } from '@/components/git/agent/settings/SettingsSectionSkeleton'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Tooltip } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamPersonalAccessTokenSummary } from '@/lib/team/types'

import { dispatchTeamBindingUpdated, useTeamClientBinding } from './useTeamClientBinding'

export interface TeamTokensPanelProps {
  profileId?: string
}

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function TeamTokensPanel({ profileId }: TeamTokensPanelProps) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const { status, loading: bindingLoading } = useTeamClientBinding()

  const isNestedRoute = Boolean(profileId)
  const effectiveProfileId = profileId || status.activeProfileId || ''
  const targetProfile = effectiveProfileId ? status.profiles?.find((p) => p.id === effectiveProfileId) : undefined
  const displayName = targetProfile?.teamName || targetProfile?.label || effectiveProfileId
  const basePath = isNestedRoute ? `/settings/team/${encodeURIComponent(effectiveProfileId)}/tokens` : '/settings/tokens'

  const [tokens, setTokens] = useState<TeamPersonalAccessTokenSummary[]>([])
  const [loadingTokens, setLoadingTokens] = useState(true)
  const [renderedAtMs, setRenderedAtMs] = useState(() => Date.now())

  const loadTokens = useCallback(async () => {
    setRenderedAtMs(Date.now())
    if (!effectiveProfileId || !targetProfile?.hasToken) {
      setLoadingTokens(false)
      return
    }
    setLoadingTokens(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/team/tokens', {
        headers: { 'x-team-profile-id': effectiveProfileId },
      }).catch(() => null)
      if (res?.status === 401) {
        dispatchTeamBindingUpdated()
        notify.info(t('gitAgent.teamAuthRequiredToast') || 'Session expired. Please sign in again.')
        return
      }
      const body = (await res?.json().catch(() => null)) as { ok?: boolean; data?: { tokens?: TeamPersonalAccessTokenSummary[] } } | null
      if (body?.ok && Array.isArray(body.data?.tokens)) {
        setTokens(body.data.tokens)
      }
    } finally {
      setLoadingTokens(false)
    }
  }, [effectiveProfileId, notify, t, targetProfile?.hasToken])

  useEffect(() => {
    if (!bindingLoading) {
      void loadTokens()
    }
  }, [bindingLoading, loadTokens])

  if (bindingLoading) {
    return <SettingsSectionSkeleton />
  }

  const backToTeamsBtn = (
    <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
      <LuArrowLeft className="size-3.5" aria-hidden="true" />
      <span>{t('gitAgent.teamBackToListBtn') || 'Back to List'}</span>
    </Button>
  )

  if (!effectiveProfileId || !targetProfile?.hasToken) {
    return (
      <SettingsSectionCard
        title={displayName || t('gitAgent.teamTokensListTitle') || 'Access Tokens'}
        description={t('gitAgent.teamIntegrationsNeedAuthHint') || 'Please sign in first.'}
      >
        <div className="flex flex-col gap-3">
          <div>
            <Link
              href={modeHref(effectiveProfileId ? `/settings/team/${encodeURIComponent(effectiveProfileId)}` : '/settings/team')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-accent/40 bg-accent/12 px-3 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
            >
              <LuLogIn className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.teamReauthBtn') || 'Sign In'}</span>
            </Link>
          </div>
          {isNestedRoute ? <div className="flex items-center justify-start border-t border-line/60 pt-3">{backToTeamsBtn}</div> : null}
        </div>
      </SettingsSectionCard>
    )
  }

  const handleRevoke = (tok: TeamPersonalAccessTokenSummary) => {
    const performRevoke = async () => {
      const res = await fetchTeamProxy(`/api/team/proxy/team/tokens?id=${encodeURIComponent(tok.id)}`, {
        method: 'DELETE',
        headers: { 'x-team-profile-id': effectiveProfileId },
      }).catch(() => null)
      if (res?.status === 401) {
        dispatchTeamBindingUpdated()
        notify.info(t('gitAgent.teamAuthRequiredToast') || 'Session expired. Please sign in again.')
        return
      }
      await loadTokens()
    }
    void confirm({
      title: t('gitAgent.teamTokenDeleteConfirmTitle') || 'Revoke this access token?',
      description: t('gitAgent.teamTokenDeleteConfirmDesc') || '',
      confirmLabel: t('gitAgent.teamPatRevokeBtn') || 'Revoke',
      confirmVariant: 'fail',
      onConfirm: performRevoke,
    })
  }

  return (
    <SettingsSectionCard
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{t('gitAgent.teamTokensListTitle') || 'Access Tokens'}</span>
          {displayName ? (
            <Tooltip content={t('gitAgent.teamTokenWorkspaceTooltip') || 'Current Team workspace'} placement="top">
              <Badge tone="neutral" size="mini" dot={false}>
                {displayName}
              </Badge>
            </Tooltip>
          ) : null}
        </span>
      }
      description={t('gitAgent.teamTokensListDesc') || ''}
      titleAction={
        <Button variant="accent" size="sm" type="button" data-testid="team-add-token-btn" onClick={() => router.push(modeHref(`${basePath}/new`))}>
          <LuPlus className="size-3.5" aria-hidden="true" />
          <span>{t('gitAgent.teamTokensAddBtn') || 'Add Token'}</span>
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {!loadingTokens && tokens.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center">
            <LuKeyRound className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
            <div className="text-xs font-semibold text-ink">{t('gitAgent.teamTokensEmptyTitle') || 'No access tokens yet'}</div>
            <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamTokensEmptyDesc')}</p>
          </div>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
            {tokens.map((tok) => {
              const isExpired = Boolean(tok.expiresAt && new Date(tok.expiresAt).getTime() < renderedAtMs)
              return (
                <div key={tok.id} className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-semibold text-ink">{tok.name}</span>
                      <span className="font-mono text-[11px] text-ink-soft">{tok.tokenPrefix}…</span>
                      {!tok.expiresAt ? (
                        <Badge tone="neutral" size="mini" dot={false}>
                          {t('gitAgent.teamTokenNeverExpiresBadge') || 'Never expires'}
                        </Badge>
                      ) : isExpired ? (
                        <Badge tone="fail" size="mini">
                          {t('gitAgent.teamTokenExpiredBadge') || 'Expired'}
                        </Badge>
                      ) : (
                        <Badge tone="ok" size="mini" dot={false}>
                          {(t('gitAgent.teamTokenExpiresAtLabel') || 'Expires {date}').replace('{date}', formatDateTime(tok.expiresAt))}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-soft">
                      {tok.scopes.map((sc) => (
                        <span key={sc} className="rounded bg-paper-2 px-1.5 py-0.5 font-mono text-[10px]">
                          {sc}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Tooltip content={t('gitAgent.teamTokenEditTitle') || 'Edit'} placement="top">
                      <Link
                        href={modeHref(`${basePath}/${encodeURIComponent(tok.id)}`)}
                        aria-label={t('gitAgent.teamTokenEditTitle') || 'Edit'}
                        className="inline-flex h-7 items-center justify-center rounded-md border border-line bg-panel px-2 text-xs text-ink-soft transition-colors hover:bg-[var(--overlay-06)] hover:text-ink"
                      >
                        <LuPencil className="size-3.5" aria-hidden="true" />
                      </Link>
                    </Tooltip>
                    <Tooltip content={t('gitAgent.teamPatRevokeBtn') || 'Revoke'} placement="top">
                      <Button variant="default" size="sm" type="button" aria-label={t('gitAgent.teamPatRevokeBtn') || 'Revoke'} onClick={() => void handleRevoke(tok)}>
                        <LuTrash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {isNestedRoute ? <div className="flex items-center justify-start border-t border-line/60 pt-3">{backToTeamsBtn}</div> : null}
      </div>
    </SettingsSectionCard>
  )
}
