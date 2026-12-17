'use client'

import { Menu } from '@base-ui/react/menu'
import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { IoCheckmark } from 'react-icons/io5'
import { LuChevronDown, LuCode, LuEye, LuFolderTree, LuPencil, LuPlus, LuShieldCheck, LuUsers } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, SwitchToggle } from '@/components/sk'
import { dropdownItemClass, dropdownPopupClass, dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import type { AuthRole } from '@/lib/auth/types'
import { useModeHref } from '@/lib/git/driver'
import type { TeamGroupSummary, TeamUserSummary } from '@/lib/team/types'
import { cn } from '@/lib/utils'

interface Props {
  currentUserId?: string
}

const FILTER_ALL = '__all__'
const FILTER_UNGROUPED = '__ungrouped__'

export function AdminTeamUsersPanel({ currentUserId }: Props) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const [users, setUsers] = useState<TeamUserSummary[]>([])
  const [groups, setGroups] = useState<TeamGroupSummary[]>([])
  const [groupFilter, setGroupFilter] = useState<string>(FILTER_ALL)
  const [loading, setLoading] = useState(true)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [usersRes, groupsRes] = await Promise.all([fetch('/api/team/proxy/admin/users'), fetch('/api/team/proxy/admin/groups').catch(() => null)])
      const usersBody = (await usersRes.json().catch(() => null)) as { ok?: boolean; data?: { users?: TeamUserSummary[] } } | null
      if (usersBody?.ok && Array.isArray(usersBody.data?.users)) {
        setUsers(usersBody.data.users)
      }
      if (groupsRes) {
        const groupsBody = (await groupsRes.json().catch(() => null)) as { ok?: boolean; data?: { groups?: TeamGroupSummary[] } } | null
        if (groupsBody?.ok && Array.isArray(groupsBody.data?.groups)) {
          setGroups(groupsBody.data.groups)
        }
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handlePatchUser = async (id: string, patch: { role?: AuthRole; disabled?: boolean; groupIds?: string[] }) => {
    const res = await fetch('/api/team/proxy/admin/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...patch }),
    })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
    if (!res.ok || !body?.ok) {
      notify.error(body?.error || `HTTP ${res.status}`)
      return
    }
    await loadData()
  }

  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])

  const groupFilterOptions = useMemo(
    () => [
      { value: FILTER_ALL, label: t('gitAgent.teamAdminUserFilterAllGroups') || 'All Groups' },
      ...groups.map((g) => ({ value: g.id, label: g.name })),
      { value: FILTER_UNGROUPED, label: t('gitAgent.teamAdminUserFilterUngrouped') || 'Ungrouped' },
    ],
    [groups, t]
  )

  const activeFilterLabel = useMemo(
    () => groupFilterOptions.find((o) => o.value === groupFilter)?.label || t('gitAgent.teamAdminUserFilterAllGroups') || 'All Groups',
    [groupFilter, groupFilterOptions, t]
  )

  const filteredUsers = useMemo(() => {
    if (groupFilter === FILTER_ALL) return users
    if (groupFilter === FILTER_UNGROUPED) {
      return users.filter((u) => !Array.isArray(u.groupIds) || u.groupIds.length === 0)
    }
    return users.filter((u) => Array.isArray(u.groupIds) && u.groupIds.includes(groupFilter))
  }, [groupFilter, users])

  const roleOptions: Array<{ value: AuthRole; label: string; icon: typeof LuShieldCheck }> = [
    { value: 'admin', label: t('gitAgent.authRoleAdmin') || 'Admin', icon: LuShieldCheck },
    { value: 'developer', label: t('gitAgent.authRoleDeveloper') || 'Developer', icon: LuCode },
    { value: 'viewer', label: t('gitAgent.authRoleViewer') || 'Viewer', icon: LuEye },
  ]

  const roleLabel = (role: AuthRole) => {
    if (role === 'admin') return t('gitAgent.authRoleAdmin') || 'Admin'
    if (role === 'developer') return t('gitAgent.authRoleDeveloper') || 'Developer'
    return t('gitAgent.authRoleViewer') || 'Viewer'
  }

  const RoleIcon = ({ role }: { role: AuthRole }) => {
    if (role === 'admin') return <LuShieldCheck className="size-3 shrink-0" aria-hidden="true" />
    if (role === 'developer') return <LuCode className="size-3 shrink-0" aria-hidden="true" />
    return <LuEye className="size-3 shrink-0" aria-hidden="true" />
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamAdminUsersCardTitle')}
      description={t('gitAgent.teamAdminUsersCardDesc')}
      titleAction={
        <div className="flex items-center gap-1.5">
          {groups.length > 0 ? (
            <Menu.Root>
              <Menu.Trigger aria-label={t('gitAgent.teamAdminUserFieldGroups')} className={cn(dropdownTriggerClass, 'border-line/70 bg-panel text-ink')}>
                <LuFolderTree className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                <span>{activeFilterLabel}</span>
                <LuChevronDown className="size-3 shrink-0 text-ink-soft" aria-hidden="true" />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} positionMethod="fixed" className="z-popover">
                  <Menu.Popup className={dropdownPopupClass}>
                    <Menu.RadioGroup value={groupFilter} onValueChange={(next) => setGroupFilter(String(next))}>
                      {groupFilterOptions.map((opt) => (
                        <Menu.RadioItem key={opt.value} value={opt.value} closeOnClick className={dropdownItemClass}>
                          <span>{opt.label}</span>
                          <Menu.RadioItemIndicator keepMounted className="inline-flex shrink-0 data-[unchecked]:invisible">
                            <IoCheckmark size={14} aria-hidden />
                          </Menu.RadioItemIndicator>
                        </Menu.RadioItem>
                      ))}
                    </Menu.RadioGroup>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          ) : null}
          <Button variant="default" size="sm" type="button" data-testid="admin-open-groups-btn" onClick={() => router.push(modeHref('/settings/groups'))}>
            <LuFolderTree className="size-3.5 text-ink-soft" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminNavGroups') || 'Groups'}</span>
          </Button>
          <Button variant="accent" size="sm" type="button" data-testid="admin-add-member-btn" onClick={() => router.push(modeHref('/settings/users/new'))}>
            <LuPlus className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminAddMemberBtn')}</span>
          </Button>
        </div>
      }
    >
      {loading ? (
        <div className="py-5 text-center text-xs text-ink-soft">{t('gitAgent.teamAdminLoadingMembers')}</div>
      ) : users.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center">
          <LuUsers className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
          <div className="text-xs font-semibold text-ink">{t('gitAgent.teamAdminUsersEmptyTitle')}</div>
          <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamAdminUsersEmptyDesc')}</p>
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center text-xs text-ink-soft">{t('gitAgent.teamAdminUsersFilteredEmpty')}</div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
          {filteredUsers.map((u) => {
            const isSelf = u.id === currentUserId
            const initial = (u.displayName || u.username || '?').trim().slice(0, 1).toUpperCase()
            const memberGroups = (u.groupIds || []).map((gid) => groupById.get(gid)).filter((g): g is TeamGroupSummary => Boolean(g))
            const rolePillTone = u.disabled
              ? 'border-warn/30 bg-warn/12 text-warn'
              : u.role === 'admin'
                ? 'border-accent/30 bg-accent/12 text-accent'
                : 'border-line bg-panel text-ink-soft'

            return (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => router.push(modeHref(`/settings/users/${encodeURIComponent(u.id)}`))}
                    className="group inline-flex min-w-0 cursor-pointer items-center gap-2.5 text-left hover:text-accent"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/12 text-[11px] font-semibold text-accent">
                      {initial}
                    </span>
                    <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-ink transition-colors group-hover:text-accent">{u.displayName}</span>
                      <span className="font-mono text-[11px] text-ink-soft">@{u.username}</span>
                      <LuPencil className="size-3 shrink-0 text-ink-soft/40 transition-colors group-hover:text-accent" aria-hidden="true" />
                    </span>
                  </button>

                  <Menu.Root>
                    <Menu.Trigger
                      disabled={isSelf}
                      aria-label={t('gitAgent.teamAdminUserAriaRole', { name: u.username }) || `${u.username} role`}
                      data-testid={`user-role-trigger-${u.username}`}
                      className={cn(
                        'inline-flex h-5 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors select-none',
                        rolePillTone,
                        isSelf
                          ? 'cursor-default opacity-85'
                          : 'cursor-pointer hover:border-accent/50 hover:brightness-95 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent'
                      )}
                    >
                      <RoleIcon role={u.role} />
                      <span>{u.disabled ? t('gitAgent.teamAdminUserStatusDisabled') : roleLabel(u.role)}</span>
                      {!isSelf ? <LuChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" /> : null}
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={8} positionMethod="fixed" className="z-popover">
                        <Menu.Popup className={dropdownPopupClass}>
                          <Menu.RadioGroup
                            value={u.role}
                            onValueChange={(nextRole) => {
                              if (nextRole && nextRole !== u.role) {
                                void handlePatchUser(u.id, { role: nextRole as AuthRole })
                              }
                            }}
                          >
                            {roleOptions.map((opt) => {
                              const OptIcon = opt.icon
                              return (
                                <Menu.RadioItem key={opt.value} value={opt.value} closeOnClick className={dropdownItemClass}>
                                  <span className="inline-flex items-center gap-2">
                                    <OptIcon className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                                    <span>{opt.label}</span>
                                  </span>
                                  <Menu.RadioItemIndicator keepMounted className="inline-flex shrink-0 data-[unchecked]:invisible">
                                    <IoCheckmark size={14} aria-hidden />
                                  </Menu.RadioItemIndicator>
                                </Menu.RadioItem>
                              )
                            })}
                          </Menu.RadioGroup>
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.Root>

                  {groups.length > 0 ? (
                    <Menu.Root>
                      <Menu.Trigger
                        aria-label={t('gitAgent.teamAdminUserAriaGroups', { name: u.username }) || `${u.username} groups`}
                        data-testid={`user-groups-trigger-${u.username}`}
                        className={cn(
                          'inline-flex h-5 cursor-pointer items-center gap-1 rounded-full border border-line bg-panel px-2 text-[11px] font-medium text-ink-soft transition-colors select-none',
                          'hover:border-accent/50 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent'
                        )}
                      >
                        <LuFolderTree className="size-3 shrink-0" aria-hidden="true" />
                        <span>{memberGroups.length > 0 ? memberGroups.map((g) => g.name).join(' · ') : t('gitAgent.teamAdminUserAssignGroupPlaceholder')}</span>
                        <LuChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                      </Menu.Trigger>
                      <Menu.Portal>
                        <Menu.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={8} positionMethod="fixed" className="z-popover">
                          <Menu.Popup className={dropdownPopupClass}>
                            {groups.map((g) => {
                              const checked = Array.isArray(u.groupIds) && u.groupIds.includes(g.id)
                              return (
                                <Menu.CheckboxItem
                                  key={g.id}
                                  checked={checked}
                                  closeOnClick={false}
                                  onCheckedChange={(nextChecked) => {
                                    const currentIds = Array.isArray(u.groupIds) ? u.groupIds : []
                                    const nextIds = nextChecked ? (currentIds.includes(g.id) ? currentIds : [...currentIds, g.id]) : currentIds.filter((id) => id !== g.id)
                                    void handlePatchUser(u.id, { groupIds: nextIds })
                                  }}
                                  className={dropdownItemClass}
                                >
                                  <span>{g.name}</span>
                                  <Menu.CheckboxItemIndicator keepMounted className="inline-flex shrink-0 data-[unchecked]:invisible">
                                    <IoCheckmark size={14} aria-hidden />
                                  </Menu.CheckboxItemIndicator>
                                </Menu.CheckboxItem>
                              )
                            })}
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    </Menu.Root>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <SwitchToggle
                    size="sm"
                    checked={!u.disabled}
                    disabled={isSelf}
                    onCheckedChange={(active) => void handlePatchUser(u.id, { disabled: !active })}
                    aria-label={t('gitAgent.teamAdminUserAriaStatus', { name: u.username }) || `${u.username} status`}
                  />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </SettingsSectionCard>
  )
}
