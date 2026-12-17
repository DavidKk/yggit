'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { LuKeyRound, LuPlus, LuTrash2 } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Select } from '@/components/sk'
import { FORM_CONTROL_H, formControlChrome } from '@/components/sk/control'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import type { TeamOAuthProviderAdminEntry } from '@/lib/team/types'
import { cn } from '@/lib/utils'

export function AdminOAuthProvidersPanel() {
  const t = useT()
  const notify = useNotification()
  const [providers, setProviders] = useState<TeamOAuthProviderAdminEntry[]>([])
  const [provider, setProvider] = useState<PlatformProvider>('gitlab')
  const [origin, setOrigin] = useState('https://gitlab.com')
  const [displayName, setDisplayName] = useState('')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [oauthFlow, setOauthFlow] = useState<'auto' | 'device' | 'pkce'>('auto')
  const [busy, setBusy] = useState(false)

  const loadProviders = useCallback(async () => {
    const res = await fetch('/api/team/proxy/admin/oauth-providers')
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { providers?: TeamOAuthProviderAdminEntry[] } } | null
    if (body?.ok && Array.isArray(body.data?.providers)) {
      setProviders(body.data.providers)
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!clientId.trim() || !origin.trim() || busy) return
    setBusy(true)
    try {
      const res = await fetch('/api/team/proxy/admin/oauth-providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          origin: origin.trim(),
          displayName: displayName.trim() || undefined,
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim() || undefined,
          oauthFlow,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { providers?: TeamOAuthProviderAdminEntry[] } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      setProviders(body.data?.providers || [])
      setClientId('')
      setClientSecret('')
      setDisplayName('')
      await syncLocalClientSnapshot()
      notify.success(t('gitAgent.teamAdminSavedOAuthToast') || 'Saved Team OAuth App configuration')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/team/proxy/admin/oauth-providers?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { providers?: TeamOAuthProviderAdminEntry[] } } | null
    if (body?.ok) {
      setProviders(body.data?.providers || [])
      await syncLocalClientSnapshot()
    }
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth'}
      description={t('gitAgent.teamAdminOAuthDesc') || 'Configure GitHub / GitLab OAuth Client IDs once for the whole team.'}
    >
      <div className="flex flex-col gap-3.5 text-xs">
        <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Select
              value={provider}
              options={[
                { value: 'gitlab', label: 'GitLab / Self-Hosted GitLab' },
                { value: 'github', label: 'GitHub / GitHub Enterprise' },
              ]}
              onChange={(v) => {
                const next = v as PlatformProvider
                setProvider(next)
                if (origin === 'https://gitlab.com' || origin === 'https://github.com') {
                  setOrigin(next === 'github' ? 'https://github.com' : 'https://gitlab.com')
                }
              }}
            />
            <input
              type="text"
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              placeholder="Platform URL (e.g. https://git.company.com)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Display Name (optional)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              data-testid="admin-oauth-client-id-input"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="OAuth Application Client ID"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
            <input
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder="Client Secret (optional for Device/PKCE)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
            <Select
              value={oauthFlow}
              options={[
                { value: 'auto', label: 'Auto (Device Flow -> PKCE fallback)' },
                { value: 'device', label: 'RFC 8628 Device Flow' },
                { value: 'pkce', label: 'OAuth2 S256 PKCE' },
              ]}
              onChange={(v) => setOauthFlow(v as 'auto' | 'device' | 'pkce')}
            />
          </div>

          <div className="flex justify-end">
            <Button variant="accent" size="sm" type="submit" data-testid="admin-save-oauth-btn" disabled={busy || !clientId.trim() || !origin.trim()}>
              <LuPlus className="size-3.5 mr-1" aria-hidden="true" />
              <span>Save Team OAuth App</span>
            </Button>
          </div>
        </form>

        {providers.length > 0 ? (
          <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
            {providers.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <MrProviderIcon provider={p.provider} className="size-4 shrink-0" />
                  <span className="font-semibold text-ink">{p.displayName}</span>
                  <span className="font-mono text-[11px] text-ink-soft">{p.origin}</span>
                  <Badge tone="accent">
                    <LuKeyRound className="size-2.5 mr-1 inline" />
                    {p.oauthFlow}
                  </Badge>
                  <code className="font-mono text-[11px] text-ink-soft">client_id: {p.clientId.slice(0, 10)}…</code>
                </div>
                <Button variant="neutral" size="xs" type="button" onClick={() => void handleDelete(p.id)}>
                  <LuTrash2 className="size-3 text-danger" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </SettingsSectionCard>
  )
}
