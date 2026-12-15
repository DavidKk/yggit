'use client'

import { Popover } from '@base-ui/react/popover'
import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuCircleCheck, LuFlag, LuGitBranch, LuGitMerge, LuSearch, LuSettings, LuSlidersHorizontal, LuSparkles, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SegmentedNav, SwitchToggle, TextInput, Tooltip } from '@/components/sk'
import { dropdownPopupClass } from '@/components/sk/dropdownMenu'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { listSkills, subscribeSkills } from '@/lib/skills/storage'
import { isSkillAwarenessOptedIn, type SkillDescriptor } from '@/lib/skills/types'
import { cn } from '@/lib/utils'
import { findWorkdeskTaskForSkill, inferWorkdeskDefaultsForSkill, WORKDESK_PRESET_I18N_KEYS, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { WORKDESK_PROGRAM_TASKS, type WorkdeskProgramTaskCategory } from '@/lib/workdesk/program-tasks'

import { useWorkdeskAgentTasks } from './useWorkdeskAgentTasks'
import { useWorkdeskProgramTasks } from './useWorkdeskProgramTasks'
import { WorkdeskAutomationLevelSelect } from './WorkdeskAutomationLevelSelect'

type TaskSettingsFilterKind = 'all' | 'watch' | 'program'

const LANE_GROUPS: ReadonlyArray<{ id: WorkdeskProgramTaskCategory; icon: React.ReactNode }> = [
  { id: 'branch', icon: <LuGitBranch className="size-3 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'merge', icon: <LuGitMerge className="size-3 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'standard', icon: <LuFlag className="size-3 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'review', icon: <LuCircleCheck className="size-3 shrink-0 text-ink-muted" aria-hidden="true" /> },
]

export function WorkdeskProgramTasksPopover() {
  const t = useT()
  const notify = useNotification()
  const router = useRouter()
  const modeHref = useModeHref()

  const [open, setOpen] = useState(false)
  const [filterKind, setFilterKind] = useState<TaskSettingsFilterKind>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [skills, setSkills] = useState<SkillDescriptor[]>([])
  const [busyWatchId, setBusyWatchId] = useState<string | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})

  const toggleGroupCollapsed = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }))
  }, [])

  const { agentTasks, createTask, updateTask } = useWorkdeskAgentTasks()
  const { isEnabled, setEnabled, enableAll, totalCount, enabledCount, disabledCount } = useWorkdeskProgramTasks()

  const loadWatchSkills = useCallback(async (signal?: { active: boolean }) => {
    try {
      const list = await listSkills()
      if (!signal || signal.active) setSkills(list)
    } catch {
      // Keep current skills list on transient read failure
    }
  }, [])

  useEffect(() => {
    const signal = { active: true }
    if (open) {
      void loadWatchSkills(signal)
    }
    const unsubscribe = subscribeSkills(() => {
      if (signal.active) void loadWatchSkills(signal)
    })
    return () => {
      signal.active = false
      unsubscribe()
    }
  }, [open, loadWatchSkills])

  const watchRows = useMemo(() => {
    const rows = skills
      .map((skill) => {
        const task = findWorkdeskTaskForSkill(skill, agentTasks)
        if (!isSkillAwarenessOptedIn(skill) && !task?.enabled) return null
        const presetKeys = skill.presetId && !skill.isCustomized ? WORKDESK_PRESET_I18N_KEYS[skill.presetId] : undefined
        const localizedTitle = presetKeys ? t(presetKeys.titleKey as MessageKey) : undefined
        const localizedDesc = presetKeys ? t(presetKeys.descKey as MessageKey) : undefined
        const title = localizedTitle && !localizedTitle.startsWith('workdesk.customTasks.') ? localizedTitle : skill.name
        const summary = localizedDesc && !localizedDesc.startsWith('workdesk.customTasks.') ? localizedDesc : skill.description
        return { skill, task, title, summary, enabled: Boolean(task?.enabled) }
      })
      .filter((row): row is { skill: SkillDescriptor; task: WorkdeskAgentTask | undefined; title: string; summary: string; enabled: boolean } => row !== null)

    return rows.sort((a, b) => Number(b.enabled) - Number(a.enabled))
  }, [agentTasks, skills, t])

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filteredWatchRows = useMemo(() => {
    if (filterKind === 'program') return []
    if (!normalizedQuery) return watchRows
    return watchRows.filter((row) => row.title.toLowerCase().includes(normalizedQuery) || row.summary.toLowerCase().includes(normalizedQuery))
  }, [filterKind, normalizedQuery, watchRows])

  const filteredProgramLanes = useMemo(() => {
    if (filterKind === 'watch') return []
    return LANE_GROUPS.map((lane) => {
      const items = WORKDESK_PROGRAM_TASKS.filter((task) => task.categoryId === lane.id).map((task) => ({
        task,
        title: t(`workdesk.cards.${task.i18nKey}.title` as MessageKey),
        summary: t(`workdesk.cards.${task.i18nKey}.summary` as MessageKey),
      }))
      const matched = normalizedQuery ? items.filter((item) => item.title.toLowerCase().includes(normalizedQuery) || item.summary.toLowerCase().includes(normalizedQuery)) : items
      return { lane, items: matched }
    }).filter((group) => group.items.length > 0)
  }, [filterKind, normalizedQuery, t])

  const handleToggleWatchSkill = async (skill: SkillDescriptor, currentTask?: WorkdeskAgentTask) => {
    setBusyWatchId(skill.id)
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
      setBusyWatchId(null)
    }
  }

  const triggerLabel = t('workdesk.programTasks.settingsBtn' as MessageKey) || 'Task Settings'
  const popoverTitle = t('workdesk.programTasks.settingsTitle' as MessageKey) || 'Workdesk Task Settings'
  const manageWatchLabel = t('workdesk.programTasks.manageWatchBtn' as MessageKey) || 'Manage Watch Rules'
  const enableAllLabel = t('workdesk.programTasks.enableAll' as MessageKey) || 'Enable All'
  const activeWatchCount = watchRows.filter((r) => r.enabled).length

  const filterNavItems = useMemo(
    () => [
      { id: 'all' as const, label: t('workdesk.programTasks.filterAll' as MessageKey) || 'All' },
      { id: 'watch' as const, label: t('workdesk.programTasks.filterWatch' as MessageKey) || 'Watch Rules' },
      { id: 'program' as const, label: t('workdesk.programTasks.filterProgram' as MessageKey) || 'Program Tasks' },
    ],
    [t]
  )

  return (
    <Popover.Root
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        // Keep the task settings popover open while interacting with portaled Select options or Watch confirmation modal.
        if (!nextOpen && eventDetails?.reason === 'outside-press') {
          const target = eventDetails.event?.target as HTMLElement | null
          if (target?.closest?.('[data-listbox-panel], [role="dialog"]')) return
        }
        setOpen(nextOpen)
      }}
    >
      <Tooltip content={popoverTitle} placement="bottom" suppressed={open}>
        <Popover.Trigger
          type="button"
          data-testid="workdesk-program-tasks-btn"
          aria-label={triggerLabel}
          className={cn(
            'relative isolate box-border inline-flex h-7 shrink-0 cursor-pointer appearance-none items-center justify-center gap-1 rounded-md border px-2 font-inherit text-[11px] font-medium leading-none transition-[background-color,border-color,color,opacity,box-shadow] duration-150 ease-out outline-none focus-visible:ring-1 focus-visible:ring-focus-contrast/60',
            'border-[color-mix(in_oklab,var(--accent)_22%,var(--line))] bg-[color-mix(in_oklab,var(--accent)_5%,var(--panel))] text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]',
            'hover:border-[color-mix(in_oklab,var(--accent)_52%,var(--line))] hover:bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] hover:text-accent',
            'data-[popup-open]:border-[color-mix(in_oklab,var(--accent)_52%,var(--line))] data-[popup-open]:bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] data-[popup-open]:text-accent'
          )}
        >
          <LuSlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{triggerLabel}</span>
          {disabledCount > 0 && (
            <Badge tone="neutral" size="mini" dot={false} className="ml-0.5 shrink-0 font-mono text-[10px]">
              {enabledCount}/{totalCount}
            </Badge>
          )}
        </Popover.Trigger>
      </Tooltip>

      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-popover">
          <Popover.Popup
            data-testid="workdesk-program-tasks-popover"
            className={cn(dropdownPopupClass, 'w-[26.5rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl p-0 text-xs shadow-xl')}
          >
            <div className="flex items-center justify-between gap-2 border-b border-line bg-panel-2/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <LuSlidersHorizontal className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                <span className="truncate font-semibold text-ink">{popoverTitle}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {disabledCount > 0 && (
                  <Button type="button" size="xs" variant="ghost" onClick={enableAll} data-testid="workdesk-program-tasks-enable-all-btn" className="h-6 px-2 text-[11px]">
                    {enableAllLabel}
                  </Button>
                )}
                <Tooltip content={manageWatchLabel} placement="bottom">
                  <button
                    type="button"
                    data-testid="workdesk-manage-custom-tasks-btn"
                    aria-label={manageWatchLabel}
                    onClick={() => {
                      setOpen(false)
                      router.push(modeHref('/settings/workdesk'))
                    }}
                    className="flex size-6 cursor-pointer items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-[var(--overlay-06)] hover:text-accent"
                  >
                    <LuSettings className="size-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 border-b border-line/70 bg-panel px-3 py-2">
              <SegmentedNav size="mini" aria-label={popoverTitle} value={filterKind} onChange={setFilterKind} items={filterNavItems} className="w-full" />
              <div className="relative flex items-center">
                <LuSearch className="pointer-events-none absolute left-2.5 size-3 text-ink-muted" aria-hidden="true" />
                <TextInput
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('workdesk.programTasks.searchPlaceholder' as MessageKey) || 'Filter tasks...'}
                  data-testid="workdesk-task-settings-search"
                  className="h-7 w-full pl-7 pr-7 text-[11px]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label={t('common.clear') || 'Clear'}
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 flex size-4 cursor-pointer items-center justify-center rounded text-ink-muted hover:text-ink"
                  >
                    <LuX className="size-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-[24rem] overflow-y-auto">
              {filterKind !== 'program' &&
                (() => {
                  const isWatchCollapsed = filterKind === 'all' && !normalizedQuery && Boolean(collapsedGroups.watch)
                  return (
                    <div>
                      {filterKind === 'all' && (
                        <button
                          type="button"
                          onClick={() => toggleGroupCollapsed('watch')}
                          aria-expanded={!isWatchCollapsed}
                          data-testid="workdesk-task-group-header-watch"
                          className="flex w-full cursor-pointer items-center justify-between gap-2 border-b border-line/60 bg-panel-2/85 px-3 py-1.5 text-left transition-colors hover:bg-panel-2"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                            <LuSparkles className="size-3 shrink-0 text-accent" aria-hidden="true" />
                            <span>{t('workdesk.programTasks.watchSectionTitle' as MessageKey) || 'Skill Watch Rules'}</span>
                            <Badge tone="accent" size="mini" dot={false} className="font-mono text-[10px]">
                              {activeWatchCount}/{watchRows.length}
                            </Badge>
                          </div>
                          {isWatchCollapsed ? (
                            <LuChevronRight className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                          ) : (
                            <LuChevronDown className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                          )}
                        </button>
                      )}
                      {!isWatchCollapsed &&
                        (filteredWatchRows.length === 0 ? (
                          <div className="px-3 py-2 text-[11px] text-ink-soft">
                            {normalizedQuery
                              ? t('workdesk.programTasks.emptyFiltered' as MessageKey) || 'No matching tasks found.'
                              : t('workdesk.customTasks.emptySkills' as MessageKey)}
                          </div>
                        ) : (
                          <div className="divide-y divide-line/40 py-0.5">
                            {filteredWatchRows.map((row) => (
                              <div
                                key={row.skill.id}
                                data-testid={`workdesk-watch-task-row-${row.skill.id}`}
                                className="flex items-center justify-between gap-3 px-3 py-1.5 transition-colors hover:bg-[var(--overlay-06)]"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpen(false)
                                    router.push(modeHref(`/settings/workdesk/${encodeURIComponent(row.skill.id)}`))
                                  }}
                                  className="min-w-0 flex-1 cursor-pointer text-left"
                                >
                                  <div className={cn('truncate text-xs font-medium', row.enabled ? 'text-ink' : 'text-ink-soft')}>{row.title}</div>
                                  <div className="line-clamp-1 text-[11px] text-ink-soft">{row.summary}</div>
                                </button>
                                <div className="flex shrink-0 items-center gap-2">
                                  {row.enabled && row.task && <WorkdeskAutomationLevelSelect taskId={row.task.id} kind="watch" compact />}
                                  <SwitchToggle
                                    size="sm"
                                    disabled={busyWatchId === row.skill.id}
                                    checked={row.enabled}
                                    onCheckedChange={() => void handleToggleWatchSkill(row.skill, row.task)}
                                    aria-label={row.title}
                                    data-testid={`workdesk-watch-toggle-${row.skill.id}`}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        ))}
                    </div>
                  )
                })()}

              {filterKind !== 'watch' && (
                <div>
                  {filteredProgramLanes.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-ink-soft">{t('workdesk.programTasks.emptyFiltered' as MessageKey) || 'No matching tasks found.'}</div>
                  ) : (
                    filteredProgramLanes.map(({ lane, items }, laneIdx) => {
                      const laneTitle = t(`workdesk.lane.${lane.id}` as MessageKey)
                      const groupKey = `lane_${lane.id}`
                      const isCollapsed = !normalizedQuery && Boolean(collapsedGroups[groupKey])
                      const enabledInLane = items.filter((it) => isEnabled(it.task.id)).length
                      return (
                        <div key={lane.id}>
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapsed(groupKey)}
                            aria-expanded={!isCollapsed}
                            data-testid={`workdesk-task-group-header-${lane.id}`}
                            className={cn(
                              'flex w-full cursor-pointer items-center justify-between gap-2 border-b border-line/60 bg-panel-2/85 px-3 py-1.5 text-left transition-colors hover:bg-panel-2',
                              (laneIdx > 0 || filterKind === 'all') && 'border-t border-t-line/60'
                            )}
                          >
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                              {lane.icon}
                              <span>{laneTitle}</span>
                              <Badge tone="neutral" size="mini" dot={false} className="font-mono text-[10px]">
                                {enabledInLane}/{items.length}
                              </Badge>
                            </div>
                            {isCollapsed ? (
                              <LuChevronRight className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                            ) : (
                              <LuChevronDown className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                            )}
                          </button>
                          {!isCollapsed && (
                            <div className="flex flex-col divide-y divide-line/40 py-0.5">
                              {items.map(({ task, title, summary }) => {
                                const enabled = isEnabled(task.id)
                                return (
                                  <div
                                    key={task.id}
                                    data-testid={`workdesk-program-task-row-${task.id}`}
                                    className="flex items-center justify-between gap-3 px-3 py-1.5 transition-colors hover:bg-[var(--overlay-06)]"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className={cn('truncate text-xs font-medium', enabled ? 'text-ink' : 'text-ink-soft line-through decoration-ink-soft/40')}>{title}</div>
                                      <div className="line-clamp-1 text-[11px] text-ink-soft">{summary}</div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      {enabled && <WorkdeskAutomationLevelSelect taskId={task.id} compact />}
                                      <SwitchToggle
                                        size="sm"
                                        checked={enabled}
                                        onCheckedChange={(next) => setEnabled(task.id, next)}
                                        aria-label={title}
                                        data-testid={`workdesk-program-toggle-${task.id}`}
                                      />
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
