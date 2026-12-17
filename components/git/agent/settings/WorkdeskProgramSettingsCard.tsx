'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  LuChevronDown,
  LuChevronRight,
  LuCircleCheck,
  LuEyeOff,
  LuFlag,
  LuGitBranch,
  LuGitMerge,
  LuLayoutDashboard,
  LuRotateCcw,
  LuSearch,
  LuShieldAlert,
  LuSparkles,
  LuX,
} from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Modal, SwitchToggle, TextInput } from '@/components/sk'
import { useWorkdeskAutomation } from '@/components/workdesk/useWorkdeskAutomation'
import { useWorkdeskProgramTasks } from '@/components/workdesk/useWorkdeskProgramTasks'
import { WorkdeskAutomationLevelSelect } from '@/components/workdesk/WorkdeskAutomationLevelSelect'
import { useModeHref } from '@/lib/git/driver'
import { filterAndRankBySearch, scoreSearchFields } from '@/lib/git/search-rank'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { WORKDESK_AUTOMATION_PRESETS, type WorkdeskAutomationPresetId } from '@/lib/workdesk/automation-policy'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { getIgnoredWorkdeskTargets, getWorkdeskTaskMarks, subscribeWorkdeskIgnoredTargets } from '@/lib/workdesk/ignored-targets'
import { WORKDESK_PROGRAM_TASKS, type WorkdeskProgramTaskCategory } from '@/lib/workdesk/program-tasks'

import { SettingsSectionCard } from './SettingsSectionCard'

const LANE_GROUPS: ReadonlyArray<{ id: WorkdeskProgramTaskCategory; icon: React.ReactNode }> = [
  { id: 'branch', icon: <LuGitBranch className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'merge', icon: <LuGitMerge className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'standard', icon: <LuFlag className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
  { id: 'review', icon: <LuCircleCheck className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" /> },
]

const PRESET_ORDER: readonly WorkdeskAutomationPresetId[] = ['manual', 'conservative', 'balanced', 'autonomous']

interface Props {
  watchTaskIds?: readonly string[]
}

/** Dedicated Settings section card managing Workdesk program tasks and 4-tier one-click automation intensity presets. */
export function WorkdeskProgramSettingsCard({ watchTaskIds = [] }: Props) {
  const t = useT()
  const notify = useNotification()
  const modeHref = useModeHref()
  const { isEnabled, setEnabled, enableAll, enabledCount, totalCount, disabledCount } = useWorkdeskProgramTasks()
  const { applyPreset, detectActivePreset, autoEnabledCount } = useWorkdeskAutomation()

  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [confirmAutonomousOpen, setConfirmAutonomousOpen] = useState(false)
  const [ignoredCount, setIgnoredCount] = useState(() => getIgnoredWorkdeskTargets().filter((item) => item.markState !== 'active').length)

  useEffect(() => {
    const syncMarks = () => setIgnoredCount(getIgnoredWorkdeskTargets().filter((item) => item.markState !== 'active').length)
    syncMarks()
    return subscribeWorkdeskIgnoredTargets(syncMarks)
  }, [])

  const toggleGroupCollapsed = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }))
  }, [])

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const activePresetId = useMemo(() => detectActivePreset(watchTaskIds), [detectActivePreset, watchTaskIds])

  const filteredProgramLanes = useMemo(() => {
    const groups = LANE_GROUPS.map((lane, laneIndex) => {
      const items = WORKDESK_PROGRAM_TASKS.filter((task) => task.categoryId === lane.id).map((task) => ({
        task,
        title: t(`workdesk.cards.${task.i18nKey}.title` as MessageKey),
        summary: t(`workdesk.cards.${task.i18nKey}.summary` as MessageKey),
      }))
      const matched = normalizedQuery ? filterAndRankBySearch(items, normalizedQuery, (item, q) => scoreSearchFields(q, [item.title, item.task.id], [item.summary])) : items
      const bestScore =
        normalizedQuery && matched.length > 0
          ? (scoreSearchFields(normalizedQuery, [matched[0].title, matched[0].task.id], [matched[0].summary]) ?? Number.MAX_SAFE_INTEGER)
          : laneIndex
      return { lane, items: matched, bestScore, laneIndex }
    }).filter((group) => group.items.length > 0)

    if (!normalizedQuery) return groups
    return groups.sort((left, right) => left.bestScore - right.bestScore || left.laneIndex - right.laneIndex)
  }, [normalizedQuery, t])

  const getPresetMeta = (presetId: WorkdeskAutomationPresetId) => ({
    name: t(`workdesk.programTasks.presets.${presetId}.name` as MessageKey) || presetId,
    badge: t(`workdesk.programTasks.presets.${presetId}.badge` as MessageKey) || '',
    desc: t(`workdesk.programTasks.presets.${presetId}.desc` as MessageKey) || '',
  })

  const commitPreset = (presetId: WorkdeskAutomationPresetId) => {
    applyPreset(presetId, watchTaskIds)
    const { name } = getPresetMeta(presetId)
    notify.success(t('workdesk.programTasks.presetAppliedToast' as MessageKey, { name }) || `Switched automation preset to "${name}"`)
  }

  const handleSelectPreset = (presetId: WorkdeskAutomationPresetId) => {
    const spec = WORKDESK_AUTOMATION_PRESETS[presetId]
    if (spec.requiresConfirm && activePresetId !== presetId) {
      setConfirmAutonomousOpen(true)
      return
    }
    commitPreset(presetId)
  }

  return (
    <>
      <SettingsSectionCard
        title={
          <div className="flex items-center gap-2">
            <LuLayoutDashboard className="size-4 text-accent" aria-hidden="true" />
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
          {/* 4-tier automation intensity preset switcher (matches /settings/menus UX) */}
          <div className="flex flex-col gap-2 rounded-lg border border-line/70 bg-panel-2/30 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-soft">
                <LuSparkles className="size-3.5 text-accent" aria-hidden="true" />
                <span>{t('workdesk.programTasks.presetsLabel' as MessageKey) || 'Automation Intensity Presets'}</span>
              </span>
              <div className="flex items-center gap-1.5 text-[11px] text-ink-soft">
                {activePresetId === null && (
                  <Badge tone="neutral" size="mini" dot={false}>
                    {t('workdesk.programTasks.customPresetBadge' as MessageKey) || 'Custom'}
                  </Badge>
                )}
                <span>{t('workdesk.programTasks.armedCount' as MessageKey, { count: autoEnabledCount }) || `${autoEnabledCount} automated`}</span>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {PRESET_ORDER.map((presetId) => {
                const active = activePresetId === presetId
                const meta = getPresetMeta(presetId)
                const isHighRisk = presetId === 'autonomous'
                return (
                  <button
                    key={presetId}
                    type="button"
                    data-testid={`workdesk-automation-preset-${presetId}`}
                    onClick={() => handleSelectPreset(presetId)}
                    className={cn(
                      'flex cursor-pointer select-none flex-col gap-1 rounded-lg border p-2.5 text-left transition-all',
                      active
                        ? isHighRisk
                          ? 'border-warn bg-warn/10 font-semibold text-warn shadow-2xs ring-1 ring-warn/30'
                          : 'border-accent bg-accent/10 font-semibold text-accent shadow-2xs ring-1 ring-accent/30'
                        : 'border-line/70 bg-panel text-ink hover:border-line hover:bg-panel-2'
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-ink">{meta.name}</span>
                      {meta.badge && (
                        <Badge tone={active ? (isHighRisk ? 'warn' : 'accent') : 'neutral'} size="mini" dot={false}>
                          {meta.badge}
                        </Badge>
                      )}
                    </div>
                    <span className="line-clamp-2 text-[11px] font-normal leading-tight text-ink-soft">{meta.desc}</span>
                  </button>
                )
              })}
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
                          const markedForTaskCount = getWorkdeskTaskMarks(task.id).length
                          return (
                            <div
                              key={task.id}
                              data-testid={`workdesk-program-task-row-${task.id}`}
                              className="flex items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-[var(--overlay-06)]"
                            >
                              <Link
                                href={modeHref(`/settings/workdesk/${encodeURIComponent(task.id)}`)}
                                className="group min-w-0 flex-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={cn(
                                      'truncate text-xs font-medium group-hover:text-accent transition-colors',
                                      enabled ? 'text-ink' : 'text-ink-soft line-through decoration-ink-soft/40'
                                    )}
                                  >
                                    {title}
                                  </span>
                                  {markedForTaskCount > 0 && (
                                    <Badge tone="warn" size="mini" dot={false}>
                                      {t('workdesk.programTasks.taskMarkedCountBadge' as MessageKey, { count: markedForTaskCount }) || `${markedForTaskCount} marked`}
                                    </Badge>
                                  )}
                                </div>
                                <div className="line-clamp-1 text-[11px] text-ink-soft">{summary}</div>
                              </Link>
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
          {ignoredCount > 0 && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/60 bg-paper-2/60 px-3 py-2 text-[11px] text-ink-soft"
              data-testid="workdesk-ignored-targets-bar"
            >
              <span className="inline-flex items-center gap-1.5">
                <LuEyeOff className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                <span>
                  {t('workdesk.programTasks.ignoredReposHint' as MessageKey, { count: ignoredCount }) || `${ignoredCount} repo(s) with invalid/archived remotes are auto-ignored`}
                </span>
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                data-testid="workdesk-clear-ignored-btn"
                onClick={() => {
                  void workdeskEngine.clearIgnoredTargets()
                  notify.info(t('workdesk.programTasks.ignoredClearedToast' as MessageKey) || 'Cleared ignored remote targets and re-scanning')
                }}
              >
                <LuRotateCcw className="size-3" aria-hidden="true" />
                <span>{t('workdesk.programTasks.clearIgnoredBtn' as MessageKey) || 'Reset & Re-check'}</span>
              </Button>
            </div>
          )}
        </div>
      </SettingsSectionCard>

      <Modal
        open={confirmAutonomousOpen}
        onClose={() => setConfirmAutonomousOpen(false)}
        title={t('workdesk.programTasks.autonomousConfirmTitle' as MessageKey) || 'Enable Full Autonomous Mode?'}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" size="sm" variant="default" onClick={() => setConfirmAutonomousOpen(false)} data-testid="workdesk-autonomous-cancel-btn">
              {t('common.cancel') || 'Cancel'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="warn"
              data-modal-initial="confirm"
              data-testid="workdesk-autonomous-confirm-btn"
              onClick={() => {
                commitPreset('autonomous')
                setConfirmAutonomousOpen(false)
              }}
            >
              {t('workdesk.programTasks.autonomousConfirmBtn' as MessageKey) || 'Acknowledge Risk & Enable Full Auto'}
            </Button>
          </div>
        }
      >
        <div className="flex items-start gap-2.5 text-xs leading-relaxed text-ink-soft">
          <LuShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
          <p className="m-0">{t('workdesk.programTasks.autonomousConfirmDesc' as MessageKey)}</p>
        </div>
      </Modal>
    </>
  )
}
