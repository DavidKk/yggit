'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuKeyRound, LuSave, LuServer, LuUser } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { SettingsSectionSkeleton } from '@/components/git/agent/settings/SettingsSectionSkeleton'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Form, FormActions, FormField, FormSection, PasswordInput } from '@/components/sk'
import { dispatchTeamBindingUpdated, useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { useModeHref } from '@/lib/git/driver'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamSecurityOverview } from '@/lib/team/types'

import { TeamSecurityDevicesCard } from './TeamSecurityDevicesCard'
import { TeamSecurityPasskeysCard } from './TeamSecurityPasskeysCard'
import { TeamSecurityTotpCard } from './TeamSecurityTotpCard'

export function TeamAccountSecuritySection() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const { status, loading } = useTeamClientBinding()

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [overview, setOverview] = useState<TeamSecurityOverview | null>(null)

  const activeProfile = status.profiles?.find((p) => p.id === status.activeProfileId) || null
  const user = status.connected ? status.user || null : null

  const loadOverview = useCallback(async () => {
    if (!status.connected || !status.user) {
      setOverview(null)
      return
    }
    const res = await fetchTeamProxy('/api/team/proxy/team/security/overview').catch(() => null)
    if (res?.status === 401) {
      dispatchTeamBindingUpdated()
      return
    }
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; data?: TeamSecurityOverview } | null
    if (body?.ok && body.data) {
      setOverview(body.data)
    }
  }, [status.connected, status.user])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  if (loading && !status.connected) {
    return <SettingsSectionSkeleton />
  }

  if (!user) {
    return (
      <SettingsSectionCard
        title={t('gitAgent.tabSecurity') || 'Account Security'}
        description={t('gitAgent.teamAccountSecurityDisconnectedDesc') || 'Connect and sign in to a Team Server workspace to manage your personal password and security settings.'}
      >
        <div className="flex justify-start">
          <Button variant="accent" size="md" type="button" onClick={() => router.push(modeHref('/settings/team'))}>
            <LuServer className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamManageServersMenu') || 'Manage Team Servers'}</span>
          </Button>
        </div>
      </SettingsSectionCard>
    )
  }

  const isBuiltinUser = !user.source || user.source === 'builtin'
  const roleLabel =
    user.role === 'admin'
      ? t('gitAgent.authRoleAdmin') || 'Admin'
      : user.role === 'viewer'
        ? t('gitAgent.authRoleViewer') || 'Viewer'
        : t('gitAgent.authRoleDeveloper') || 'Developer'

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    if (newPassword.length < 8) {
      notify.error(t('gitAgent.teamPasswordMinLengthErr') || 'New password must be at least 8 characters')
      return
    }
    if (newPassword !== confirmPassword) {
      notify.error(t('gitAgent.teamPasswordMismatchErr') || 'The new passwords do not match')
      return
    }

    setSaving(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/team/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string | { message?: string } } | null
      if (!res.ok || !body?.ok) {
        const errMsg = typeof body?.error === 'string' ? body.error : body?.error?.message || t('gitAgent.teamPasswordChangeFailed') || 'Failed to update password'
        throw new Error(errMsg)
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      notify.success(t('gitAgent.teamPasswordChangedToast') || 'Password updated')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <SettingsSectionCard
        title={t('gitAgent.teamAccountProfileTitle') || 'Current Account'}
        description={t('gitAgent.teamAccountProfileDesc') || 'Identity currently authenticated on the active Team Server workspace.'}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-paper-2/50 px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent">
              <LuUser className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink">
                <span className="truncate font-semibold">{user.displayName || user.username}</span>
                <span className="font-mono text-[11px] text-ink-soft">@{user.username}</span>
                <Badge tone="neutral" size="mini" dot={false}>
                  {roleLabel}
                </Badge>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-ink-soft">
                <span>{activeProfile?.label || status.governance?.teamName || status.serverOrigin}</span>
                {status.serverOrigin ? <span className="ml-1.5 font-mono opacity-80">({status.serverOrigin})</span> : null}
              </div>
            </div>
          </div>
          {activeProfile?.id ? (
            <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref('/settings/tokens'))}>
              <LuKeyRound className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.teamPatManageBtn') || 'Access Tokens'}</span>
            </Button>
          ) : null}
        </div>
      </SettingsSectionCard>

      <SettingsSectionCard
        title={t('gitAgent.teamPasswordChangeTitle') || 'Sign-in Password'}
        description={t('gitAgent.teamPasswordChangeDesc') || 'Verify your current password before setting a new password for this Team Server account.'}
      >
        {!isBuiltinUser ? (
          <div className="rounded-lg border border-line bg-paper-2/50 px-3.5 py-2.5 text-xs text-ink-soft">
            {t('gitAgent.teamPasswordManagedExternally') || 'This account uses external SSO authentication; password changes are managed by your identity provider.'}
          </div>
        ) : (
          <Form layout="horizontal" onSubmit={(e) => void handleChangePassword(e)}>
            <FormSection divided>
              <FormField
                layout="horizontal"
                required
                htmlFor="account-current-password"
                label={t('gitAgent.teamCurrentPasswordLabel') || 'Current Password'}
                description={t('gitAgent.teamCurrentPasswordDesc') || 'Enter your existing password to authorize the update.'}
              >
                <PasswordInput
                  id="account-current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder={t('gitAgent.teamCurrentPasswordLabel') || 'Current Password'}
                  autoComplete="current-password"
                />
              </FormField>

              <FormField
                layout="horizontal"
                required
                htmlFor="account-new-password"
                label={t('gitAgent.teamNewPasswordLabel') || 'New Password'}
                description={t('gitAgent.teamNewPasswordDesc') || 'Minimum 8 characters.'}
              >
                <PasswordInput
                  id="account-new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t('gitAgent.teamSetupPassPlaceholder') || 'At least 8 characters'}
                  autoComplete="new-password"
                />
              </FormField>

              <FormField
                layout="horizontal"
                required
                htmlFor="account-confirm-password"
                label={t('gitAgent.teamConfirmPasswordLabel') || 'Confirm New Password'}
                description={t('gitAgent.teamConfirmPasswordDesc') || 'Re-enter the new password to confirm.'}
              >
                <PasswordInput
                  id="account-confirm-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t('gitAgent.teamConfirmPasswordLabel') || 'Confirm New Password'}
                  autoComplete="new-password"
                />
              </FormField>
            </FormSection>

            <FormActions>
              <Button
                variant="accent"
                size="md"
                type="submit"
                data-testid="account-change-password-submit"
                loading={saving}
                disabled={!currentPassword || newPassword.length < 8 || confirmPassword.length < 8}
              >
                <LuSave className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamChangePasswordBtn') || 'Update Password'}</span>
              </Button>
            </FormActions>
          </Form>
        )}
      </SettingsSectionCard>

      {overview ? (
        <>
          <TeamSecurityTotpCard totp={overview.totp} isBuiltinUser={isBuiltinUser} onRefresh={loadOverview} />
          <TeamSecurityPasskeysCard passkeys={overview.passkeys} onRefresh={loadOverview} />
          <TeamSecurityDevicesCard devices={overview.devices} onRefresh={loadOverview} />
        </>
      ) : null}
    </div>
  )
}
