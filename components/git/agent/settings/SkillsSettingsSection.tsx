'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useEffect, useMemo, useState } from 'react'
import { LuBookOpen, LuLock, LuPlus, LuRadar, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle } from '@/components/sk'
import { useWorkdeskAgentTasks } from '@/components/workdesk/useWorkdeskAgentTasks'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { isReadOnlySystemSkill, listSkills, subscribeSkills, toggleSkill } from '@/lib/skills/storage'
import { isSkillAwarenessOptedIn, type SkillDescriptor } from '@/lib/skills/types'
import { cn } from '@/lib/utils'
import { findWorkdeskTaskForSkill, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'

import { MemoryPatternsSection } from './MemoryPatternsSection'
import { SettingsSectionCard } from './SettingsSectionCard'
import { useSkillsWebMcp } from './useSkillsWebMcp'

function isSkillWorkdeskEnabled(skill: SkillDescriptor, agentTasks: WorkdeskAgentTask[]): boolean {
  const linked = findWorkdeskTaskForSkill(skill, agentTasks)
  if (linked) return linked.enabled || isSkillAwarenessOptedIn(skill)
  return isSkillAwarenessOptedIn(skill)
}

export function SkillsSettingsSection() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const [skills, setSkills] = useState<SkillDescriptor[]>([])
  const [loading, setLoading] = useState(true)
  const [kindFilter, setKindFilter] = useState<'all' | 'awareness' | 'standard'>('all')
  const { agentTasks } = useWorkdeskAgentTasks()

  const reload = async () => {
    setLoading(true)
    const list = await listSkills()
    setSkills(list)
    setLoading(false)
  }

  useEffect(() => {
    void reload()
    return subscribeSkills(() => {
      void reload()
    })
  }, [])

  const handleToggle = async (id: string, current: boolean) => {
    await toggleSkill(id, !current)
    notify.success(current ? t('gitAgent.skillDisabled') || 'Skill disabled' : t('gitAgent.skillEnabled') || 'Skill enabled')
  }

  const awarenessCount = useMemo(() => skills.filter((s) => isSkillWorkdeskEnabled(s, agentTasks)).length, [agentTasks, skills])
  const standardCount = skills.length - awarenessCount
  const visibleSkills = useMemo(() => {
    if (kindFilter === 'awareness') return skills.filter((s) => isSkillWorkdeskEnabled(s, agentTasks))
    if (kindFilter === 'standard') return skills.filter((s) => !isSkillWorkdeskEnabled(s, agentTasks))
    return skills
  }, [agentTasks, skills, kindFilter])

  useSkillsWebMcp({
    skills,
    kindFilter,
    setKindFilter,
    onReload: reload,
  })

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={
          <div className="flex items-center gap-2">
            <LuSparkles className="size-4 text-accent" />
            <span>{t('gitAgent.tabSkills') || 'Agent Skills (Custom Skills)'}</span>
          </div>
        }
        description={
          t('gitAgent.skillsCardDesc') ||
          'Manage Agent domain knowledge, workflow specifications, and external guidelines following the Agent Skills standard (SKILL.md). Click an item to configure.'
        }
        titleAction={
          <Button variant="accent" size="sm" onClick={() => router.push(modeHref('/settings/skills/new'))}>
            <LuPlus className="size-3.5 mr-1" />
            <span>{t('gitAgent.skillsAddBtn') || 'Add'}</span>
          </Button>
        }
      >
        <div className="flex flex-col gap-2.5">
          {skills.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Skill type filter">
              {(
                [
                  { id: 'all', label: t('workdesk.awareness.filterAll' as MessageKey, { count: skills.length }) || `All (${skills.length})` },
                  { id: 'awareness', label: t('workdesk.awareness.filterAwareness' as MessageKey, { count: awarenessCount }) || `Awareness (${awarenessCount})` },
                  { id: 'standard', label: t('workdesk.awareness.filterStandard' as MessageKey, { count: standardCount }) || `Standard Skills (${standardCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={kindFilter === tab.id}
                  onClick={() => setKindFilter(tab.id)}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                    kindFilter === tab.id ? 'border-accent/50 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft hover:text-ink'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {visibleSkills.length === 0 && !loading && (
            <div className="flex flex-col items-center justify-center p-8 text-center border border-dashed border-line rounded-lg bg-paper-2">
              <LuBookOpen className="size-8 text-ink-soft/40 mb-2" />
              <div className="text-xs font-semibold text-ink">{t('gitAgent.skillsEmptyTitle') || 'No custom skills installed'}</div>
              <p className="text-[11px] text-ink-soft max-w-sm mt-1">{t('gitAgent.skillsEmptyDesc') || 'Import a local SKILL.md or link a Skill repository from GitHub.'}</p>
            </div>
          )}

          {visibleSkills.map((s) => {
            const isPreset = Boolean(s.presetId || s.source.type === 'builtin')
            const isReadOnly = isReadOnlySystemSkill(s)
            const linkedTask = findWorkdeskTaskForSkill(s, agentTasks)
            const isAwareness = isSkillWorkdeskEnabled(s, agentTasks)
            const isAlwaysBrief = linkedTask ? Boolean(linkedTask.alwaysInclude) : Boolean(s.awareness?.alwaysInclude)
            return (
              <div
                key={s.id}
                className={cn(
                  'flex flex-col gap-1.5 p-3 rounded-lg border transition-colors',
                  s.enabled ? 'border-line bg-panel hover:border-line-solid' : 'border-line/40 bg-paper-2/60 opacity-60'
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <Link
                    href={modeHref(`/settings/skills/${encodeURIComponent(s.id)}`)}
                    className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5 group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm"
                    aria-label={s.name}
                  >
                    <span className="text-xs font-bold text-ink group-hover:text-accent transition-colors truncate">{s.name}</span>
                    {isAwareness ? (
                      <Badge tone="accent" size="mini">
                        <LuRadar className="size-2.5 mr-0.5 inline-block" aria-hidden="true" />
                        <span>{t('workdesk.awareness.badgeAwareness' as MessageKey) || 'Awareness'}</span>
                      </Badge>
                    ) : (
                      <Badge tone="neutral" size="mini">
                        <span>{t('workdesk.awareness.badgeStandardSkill' as MessageKey) || 'Chat Skill'}</span>
                      </Badge>
                    )}
                    {isAwareness && isAlwaysBrief && (
                      <Badge tone="info" size="mini">
                        {t('workdesk.awareness.badgeAlwaysInclude' as MessageKey) || 'Always Brief'}
                      </Badge>
                    )}
                    <Badge tone={isPreset ? 'info' : s.source.type === 'github' ? 'accent' : 'neutral'} size="mini">
                      {isPreset
                        ? t('gitAgent.skillsBadgePreset') || t('gitAgent.skillsBadgeBuiltin') || 'Preset'
                        : s.source.type === 'github'
                          ? 'GitHub'
                          : t('gitAgent.skillsBadgeLocal') || 'Local'}
                    </Badge>
                    {isReadOnly && (
                      <Badge tone="neutral" size="mini" dot={false}>
                        <LuLock className="size-2.5 mr-0.5 inline-block" aria-hidden="true" />
                        <span>{t('gitAgent.skillsBadgeReadOnly') || 'Read-only'}</span>
                      </Badge>
                    )}
                    {isPreset && !isReadOnly && s.isCustomized && (
                      <Badge tone="neutral" size="mini">
                        {t('gitAgent.skillsBadgeModified') || 'Modified'}
                      </Badge>
                    )}
                  </Link>

                  <SwitchToggle
                    checked={s.enabled}
                    disabled={isReadOnly}
                    onCheckedChange={() => {
                      if (!isReadOnly) void handleToggle(s.id, s.enabled)
                    }}
                    size="sm"
                    tooltip={
                      isReadOnly
                        ? t('gitAgent.skillsBadgeReadOnly') || 'Read-only'
                        : s.enabled
                          ? t('gitAgent.skillsToggleDisable') || 'Disable skill'
                          : t('gitAgent.skillsToggleEnable') || 'Enable skill'
                    }
                    aria-label={s.name}
                  />
                </div>
                {s.description && <p className="text-xs text-ink-soft line-clamp-2 leading-relaxed">{s.description}</p>}
              </div>
            )
          })}
        </div>
      </SettingsSectionCard>
      <MemoryPatternsSection />
    </div>
  )
}
