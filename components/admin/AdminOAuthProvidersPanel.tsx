'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuKeyRound, LuPencil, LuPlus } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle } from '@/components/sk'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import { useModeHref } from '@/lib/git/driver'
import type { TeamOAuthProviderAdminEntry } from '@/lib/team/types'

export function AdminOAuthProvidersPanel() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const [providers, setProviders] = useState<TeamOAuthProviderAdminEntry[]>([])
  const [loading, setLoading] = useState(true)

  const loadProviders = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/team/proxy/admin/oauth-providers')
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { providers?: TeamOAuthProviderAdminEntry[] } } | null
      if (body?.ok && Array.isArray(body.data?.providers)) {
        setProviders(body.data.providers)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadProviders()
  }, [loadProviders])

  const syncLocalClientSnapshot = async () => {
    await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync' }),
    }).catch(() => null)
    dispatchTeamBindingUpdated()
  }

  const handleToggleEnabled = async (entry: TeamOAuthProviderAdminEntry, nextEnabled: boolean) => {
    try {
      const res = await fetch('/api/team/proxy/admin/oauth-providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: entry.id,
          provider: entry.provider,
          origin: entry.origin,
          displayName: entry.displayName,
          clientId: entry.clientId,
          oauthFlow: entry.oauthFlow,
          enabled: nextEnabled,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { providers?: TeamOAuthProviderAdminEntry[] } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      setProviders(body.data?.providers || [])
      await syncLocalClientSnapshot()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const flowLabel = (flow: TeamOAuthProviderAdminEntry['oauthFlow']) => {
    if (flow === 'device') return t('gitAgent.teamAdminOAuthFlowDevice')
    if (flow === 'pkce') return t('gitAgent.teamAdminOAuthFlowPkce')
    return t('gitAgent.teamAdminOAuthFlowAuto')
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamAdminNavOAuth')}
      description={t('gitAgent.teamAdminOAuthDesc')}
      titleAction={
        <Button variant="accent" size="sm" type="button" data-testid="admin-add-oauth-btn" onClick={() => router.push(modeHref('/settings/oauth/new'))}>
          <LuPlus className="size-3.5" aria-hidden="true" />
          <span>{t('gitAgent.teamAdminAddOAuthBtn')}</span>
        </Button>
      }
    >
      {!loading && providers.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center">
          <LuKeyRound className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
          <div className="text-xs font-semibold text-ink">{t('gitAgent.teamAdminOAuthEmptyTitle')}</div>
          <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamAdminOAuthEmptyDesc')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
          {providers.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2.5 px-3 py-2">
              <button
                type="button"
                onClick={() => router.push(modeHref(`/settings/oauth/${encodeURIComponent(p.id)}`))}
                className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left hover:text-accent"
              >
                <div className="flex size-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink">
                  <MrProviderIcon provider={p.provider} className="size-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-ink transition-colors group-hover:text-accent">{p.displayName || p.origin}</span>
                    <LuPencil className="size-3 shrink-0 text-ink-soft/40 transition-colors group-hover:text-accent" aria-hidden="true" />
                    <Badge tone="accent" size="mini" dot={false}>
                      {flowLabel(p.oauthFlow)}
                    </Badge>
                    {p.hasClientSecret ? (
                      <Badge tone="ok" size="mini">
                        {t('gitAgent.teamAdminOAuthSecretSealedBadge')}
                      </Badge>
                    ) : null}
                    {!p.enabled ? (
                      <Badge tone="warn" size="mini" dot={false}>
                        {t('gitAgent.teamAdminModelDisabledBadge')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-ink-soft">
                    {p.origin} · Client ID: {p.clientId.slice(0, 12)}…
                  </p>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-2">
                <SwitchToggle size="sm" checked={p.enabled} onCheckedChange={(next) => void handleToggleEnabled(p, next)} aria-label={p.displayName || p.origin} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingsSectionCard>
  )
}
