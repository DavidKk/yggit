'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuKeyRound, LuLock, LuPlus, LuSave, LuShieldAlert, LuShieldCheck, LuTrash2, LuUserCheck, LuUsers } from 'react-icons/lu'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, PasswordInput, SwitchToggle, TextInput } from '@/components/sk'
import type { AuthMode, AuthRole, AuthRuntimeConfig, AuthUser } from '@/lib/auth/types'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { cn } from '@/lib/utils'

import { SettingsSectionCard } from './SettingsSectionCard'

interface AuthOverviewPayload {
  ok?: boolean
  config?: AuthRuntimeConfig
  users?: AuthUser[]
  needsSetup?: boolean
  envAdminConfigured?: boolean
  passwordLoginAvailable?: boolean
  error?: { message?: string } | string
}

function readErr(data: { error?: { message?: string } | string } | null | undefined, fallback: string): string {
  if (!data?.error) return fallback
  return typeof data.error === 'string' ? data.error : data.error.message || fallback
}

export function UsersSettingsSection() {
  const t = useT()
  const notify = useNotification()
  const pathname = usePathname()
  const isLocalRoute = driverModeFromPathname(pathname) === 'local' || stripLocalPrefix(pathname || '').startsWith('/admin')
  const { refreshSession } = useAuthSession()

  const [loading, setLoading] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)
  const [config, setConfig] = useState<AuthRuntimeConfig | null>(null)
  const [users, setUsers] = useState<AuthUser[]>([])
  const [needsSetup, setNeedsSetup] = useState(false)
  const [envAdminConfigured, setEnvAdminConfigured] = useState(false)

  const [draftMode, setDraftMode] = useState<AuthMode>('builtin')
  const [draftSignetEnabled, setDraftSignetEnabled] = useState(false)
  const [draftSignetOrigin, setDraftSignetOrigin] = useState('https://vercel-2fa.vercel.app')
  const [draftSignetAudience, setDraftSignetAudience] = useState('yggit')
  const [draftSignetDefaultRole, setDraftSignetDefaultRole] = useState<AuthRole>('developer')
  const [draftUserHeader, setDraftUserHeader] = useState('x-auth-user')
  const [draftNameHeader, setDraftNameHeader] = useState('x-auth-name')
  const [draftRolesHeader, setDraftRolesHeader] = useState('x-auth-roles')
  const [draftSecretHeader, setDraftSecretHeader] = useState('x-yggit-proxy-secret')
  const [draftWebhookUrl, setDraftWebhookUrl] = useState('')

  const [newUsername, setNewUsername] = useState('')
  const [newDisplayName, setNewDisplayName] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newRole, setNewRole] = useState<AuthRole>('developer')
  const [creatingUser, setCreatingUser] = useState(false)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/auth/users', { cache: 'no-store' })
      const data = (await res.json()) as AuthOverviewPayload
      if (res.ok && data.ok && data.config) {
        setConfig(data.config)
        setUsers(data.users ?? [])
        setNeedsSetup(Boolean(data.needsSetup))
        setEnvAdminConfigured(Boolean(data.envAdminConfigured))
        setDraftMode(data.config.authMode)
        setDraftSignetEnabled(data.config.signetEnabled)
        setDraftSignetOrigin(data.config.signetOrigin)
        setDraftSignetAudience(data.config.signetAudience)
        setDraftSignetDefaultRole(data.config.signetDefaultRole)
        setDraftUserHeader(data.config.externalHeaders.userHeader)
        setDraftNameHeader(data.config.externalHeaders.displayNameHeader)
        setDraftRolesHeader(data.config.externalHeaders.rolesHeader)
        setDraftSecretHeader(data.config.externalHeaders.secretHeader)
        setDraftWebhookUrl(data.config.externalWebhookUrl)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const handleToggleAuthGate = async (checked: boolean) => {
    if (!config || config.envLocked || savingConfig) return
    if (checked && config.authMode === 'builtin' && needsSetup && !config.signetEnabled && !envAdminConfigured) {
      notify.info(t('gitAgent.authSetupDesc') || 'Create the first administrator account first.')
      return
    }
    setSavingConfig(true)
    try {
      const res = await fetch('/api/auth/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ authEnabled: checked }),
      })
      const data = (await res.json()) as { ok?: boolean; config?: AuthRuntimeConfig; error?: { message?: string } | string }
      if (!res.ok || !data.ok || !data.config) {
        notify.error(readErr(data, 'Failed to update login gate'))
        return
      }
      setConfig(data.config)
      await refreshSession()
      notify.success(t('common.save') || 'Saved')
    } finally {
      setSavingConfig(false)
    }
  }

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!config || savingConfig) return
    setSavingConfig(true)
    try {
      const res = await fetch('/api/auth/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          authMode: draftMode,
          signetEnabled: draftSignetEnabled,
          signetOrigin: draftSignetOrigin,
          signetAudience: draftSignetAudience,
          signetDefaultRole: draftSignetDefaultRole,
          externalHeaders: {
            userHeader: draftUserHeader,
            displayNameHeader: draftNameHeader,
            rolesHeader: draftRolesHeader,
            secretHeader: draftSecretHeader,
          },
          externalWebhookUrl: draftWebhookUrl,
        }),
      })
      const data = (await res.json()) as { ok?: boolean; config?: AuthRuntimeConfig; error?: { message?: string } | string }
      if (!res.ok || !data.ok || !data.config) {
        notify.error(readErr(data, 'Failed to save provider settings'))
        return
      }
      setConfig(data.config)
      await refreshSession()
      notify.success(t('common.save') || 'Saved')
    } finally {
      setSavingConfig(false)
    }
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newUsername.trim() || !newPassword || creatingUser) return
    setCreatingUser(true)
    try {
      const res = await fetch('/api/auth/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: newUsername.trim(),
          displayName: newDisplayName.trim() || newUsername.trim(),
          password: newPassword,
          role: newRole,
        }),
      })
      const data = (await res.json()) as { ok?: boolean; error?: { message?: string } | string }
      if (!res.ok || !data.ok) {
        notify.error(readErr(data, 'Failed to create user'))
        return
      }
      setNewUsername('')
      setNewDisplayName('')
      setNewPassword('')
      await loadOverview()
      await refreshSession()
      notify.success(t('gitAgent.authAddUserBtn') || 'User created')
    } finally {
      setCreatingUser(false)
    }
  }

  const handleUpdateUser = async (id: string, patch: { role?: AuthRole; disabled?: boolean }) => {
    const res = await fetch('/api/auth/users', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, ...patch }),
    })
    const data = (await res.json()) as { ok?: boolean; error?: { message?: string } | string }
    if (!res.ok || !data.ok) {
      notify.error(readErr(data, 'Failed to update user'))
      return
    }
    await loadOverview()
    await refreshSession()
  }

  const handleDeleteUser = async (id: string) => {
    const res = await fetch(`/api/auth/users?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    const data = (await res.json()) as { ok?: boolean; error?: { message?: string } | string }
    if (!res.ok || !data.ok) {
      notify.error(readErr(data, 'Failed to delete user'))
      return
    }
    await loadOverview()
  }

  if (loading && !config) {
    return <div className="rounded-lg border border-line bg-panel p-4 text-xs text-ink-soft">Loading access settings…</div>
  }

  return (
    <div className="flex max-w-4xl flex-col gap-3">
      <SettingsSectionCard
        title={
          <span className="inline-flex items-center gap-1.5">
            <LuLock className="size-3.5 text-accent" aria-hidden="true" />
            <span>{t('gitAgent.authGateTitle') || 'Login Protection & Session Gate'}</span>
          </span>
        }
        description={t('gitAgent.authGateDesc')}
        titleAction={
          <SwitchToggle
            checked={Boolean(config?.authEnabled)}
            disabled={
              !config?.storageAvailable ||
              config?.envLocked ||
              savingConfig ||
              (Boolean(needsSetup) && !config?.authEnabled && config?.authMode === 'builtin' && !config?.signetEnabled && !envAdminConfigured)
            }
            onCheckedChange={handleToggleAuthGate}
            size="sm"
            aria-label={t('gitAgent.authGateToggleLabel') || 'Require login'}
          />
        }
      >
        {!config?.storageAvailable ? (
          <div className="flex flex-col gap-2.5 text-xs">
            <div className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 p-3 text-ink">
              <LuShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
              <span>{t('gitAgent.authGateCloudHint')}</span>
            </div>
            <div className="flex items-center justify-between rounded-md border border-line bg-panel-2 px-3 py-2.5">
              <span className="font-medium text-ink">{t('gitAgent.authEdgeAdminLabel') || 'Edge Environment Admin'}</span>
              <span className={cn('rounded px-2 py-0.5 text-[11px] font-medium', envAdminConfigured ? 'bg-ok/15 text-ok' : 'bg-mist text-ink-soft')}>
                {envAdminConfigured ? t('gitAgent.authStatusConfigured') || 'Configured' : t('gitAgent.authStatusNotConfigured') || 'Unset'}
              </span>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 text-xs">
            <div className="flex items-center justify-between rounded-md border border-line bg-panel-2 px-3 py-2.5">
              <div className="flex items-center gap-2">
                {config.authEnabled ? (
                  <LuShieldCheck className="size-4 shrink-0 text-ok" aria-hidden="true" />
                ) : (
                  <LuShieldAlert className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
                )}
                <span className="font-medium text-ink">{t('gitAgent.authGateToggleLabel')}</span>
              </div>
              <span className={cn('rounded px-2 py-0.5 text-[11px] font-medium', config.authEnabled ? 'bg-ok/15 text-ok' : 'bg-mist text-ink-soft')}>
                {config.authEnabled ? t('gitAgent.authStatusActive') || 'Enabled' : t('gitAgent.authStatusDisabled') || 'Off'}
              </span>
            </div>

            {config.envLocked ? <p className="text-xs text-ink-soft">{t('gitAgent.authGateEnvLockedHint')}</p> : null}

            {isLocalRoute && needsSetup ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent/10 px-3 py-2.5">
                <span className="text-xs text-ink">{t('gitAgent.authSetupDesc')}</span>
                <Link
                  href={`/setup?next=${encodeURIComponent(pathname || '/admin')}`}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-ink hover:opacity-95"
                >
                  <LuKeyRound className="size-3.5" aria-hidden="true" />
                  <span>{t('gitAgent.authSetupTitle') || 'Initialize Administrator'}</span>
                </Link>
              </div>
            ) : !isLocalRoute ? (
              <div className="flex items-center justify-between rounded-md border border-line bg-panel-2 px-3 py-2.5">
                <span className="font-medium text-ink">{t('gitAgent.authEdgeAdminLabel') || 'Edge Environment Admin'}</span>
                <span className={cn('rounded px-2 py-0.5 text-[11px] font-medium', envAdminConfigured ? 'bg-ok/15 text-ok' : 'bg-mist text-ink-soft')}>
                  {envAdminConfigured ? t('gitAgent.authStatusConfigured') || 'Configured' : t('gitAgent.authStatusNotConfigured') || 'Unset'}
                </span>
              </div>
            ) : null}
          </div>
        )}
      </SettingsSectionCard>

      {config?.storageAvailable ? (
        <SettingsSectionCard
          title={
            <span className="inline-flex items-center gap-1.5">
              <LuUserCheck className="size-3.5 text-accent" aria-hidden="true" />
              <span>{t('gitAgent.authProviderTitle') || 'Authentication Provider'}</span>
            </span>
          }
          description={t('gitAgent.authProviderDesc')}
        >
          <form onSubmit={handleSaveProvider} className="flex flex-col gap-3">
            <div className="grid gap-2 sm:grid-cols-3">
              {(['builtin', 'external-headers', 'external-webhook'] as const).map((modeOption) => {
                const active = draftMode === modeOption
                const label =
                  modeOption === 'builtin'
                    ? t('gitAgent.authModeBuiltin')
                    : modeOption === 'external-headers'
                      ? t('gitAgent.authModeExternalHeaders')
                      : t('gitAgent.authModeExternalWebhook')
                return (
                  <button
                    key={modeOption}
                    type="button"
                    onClick={() => setDraftMode(modeOption)}
                    className={cn(
                      'cursor-pointer rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors',
                      active ? 'border-accent bg-accent/10 text-accent' : 'border-line bg-panel-2 text-ink hover:bg-mist/60'
                    )}
                  >
                    {label}
                  </button>
                )
              })}
            </div>

            {draftMode === 'external-headers' ? (
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink">{t('gitAgent.authHeaderUserLabel')}</label>
                  <TextInput value={draftUserHeader} onChange={(e) => setDraftUserHeader(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink">{t('gitAgent.authHeaderNameLabel')}</label>
                  <TextInput value={draftNameHeader} onChange={(e) => setDraftNameHeader(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink">{t('gitAgent.authHeaderRolesLabel')}</label>
                  <TextInput value={draftRolesHeader} onChange={(e) => setDraftRolesHeader(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink">{t('gitAgent.authHeaderSecretLabel')}</label>
                  <TextInput value={draftSecretHeader} onChange={(e) => setDraftSecretHeader(e.target.value)} />
                </div>
              </div>
            ) : null}

            {draftMode === 'external-webhook' ? (
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-ink">{t('gitAgent.authWebhookUrlLabel')}</label>
                <TextInput placeholder="https://sso.company.internal/api/yggit/verify" value={draftWebhookUrl} onChange={(e) => setDraftWebhookUrl(e.target.value)} />
              </div>
            ) : null}

            <div className="flex flex-col gap-2.5 rounded-md border border-line bg-panel-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-ink">{t('gitAgent.authSignetSectionTitle')}</div>
                  <p className="mt-0.5 text-[11px] text-ink-soft">{t('gitAgent.authSignetSectionDesc')}</p>
                </div>
                <SwitchToggle
                  size="sm"
                  checked={draftSignetEnabled}
                  onCheckedChange={setDraftSignetEnabled}
                  aria-label={t('gitAgent.authSignetToggleLabel') || 'Enable Signet login'}
                />
              </div>
              {draftSignetEnabled ? (
                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label className="text-xs font-medium text-ink">{t('gitAgent.authSignetOriginLabel')}</label>
                    <TextInput value={draftSignetOrigin} onChange={(e) => setDraftSignetOrigin(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-ink">{t('gitAgent.authSignetAudienceLabel')}</label>
                    <TextInput value={draftSignetAudience} onChange={(e) => setDraftSignetAudience(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-ink">{t('gitAgent.authSignetDefaultRoleLabel')}</label>
                    <select
                      value={draftSignetDefaultRole}
                      onChange={(e) => setDraftSignetDefaultRole(e.target.value as AuthRole)}
                      className="h-8 rounded-md border border-line bg-inset px-2 text-xs text-ink"
                    >
                      <option value="viewer">{t('gitAgent.authRoleViewer') || 'Viewer'}</option>
                      <option value="developer">{t('gitAgent.authRoleDeveloper') || 'Developer'}</option>
                      <option value="admin">{t('gitAgent.authRoleAdmin') || 'Admin'}</option>
                    </select>
                  </div>
                  <div className="flex flex-col justify-center gap-0.5 sm:col-span-2">
                    <span className="text-[11px] text-ink-soft">{t('gitAgent.authSignetCallbackHint')}</span>
                    <code className="rounded bg-inset px-2 py-1 font-mono text-[11px] text-ink">/api/auth/signet/callback</code>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex justify-end">
              <Button variant="default" size="sm" type="submit" loading={savingConfig}>
                <LuSave className="size-3.5" aria-hidden="true" />
                <span>{t('common.save') || 'Save'}</span>
              </Button>
            </div>
          </form>
        </SettingsSectionCard>
      ) : null}

      {config?.storageAvailable ? (
        <SettingsSectionCard
          title={
            <span className="inline-flex items-center gap-1.5">
              <LuUsers className="size-3.5 text-accent" aria-hidden="true" />
              <span>{t('gitAgent.authUsersListTitle') || 'Built-in Users & Permissions'}</span>
            </span>
          }
          description={t('gitAgent.authUsersListDesc')}
        >
          <form onSubmit={handleCreateUser} className="grid gap-2 rounded-md border border-line bg-panel-2 p-2.5 sm:grid-cols-[1fr_1fr_1fr_140px_auto]">
            <TextInput placeholder={t('gitAgent.authUsernameLabel') || 'Username'} value={newUsername} onChange={(e) => setNewUsername(e.target.value)} />
            <TextInput placeholder={t('gitAgent.authDisplayNameLabel') || 'Display Name'} value={newDisplayName} onChange={(e) => setNewDisplayName(e.target.value)} />
            <PasswordInput
              placeholder={t('gitAgent.authPasswordLabel') || 'Password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as AuthRole)}
              className="h-8 rounded-md border border-line bg-inset px-2 text-xs text-ink"
              aria-label="Role"
            >
              <option value="viewer">{t('gitAgent.authRoleViewer') || 'Viewer'}</option>
              <option value="developer">{t('gitAgent.authRoleDeveloper') || 'Developer'}</option>
              <option value="admin">{t('gitAgent.authRoleAdmin') || 'Admin'}</option>
            </select>
            <Button variant="accent" size="sm" type="submit" loading={creatingUser}>
              <LuPlus className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.authAddUserBtn') || 'Create User'}</span>
            </Button>
          </form>

          {users.length > 0 ? (
            <div className="divide-y divide-line rounded-md border border-line bg-panel-2">
              {users.map((u) => (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <span>{u.displayName}</span>
                      <span className="font-mono text-[11px] text-ink-soft">@{u.username}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {u.permissions.map((perm) => (
                        <span key={perm} className="rounded bg-mist px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                          {perm}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={u.role}
                      onChange={(e) => void handleUpdateUser(u.id, { role: e.target.value as AuthRole })}
                      className="h-7 rounded border border-line bg-inset px-2 text-xs text-ink"
                      aria-label={`Role for ${u.username}`}
                    >
                      <option value="viewer">{t('gitAgent.authRoleViewer') || 'Viewer'}</option>
                      <option value="developer">{t('gitAgent.authRoleDeveloper') || 'Developer'}</option>
                      <option value="admin">{t('gitAgent.authRoleAdmin') || 'Admin'}</option>
                    </select>
                    <SwitchToggle
                      size="sm"
                      checked={!u.disabled}
                      onCheckedChange={(active) => void handleUpdateUser(u.id, { disabled: !active })}
                      aria-label={`Status for ${u.username}`}
                    />
                    <Button variant="plain" size="xs" type="button" onClick={() => void handleDeleteUser(u.id)} aria-label={`Delete ${u.username}`}>
                      <LuTrash2 className="size-3.5 text-fail" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </SettingsSectionCard>
      ) : null}
    </div>
  )
}
