'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuArrowLeft, LuFolderTree, LuSave, LuTrash2, LuX } from 'react-icons/lu'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Form, FormActions, FormField, FormSection, PasswordInput, Select, type SelectOption, SwitchToggle, TextInput } from '@/components/sk'
import type { AuthRole, AuthUser } from '@/lib/auth/types'
import { useModeHref } from '@/lib/git/driver'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamGroupSummary, TeamUserSummary } from '@/lib/team/types'

interface Props {
  userId: string
  isTeamMode: boolean
  currentUserId?: string
  basePath?: string
}

function extractErr(body: { error?: { message?: string } | string } | null | undefined, fallback: string): string {
  if (!body?.error) return fallback
  return typeof body.error === 'string' ? body.error : body.error.message || fallback
}

export function AdminTeamUserEditor({ userId, isTeamMode, currentUserId, basePath }: Props) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const { refreshSession } = useAuthSession()
  const isNew = userId === 'new'

  const [loading, setLoading] = useState(!isNew)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)

  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<AuthRole>('developer')
  const [active, setActive] = useState(true)
  const [groupIds, setGroupIds] = useState<string[]>([])
  const [availableGroups, setAvailableGroups] = useState<TeamGroupSummary[]>([])

  const endpoint = isTeamMode ? '/api/team/proxy/admin/users' : '/api/auth/users'
  const isSelf = !isNew && Boolean(currentUserId && userId === currentUserId)

  const roleOptions: SelectOption[] = [
    { value: 'viewer', label: t('gitAgent.authRoleViewer') || 'Viewer' },
    { value: 'developer', label: t('gitAgent.authRoleDeveloper') || 'Developer' },
    { value: 'admin', label: t('gitAgent.authRoleAdmin') || 'Admin' },
  ]

  const loadExisting = useCallback(async () => {
    setNotFound(false)
    setLoading(!isNew)
    try {
      if (isTeamMode) {
        const groupsRes = await fetchTeamProxy('/api/team/proxy/admin/groups').catch(() => null)
        const groupsBody = (await groupsRes?.json().catch(() => null)) as { ok?: boolean; data?: { groups?: TeamGroupSummary[] } } | null
        if (groupsBody?.ok && Array.isArray(groupsBody.data?.groups)) {
          setAvailableGroups(groupsBody.data.groups)
        }
      }
      if (isNew) return

      const res = isTeamMode ? await fetchTeamProxy(endpoint) : await fetch(endpoint)
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        users?: AuthUser[]
        data?: { users?: TeamUserSummary[] }
      } | null
      const list: Array<AuthUser | TeamUserSummary> = body?.data?.users || body?.users || []
      const found = list.find((u) => u.id === userId)
      if (!found) {
        setNotFound(true)
        return
      }
      setUsername(found.username)
      setDisplayName(found.displayName || '')
      setRole(found.role)
      setActive(!found.disabled)
      setPassword('')
      if ('groupIds' in found && Array.isArray(found.groupIds)) {
        setGroupIds(found.groupIds)
      }
    } finally {
      setLoading(false)
    }
  }, [endpoint, isNew, isTeamMode, userId])

  useEffect(() => {
    void loadExisting()
  }, [loadExisting])

  const groupById = useMemo(() => new Map(availableGroups.map((g) => [g.id, g])), [availableGroups])

  const unselectedGroupOptions: SelectOption[] = useMemo(
    () => availableGroups.filter((g) => !groupIds.includes(g.id)).map((g) => ({ value: g.id, label: g.name })),
    [availableGroups, groupIds]
  )

  const selectedGroups = useMemo(() => groupIds.map((gid) => groupById.get(gid)).filter((g): g is TeamGroupSummary => Boolean(g)), [groupById, groupIds])

  const handleBack = () => {
    router.replace(basePath || (isTeamMode ? '/admin/users' : modeHref('/settings/users')))
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    if (isNew && (!username.trim() || !password)) return

    setSaving(true)
    try {
      const doFetch = isTeamMode ? fetchTeamProxy : fetch
      const res = await doFetch(endpoint, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isNew
            ? {
                username: username.trim(),
                displayName: displayName.trim() || username.trim(),
                password,
                role,
                ...(isTeamMode ? { groupIds } : {}),
              }
            : {
                id: userId,
                displayName: displayName.trim() || username.trim(),
                role,
                disabled: !active,
                ...(password.trim() ? { password } : {}),
                ...(isTeamMode ? { groupIds } : {}),
              }
        ),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } | string } | null
      if (!res.ok || !body?.ok) {
        throw new Error(extractErr(body, `HTTP ${res.status}`))
      }
      if (!isTeamMode) {
        await refreshSession()
      }
      notify.success(t('gitAgent.teamAdminSavedUserToast'))
      handleBack()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = () => {
    if (isNew || isSelf) return
    const performDelete = async () => {
      const doFetch = isTeamMode ? fetchTeamProxy : fetch
      const res = await doFetch(`${endpoint}?id=${encodeURIComponent(userId)}`, { method: 'DELETE' })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } | string } | null
      if (!res.ok || !body?.ok) {
        notify.error(extractErr(body, `HTTP ${res.status}`))
        return
      }
      if (!isTeamMode) {
        await refreshSession()
      }
      handleBack()
    }

    if (!confirm) {
      void performDelete()
      return
    }
    void confirm({
      title: t('gitAgent.teamAdminUserDeleteConfirmTitle', { name: displayName || username }),
      description: t('gitAgent.teamAdminUserDeleteConfirmDesc'),
      confirmLabel: t('common.remove'),
      confirmVariant: 'fail',
      onConfirm: performDelete,
    })
  }

  if (loading) {
    return <div className="rounded-lg border border-line bg-panel p-5 text-xs text-ink-soft">{t('common.loading') || '…'}</div>
  }

  if (notFound) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamAdminNavUsers')} description={t('gitAgent.teamAdminUserNotFoundDesc')}>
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
      title={isNew ? t('gitAgent.teamAdminUserNewTitle') : t('gitAgent.teamAdminUserEditTitle', { name: displayName || username })}
      description={isNew ? t('gitAgent.teamAdminUserNewDesc') : t('gitAgent.teamAdminUserEditDesc')}
    >
      <Form layout="horizontal" onSubmit={(e) => void handleSave(e)}>
        <FormSection divided>
          <FormField layout="horizontal" required={isNew} label={t('gitAgent.authUsernameLabel')} description={t('gitAgent.teamAdminUserFieldUsernameDesc')}>
            <TextInput value={username} disabled={!isNew} onChange={(e) => setUsername(e.target.value)} placeholder={t('gitAgent.authUsernameLabel')} className="font-mono" />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.authDisplayNameLabel')} description={t('gitAgent.teamAdminUserFieldDisplayNameDesc')}>
            <TextInput value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={t('gitAgent.authDisplayNameLabel')} />
          </FormField>

          <FormField
            layout="horizontal"
            required={isNew}
            label={t('gitAgent.authPasswordLabel')}
            description={isNew ? t('gitAgent.teamAdminUserFieldPasswordDesc') : t('gitAgent.teamAdminUserPasswordResetHint')}
          >
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isNew ? t('gitAgent.authPasswordLabel') : t('gitAgent.teamAdminUserPasswordResetHint')}
              autoComplete="new-password"
            />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.authSignetDefaultRoleLabel')} description={t('gitAgent.teamAdminUserFieldRoleDesc')}>
            <Select value={role} options={roleOptions} disabled={isSelf} onChange={(v) => setRole(v as AuthRole)} />
          </FormField>

          {isTeamMode ? (
            <FormField
              layout="horizontal"
              align={selectedGroups.length > 0 ? 'start' : 'center'}
              label={t('gitAgent.teamAdminUserFieldGroups')}
              description={t('gitAgent.teamAdminUserFieldGroupsDesc')}
            >
              {availableGroups.length === 0 ? (
                <div className="rounded-md border border-dashed border-line bg-paper-2 px-3 py-2 text-xs text-ink-soft">{t('gitAgent.teamAdminUserFieldGroupsEmptyHint')}</div>
              ) : (
                <div className="flex flex-col gap-2">
                  <Select
                    value=""
                    options={unselectedGroupOptions}
                    disabled={unselectedGroupOptions.length === 0}
                    placeholder={t('gitAgent.teamAdminUserAddGroupPlaceholder')}
                    onChange={(gid) => {
                      if (gid && !groupIds.includes(gid)) {
                        setGroupIds((prev) => [...prev, gid])
                      }
                    }}
                  />
                  {selectedGroups.length > 0 ? (
                    <ul className="divide-y divide-line overflow-hidden rounded-md border border-line bg-panel-2/30">
                      {selectedGroups.map((g) => (
                        <li key={g.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-ink">
                            <LuFolderTree className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                            <span className="truncate font-medium">{g.name}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setGroupIds((prev) => prev.filter((id) => id !== g.id))}
                            className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-fail"
                            aria-label={`${t('common.remove')} ${g.name}`}
                          >
                            <LuX className="size-3.5" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
            </FormField>
          ) : null}

          {!isNew ? (
            <FormField layout="horizontal" controlAlign="end" label={t('gitAgent.teamAdminEnableBtn')} description={t('gitAgent.teamAdminUserFieldActiveDesc')}>
              <SwitchToggle size="sm" checked={active} disabled={isSelf} onCheckedChange={setActive} />
            </FormField>
          ) : null}
        </FormSection>

        <FormActions>
          <Button type="button" disabled={saving} onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
          <div className="flex items-center gap-2">
            {!isNew && !isSelf ? (
              <Button variant="outline-fail" type="button" disabled={saving} onClick={handleDelete}>
                <LuTrash2 className="size-3.5" aria-hidden="true" />
                <span>{t('common.remove')}</span>
              </Button>
            ) : null}
            <Button variant="accent" type="submit" loading={saving} disabled={isNew && (!username.trim() || !password)}>
              <LuSave className="size-3.5" aria-hidden="true" />
              <span>{t('common.save')}</span>
            </Button>
          </div>
        </FormActions>
      </Form>
    </SettingsSectionCard>
  )
}
