'use client'

import React, { useCallback, useMemo, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuCircleCheck, LuFlag, LuGitBranch, LuGitMerge, LuRotateCcw, LuSearch, LuSlidersHorizontal, LuSparkles, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle, TextInput } from '@/components/sk'
import { useWorkdeskAutomation } from '@/components/workdesk/useWorkdeskAutomation'
import { useWorkdeskProgramTasks } from '@/components/workdesk/useWorkdeskProgramTasks'
import { WorkdeskAutomationLevelSelect } from '@/components/workdesk/WorkdeskAutomationLevelSelect'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { RECOMMENDED_AUTOMATION_PRESET } from '@/lib/workdesk/automation-policy'
import { WORKDESK_PROGRAM_TASKS, type WorkdeskProgramTaskCategory } from '@/lib/workdesk/program-tasks'

import { SettingsSectionCard } from './SettingsSectionCard'

const LANE_GROUPS: ReadonlyArray<{ id: WorkdeskProgramTaskCategory; icon: React.ReactNode }> = [
  { id: 'branch', icon: <LuGitBranch className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'merge', icon: <LuGitMerge className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'standard', icon: <LuFlag className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'review', icon: <LuCircleCheck className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
]

/** Dedicated Settings section card managing Workdesk program task visibility, recommended presets, and per-task automation levels. */
export function WorkdeskProgramSettingsCard() {
  const t = useT()
  const notify = useNotification()
  const { isEnabled, setEnabled, enableAll, enabledCount, totalCount, disabledCount } = useWorkdeskProgramTasks()
  const { applyRecommendedPreset, resetAllManual, autoEnabledCount } = useWorkdeskAutomation()

  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})

  const toggleGroupCollapsed = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }))
  }, [])

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filteredProgramLanes = useMemo(
    () =>
      LANE_GROUPS.map((lane) => {
        const items = WORKDESK_PROGRAM_TASKS.filter((task) => task.categoryId === lane.id).map((task) => ({
          task,
          title: t(`workdesk.cards.${task.i18nKey}.title` as MessageKey),
          summary: t(`workdesk.cards.${task.i18nKey}.summary` as MessageKey),
        }))
        const matched = normalizedQuery ? items.filter((item) => item.title.toLowerCase().includes(normalizedQuery) || item.summary.toLowerCase().includes(normalizedQuery)) : items
        return { lane, items: matched }
      }).filter((group) => group.items.length > 0),
    [normalizedQuery, t]
  )

  const handleApplyRecommended = () => {
    applyRecommendedPreset()
    const recommendedCount = Object.keys(RECOMMENDED_AUTOMATION_PRESET).length
    notify.success(
      t('workdesk.programTasks.recommendedAppliedToast' as MessageKey, { count: recommendedCount }) ||
        `Applied recommended L1 automation preset (${recommendedCount} routine tasks)`
    )
  }

  const handleResetManual = () => {
    resetAllManual()
    notify.success(t('workdesk.programTasks.resetManualToast' as MessageKey) || 'Reset all Workdesk automation to manual')
  }

  return (
    <SettingsSectionCard
      title={
        <div className="flex items-center gap-2">
          <LuSlidersHorizontal className="size-4 text-accent" aria-hidden="true" />
          <span>{t('workdesk.programTasks.programSectionTitle' as MessageKey) || 'Program Tasks'}</span>
          <Badge tone="neutral" size="mini" dot={false} className="font-mono text-[10px]">
            {enabledCount}/{totalCount}
          </Badge>
        </div>
      }
      description={t('workdesk.programTasks.programSectionDesc' as MessageKey)}
      titleAction={
        disabledCount > 0 ? (
          <Button type="button" size="xs" variant="ghost" onClick={enableAll} data-testid="workdesk-program-tasks-enable-all-btn">
            {t('workdesk.programTasks.enableAll' as MessageKey) || 'Enable All'}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3 text-xs text-ink">
        {/* Recommended automation preset strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/25 bg-[color-mix(in_oklab,var(--accent)_5%,var(--panel))] px-3 py-2.5">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <LuSparkles className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
            <p className="m-0 text-[11px] leading-relaxed text-ink-soft">{t('workdesk.programTasks.recommendedDesc' as MessageKey)}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={autoEnabledCount === 0}
              onClick={handleResetManual}
              data-testid="workdesk-reset-manual-btn"
              className="gap-1"
            >
              <LuRotateCcw className="size-3 shrink-0" aria-hidden="true" />
              <span>{t('workdesk.programTasks.resetManualBtn' as MessageKey) || 'Reset All Manual'}</span>
            </Button>
            <Button type="button" size="xs" variant="accent" onClick={handleApplyRecommended} data-testid="workdesk-apply-recommended-preset-btn" className="gap-1">
              <LuSparkles className="size-3 shrink-0" aria-hidden="true" />
              <span>{t('workdesk.programTasks.recommendedBtn' as MessageKey) || 'Apply Recommended'}</span>
            </Button>
          </div>
        </div>

        {/* Search box */}
        <div className="relative flex items-center">
          <LuSearch className="pointer-events-none absolute left-2.5 size-3.5 text-ink-muted" aria-hidden="true" />
          <TextInput
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('workdesk.programTasks.searchPlaceholder' as MessageKey) || 'Filter tasks by name or description...'}
            data-testid="workdesk-task-settings-search"
            className="h-8 w-full pl-8 pr-8 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label={t('common.clear') || 'Clear'}
              onClick={() => setSearchQuery('')}
              className="absolute right-2 flex size-5 cursor-pointer items-center justify-center rounded text-ink-muted hover:text-ink"
            >
              <LuX className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Grouped program task list */}
        <div className="overflow-hidden rounded-xl border border-line/70">
          {filteredProgramLanes.length === 0 ? (
            <div className="px-3 py-4 text-center text-[11px] text-ink-soft">{t('workdesk.programTasks.emptyFiltered' as MessageKey) || 'No matching tasks found.'}</div>
          ) : (
            filteredProgramLanes.map(({ lane, items }, laneIdx) => {
              const laneTitle = t(`workdesk.lane.${lane.id}` as MessageKey)
              const isCollapsed = !normalizedQuery && Boolean(collapsedGroups[lane.id])
              const enabledInLane = items.filter((it) => isEnabled(it.task.id)).length
              return (
                <div key={lane.id}>
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(lane.id)}
                    aria-expanded={!isCollapsed}
                    data-testid={`workdesk-task-group-header-${lane.id}`}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-2 border-b border-line/60 bg-panel-2/85 px-3 py-2 text-left transition-colors hover:bg-panel-2',
                      laneIdx > 0 && 'border-t border-t-line/60'
                    )}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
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
                    <div className="flex flex-col divide-y divide-line/45 bg-panel">
                      {items.map(({ task, title, summary }) => {
                        const enabled = isEnabled(task.id)
                        return (
                          <div
                            key={task.id}
                            data-testid={`workdesk-program-task-row-${task.id}`}
                            className="flex items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-[var(--overlay-06)]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className={cn('truncate text-xs font-medium', enabled ? 'text-ink' : 'text-ink-soft line-through decoration-ink-soft/40')}>{title}</div>
                              <div className="line-clamp-1 text-[11px] text-ink-soft">{summary}</div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2.5">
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
      </div>
    </SettingsSectionCard>
  )
}
