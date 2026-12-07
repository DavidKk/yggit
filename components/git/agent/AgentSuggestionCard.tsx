'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuCheck, LuPlay, LuSearch, LuSparkles, LuTrash2, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Spinner } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { branchAuditProjectValue } from '@/lib/agent/page-capabilities'
import type { AgentPersistedSuggestionCard } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

import { BranchCandidateChecklist } from './BranchCandidateChecklist'
import { BranchFilterRefineForm, buildRefinedBranchAuditArgs } from './BranchFilterRefineForm'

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
  const initialFilterText = useMemo(() => filterPrompt?.patterns?.join(', ') || filterPrompt?.query || '', [filterPrompt])
  const [refineFilterText, setRefineFilterText] = useState(initialFilterText)
  const [refineFilterKind, setRefineFilterKind] = useState<'local' | 'remote' | 'all'>(() => filterPrompt?.kind ?? 'all')

  useEffect(() => {
    setSelectedCandidateIds(allCandidateIds)
  }, [suggestionCard.id, candidateSignature, allCandidateIds])

  useEffect(() => {
    setRefineFilterText(initialFilterText)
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
      if (actionKind === 'refine_branch_filter' && filterPrompt) {
        await agent.triggerSuggestionAction(messageId, actionId, selectedProject || undefined, {
          branchFilter: buildRefinedBranchAuditArgs(filterPrompt, refineFilterText, refineFilterKind),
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

      {!isTriggered && filterPrompt && (
        <BranchFilterRefineForm
          prompt={filterPrompt}
          filterText={refineFilterText}
          filterKind={refineFilterKind}
          disabled={Boolean(runningActionId)}
          onFilterTextChange={setRefineFilterText}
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

          return (
            <Button
              key={action.id}
              type="button"
              size="sm"
              variant={wasChosen ? 'default' : variant}
              disabled={Boolean(runningActionId) || isTriggered || Boolean(action.pageCapability?.requiresSelection && !selectedProject) || noBranchesSelected}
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
