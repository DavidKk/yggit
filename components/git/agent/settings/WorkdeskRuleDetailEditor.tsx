'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import React, { useEffect, useRef, useState } from 'react'
import { LuArrowLeft, LuCheck, LuLayoutDashboard, LuLayoutGrid, LuPin, LuPlay, LuRadar, LuRefreshCw, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Form, FormActions, FormField, NumberSliderInput, SwitchToggle, TagInput, Textarea } from '@/components/sk'
import { useWorkdeskAgentTasks } from '@/components/workdesk/useWorkdeskAgentTasks'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { navigateToPreviousPage, withReturnTo } from '@/lib/navigation/detail-return'
import { listSkills, subscribeSkills } from '@/lib/skills/storage'
import type { AwarenessEventKind, SkillDescriptor } from '@/lib/skills/types'
import { cn } from '@/lib/utils'
import { type AgentTaskCategory, cleanScopeList, findWorkdeskTaskForSkill, inferWorkdeskDefaultsForSkill, resolveLocalizedPresetWatchCopy } from '@/lib/workdesk/agent-tasks'

import { SettingsSectionCard } from './SettingsSectionCard'
import { WorkdeskTaskProjectMarksCard } from './WorkdeskTaskProjectMarksCard'

const LANE_OPTIONS: Array<{ id: AgentTaskCategory; key: MessageKey }> = [
  { id: 'branch', key: 'workdesk.lane.branch' },
  { id: 'merge', key: 'workdesk.lane.merge' },
  { id: 'standard', key: 'workdesk.lane.standard' },
  { id: 'review', key: 'workdesk.lane.review' },
]

const TRIGGER_EVENT_OPTIONS: Array<{ value: AwarenessEventKind; labelKey: MessageKey; fallback: string }> = [
  { value: 'revisit', labelKey: 'workdesk.awareness.eventRevisit' as MessageKey, fallback: 'Revisit' },
  { value: 'rewrite', labelKey: 'workdesk.awareness.eventRewrite' as MessageKey, fallback: 'Rewrite' },
  { value: 'sync', labelKey: 'workdesk.awareness.eventSync' as MessageKey, fallback: 'Sync' },
]

function resolveSkillAndTask(skills: SkillDescriptor[], agentTasks: ReturnType<typeof useWorkdeskAgentTasks>['agentTasks'], targetId: string) {
  for (const s of skills) {
    const linked = findWorkdeskTaskForSkill(s, agentTasks)
    if (s.id === targetId || linked?.id === targetId) {
      return { skill: s, task: linked }
    }
  }
  return { skill: undefined, task: agentTasks.find((item) => item.id === targetId) }
}

function ChipSelectorRow({ icon, label, options }: { icon: React.ReactNode; label: string; options: Array<{ id: string; text: string; active: boolean; onClick: () => void }> }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line/60 bg-panel-2/40 px-3 py-2.5">
      {icon}
      <span className="text-[11px] font-medium text-ink-soft mr-1">{label}:</span>
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={opt.onClick}
          className={cn(
            'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
            opt.active ? 'border-accent/50 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft hover:text-ink'
          )}
        >
          {opt.text}
        </button>
      ))}
    </div>
  )
}

interface WorkdeskRuleDetailEditorProps {
  targetId: string
}

export function WorkdeskRuleDetailEditor({ targetId }: WorkdeskRuleDetailEditorProps) {
  const t = useT()
  const tRef = useRef(t)
  tRef.current = t
  const router = useRouter()
  const searchParams = useSearchParams()
  const modeHref = useModeHref()
  const notify = useNotification()

  const [skills, setSkills] = useState<SkillDescriptor[]>([])
  const [skillsLoading, setSkillsLoading] = useState(true)
  const { agentTasks, loading: tasksLoading, createTask, updateTask, runTask } = useWorkdeskAgentTasks()

  useEffect(() => {
    let active = true
    const load = async () => {
      setSkillsLoading(true)
      try {
        const list = await listSkills()
        if (active) setSkills(list)
      } finally {
        if (active) setSkillsLoading(false)
      }
    }
    void load()
    const unsub = subscribeSkills(() => void load())
    return () => {
      active = false
      unsub()
    }
  }, [])

  const { skill, task } = resolveSkillAndTask(skills, agentTasks, targetId)

  const [enabledOnWorkdesk, setEnabledOnWorkdesk] = useState(true)
  const [category, setCategory] = useState<AgentTaskCategory>('review')
  const [events, setEvents] = useState<AwarenessEventKind[]>(['revisit'])
  const [alwaysInclude, setAlwaysInclude] = useState(false)
  const [priority, setPriority] = useState(0)
  const [repoFilter, setRepoFilter] = useState<string[]>([])
  const [branchFilter, setBranchFilter] = useState<string[]>([])
  const [pathFilter, setPathFilter] = useState<string[]>([])
  const [instruction, setInstruction] = useState('')
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)

  useEffect(() => {
    if (task) {
      setEnabledOnWorkdesk(task.enabled)
      setCategory(task.category)
      setEvents(task.events?.length ? [...task.events] : ['revisit'])
      setAlwaysInclude(Boolean(task.alwaysInclude))
      setPriority(task.priority ?? 0)
      setRepoFilter(task.repoFilter?.length ? [...task.repoFilter] : [])
      setBranchFilter(task.branchFilter?.length ? [...task.branchFilter] : [])
      setPathFilter(task.pathFilter?.length ? [...task.pathFilter] : [])
      const localizedTask = resolveLocalizedPresetWatchCopy(task, (key) => tRef.current(key as MessageKey))
      setInstruction(localizedTask.instruction || skill?.compactHint || skill?.description || '')
      return
    }
    if (skill) {
      const defaults = inferWorkdeskDefaultsForSkill(skill)
      setEnabledOnWorkdesk(false)
      setCategory(defaults.category)
      setEvents(defaults.events || ['revisit'])
      setAlwaysInclude(Boolean(defaults.alwaysInclude))
      setPriority(defaults.priority ?? 0)
      setRepoFilter(defaults.repoFilter?.length ? [...defaults.repoFilter] : [])
      setBranchFilter(defaults.branchFilter?.length ? [...defaults.branchFilter] : [])
      setPathFilter(defaults.pathFilter?.length ? [...defaults.pathFilter] : [])
      setInstruction(defaults.instruction)
    }
  }, [skill, task])

  if (skillsLoading || (tasksLoading && !skill && !task)) {
    return (
      <div className="flex items-center justify-center p-12 text-xs text-ink-soft">
        <LuRefreshCw className="size-4 animate-spin mr-2 text-accent" />
        <span>{t('common.loading') || 'Loading…'}</span>
      </div>
    )
  }

  if (!skill && !task) {
    return (
      <SettingsSectionCard title={t('workdesk.customTasks.modalTitle' as MessageKey) || 'Workdesk Tasks & Triggers'}>
        <div className="py-6 text-center text-xs text-ink-soft">{t('workdesk.ui.taskNotFound' as MessageKey)}</div>
      </SettingsSectionCard>
    )
  }

  const resolvedCopy = resolveLocalizedPresetWatchCopy(
    {
      presetId: skill?.presetId || task?.presetId,
      skillId: skill?.id || task?.skillId,
      isCustomized: Boolean(skill?.isCustomized ?? task?.isCustomized),
      title: skill?.name || task?.title || targetId,
      description: skill?.description || task?.description || '',
      instruction: task?.instruction || skill?.compactHint || skill?.description || '',
    },
    (key) => t(key as MessageKey)
  )
  const displayTitle = resolvedCopy.title || targetId
  const displayDesc = resolvedCopy.description || ''

  const toggleTriggerEvent = (ev: AwarenessEventKind) => {
    setEvents((prev) => (prev.includes(ev) ? prev.filter((item) => item !== ev) : [...prev, ev]))
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = {
        ...(skill ? { skillId: skill.id } : {}),
        category,
        instruction: instruction.trim() || skill?.compactHint || skill?.description || displayTitle,
        events,
        alwaysInclude,
        priority,
        repoFilter: cleanScopeList(repoFilter),
        branchFilter: cleanScopeList(branchFilter),
        pathFilter: cleanScopeList(pathFilter),
        enabled: enabledOnWorkdesk,
      }
      if (task) {
        await updateTask(task.id, payload)
      } else if (skill) {
        await createTask({
          ...payload,
          origin: skill.presetId || skill.source.type === 'builtin' ? 'preset' : 'user',
          presetId: skill.presetId,
          title: skill.name,
          description: skill.description,
        })
      }
      notify.success(t('workdesk.customTasks.updatedToast' as MessageKey) || 'Workdesk configuration saved')
      navigateToPreviousPage({ router, searchParams, fallbackHref: modeHref('/settings/workdesk') })
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('workdesk.customTasks.actionFailedToast' as MessageKey) || 'Action failed')
    } finally {
      setSaving(false)
    }
  }

  const handleRun = async () => {
    if (!task || running) return
    setRunning(true)
    try {
      const res = await runTask(task.id)
      const count = res.matches?.length ?? 0
      notify.success(t('workdesk.customTasks.runDoneToast' as MessageKey, { count }) || `Check completed (${count} matches)`)
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('workdesk.customTasks.actionFailedToast' as MessageKey) || 'Action failed')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-3">
        <SettingsSectionCard
          title={
            <div className="flex items-center gap-2">
              <LuLayoutDashboard className="size-4 text-accent" aria-hidden="true" />
              <span>{displayTitle}</span>
              <Badge tone={enabledOnWorkdesk ? 'accent' : 'neutral'} size="mini">
                {enabledOnWorkdesk ? t('workdesk.customTasks.workdeskActiveBadge' as MessageKey) || 'Active' : t('gitAgent.skillDisabled') || 'Disabled'}
              </Badge>
            </div>
          }
          description={displayDesc}
          titleAction={<SwitchToggle checked={enabledOnWorkdesk} size="sm" onCheckedChange={setEnabledOnWorkdesk} aria-label={`Enable Workdesk for ${displayTitle}`} />}
        >
          <div className="flex flex-col gap-3 text-xs text-ink">
            {/* Board lane & Detection trigger timing share identical chip row styling */}
            <ChipSelectorRow
              icon={<LuLayoutGrid className="size-3.5 text-accent" aria-hidden="true" />}
              label={t('workdesk.customTasks.fieldCategory' as MessageKey)}
              options={LANE_OPTIONS.map((lane) => ({
                id: lane.id,
                text: t(lane.key),
                active: category === lane.id,
                onClick: () => setCategory(lane.id),
              }))}
            />

            <ChipSelectorRow
              icon={<LuRadar className="size-3.5 text-accent" aria-hidden="true" />}
              label={t('workdesk.awareness.eventsLabel' as MessageKey)}
              options={TRIGGER_EVENT_OPTIONS.map((opt) => ({
                id: opt.value,
                text: t(opt.labelKey) || opt.fallback,
                active: events.includes(opt.value),
                onClick: () => toggleTriggerEvent(opt.value),
              }))}
            />

            {/* Briefing options with dedicated title + description via FormField */}
            <FormField
              layout="horizontal"
              align="center"
              controlAlign="end"
              className="rounded-lg border border-line/50 bg-panel-2/30 px-3 py-2"
              label={
                <span className="inline-flex items-center gap-1.5">
                  <LuPin className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span>{t('workdesk.awareness.alwaysIncludeLabel' as MessageKey)}</span>
                </span>
              }
              description={t('workdesk.awareness.alwaysIncludeHint' as MessageKey)}
            >
              <SwitchToggle checked={alwaysInclude} size="sm" onCheckedChange={setAlwaysInclude} aria-label={t('workdesk.awareness.alwaysIncludeLabel' as MessageKey)} />
            </FormField>

            <FormField
              layout="horizontal"
              align="center"
              controlAlign="end"
              className="rounded-lg border border-line/50 bg-panel-2/30 px-3 py-2"
              htmlFor="workdesk-rule-priority"
              label={t('workdesk.awareness.priorityLabel' as MessageKey)}
              description={t('workdesk.awareness.priorityDesc' as MessageKey)}
            >
              <NumberSliderInput id="workdesk-rule-priority" min={0} max={10} step={1} value={priority} onValueChange={setPriority} className="w-28" />
            </FormField>

            {/* Each TagInput filter occupies a full single row so tags never crowd */}
            <FormField
              layout="vertical"
              htmlFor="workdesk-rule-repo"
              label={t('workdesk.customTasks.fieldRepoFilter' as MessageKey)}
              description={t('workdesk.customTasks.fieldRepoFilterDesc' as MessageKey)}
            >
              <TagInput id="workdesk-rule-repo" compact value={repoFilter} onChange={setRepoFilter} placeholder="checkout-*, admin" />
            </FormField>

            <FormField
              layout="vertical"
              htmlFor="workdesk-rule-branch"
              label={t('workdesk.customTasks.fieldBranchFilter' as MessageKey)}
              description={t('workdesk.customTasks.fieldBranchFilterDesc' as MessageKey)}
            >
              <TagInput id="workdesk-rule-branch" compact value={branchFilter} onChange={setBranchFilter} placeholder="release/*, main" />
            </FormField>

            <FormField
              layout="vertical"
              htmlFor="workdesk-rule-path"
              label={t('workdesk.customTasks.fieldPathFilter' as MessageKey)}
              description={t('workdesk.customTasks.fieldPathFilterDesc' as MessageKey)}
            >
              <TagInput id="workdesk-rule-path" compact value={pathFilter} onChange={setPathFilter} placeholder="migrations/, src/payment/" />
            </FormField>

            <FormField
              layout="vertical"
              htmlFor="workdesk-rule-instruction"
              label={t('workdesk.customTasks.fieldInstruction' as MessageKey)}
              description={t('workdesk.customTasks.fieldInstructionDesc' as MessageKey)}
            >
              <Textarea
                id="workdesk-rule-instruction"
                fullWidth
                rows={3}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder={t('workdesk.customTasks.fieldInstructionPlaceholder' as MessageKey)}
              />
            </FormField>

            <FormActions className="justify-between border-t border-line/60 pt-3">
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant="default" data-testid="workdesk-detail-back-to-list-btn" onClick={() => router.replace(modeHref('/settings/workdesk'))}>
                  <LuArrowLeft className="size-3.5 mr-1" aria-hidden="true" />
                  <span>{t('workdesk.customTasks.backToListBtn' as MessageKey) || 'Back to List'}</span>
                </Button>
                {skill && (
                  <Link href={withReturnTo(modeHref(`/settings/skills/${encodeURIComponent(skill.id)}`), modeHref(`/settings/workdesk/${encodeURIComponent(targetId)}`))}>
                    <Button type="button" size="sm" variant="default">
                      <LuSparkles className="size-3.5 mr-1" aria-hidden="true" />
                      <span>{t('workdesk.customTasks.manageSkillsBtn' as MessageKey) || 'Manage Skills'}</span>
                    </Button>
                  </Link>
                )}
              </div>
              <div className="flex items-center gap-2">
                {task && enabledOnWorkdesk && (
                  <Button type="button" size="sm" variant="default" loading={running} onClick={() => void handleRun()}>
                    <LuPlay className="size-3.5 mr-1" aria-hidden="true" />
                    <span>{t('workdesk.customTasks.runBtn' as MessageKey)}</span>
                  </Button>
                )}
                <Button type="submit" size="sm" variant="accent" loading={saving}>
                  <LuCheck className="size-3.5 mr-1" aria-hidden="true" />
                  <span>{t('workdesk.customTasks.saveBtn' as MessageKey)}</span>
                </Button>
              </div>
            </FormActions>
          </div>
        </SettingsSectionCard>
      </Form>
      <WorkdeskTaskProjectMarksCard taskId={task?.id || targetId} />
    </div>
  )
}
