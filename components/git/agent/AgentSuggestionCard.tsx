'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { LuCheck, LuGitBranch, LuPlay, LuSearch, LuSparkles, LuTrash2, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Spinner } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { branchAuditProjectValue } from '@/lib/agent/page-capabilities'
import type { AgentPersistedSuggestionCard } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

import { BranchCandidateChecklist } from './BranchCandidateChecklist'
import { BranchFilterRefineForm, buildRefinedBranchAuditArgs } from './BranchFilterRefineForm'
import { BranchTargetPickerList } from './BranchTargetPickerList'

interface Props {
  messageId: string
  suggestionCard: AgentPersistedSuggestionCard
  compact?: boolean
  className?: string
}

export function AgentSuggestionCard({ messageId, suggestionCard, compact = false, className }: Props) {
  const t = useT()
  const agent = useOptionalAgent()
  const [runningActionId, setRunningActionId] = useState<string | null>(null)
  const [selectedProject, setSelectedProject] = useState('')
  const branchCandidates = useMemo(() => suggestionCard.branchCandidates ?? [], [suggestionCard.branchCandidates])
  const allCandidateIds = useMemo(() => branchCandidates.map((item) => item.id), [branchCandidates])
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

  useEffect(() => {
    setSelectedCandidateIds(allCandidateIds)
  }, [suggestionCard.id, candidateSignature, allCandidateIds])

  useEffect(() => {
    setSelectedTargetBranch('')
  }, [suggestionCard.id])

  useEffect(() => {
    setRefineFilterText(initialFilterText)
    refineDraftRef.current = ''
    setRefineFilterKind(filterPrompt?.kind ?? 'all')
  }, [suggestionCard.id, initialFilterText, filterPrompt?.kind])

  const selectedSet = useMemo(() => new Set(selectedCandidateIds), [selectedCandidateIds])
  const hasBranchChecklist = branchCandidates.length > 0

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
  const pageCapability = suggestionCard.actions.find((action) => action.pageCapability)?.pageCapability
  const selection = pageCapability?.requiresSelection ? pageCapability : undefined

  const toggleAllCandidates = () => {
    setSelectedCandidateIds((prev) => (prev.length === allCandidateIds.length ? [] : allCandidateIds))
  }

  const toggleCandidateId = (id: string) => {
    setSelectedCandidateIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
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
      const options = hasBranchChecklist && toolName === 'yggit_cleanup_branches' ? { selectedIds: selectedCandidateIds } : undefined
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

  return (
    <div
      data-testid="agent-suggestion-card"
      className={cn(
        'flex min-w-0 max-w-full flex-col gap-2 overflow-hidden rounded-lg border border-accent/25 bg-accent/5 p-2.5 text-xs text-ink shadow-xs',
        compact && 'p-2',
        className
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-ink">
          <LuSparkles className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="break-words [overflow-wrap:anywhere]">{suggestionCard.title}</span>
        </div>
        {!isTriggered && agent?.dismissSuggestionCard && (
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

      {suggestionCard.reason && <p className="text-[11px] leading-relaxed text-ink-soft break-words [overflow-wrap:anywhere]">{suggestionCard.reason}</p>}

      {!isTriggered && hasBranchChecklist && (
        <BranchCandidateChecklist
          candidates={branchCandidates}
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

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        {suggestionCard.actions.map((action) => {
          const isRunning = runningActionId === action.id
          const wasChosen = isTriggered && suggestionCard.triggeredActionId === action.id
          const variant = action.tone === 'danger' ? 'outline-fail' : action.tone === 'neutral' ? 'default' : 'accent'
          const Icon = wasChosen ? LuCheck : action.kind === 'refine_branch_filter' ? LuSearch : action.tone === 'danger' ? LuTrash2 : LuPlay
          const noBranchesSelected = hasBranchChecklist && action.toolName === 'yggit_cleanup_branches' && selectedCandidateIds.length === 0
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
                Boolean(runningActionId) || isTriggered || Boolean(action.pageCapability?.requiresSelection && !selectedProject) || noBranchesSelected || noTargetBranchSelected
              }
              onClick={() => void handleActionClick(action.id, action.kind, action.toolName)}
              className="h-7 gap-1 px-2.5 text-[11px]"
            >
              {isRunning ? <Spinner className="size-3 shrink-0" /> : <Icon className="size-3 shrink-0" aria-hidden="true" />}
              <span>{action.label}</span>
            </Button>
          )
        })}
      </div>
    </div>
  )
}
