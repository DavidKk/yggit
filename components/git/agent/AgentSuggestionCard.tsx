'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuCheck, LuExternalLink, LuFolderGit2, LuGitBranch, LuLayoutGrid, LuPlay, LuSearch, LuSlidersHorizontal, LuSparkles, LuTerminal, LuTrash2, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Checkbox, Radio, Spinner } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { branchAuditProjectValue } from '@/lib/agent/page-capabilities'
import { buildApplyProjectGroupingArgs, deriveGroupingCardDataFromCard } from '@/lib/agent/project-grouping-card'
import type { AgentPersistedSuggestionCard, AgentProjectGroupingCardData, AgentSuggestionNavigationLink } from '@/lib/agent/types'
import { driverModeFromPathname, stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import { AgentMessageQuote } from './AgentMessageQuote'
import { BranchCandidateChecklist } from './BranchCandidateChecklist'
import { BranchFilterRefineForm, buildRefinedBranchAuditArgs } from './BranchFilterRefineForm'
import { BranchTargetPickerList } from './BranchTargetPickerList'
import { ProjectCandidateChecklist } from './ProjectCandidateChecklist'
import { ProjectGroupingBoard } from './ProjectGroupingBoard'

interface Props {
  messageId: string
  suggestionCard: AgentPersistedSuggestionCard
  sourceQuote?: AgentPersistedSuggestionCard['sourceQuote']
  hideSourceQuote?: boolean
  compact?: boolean
  className?: string
}

export function AgentSuggestionCard({ messageId, suggestionCard, sourceQuote, hideSourceQuote = false, compact = false, className }: Props) {
  const t = useT()
  const agent = useOptionalAgent()
  const [runningActionId, setRunningActionId] = useState<string | null>(null)
  const [selectedProject, setSelectedProject] = useState('')
  const branchCandidates = useMemo(() => suggestionCard.branchCandidates ?? [], [suggestionCard.branchCandidates])
  const projectCandidates = useMemo(() => suggestionCard.projectCandidates ?? [], [suggestionCard.projectCandidates])
  const selectableProjectIds = useMemo(() => {
    const operable = projectCandidates.filter((item) => item.operable !== false)
    return (operable.length > 0 ? operable : projectCandidates).map((item) => item.id)
  }, [projectCandidates])
  const allCandidateIds = useMemo(() => [...branchCandidates.map((item) => item.id), ...selectableProjectIds], [branchCandidates, selectableProjectIds])
  const candidateSignature = useMemo(() => allCandidateIds.join('\n'), [allCandidateIds])
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>(() => allCandidateIds)
  const filterPrompt = suggestionCard.branchFilterPrompt
  const targetPicker = suggestionCard.branchTargetPicker
  const targetPickerOptionSet = useMemo(() => {
    if (!targetPicker) return null
    return new Set([...targetPicker.candidates, ...(targetPicker.allBranches ?? [])].map((b) => b.trim()).filter(Boolean))
  }, [targetPicker])
  const initialFilterText = useMemo(() => filterPrompt?.patterns?.join(', ') || filterPrompt?.query || '', [filterPrompt])
  const [refineFilterText, setRefineFilterText] = useState(initialFilterText)
  const refineDraftRef = useRef('')
  const [refineFilterKind, setRefineFilterKind] = useState<'local' | 'remote' | 'all'>(() => filterPrompt?.kind ?? 'all')
  const [selectedTargetBranch, setSelectedTargetBranch] = useState('')
  const derivedGroupingPlan = useMemo(() => deriveGroupingCardDataFromCard(suggestionCard), [suggestionCard])
  const [groupingPlanDraft, setGroupingPlanDraft] = useState<AgentProjectGroupingCardData | null>(() => derivedGroupingPlan)
  const hasBranchChecklist = branchCandidates.length > 0
  const hasProjectChecklist = projectCandidates.length > 0
  const choiceMode: 'single' | 'multiple' | null = useMemo(() => {
    if (groupingPlanDraft || filterPrompt || targetPicker || hasBranchChecklist || hasProjectChecklist) return null
    if (suggestionCard.actions.length < 2) return null
    if (suggestionCard.selectionMode === 'multiple') return 'multiple'
    if (suggestionCard.selectionMode === 'single' || suggestionCard.actions.every((action) => action.kind === 'send_prompt')) return 'single'
    return null
  }, [filterPrompt, groupingPlanDraft, hasBranchChecklist, hasProjectChecklist, suggestionCard.actions, suggestionCard.selectionMode, targetPicker])
  const [selectedChoiceIds, setSelectedChoiceIds] = useState<string[]>(() => (choiceMode === 'single' && suggestionCard.actions[0] ? [suggestionCard.actions[0].id] : []))
  const [customReplyText, setCustomReplyText] = useState(() => suggestionCard.customReply || '')
  const customInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setSelectedCandidateIds(allCandidateIds)
  }, [suggestionCard.id, candidateSignature, allCandidateIds])

  useEffect(() => {
    setSelectedTargetBranch('')
  }, [suggestionCard.id])

  useEffect(() => {
    setGroupingPlanDraft(derivedGroupingPlan)
  }, [suggestionCard.id, derivedGroupingPlan])

  useEffect(() => {
    setRefineFilterText(initialFilterText)
    refineDraftRef.current = ''
    setRefineFilterKind(filterPrompt?.kind ?? 'all')
  }, [suggestionCard.id, initialFilterText, filterPrompt?.kind])

  useEffect(() => {
    setSelectedChoiceIds(choiceMode === 'single' && suggestionCard.actions[0] ? [suggestionCard.actions[0].id] : [])
    setCustomReplyText(suggestionCard.customReply || '')
  }, [suggestionCard.id, suggestionCard.customReply, choiceMode, suggestionCard.actions])

  const selectedSet = useMemo(() => new Set(selectedCandidateIds), [selectedCandidateIds])
  const selectedChoiceSet = useMemo(() => new Set(selectedChoiceIds), [selectedChoiceIds])
  const updatePlanInContext = agent?.updateSuggestionCardPlan
  const handleGroupingPlanChange = useCallback(
    (nextPlan: AgentProjectGroupingCardData) => {
      setGroupingPlanDraft(nextPlan)
      updatePlanInContext?.(messageId, nextPlan)
    },
    [messageId, updatePlanInContext]
  )
  const effectiveGroupingArgs = useMemo(() => (groupingPlanDraft ? buildApplyProjectGroupingArgs(groupingPlanDraft) : null), [groupingPlanDraft])

  if (suggestionCard.status === 'dismissed') {
    return (
      <div
        className={cn(
          'flex min-w-0 max-w-full items-center justify-between gap-2 overflow-hidden rounded-lg border border-line/60 bg-paper-2/60 px-2.5 py-1.5 text-[11px] text-ink-soft',
          className
        )}
      >
        <span className="truncate">
          {suggestionCard.title} · {t('gitAgent.suggestionDismissedLabel') || 'Ignored'}
        </span>
      </div>
    )
  }

  const isTriggered = suggestionCard.status === 'triggered'
  const navigationLinks = suggestionCard.navigationLinks ?? []
  const hasActions = suggestionCard.actions.length > 0

  const resolveNavHref = (rawHref: string): string => {
    const stripped = stripLocalPrefix(rawHref)
    if (stripped === '/' || /^\/(?:workdesk|git|settings|import|privacy|admin)(?:\/|$|\?)/.test(stripped)) {
      const pathname = typeof window !== 'undefined' ? window.location.pathname : ''
      return withDriverModePath(rawHref, driverModeFromPathname(pathname))
    }
    return rawHref
  }

  const renderNavIcon = (icon?: AgentSuggestionNavigationLink['icon']) => {
    if (icon === 'branch') return <LuGitBranch className="size-3 shrink-0" aria-hidden="true" />
    if (icon === 'repo') return <LuFolderGit2 className="size-3 shrink-0" aria-hidden="true" />
    if (icon === 'logs') return <LuTerminal className="size-3 shrink-0" aria-hidden="true" />
    if (icon === 'settings') return <LuSlidersHorizontal className="size-3 shrink-0" aria-hidden="true" />
    return <LuLayoutGrid className="size-3 shrink-0" aria-hidden="true" />
  }

  const pageCapability = suggestionCard.actions.find((action) => action.pageCapability)?.pageCapability
  const selection = pageCapability?.requiresSelection ? pageCapability : undefined

  const toggleAllCandidates = () => {
    setSelectedCandidateIds((prev) => (prev.length === allCandidateIds.length ? [] : allCandidateIds))
  }

  const toggleCandidateId = (id: string) => {
    setSelectedCandidateIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const toggleChoiceId = (id: string) => {
    if (choiceMode === 'single') {
      setSelectedChoiceIds([id])
      if (id === '__custom__') {
        queueMicrotask(() => customInputRef.current?.focus())
      }
      return
    }
    setSelectedChoiceIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      if (id === '__custom__' && !prev.includes(id)) {
        queueMicrotask(() => customInputRef.current?.focus())
      }
      return next
    })
  }

  const isCustomSelected = isTriggered ? suggestionCard.triggeredActionId === '__custom__' : selectedChoiceSet.has('__custom__')
  const trimmedCustomReply = customReplyText.trim()
  const canConfirmChoices =
    selectedChoiceIds.length > 0 &&
    !(selectedChoiceIds.length === 1 && selectedChoiceSet.has('__custom__') && !trimmedCustomReply) &&
    !(selectedChoiceSet.has('__custom__') && !trimmedCustomReply && choiceMode === 'single')

  const handleConfirmChoices = async () => {
    if (runningActionId || isTriggered || !agent?.triggerSuggestionAction || !choiceMode || !canConfirmChoices) return
    const pickedActions = suggestionCard.actions.filter((action) => selectedChoiceSet.has(action.id))
    const includeCustom = selectedChoiceSet.has('__custom__') && Boolean(trimmedCustomReply)

    if (includeCustom && pickedActions.length === 0) {
      setRunningActionId('__custom__')
      try {
        await agent.triggerSuggestionAction(messageId, '__custom__', selectedProject || undefined, {
          customPrompt: trimmedCustomReply,
        })
      } finally {
        setRunningActionId(null)
      }
      return
    }

    if (includeCustom && pickedActions.length > 0) {
      const combinedPrompt = [...pickedActions.map((a) => (a.kind === 'send_prompt' && a.prompt ? a.prompt : a.label)), trimmedCustomReply].join('；')
      setRunningActionId('__custom__')
      try {
        await agent.triggerSuggestionAction(messageId, '__custom__', selectedProject || undefined, {
          customPrompt: combinedPrompt,
        })
      } finally {
        setRunningActionId(null)
      }
      return
    }

    if (pickedActions.length === 0) return
    if (pickedActions.length === 1) {
      const only = pickedActions[0]
      await handleActionClick(only.id, only.kind, only.toolName)
      return
    }
    if (pickedActions.every((a) => a.kind === 'send_prompt' && a.prompt)) {
      const combinedPrompt = pickedActions.map((a) => a.prompt!.trim()).join('\n')
      setRunningActionId(pickedActions[0].id)
      try {
        await agent.triggerSuggestionAction(messageId, '__custom__', selectedProject || undefined, {
          customPrompt: combinedPrompt,
        })
      } finally {
        setRunningActionId(null)
      }
      return
    }
    setRunningActionId(pickedActions[0].id)
    try {
      for (const action of pickedActions) {
        await agent.triggerSuggestionAction(messageId, action.id, selectedProject || undefined)
      }
    } finally {
      setRunningActionId(null)
    }
  }

  const handleActionClick = async (actionId: string, actionKind: string, toolName?: string) => {
    if (runningActionId || isTriggered || !agent?.triggerSuggestionAction) return
    setRunningActionId(actionId)
    try {
      if (actionKind === 'select_branch_target' && targetPicker) {
        const picked = selectedTargetBranch.trim()
        if (!picked) return
        await agent.triggerSuggestionAction(messageId, actionId, selectedProject || undefined, {
          selectedBranch: picked,
        })
        return
      }
      if (actionKind === 'refine_branch_filter' && filterPrompt) {
        const combinedInput = [refineFilterText, refineDraftRef.current].filter((v) => v.trim()).join(', ')
        await agent.triggerSuggestionAction(messageId, actionId, selectedProject || undefined, {
          branchFilter: buildRefinedBranchAuditArgs(filterPrompt, combinedInput, refineFilterKind),
        })
        return
      }
      if (toolName === 'apply_project_grouping' && groupingPlanDraft) {
        if (!effectiveGroupingArgs || effectiveGroupingArgs.moves.length === 0) return
        await agent.triggerSuggestionAction(messageId, actionId, selectedProject || undefined, {
          projectGroupingPlan: groupingPlanDraft,
        })
        return
      }
      const options =
        (hasBranchChecklist && toolName === 'yggit_cleanup_branches') || (hasProjectChecklist && toolName === 'execute_workdesk_batch')
          ? { selectedIds: selectedCandidateIds }
          : undefined
      if (options) {
        await agent.triggerSuggestionAction(messageId, actionId, selectedProject || undefined, options)
      } else if (selectedProject) {
        await agent.triggerSuggestionAction(messageId, actionId, selectedProject)
      } else {
        await agent.triggerSuggestionAction(messageId, actionId)
      }
    } finally {
      setRunningActionId(null)
    }
  }

  const cardTitle =
    !isTriggered && effectiveGroupingArgs
      ? t('gitAgent.projectGroupingCardTitle', { count: effectiveGroupingArgs.moves.length, groups: effectiveGroupingArgs.groupsToCreate.length })
      : suggestionCard.title
  const cardReason =
    !isTriggered && effectiveGroupingArgs
      ? t('gitAgent.projectGroupingCardReason', { count: effectiveGroupingArgs.moves.length, groups: effectiveGroupingArgs.groupsToCreate.length })
      : suggestionCard.reason

  const effectiveSourceQuote = hideSourceQuote ? undefined : (sourceQuote ?? suggestionCard.sourceQuote)

  return (
    <div className={cn('flex min-w-0 max-w-full flex-col gap-1', className)}>
      {effectiveSourceQuote && <AgentMessageQuote quote={effectiveSourceQuote} align="start" />}
      <div
        id={`agent-card-${suggestionCard.id}`}
        data-testid="agent-suggestion-card"
        className={cn('flex min-w-0 max-w-full flex-col gap-2 overflow-hidden rounded-lg border border-accent/25 bg-accent/5 p-2.5 text-xs text-ink shadow-xs', compact && 'p-2')}
      >
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-ink">
            <LuSparkles className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="break-words [overflow-wrap:anywhere]">{cardTitle}</span>
          </div>
          {!isTriggered && hasActions && agent?.dismissSuggestionCard && (
            <button
              type="button"
              disabled={Boolean(pageCapability && runningActionId)}
              onClick={() => agent.dismissSuggestionCard?.(messageId)}
              aria-label={t('gitAgent.suggestionDismissBtn') || 'Dismiss recommendation'}
              title={t('gitAgent.suggestionDismissBtn') || 'Dismiss recommendation'}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink transition-colors cursor-pointer"
            >
              <LuX className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {cardReason && <p className="text-[11px] leading-relaxed text-ink-soft break-words [overflow-wrap:anywhere]">{cardReason}</p>}

        {groupingPlanDraft && (
          <ProjectGroupingBoard
            plan={groupingPlanDraft}
            compact={compact}
            selectionMode="checkbox"
            readonly={isTriggered}
            disabled={Boolean(runningActionId)}
            onChange={handleGroupingPlanChange}
          />
        )}

        {!isTriggered && hasBranchChecklist && (
          <BranchCandidateChecklist
            candidates={branchCandidates}
            selectedSet={selectedSet}
            disabled={Boolean(runningActionId)}
            onToggleAll={toggleAllCandidates}
            onToggleItem={toggleCandidateId}
          />
        )}

        {!isTriggered && hasProjectChecklist && (
          <ProjectCandidateChecklist
            candidates={projectCandidates}
            selectedSet={selectedSet}
            disabled={Boolean(runningActionId)}
            onToggleAll={toggleAllCandidates}
            onToggleItem={toggleCandidateId}
          />
        )}

        {!isTriggered && targetPicker && (
          <BranchTargetPickerList picker={targetPicker} selectedBranch={selectedTargetBranch} disabled={Boolean(runningActionId)} onSelect={setSelectedTargetBranch} />
        )}
        {isTriggered && (targetPicker?.selectedBranch?.trim() || selectedTargetBranch.trim()) && (
          <div
            data-testid="confirmed-target-branch"
            className="inline-flex max-w-full items-center gap-1.5 self-start rounded border border-accent/30 bg-paper/80 px-2 py-1 text-[11px] font-mono text-ink"
          >
            <LuGitBranch className="size-3 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate">{targetPicker?.selectedBranch?.trim() || selectedTargetBranch.trim()}</span>
          </div>
        )}

        {!isTriggered && filterPrompt && (
          <BranchFilterRefineForm
            prompt={filterPrompt}
            filterText={refineFilterText}
            filterKind={refineFilterKind}
            disabled={Boolean(runningActionId)}
            onFilterTextChange={setRefineFilterText}
            onDraftChange={(draft) => {
              refineDraftRef.current = draft
            }}
            onFilterKindChange={setRefineFilterKind}
          />
        )}

        {!isTriggered && selection && (
          <select
            aria-label={t('gitAgent.branchAudit.selectProject')}
            className="w-full rounded border border-line bg-paper px-2 py-1 text-xs text-ink"
            disabled={Boolean(runningActionId)}
            value={selectedProject}
            onChange={(event) => setSelectedProject(event.target.value)}
          >
            <option value="">{t('gitAgent.branchAudit.selectProject')}</option>
            {selection.projects.map((project) => (
              <option key={branchAuditProjectValue(project)} value={branchAuditProjectValue(project)}>
                {project.name} · {project.checkout}
              </option>
            ))}
          </select>
        )}

        {hasActions && choiceMode ? (
          <div className="flex flex-col gap-1.5 pt-0.5">
            <div className={cn('flex flex-col gap-1', isTriggered && 'pointer-events-none')} role={choiceMode === 'single' ? 'radiogroup' : 'group'} aria-label={cardTitle}>
              {suggestionCard.actions.map((action) => {
                const checked = isTriggered ? suggestionCard.triggeredActionId === action.id : selectedChoiceSet.has(action.id)
                const tone = action.tone === 'danger' ? 'fail' : 'accent'
                return (
                  <div
                    key={action.id}
                    className={cn(
                      'flex min-w-0 items-center rounded-md border text-[11px] transition-colors',
                      checked ? 'border-accent/45 bg-accent/10 text-ink' : 'border-line bg-paper text-ink-soft',
                      !isTriggered && !checked && 'hover:border-accent/30 hover:text-ink',
                      isTriggered && !checked && 'opacity-55'
                    )}
                  >
                    {choiceMode === 'single' ? (
                      <Radio
                        name={`suggestion-choice-${suggestionCard.id}`}
                        size="sm"
                        tone={tone}
                        checked={checked}
                        disabled={Boolean(runningActionId) || isTriggered}
                        onSelect={() => toggleChoiceId(action.id)}
                        label={action.label}
                        labelClassName="text-[11px] text-ink break-words [overflow-wrap:anywhere]"
                        className="w-full px-2.5 py-1.5"
                      />
                    ) : (
                      <Checkbox
                        size="sm"
                        tone={tone}
                        checked={checked}
                        disabled={Boolean(runningActionId) || isTriggered}
                        onCheckedChange={() => toggleChoiceId(action.id)}
                        label={action.label}
                        labelClassName="text-[11px] text-ink break-words [overflow-wrap:anywhere]"
                        className="w-full px-2.5 py-1.5"
                      />
                    )}
                  </div>
                )
              })}
              <div
                className={cn(
                  'flex min-w-0 flex-col rounded-md border text-[11px] transition-colors',
                  isCustomSelected ? 'border-accent/45 bg-accent/10 text-ink' : 'border-line bg-paper text-ink-soft',
                  !isTriggered && !isCustomSelected && 'hover:border-accent/30 hover:text-ink',
                  isTriggered && !isCustomSelected && 'opacity-55'
                )}
              >
                {choiceMode === 'single' ? (
                  <Radio
                    name={`suggestion-choice-${suggestionCard.id}`}
                    size="sm"
                    tone="accent"
                    checked={isCustomSelected}
                    disabled={Boolean(runningActionId) || isTriggered}
                    onSelect={() => toggleChoiceId('__custom__')}
                    label={t('gitAgent.suggestionCustomOption') || 'Custom reply...'}
                    labelClassName="text-[11px] text-ink"
                    className="w-full px-2.5 py-1.5"
                  />
                ) : (
                  <Checkbox
                    size="sm"
                    tone="accent"
                    checked={isCustomSelected}
                    disabled={Boolean(runningActionId) || isTriggered}
                    onCheckedChange={() => toggleChoiceId('__custom__')}
                    label={t('gitAgent.suggestionCustomOption') || 'Custom reply...'}
                    labelClassName="text-[11px] text-ink"
                    className="w-full px-2.5 py-1.5"
                  />
                )}
                {isCustomSelected ? (
                  <div className="px-2.5 pb-2">
                    <input
                      ref={customInputRef}
                      data-testid="suggestion-custom-input"
                      type="text"
                      value={isTriggered ? suggestionCard.customReply || customReplyText : customReplyText}
                      disabled={Boolean(runningActionId) || isTriggered}
                      onChange={(e) => setCustomReplyText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing && canConfirmChoices) {
                          e.preventDefault()
                          void handleConfirmChoices()
                        }
                      }}
                      placeholder={t('gitAgent.suggestionCustomPlaceholder') || 'Enter your preference or instruction...'}
                      className="h-7 w-full rounded border border-line bg-paper px-2 text-[11px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                ) : null}
              </div>
            </div>
            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              {!isTriggered && agent?.dismissSuggestionCard ? (
                <Button
                  type="button"
                  size="sm"
                  variant="default"
                  disabled={Boolean(runningActionId)}
                  onClick={() => agent.dismissSuggestionCard?.(messageId)}
                  className="h-7 px-2.5 text-[11px]"
                >
                  <span>{t('gitAgent.suggestionSkipBtn') || 'Skip'}</span>
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant={isTriggered ? 'default' : 'accent'}
                disabled={Boolean(runningActionId) || isTriggered || !canConfirmChoices || Boolean(selection && !selectedProject)}
                onClick={() => void handleConfirmChoices()}
                className="h-7 gap-1 px-3 text-[11px]"
              >
                {runningActionId ? <Spinner className="size-3 shrink-0" /> : <LuCheck className="size-3 shrink-0" aria-hidden="true" />}
                <span>
                  {choiceMode === 'multiple' && !isTriggered && selectedChoiceIds.length > 0
                    ? `${t('gitAgent.suggestionConfirmBtn') || 'Confirm'} (${selectedChoiceIds.length})`
                    : t('gitAgent.suggestionConfirmBtn') || 'Confirm'}
                </span>
              </Button>
            </div>
          </div>
        ) : hasActions ? (
          <div className={cn('flex flex-wrap items-center gap-1.5 pt-0.5', groupingPlanDraft && 'justify-end')}>
            {suggestionCard.actions.map((action) => {
              const isRunning = runningActionId === action.id
              const wasChosen = isTriggered && suggestionCard.triggeredActionId === action.id
              const variant = action.tone === 'danger' ? 'outline-fail' : action.tone === 'neutral' ? 'default' : 'accent'
              const Icon = wasChosen ? LuCheck : action.kind === 'refine_branch_filter' ? LuSearch : action.tone === 'danger' ? LuTrash2 : LuPlay
              const noBranchesSelected = hasBranchChecklist && action.toolName === 'yggit_cleanup_branches' && selectedCandidateIds.length === 0
              const noProjectsSelected = hasProjectChecklist && action.toolName === 'execute_workdesk_batch' && selectedCandidateIds.length === 0
              const noGroupingMoves = action.toolName === 'apply_project_grouping' && (!effectiveGroupingArgs || effectiveGroupingArgs.moves.length === 0)
              const actionLabel =
                !isTriggered && action.toolName === 'apply_project_grouping' && effectiveGroupingArgs
                  ? t('gitAgent.projectGroupingApplyAction', { count: effectiveGroupingArgs.moves.length })
                  : action.label
              const trimmedTarget = selectedTargetBranch.trim()
              const noTargetBranchSelected =
                action.kind === 'select_branch_target' && (!trimmedTarget || (Boolean(targetPickerOptionSet?.size) && !targetPickerOptionSet!.has(trimmedTarget)))

              return (
                <Button
                  key={action.id}
                  type="button"
                  size="sm"
                  variant={wasChosen ? 'default' : variant}
                  disabled={
                    Boolean(runningActionId) ||
                    isTriggered ||
                    Boolean(action.pageCapability?.requiresSelection && !selectedProject) ||
                    noBranchesSelected ||
                    noProjectsSelected ||
                    noGroupingMoves ||
                    noTargetBranchSelected
                  }
                  onClick={() => void handleActionClick(action.id, action.kind, action.toolName)}
                  className="h-7 gap-1 px-2.5 text-[11px]"
                >
                  {isRunning ? <Spinner className="size-3 shrink-0" /> : <Icon className="size-3 shrink-0" aria-hidden="true" />}
                  <span>{actionLabel}</span>
                </Button>
              )
            })}
          </div>
        ) : null}

        {navigationLinks.length > 0 && (
          <div data-testid="agent-suggestion-nav-links" className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {navigationLinks.map((link) => {
              const resolvedHref = resolveNavHref(link.href)
              const linkLabel = link.labelKey ? t(link.labelKey as MessageKey, link.labelParams) || link.label : link.label
              return (
                <Link
                  key={link.id}
                  href={resolvedHref}
                  target={link.icon === 'logs' ? '_blank' : undefined}
                  rel={link.icon === 'logs' ? 'noopener noreferrer' : undefined}
                  className={cn(
                    'inline-flex h-7 max-w-full items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition-colors',
                    link.primary ? 'border-accent/40 bg-accent/12 text-accent hover:bg-accent/20' : 'border-line bg-paper text-ink hover:border-accent/45 hover:text-accent'
                  )}
                >
                  {renderNavIcon(link.icon)}
                  <span className="truncate">{linkLabel}</span>
                  <LuExternalLink className="size-2.5 shrink-0 opacity-65" aria-hidden="true" />
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
