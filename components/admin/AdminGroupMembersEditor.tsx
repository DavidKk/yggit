'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuArrowLeft, LuSave, LuUsers, LuX } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Form, FormActions, Select, type SelectOption } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import type { TeamGroupSummary, TeamUserSummary } from '@/lib/team/types'

interface Props {
  groupId: string
}

export function AdminGroupMembersEditor({ groupId }: Props) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()

  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)

  const [group, setGroup] = useState<TeamGroupSummary | null>(null)
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [allUsers, setAllUsers] = useState<TeamUserSummary[]>([])

  const loadData = useCallback(async () => {
    setNotFound(false)
    setLoading(true)
    try {
      const [usersRes, groupsRes] = await Promise.all([fetch('/api/team/proxy/admin/users'), fetch('/api/team/proxy/admin/groups')])
      const usersBody = (await usersRes.json().catch(() => null)) as { ok?: boolean; data?: { users?: TeamUserSummary[] } } | null
      if (usersBody?.ok && Array.isArray(usersBody.data?.users)) {
        setAllUsers(usersBody.data.users)
      }
      const groupsBody = (await groupsRes.json().catch(() => null)) as { ok?: boolean; data?: { groups?: TeamGroupSummary[] } } | null
      const found = (groupsBody?.data?.groups || []).find((g) => g.id === groupId)
      if (!found) {
        setNotFound(true)
        return
      }
      setGroup(found)
      setMemberIds(Array.isArray(found.memberIds) ? found.memberIds : [])
    } finally {
      setLoading(false)
    }
  }, [groupId])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const userById = useMemo(() => new Map(allUsers.map((u) => [u.id, u])), [allUsers])

  const unselectedUserOptions: SelectOption[] = useMemo(
    () =>
      allUsers
        .filter((u) => !memberIds.includes(u.id))
        .map((u) => ({
          value: u.id,
          label: `${u.displayName} (@${u.username})`,
        })),
    [allUsers, memberIds]
  )

  const selectedUsers = useMemo(() => memberIds.map((uid) => userById.get(uid)).filter((u): u is TeamUserSummary => Boolean(u)), [memberIds, userById])

  const handleBack = () => {
    router.replace(modeHref('/settings/groups'))
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !group) return
    setSaving(true)
    try {
      const res = await fetch('/api/team/proxy/admin/groups', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: groupId,
          memberIds,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      notify.success(t('gitAgent.teamAdminSavedGroupToast'))
      handleBack()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="rounded-lg border border-line bg-panel p-5 text-xs text-ink-soft">{t('common.loading') || '…'}</div>
  }

  if (notFound || !group) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamAdminNavGroups')} description={t('gitAgent.teamAdminGroupNotFoundDesc')}>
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
      title={t('gitAgent.teamAdminGroupMembersTitle', { name: group.name })}
      description={group.description || t('gitAgent.teamAdminGroupMembersDesc')}
      titleAction={
        allUsers.length > 0 ? (
          <Select
            size="mini"
            className="w-52"
            value=""
            options={unselectedUserOptions}
            disabled={unselectedUserOptions.length === 0}
            placeholder={unselectedUserOptions.length === 0 ? t('gitAgent.teamAdminGroupAllMembersAdded') : t('gitAgent.teamAdminGroupAddMemberPlaceholder')}
            onChange={(uid) => {
              if (uid && !memberIds.includes(uid)) setMemberIds((prev) => [...prev, uid])
            }}
            aria-label={t('gitAgent.teamAdminGroupFieldMembers')}
          />
        ) : null
      }
    >
      <Form layout="horizontal" onSubmit={(e) => void handleSave(e)}>
        {allUsers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center text-xs text-ink-soft">{t('gitAgent.teamAdminGroupNoUsersHint')}</div>
        ) : selectedUsers.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center">
            <LuUsers className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
            <div className="text-xs font-semibold text-ink">{t('gitAgent.teamAdminGroupMembersEmptyTitle')}</div>
            <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamAdminGroupMembersEmptyDesc')}</p>
          </div>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
            {selectedUsers.map((u) => {
              const initial = (u.displayName || u.username || '?').trim().slice(0, 1).toUpperCase()
              return (
                <li key={u.id} className="flex items-center justify-between gap-2.5 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/12 text-[11px] font-semibold text-accent">
                      {initial}
                    </span>
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-ink">{u.displayName}</span>
                      <span className="font-mono text-[11px] text-ink-soft">@{u.username}</span>
                      <Badge tone={u.role === 'admin' ? 'accent' : 'neutral'} size="mini" dot={false}>
                        {u.role === 'admin' ? t('gitAgent.authRoleAdmin') : u.role === 'developer' ? t('gitAgent.authRoleDeveloper') : t('gitAgent.authRoleViewer')}
                      </Badge>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMemberIds((prev) => prev.filter((id) => id !== u.id))}
                    className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-fail"
                    aria-label={`${t('common.remove')} ${u.username}`}
                  >
                    <LuX className="size-3.5" aria-hidden="true" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        <FormActions className="mt-3">
          <Button type="button" disabled={saving} onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
          <Button variant="accent" type="submit" loading={saving}>
            <LuSave className="size-3.5" aria-hidden="true" />
            <span>{t('common.save')}</span>
          </Button>
        </FormActions>
      </Form>
    </SettingsSectionCard>
  )
}
