'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuBookOpen, LuGithub, LuPencil, LuPlus, LuSparkles, LuUsers } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle } from '@/components/sk'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import { useModeHref } from '@/lib/git/driver'
import type { TeamGroupSummary, TeamSkillEntry } from '@/lib/team/types'
import { cn } from '@/lib/utils'

export function AdminSkillsPanel() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const [skills, setSkills] = useState<TeamSkillEntry[]>([])
  const [groups, setGroups] = useState<TeamGroupSummary[]>([])
  const [loading, setLoading] = useState(true)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [skillsRes, groupsRes] = await Promise.all([fetch('/api/team/proxy/admin/skills'), fetch('/api/team/proxy/admin/groups').catch(() => null)])
      const skillsBody = (await skillsRes.json().catch(() => null)) as { ok?: boolean; data?: { skills?: TeamSkillEntry[] } } | null
      if (skillsBody?.ok && Array.isArray(skillsBody.data?.skills)) {
        setSkills(skillsBody.data.skills)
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

  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])

  const syncLocalClientSnapshot = async () => {
    await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync' }),
    }).catch(() => null)
    dispatchTeamBindingUpdated()
  }

  const handleToggle = async (skill: TeamSkillEntry, nextEnabled: boolean) => {
    try {
      const res = await fetch('/api/team/proxy/admin/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...skill, enabled: nextEnabled }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { skills?: TeamSkillEntry[] } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      setSkills(body.data?.skills || [])
      await syncLocalClientSnapshot()
      notify.success(nextEnabled ? t('gitAgent.teamAdminSkillEnabledToast') : t('gitAgent.teamAdminSkillDisabledToast'))
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <SettingsSectionCard
      title={
        <div className="flex items-center gap-2">
          <LuSparkles className="size-4 text-accent" aria-hidden="true" />
          <span>{t('gitAgent.teamAdminSkillsCardTitle')}</span>
        </div>
      }
      description={t('gitAgent.teamAdminSkillsCardDesc')}
      titleAction={
        <Button variant="accent" size="sm" type="button" data-testid="admin-add-skill-btn" onClick={() => router.push(modeHref('/settings/skills/new'))}>
          <LuPlus className="size-3.5" aria-hidden="true" />
          <span>{t('gitAgent.teamAdminAddSkillBtn')}</span>
        </Button>
      }
    >
      {loading ? (
        <div className="py-5 text-center text-xs text-ink-soft">{t('gitAgent.teamAdminLoadingSkills')}</div>
      ) : skills.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-6 text-center">
          <LuBookOpen className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
          <div className="text-xs font-semibold text-ink">{t('gitAgent.teamAdminSkillsEmptyTitle')}</div>
          <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamAdminSkillsEmptyDesc')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {skills.map((s) => {
            const isGitHub = s.sourceType === 'github'
            const targetGroups = (s.groupIds || []).map((gid) => groupById.get(gid)).filter((g): g is TeamGroupSummary => Boolean(g))
            return (
              <div
                key={s.id}
                className={cn(
                  'flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-colors',
                  s.enabled ? 'border-line bg-panel hover:border-line-solid' : 'border-line/40 bg-paper-2/60 opacity-65'
                )}
              >
                <button
                  type="button"
                  onClick={() => router.push(modeHref(`/settings/skills/${encodeURIComponent(s.id)}`))}
                  className="group min-w-0 flex-1 cursor-pointer text-left hover:text-accent"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-ink transition-colors group-hover:text-accent">{s.name}</span>
                    <LuPencil className="size-3 shrink-0 text-ink-soft/40 transition-colors group-hover:text-accent" aria-hidden="true" />
                    <Badge tone={isGitHub ? 'accent' : 'neutral'} size="mini" dot={false}>
                      {isGitHub ? (
                        <span className="inline-flex items-center gap-1">
                          <LuGithub className="size-2.5" aria-hidden="true" />
                          <span>GitHub</span>
                        </span>
                      ) : (
                        t('gitAgent.skillsBadgeLocal') || 'Local'
                      )}
                    </Badge>
                    {targetGroups.length === 0 ? (
                      <Badge tone="info" size="mini" dot={false}>
                        <span className="inline-flex items-center gap-1">
                          <LuUsers className="size-2.5" aria-hidden="true" />
                          <span>{t('gitAgent.teamAdminSkillScopeAllBadge')}</span>
                        </span>
                      </Badge>
                    ) : (
                      targetGroups.map((g) => (
                        <Badge key={g.id} tone="neutral" size="mini" dot={false}>
                          {g.name}
                        </Badge>
                      ))
                    )}
                  </div>
                  {s.description ? <p className="mt-0.5 line-clamp-1 text-[11px] text-ink-soft">{s.description}</p> : null}
                </button>

                <SwitchToggle
                  size="sm"
                  checked={s.enabled}
                  onCheckedChange={(next) => void handleToggle(s, next)}
                  aria-label={t('gitAgent.teamAdminSkillToggleAria', { name: s.name }) || `Toggle ${s.name}`}
                />
              </div>
            )
          })}
        </div>
      )}
    </SettingsSectionCard>
  )
}
