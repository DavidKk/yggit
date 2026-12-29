'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuArrowLeft, LuCheck, LuCopy, LuGithub, LuGitlab, LuSave, LuTrash2 } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { ApiKeyInput, Button, Form, FormActions, FormField, FormSection, resolveApiKeySaveAction, Select, SwitchToggle, TextInput, Tooltip } from '@/components/sk'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import { copyToClipboard } from '@/lib/clipboard'
import { normalizePlatformOriginInput } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { fetchTeamProxy, syncActiveTeamClientSnapshot } from '@/lib/team/client-fetch'
import type { TeamOAuthProviderAdminEntry } from '@/lib/team/types'
import { cn } from '@/lib/utils'

interface Props {
  providerId: string
}

export function AdminOAuthProviderEditor({ providerId }: Props) {
  const t = useT()
  const router = useRouter()
  const notify = useNotification()
  const confirm = useConfirm()
  const isNew = providerId === 'new'

  const [loading, setLoading] = useState(!isNew)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)

  const [provider, setProvider] = useState<PlatformProvider>('gitlab')
  const [origin, setOrigin] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [clientId, setClientId] = useState('')
  const [oauthFlow, setOauthFlow] = useState<'auto' | 'device' | 'pkce'>('auto')
  const [enabled, setEnabled] = useState(true)

  const [hasSavedSecret, setHasSavedSecret] = useState(false)
  const [secretUnlocked, setSecretUnlocked] = useState(isNew)
  const [secretDraft, setSecretDraft] = useState('')
  const [callbackUrl, setCallbackUrl] = useState(() => (typeof window !== 'undefined' ? `${window.location.origin}/api/git/mr/oauth/callback` : '/api/git/mr/oauth/callback'))
  const [copiedCallback, setCopiedCallback] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    setCallbackUrl(`${window.location.origin}/api/git/mr/oauth/callback`)
    let cancelled = false
    void fetch(`/api/git/mr/oauth/config?provider=${encodeURIComponent(provider)}&origin=${encodeURIComponent(origin || 'https://gitlab.com')}&mode=edge`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { ok?: boolean; callbackUrl?: string; data?: { callbackUrl?: string } } | null) => {
        const resolved = body?.callbackUrl || body?.data?.callbackUrl
        if (!cancelled && resolved) {
          setCallbackUrl(resolved)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [origin, provider])

  const handleCopyCallbackUrl = () => {
    void copyToClipboard(callbackUrl).then((ok) => {
      if (!ok) return
      setCopiedCallback(true)
      notify.success(t('git.mr.oauthCallbackCopied'))
      window.setTimeout(() => setCopiedCallback(false), 1800)
    })
  }

  const loadExisting = useCallback(async () => {
    if (isNew) return
    setNotFound(false)
    setLoading(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/admin/oauth-providers')
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { providers?: TeamOAuthProviderAdminEntry[] } } | null
      const found = body?.data?.providers?.find((p) => p.id === providerId)
      if (!found) {
        setNotFound(true)
        return
      }
      setProvider(found.provider)
      setOrigin(found.origin)
      setDisplayName(found.displayName || '')
      setClientId(found.clientId)
      setOauthFlow(found.oauthFlow)
      setEnabled(found.enabled)
      setHasSavedSecret(found.hasClientSecret)
      setSecretUnlocked(!found.hasClientSecret)
      setSecretDraft('')
    } finally {
      setLoading(false)
    }
  }, [isNew, providerId])

  useEffect(() => {
    if (!isNew || typeof window === 'undefined') return
    const prefill = new URLSearchParams(window.location.search).get('origin')?.trim()
    if (!prefill) return
    try {
      const inferredProvider: PlatformProvider = prefill.toLowerCase().includes('github') ? 'github' : 'gitlab'
      const normalized = normalizePlatformOriginInput(prefill, inferredProvider)
      setProvider(inferredProvider)
      setOrigin(normalized.origin)
      setDisplayName((prev) => prev || normalized.host)
    } catch {
      // Ignore malformed prefill parameter
    }
  }, [isNew])

  useEffect(() => {
    void loadExisting()
  }, [loadExisting])

  const syncLocalClientSnapshot = async () => {
    await syncActiveTeamClientSnapshot().catch(() => null)
    dispatchTeamBindingUpdated()
  }

  const handleBack = () => {
    router.replace('/admin/oauth')
  }

  const handleSelectProvider = (next: PlatformProvider) => {
    setProvider(next)
    if (next === 'github' && (!origin.trim() || origin === 'https://gitlab.com')) {
      setOrigin('https://github.com')
    } else if (next === 'gitlab' && origin === 'https://github.com') {
      setOrigin('')
    }
  }

  const handleOriginBlur = () => {
    const trimmed = origin.trim()
    if (!trimmed) return
    try {
      const normalized = normalizePlatformOriginInput(trimmed, provider)
      setOrigin(normalized.origin)
    } catch {
      // Keep raw input until submit validation
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!clientId.trim() || !origin.trim() || saving) return
    setSaving(true)
    try {
      const normalized = normalizePlatformOriginInput(origin.trim(), provider)
      const secretAction = resolveApiKeySaveAction({ unlocked: secretUnlocked, value: secretDraft })
      const res = await fetchTeamProxy('/api/team/proxy/admin/oauth-providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isNew ? {} : { id: providerId }),
          provider,
          origin: normalized.origin,
          displayName: displayName.trim() || normalized.host,
          clientId: clientId.trim(),
          ...(secretAction.kind === 'set' ? { clientSecret: secretAction.token } : {}),
          oauthFlow,
          enabled,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      await syncLocalClientSnapshot()
      notify.success(t('gitAgent.teamAdminSavedOAuthToast'))
      handleBack()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = () => {
    if (isNew) return
    const performDelete = async () => {
      const res = await fetchTeamProxy(`/api/team/proxy/admin/oauth-providers?id=${encodeURIComponent(providerId)}`, { method: 'DELETE' })
      if (!res.ok) {
        notify.error(`HTTP ${res.status}`)
        return
      }
      await syncLocalClientSnapshot()
      handleBack()
    }

    if (!confirm) {
      void performDelete()
      return
    }
    void confirm({
      title: t('gitAgent.teamAdminOAuthDeleteConfirmTitle', { name: displayName || origin }),
      description: t('gitAgent.teamAdminOAuthDeleteConfirmDesc'),
      confirmLabel: t('common.remove'),
      confirmVariant: 'fail',
      onConfirm: performDelete,
    })
  }

  if (loading) {
    return <div className="rounded-lg border border-line bg-panel p-6 text-xs text-ink-soft">{t('common.loading') || '…'}</div>
  }

  if (notFound) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamAdminNavOAuth')} description={t('gitAgent.teamAdminOAuthNotFoundDesc')}>
        <FormActions>
          <Button type="button" onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
        </FormActions>
      </SettingsSectionCard>
    )
  }

  return (
    <SettingsSectionCard
      title={isNew ? t('gitAgent.teamAdminOAuthNewTitle') : t('gitAgent.teamAdminOAuthEditTitle', { name: displayName || origin })}
      description={isNew ? t('gitAgent.teamAdminOAuthNewDesc') : t('gitAgent.teamAdminOAuthEditDesc')}
    >
      <Form layout="horizontal" onSubmit={(e) => void handleSave(e)}>
        <FormSection divided>
          <FormField layout="horizontal" label={t('gitAgent.teamAdminOAuthFieldProvider')} description={t('gitAgent.teamAdminOAuthFieldProviderDesc')}>
            <div className="grid grid-cols-2 gap-2">
              {(['gitlab', 'github'] as const).map((item) => {
                const Icon = item === 'gitlab' ? LuGitlab : LuGithub
                const selected = provider === item
                return (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectProvider(item)}
                    className={cn(
                      'flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors',
                      selected ? 'border-accent bg-accent/10 font-semibold text-accent shadow-xs' : 'border-line bg-panel text-ink hover:border-accent/40'
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{item === 'gitlab' ? 'GitLab' : 'GitHub'}</span>
                  </button>
                )
              })}
            </div>
          </FormField>

          <FormField layout="horizontal" required label={t('gitAgent.teamAdminOAuthFieldOrigin')} description={t('gitAgent.teamAdminOAuthFieldOriginDesc')}>
            <TextInput
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              onBlur={handleOriginBlur}
              placeholder={t('gitAgent.teamAdminOAuthUrlPlaceholder')}
              className="font-mono"
            />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.teamAdminOAuthFieldDisplayName')} description={t('gitAgent.teamAdminOAuthFieldDisplayNameDesc')}>
            <TextInput value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={t('gitAgent.teamAdminOAuthNamePlaceholder')} />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.teamAdminOAuthFieldFlow')} description={t('gitAgent.teamAdminOAuthFieldFlowDesc')}>
            <Select
              value={oauthFlow}
              options={[
                { value: 'auto', label: t('gitAgent.teamAdminOAuthFlowAuto') || 'Auto Flow (Device / PKCE)' },
                { value: 'device', label: t('gitAgent.teamAdminOAuthFlowDevice') || 'Device Authorization Flow' },
                { value: 'pkce', label: t('gitAgent.teamAdminOAuthFlowPkce') || 'Authorization Code + PKCE' },
              ]}
              onChange={(v) => setOauthFlow(v as 'auto' | 'device' | 'pkce')}
            />
          </FormField>

          <FormField
            layout="horizontal"
            label={t('gitAgent.teamAdminOAuthFieldCallback') || t('git.mr.oauthCallbackLabel')}
            description={t('gitAgent.teamAdminOAuthFieldCallbackDesc')}
          >
            <div className="flex h-8 items-center gap-1.5 rounded-md border border-line bg-panel-2/70 pr-1 pl-2.5">
              <code data-testid="admin-oauth-redirect-uri" className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft select-all">
                {callbackUrl}
              </code>
              <Tooltip content={t('git.mr.copyUrl')} placement="top">
                <Button
                  variant="plain"
                  size="mini"
                  type="button"
                  data-testid="admin-oauth-copy-redirect-uri-btn"
                  aria-label={t('git.mr.copyUrl')}
                  onClick={handleCopyCallbackUrl}
                  className="size-6 shrink-0 justify-center px-0 text-ink-soft hover:text-ink"
                >
                  {copiedCallback ? <LuCheck className="size-3.5 text-ok" aria-hidden="true" /> : <LuCopy className="size-3.5" aria-hidden="true" />}
                </Button>
              </Tooltip>
            </div>
          </FormField>

          <FormField layout="horizontal" required label={t('gitAgent.teamAdminOAuthFieldClientId')} description={t('gitAgent.teamAdminOAuthFieldClientIdDesc')}>
            <TextInput
              data-testid="admin-oauth-client-id-input"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={t('gitAgent.teamAdminOAuthClientIdPlaceholder')}
              className="font-mono"
            />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.teamAdminOAuthFieldClientSecret')} description={t('gitAgent.teamAdminOAuthFieldClientSecretDesc')}>
            <ApiKeyInput
              configured={hasSavedSecret}
              value={secretDraft}
              onChange={setSecretDraft}
              unlocked={secretUnlocked}
              onUnlockedChange={setSecretUnlocked}
              placeholder={t('gitAgent.teamAdminOAuthSecretPlaceholder')}
            />
          </FormField>

          <FormField layout="horizontal" controlAlign="end" label={t('gitAgent.teamAdminEnableBtn')} description={t('gitAgent.teamAdminOAuthFieldEnabledDesc')}>
            <SwitchToggle size="sm" checked={enabled} onCheckedChange={setEnabled} />
          </FormField>
        </FormSection>

        <FormActions>
          <Button type="button" disabled={saving} onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
          <div className="flex items-center gap-2">
            {!isNew ? (
              <Button variant="outline-fail" type="button" disabled={saving} onClick={handleDelete}>
                <LuTrash2 className="size-3.5" aria-hidden="true" />
                <span>{t('common.remove')}</span>
              </Button>
            ) : null}
            <Button variant="accent" type="submit" data-testid="admin-save-oauth-btn" loading={saving} disabled={!clientId.trim() || !origin.trim()}>
              <LuSave className="size-3.5" aria-hidden="true" />
              <span>{t('common.save')}</span>
            </Button>
          </div>
        </FormActions>
      </Form>
    </SettingsSectionCard>
  )
}
