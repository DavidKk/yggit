'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuArrowLeft, LuCircleCheck, LuCopy, LuSave, LuTrash2 } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { SettingsSectionSkeleton } from '@/components/git/agent/settings/SettingsSectionSkeleton'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Checkbox, Form, FormActions, FormField, FormSection, Select, TextInput, Tooltip } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamPersonalAccessTokenSummary, TeamTokenScope } from '@/lib/team/types'

import { dispatchTeamBindingUpdated, useTeamClientBinding } from './useTeamClientBinding'

type ExpiryPreset = 'keep' | '7' | '30' | '90' | '365' | 'never' | 'custom'

export interface TeamTokenEditorProps {
  profileId?: string
  tokenId: string
}

export function TeamTokenEditor({ profileId, tokenId }: TeamTokenEditorProps) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const isNew = tokenId === 'new'

  const { status, loading: bindingLoading } = useTeamClientBinding()
  const isNestedRoute = Boolean(profileId)
  const effectiveProfileId = profileId || status.activeProfileId || ''
  const targetProfile = effectiveProfileId ? status.profiles?.find((p) => p.id === effectiveProfileId) : undefined
  const displayName = targetProfile?.teamName || targetProfile?.label || effectiveProfileId

  const [loading, setLoading] = useState(!isNew)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)

  const [name, setName] = useState('')
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>(isNew ? '30' : 'keep')
  const [customDays, setCustomDays] = useState('60')
  const [scopeRead, setScopeRead] = useState(true)
  const [scopeSpecialist, setScopeSpecialist] = useState(true)
  const [createdResult, setCreatedResult] = useState<{ rawToken: string; summary: TeamPersonalAccessTokenSummary } | null>(null)

  const listHref = modeHref(isNestedRoute ? `/settings/team/${encodeURIComponent(effectiveProfileId)}/tokens` : '/settings/tokens')

  const loadExisting = useCallback(async () => {
    if (isNew || !effectiveProfileId || !targetProfile?.hasToken) {
      setLoading(false)
      return
    }
    setNotFound(false)
    setLoading(true)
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
      const found = (body?.data?.tokens || []).find((item) => item.id === tokenId)
      if (!found) {
        setNotFound(true)
        return
      }
      setName(found.name)
      setScopeRead(found.scopes.includes('mcp:read'))
      setScopeSpecialist(found.scopes.includes('mcp:specialist'))
      setExpiryPreset(found.expiresAt ? 'keep' : 'never')
    } finally {
      setLoading(false)
    }
  }, [effectiveProfileId, isNew, notify, t, targetProfile?.hasToken, tokenId])

  useEffect(() => {
    if (!bindingLoading) {
      void loadExisting()
    }
  }, [bindingLoading, loadExisting])

  const resolveExpiresInDays = (): number | null | undefined => {
    if (expiryPreset === 'keep') return undefined
    if (expiryPreset === 'never') return null
    if (expiryPreset === 'custom') {
      const parsed = Math.max(1, Math.min(3650, Math.round(Number(customDays) || 30)))
      return parsed
    }
    return Number(expiryPreset)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !name.trim()) return

    const scopes: TeamTokenScope[] = []
    if (scopeRead) scopes.push('mcp:read')
    if (scopeSpecialist) scopes.push('mcp:specialist')
    if (scopes.length === 0) scopes.push('mcp:read')

    const expiresInDays = resolveExpiresInDays()
    setSaving(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/team/tokens', {
        method: isNew ? 'POST' : 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-team-profile-id': effectiveProfileId,
        },
        body: JSON.stringify(
          isNew
            ? {
                name: name.trim(),
                scopes,
                expiresInDays: expiresInDays === undefined ? 30 : expiresInDays,
              }
            : {
                id: tokenId,
                name: name.trim(),
                scopes,
                ...(expiresInDays !== undefined ? { expiresInDays } : {}),
              }
        ),
      })
      if (res.status === 401) {
        dispatchTeamBindingUpdated()
        notify.info(t('gitAgent.teamAuthRequiredToast') || 'Session expired. Please sign in again.')
        return
      }
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        error?: string
        data?: { rawToken?: string; summary?: TeamPersonalAccessTokenSummary }
      } | null
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      if (isNew && body.data?.rawToken && body.data.summary) {
        setCreatedResult({ rawToken: body.data.rawToken, summary: body.data.summary })
        notify.success(t('gitAgent.teamTokenSavedToast') || 'Saved access token')
      } else {
        notify.success(t('gitAgent.teamTokenSavedToast') || 'Saved access token')
        router.replace(listHref)
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleRevoke = () => {
    const performRevoke = async () => {
      await fetchTeamProxy(`/api/team/proxy/team/tokens?id=${encodeURIComponent(tokenId)}`, {
        method: 'DELETE',
        headers: { 'x-team-profile-id': effectiveProfileId },
      })
      router.replace(listHref)
    }
    void confirm({
      title: t('gitAgent.teamTokenDeleteConfirmTitle') || 'Revoke this access token?',
      description: t('gitAgent.teamTokenDeleteConfirmDesc') || '',
      confirmLabel: t('gitAgent.teamPatRevokeBtn') || 'Revoke',
      confirmVariant: 'fail',
      onConfirm: performRevoke,
    })
  }

  const handleCopyRaw = async () => {
    if (!createdResult) return
    await navigator.clipboard?.writeText(createdResult.rawToken)
    notify.success(t('gitAgent.teamTokenCopiedRawToast') || 'Copied access token')
  }

  const handleCopyMcpSnippet = async () => {
    if (!createdResult || !targetProfile?.serverOrigin) return
    const snippet = JSON.stringify(
      {
        mcpServers: {
          'yggit-team': {
            type: 'http',
            url: `${targetProfile.serverOrigin}/api/mcp`,
            headers: {
              Authorization: `Bearer ${createdResult.rawToken}`,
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

  if (bindingLoading || loading) {
    return <SettingsSectionSkeleton />
  }

  if (notFound) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamTokenEditTitle') || 'Edit Access Token'} description={t('gitAgent.teamTokenNotFoundDesc') || 'Not found'}>
        <Button variant="default" size="sm" type="button" onClick={() => router.replace(listHref)}>
          <LuArrowLeft className="size-3.5" aria-hidden="true" />
          <span>{t('gitAgent.teamBackToListBtn') || 'Back to List'}</span>
        </Button>
      </SettingsSectionCard>
    )
  }

  const teamScopeBadge = displayName ? (
    <Tooltip content={t('gitAgent.teamTokenWorkspaceTooltip') || 'Current Team workspace'} placement="top">
      <Badge tone={createdResult ? 'ok' : 'neutral'} size="mini" dot={false}>
        {createdResult ? <LuCircleCheck className="mr-1 size-3" aria-hidden="true" /> : null}
        <span>{displayName}</span>
      </Badge>
    </Tooltip>
  ) : null

  if (createdResult) {
    return (
      <SettingsSectionCard
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{t('gitAgent.teamTokenCreatedReadyTitle') || 'Token generated'}</span>
            {teamScopeBadge}
          </span>
        }
        description={t('gitAgent.teamTokenCreatedReadyDesc') || ''}
      >
        <div className="flex flex-col gap-3 text-xs">
          <div className="rounded-lg border border-accent/40 bg-accent/10 p-3">
            <code className="block break-all font-mono text-xs text-ink">{createdResult.rawToken}</code>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3">
            <Button variant="default" size="sm" type="button" onClick={() => router.replace(listHref)}>
              <LuArrowLeft className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.teamBackToListBtn') || 'Back to List'}</span>
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="default" size="sm" type="button" onClick={() => void handleCopyRaw()}>
                <LuCopy className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamTokenCopyRawBtn') || 'Copy Token'}</span>
              </Button>
              <Button variant="accent" size="sm" type="button" onClick={() => void handleCopyMcpSnippet()}>
                <LuCopy className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamPatCopyMcpBtn') || 'Copy Team MCP Config'}</span>
              </Button>
            </div>
          </div>
        </div>
      </SettingsSectionCard>
    )
  }

  const expiryOptions = [
    ...(isNew ? [] : [{ value: 'keep', label: t('gitAgent.teamTokenExpiryKeep') || 'Keep current expiration' }]),
    { value: '7', label: t('gitAgent.teamTokenExpiry7d') || '7 days' },
    { value: '30', label: t('gitAgent.teamTokenExpiry30d') || '30 days' },
    { value: '90', label: t('gitAgent.teamTokenExpiry90d') || '90 days' },
    { value: '365', label: t('gitAgent.teamTokenExpiry365d') || '1 year' },
    { value: 'never', label: t('gitAgent.teamTokenExpiryNever') || 'Never expires' },
    { value: 'custom', label: t('gitAgent.teamTokenExpiryCustom') || 'Custom days' },
  ]

  return (
    <SettingsSectionCard
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{isNew ? t('gitAgent.teamTokenNewTitle') || 'New Access Token' : t('gitAgent.teamTokenEditTitle') || 'Edit Access Token'}</span>
          {teamScopeBadge}
        </span>
      }
      description={isNew ? t('gitAgent.teamTokenNewDesc') || '' : t('gitAgent.teamTokenEditDesc') || ''}
    >
      <Form onSubmit={handleSave}>
        <FormSection divided>
          <FormField
            layout="horizontal"
            controlWidth="wide"
            htmlFor="team-token-name-field"
            label={t('gitAgent.teamTokenFieldName') || 'Token Label'}
            description={t('gitAgent.teamTokenFieldNameDesc') || ''}
          >
            <TextInput
              id="team-token-name-field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('gitAgent.teamPatNamePlaceholder') || 'e.g. Claude Code / Cursor'}
              maxLength={80}
            />
          </FormField>

          <FormField
            layout="horizontal"
            controlWidth="wide"
            htmlFor="team-token-expiry-select"
            label={t('gitAgent.teamTokenFieldExpiry') || 'Expiration'}
            description={t('gitAgent.teamTokenFieldExpiryDesc') || ''}
          >
            <div className="flex flex-col gap-2">
              <Select id="team-token-expiry-select" className="w-full" value={expiryPreset} options={expiryOptions} onChange={(val) => setExpiryPreset(val as ExpiryPreset)} />
              {expiryPreset === 'custom' ? (
                <TextInput
                  type="number"
                  min={1}
                  max={3650}
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                  placeholder={t('gitAgent.teamTokenCustomDaysPlaceholder') || 'Days (1-3650)'}
                />
              ) : null}
            </div>
          </FormField>

          <FormField
            layout="horizontal"
            controlWidth="wide"
            label={t('gitAgent.teamTokenFieldScopes') || 'Capabilities'}
            description={t('gitAgent.teamTokenFieldScopesDesc') || ''}
          >
            <div className="flex flex-col gap-2 pt-0.5">
              <Checkbox
                checked={scopeRead}
                onCheckedChange={(checked) => setScopeRead(Boolean(checked))}
                label={t('gitAgent.teamTokenScopeReadLabel') || 'Read team memory & specs (mcp:read)'}
              />
              <Checkbox
                checked={scopeSpecialist}
                onCheckedChange={(checked) => setScopeSpecialist(Boolean(checked))}
                label={t('gitAgent.teamTokenScopeSpecialistLabel') || 'Write memory & activity (mcp:specialist)'}
              />
            </div>
          </FormField>
        </FormSection>

        <FormActions>
          <Button variant="default" size="sm" type="button" onClick={() => router.replace(listHref)}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamBackToListBtn') || 'Back to List'}</span>
          </Button>
          <div className="flex items-center gap-2">
            {!isNew ? (
              <Button variant="fail" size="sm" type="button" onClick={() => void handleRevoke()}>
                <LuTrash2 className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamPatRevokeBtn') || 'Revoke'}</span>
              </Button>
            ) : null}
            <Button variant="accent" size="md" type="submit" loading={saving} disabled={!name.trim()}>
              <LuSave className="size-3.5" aria-hidden="true" />
              <span>{isNew ? t('gitAgent.teamPatCreateBtn') || 'Generate PAT' : t('common.save') || 'Save'}</span>
            </Button>
          </div>
        </FormActions>
      </Form>
    </SettingsSectionCard>
  )
}
