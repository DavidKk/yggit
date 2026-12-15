'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuBot, LuLayoutDashboard, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle } from '@/components/sk'
import { useWorkdeskAgentTasks } from '@/components/workdesk/useWorkdeskAgentTasks'
import { WorkdeskAutomationLevelSelect } from '@/components/workdesk/WorkdeskAutomationLevelSelect'
import { quoteCreateWorkdeskSkillToAgent } from '@/lib/agent/agent-quote'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { listSkills, subscribeSkills } from '@/lib/skills/storage'
import { type AwarenessEventKind, isSkillAwarenessOptedIn, type SkillDescriptor } from '@/lib/skills/types'
import { cn } from '@/lib/utils'
import { findWorkdeskTaskForSkill, inferWorkdeskDefaultsForSkill, WORKDESK_PRESET_I18N_KEYS, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'

import { SettingsSectionCard } from './SettingsSectionCard'
import { WorkdeskProgramSettingsCard } from './WorkdeskProgramSettingsCard'

const TRIGGER_EVENT_LABELS: Record<AwarenessEventKind, { key: MessageKey; fallback: string }> = {
  revisit: { key: 'workdesk.awareness.eventRevisit' as MessageKey, fallback: 'Revisit' },
  rewrite: { key: 'workdesk.awareness.eventRewrite' as MessageKey, fallback: 'Rewrite' },
  sync: { key: 'workdesk.awareness.eventSync' as MessageKey, fallback: 'Sync' },
}

export function WorkdeskSettingsSection() {
  const t = useT()
  const notify = useNotification()
  const router = useRouter()
  const modeHref = useModeHref()

  const [skills, setSkills] = useState<SkillDescriptor[]>([])
  const [skillsLoading, setSkillsLoading] = useState(true)
  const { agentTasks, loading: tasksLoading, createTask, updateTask } = useWorkdeskAgentTasks()
  const [busyId, setBusyId] = useState<string | null>(null)

  const reloadSkills = useCallback(async () => {
    setSkillsLoading(true)
    try {
      const list = await listSkills()
      setSkills(list)
    } catch {
      // Keep previous list on transient read error
    } finally {
      setSkillsLoading(false)
    }
  }, [])

  useEffect(() => {
    void reloadSkills()
    return subscribeSkills(() => {
      void reloadSkills()
    })
  }, [reloadSkills])

  const rows = useMemo(() => {
    const mapped = skills
      .map((skill) => ({
        skill,
        task: findWorkdeskTaskForSkill(skill, agentTasks),
      }))
      .filter(({ skill, task }) => isSkillAwarenessOptedIn(skill) || Boolean(task?.enabled))
    return mapped.sort((a, b) => Number(Boolean(b.task?.enabled)) - Number(Boolean(a.task?.enabled)))
  }, [agentTasks, skills])

  const handleToggleSkillOnWorkdesk = async (skill: SkillDescriptor, currentTask?: WorkdeskAgentTask) => {
    setBusyId(skill.id)
    try {
      if (currentTask) {
        await updateTask(currentTask.id, { enabled: !currentTask.enabled })
      } else {
        const defaults = inferWorkdeskDefaultsForSkill(skill)
        await createTask({
          skillId: skill.id,
          origin: skill.presetId || skill.source.type === 'builtin' ? 'preset' : 'user',
          presetId: skill.presetId,
          title: skill.name,
          description: skill.description,
          instruction: defaults.instruction,
          category: defaults.category,
          repoFilter: defaults.repoFilter,
          branchFilter: defaults.branchFilter,
          pathFilter: defaults.pathFilter,
          events: defaults.events,
          alwaysInclude: defaults.alwaysInclude,
          priority: defaults.priority,
          contextCapabilities: defaults.contextCapabilities,
          enabled: true,
        })
      }
      notify.success(t('workdesk.customTasks.updatedToast' as MessageKey) || 'Workdesk task updated')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('workdesk.customTasks.actionFailedToast' as MessageKey) || 'Action failed')
    } finally {
      setBusyId(null)
    }
  }

  const enabledWatchTaskIds = useMemo(() => agentTasks.filter((item) => item.enabled).map((item) => item.id), [agentTasks])

  return (
    <div className="flex flex-col gap-3 max-w-4xl">
      <WorkdeskProgramSettingsCard watchTaskIds={enabledWatchTaskIds} />

      <SettingsSectionCard
        title={
          <div className="flex items-center gap-2">
            <LuLayoutDashboard className="size-4 text-accent" aria-hidden="true" />
            <span>{t('workdesk.customTasks.modalTitle' as MessageKey) || 'Workdesk Tasks & Triggers'}</span>
          </div>
        }
        description={t('workdesk.customTasks.modalDesc' as MessageKey)}
        titleAction={
          <Button
            type="button"
            size="icon"
            variant="accent"
            tooltip={t('workdesk.customTasks.addViaAgentBtn' as MessageKey) || 'Add via Agent'}
            tooltipPlacement="bottom"
            aria-label={t('workdesk.customTasks.addViaAgentBtn' as MessageKey) || 'Add via Agent'}
            data-testid="workdesk-add-via-agent-btn"
            onClick={() =>
              quoteCreateWorkdeskSkillToAgent({
                title: t('workdesk.customTasks.addViaAgentBtn' as MessageKey) || 'Add via Agent',
                guideContext: t('workdesk.customTasks.agentCreatePrompt' as MessageKey) || undefined,
              })
            }
          >
            <LuBot className="size-4" aria-hidden="true" />
          </Button>
        }
      >
        <div className="flex flex-col gap-2 text-xs text-ink">
          {!skillsLoading && !tasksLoading && rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line/60 py-6 text-center text-[11px] text-ink-soft">{t('workdesk.customTasks.emptySkills' as MessageKey)}</div>
          ) : (
            rows.map(({ skill, task }) => {
              const isEnabledOnWorkdesk = Boolean(task?.enabled)
              const isPreset = Boolean(skill.presetId || skill.source.type === 'builtin')
              const presetKeys = skill.presetId && !skill.isCustomized ? WORKDESK_PRESET_I18N_KEYS[skill.presetId] : undefined
              const localizedTitle = presetKeys ? t(presetKeys.titleKey as MessageKey) : undefined
              const displayTitle = localizedTitle && !localizedTitle.startsWith('workdesk.customTasks.') ? localizedTitle : skill.name
              const matchesCount = task?.lastResults?.length ?? 0
              const activeEvents = task?.events || []
              const detailHref = modeHref(`/settings/workdesk/${encodeURIComponent(skill.id)}`)

              return (
                <div
                  key={skill.id}
                  data-testid={`workdesk-skill-row-${skill.id}`}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors',
                    isEnabledOnWorkdesk ? 'border-accent/35 bg-panel hover:border-accent/60' : 'border-line/60 bg-panel-2/40 hover:border-line'
                  )}
                >
                  <Link href={detailHref} className="min-w-0 flex-1 group focus-visible:outline-hidden">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cn('font-semibold text-ink truncate group-hover:text-accent transition-colors', !skill.enabled && 'opacity-60')}>{displayTitle}</span>
                      <Badge tone={isPreset ? 'info' : skill.source.type === 'github' ? 'accent' : 'neutral'} size="mini">
                        {isPreset ? t('gitAgent.skillsBadgePreset') || 'Preset' : skill.source.type === 'github' ? 'GitHub' : t('gitAgent.skillsBadgeLocal') || 'Local'}
                      </Badge>
                      {isEnabledOnWorkdesk && task && (
                        <Badge tone="accent" size="mini">
                          {t(`workdesk.lane.${task.category}` as MessageKey)}
                        </Badge>
                      )}
                      {isEnabledOnWorkdesk && task && (
                        <Badge tone="neutral" size="mini">
                          {task.repoFilter?.length ? task.repoFilter.join(', ') : t('workdesk.customTasks.allReposBadge' as MessageKey) || 'All Repositories'}
                        </Badge>
                      )}
                      {isEnabledOnWorkdesk &&
                        activeEvents.map((ev) => {
                          const meta = TRIGGER_EVENT_LABELS[ev]
                          return (
                            <Badge key={ev} tone="neutral" size="mini">
                              {t(meta.key) || meta.fallback}
                            </Badge>
                          )
                        })}
                      {matchesCount > 0 && (
                        <Badge tone="warn" size="mini">
                          {t('workdesk.customTasks.matchesCount' as MessageKey, { count: matchesCount })}
                        </Badge>
                      )}
                    </div>
                    {skill.description && <p className="mt-0.5 line-clamp-1 text-[11px] text-ink-soft">{skill.description}</p>}
                  </Link>

                  <div className="flex shrink-0 items-center gap-2.5">
                    {isEnabledOnWorkdesk && task && <WorkdeskAutomationLevelSelect taskId={task.id} kind="watch" compact />}
                    <SwitchToggle
                      checked={isEnabledOnWorkdesk}
                      disabled={busyId === skill.id}
                      size="sm"
                      data-testid={`workdesk-watch-toggle-${skill.id}`}
                      onCheckedChange={() => void handleToggleSkillOnWorkdesk(skill, task)}
                      aria-label={`Toggle Workdesk for ${skill.name}`}
                    />
                  </div>
                </div>
              )
            })
          )}

          {/* Manage Skills footer link */}
          <div className="flex items-center justify-end border-t border-line/50 pt-3">
            <Button type="button" size="sm" variant="default" data-testid="workdesk-manage-skills-btn" onClick={() => router.push(modeHref('/settings/skills'))}>
              <LuSparkles className="size-3.5" aria-hidden="true" />
              <span>{t('workdesk.customTasks.manageSkillsBtn' as MessageKey) || 'Manage Skills'}</span>
            </Button>
          </div>
        </div>
      </SettingsSectionCard>
    </div>
  )
}
