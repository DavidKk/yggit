'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuFolderTree, LuPencil, LuPlus, LuTrash2, LuUsers } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import type { TeamGroupSummary } from '@/lib/team/types'

export function AdminGroupsPanel() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const [groups, setGroups] = useState<TeamGroupSummary[]>([])
  const [loading, setLoading] = useState(true)

  const loadGroups = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/team/proxy/admin/groups')
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { groups?: TeamGroupSummary[] } } | null
      if (body?.ok && Array.isArray(body.data?.groups)) {
        setGroups(body.data.groups)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadGroups()
  }, [loadGroups])

  const handleDeleteGroup = (group: TeamGroupSummary) => {
    const performDelete = async () => {
      const res = await fetch(`/api/team/proxy/admin/groups?id=${encodeURIComponent(group.id)}`, { method: 'DELETE' })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) {
        notify.error(body?.error || `HTTP ${res.status}`)
        return
      }
      await loadGroups()
    }

    if (!confirm) {
      void performDelete()
      return
    }
    void confirm({
      title: t('gitAgent.teamAdminGroupDeleteConfirmTitle', { name: group.name }),
      description: t('gitAgent.teamAdminGroupDeleteConfirmDesc'),
      confirmLabel: t('common.remove'),
      confirmVariant: 'fail',
      onConfirm: performDelete,
    })
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamAdminGroupsCardTitle')}
      description={t('gitAgent.teamAdminGroupsCardDesc')}
      titleAction={
        <Button variant="accent" size="sm" type="button" data-testid="admin-add-group-btn" onClick={() => router.push(modeHref('/settings/groups/new'))}>
          <LuPlus className="size-3.5" aria-hidden="true" />
          <span>{t('gitAgent.teamAdminAddGroupBtn')}</span>
        </Button>
      }
    >
      {loading ? (
        <div className="py-5 text-center text-xs text-ink-soft">{t('gitAgent.teamAdminLoadingGroups')}</div>
      ) : groups.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center">
          <LuFolderTree className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
          <div className="text-xs font-semibold text-ink">{t('gitAgent.teamAdminGroupsEmptyTitle')}</div>
          <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamAdminGroupsEmptyDesc')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
          {groups.map((g) => (
            <li key={g.id} className="flex items-center justify-between gap-2.5 px-3 py-2">
              <button
                type="button"
                onClick={() => router.push(modeHref(`/settings/groups/${encodeURIComponent(g.id)}`))}
                className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left hover:text-accent"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink-soft transition-colors group-hover:border-accent/40 group-hover:text-accent">
                  <LuFolderTree className="size-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-ink transition-colors group-hover:text-accent">{g.name}</span>
                    <LuPencil className="size-3 shrink-0 text-ink-soft/40 transition-colors group-hover:text-accent" aria-hidden="true" />
                    <Badge tone={g.memberCount > 0 ? 'accent' : 'neutral'} size="mini" dot={false}>
                      {t('gitAgent.teamAdminGroupMemberCountBadge', { count: String(g.memberCount) })}
                    </Badge>
                  </div>
                  {g.description ? <p className="mt-0.5 truncate text-[11px] text-ink-soft">{g.description}</p> : null}
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="default"
                  size="sm"
                  type="button"
                  data-testid={`group-members-btn-${g.id}`}
                  onClick={() => router.push(modeHref(`/settings/groups/${encodeURIComponent(g.id)}/members`))}
                >
                  <LuUsers className="size-3.5 text-ink-soft" aria-hidden="true" />
                  <span>{t('gitAgent.teamAdminGroupManageMembersBtn')}</span>
                </Button>
                <Button variant="ghost" size="sm" type="button" onClick={() => handleDeleteGroup(g)} title={t('common.remove')} aria-label={`${t('common.remove')} ${g.name}`}>
                  <LuTrash2 className="size-3.5 text-ink-soft hover:text-fail" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingsSectionCard>
  )
}
