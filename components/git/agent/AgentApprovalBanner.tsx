'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuArchive, LuCheck, LuFolderGit2, LuGitBranch, LuPlay, LuShieldAlert, LuShieldCheck, LuSquare, LuTerminal, LuZap } from 'react-icons/lu'

import { StashTooltipContent } from '@/components/git/sidebar/StashTooltipContent'
import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Checkbox, type CheckboxTone, Spinner, Tooltip } from '@/components/sk'
import { useAgent } from '@/lib/agent/agent-context'
import { formatReadonlyApprovalSummary, summarizeStructuredToolCall } from '@/lib/agent/approval-summary'
import { buildApplyProjectGroupingArgs } from '@/lib/agent/project-grouping-card'
import type { SpotlightProjectTarget } from '@/lib/agent/project-route-resolver'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { formatConciseStashLabel } from '@/lib/agent/stash-audit-helper'
import type { AgentPersistedApprovalCard, AgentProjectGroupingCardData } from '@/lib/agent/types'
import type { GitStash } from '@/lib/git/types'
import { cn } from '@/lib/utils'
import { formatBatchItemMarkdownLine } from '@/lib/workdesk/batch-queue-types'

import { AgentFormattedMessage } from './AgentFormattedMessage'
import { AgentMessageQuote } from './AgentMessageQuote'
import { ApprovalItemChecklistRows } from './ApprovalItemChecklist'
import { BranchCandidateRows } from './BranchCandidateChecklist'
import { ProjectCandidateRows } from './ProjectCandidateChecklist'
import { ProjectGroupingBoard } from './ProjectGroupingBoard'

interface Props {
  compact?: boolean
  className?: string
  messageId?: string
  approvalCard?: AgentPersistedApprovalCard
  hideSourceQuote?: boolean
}

const EMPTY_SELECTED_SET = new Set<string>()

function isStructuredToolPreview(preview?: string): boolean {
  const trimmed = typeof preview === 'string' ? preview.trim() : ''
  if (!trimmed) return false
  return /^[a-z][a-z0-9_]*\([\s\S]*\)$/i.test(trimmed)
}

function resolveDisplayApprovalSummary(summary: string, tool?: string, args?: Record<string, unknown>): string {
  const trimmed = typeof summary === 'string' ? summary.trim() : ''
  if (!trimmed || /^Execute\s+[a-z0-9_]+$/i.test(trimmed)) {
    if (tool) {
      const summarized = summarizeStructuredToolCall(tool, args ?? {})
      if (summarized?.summary) return summarized.summary
    }
    return formatReadonlyApprovalSummary()
  }
  return trimmed
}

export function AgentApprovalBanner({ compact = false, className, messageId, approvalCard, hideSourceQuote = false }: Props) {
  const t = useT()
  const { pendingApproval, resolvePendingApproval, resolveApprovalCard } = useAgent()
  const spotlight = useOptionalSpotlight()
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null)
  const activeApproval = approvalCard?.approval ?? (approvalCard ? null : pendingApproval)
  const isPersistedCard = Boolean(approvalCard && messageId)
  const cardStatus = approvalCard?.status ?? 'pending'
  const stashCandidates = useMemo(() => activeApproval?.stashCandidates ?? [], [activeApproval?.stashCandidates])
  const branchCandidates = useMemo(() => activeApproval?.branchCandidates ?? [], [activeApproval?.branchCandidates])
  const projectCandidates = useMemo(() => activeApproval?.projectCandidates ?? [], [activeApproval?.projectCandidates])
  const itemCandidates = useMemo(() => activeApproval?.itemCandidates ?? [], [activeApproval?.itemCandidates])
  const groupingPreviewPlan = useMemo<AgentProjectGroupingCardData | null>(() => {
    if (activeApproval?.groupingPreview?.items?.length) return activeApproval.groupingPreview
    if (activeApproval?.tool !== 'apply_project_grouping') return null
    const rawMoves = activeApproval.args?.moves
    if (!Array.isArray(rawMoves) || rawMoves.length === 0) return null
    const items = rawMoves
      .filter((m): m is { projectId: string; targetGroup: string } =>
        Boolean(m && typeof m === 'object' && typeof (m as { projectId?: unknown }).projectId === 'string' && typeof (m as { targetGroup?: unknown }).targetGroup === 'string')
      )
      .map((m, index) => ({
        projectId: m.projectId,
        projectName: m.projectId,
        currentGroup: '',
        targetGroup: m.targetGroup,
        originalTargetGroup: m.targetGroup,
        originalIndex: index,
        excluded: false,
      }))
    return items.length > 0 ? { totalProjects: items.length, items } : null
  }, [activeApproval])
  const selectableProjectIds = useMemo(() => {
    const operable = projectCandidates.filter((item) => item.operable !== false)
    return (operable.length > 0 ? operable : projectCandidates).map((item) => item.id)
  }, [projectCandidates])
  const defaultSelectedProjectIds = useMemo(() => {
    const operable = projectCandidates.filter((item) => item.operable !== false)
    const preferred = operable.filter((item) => item.defaultSelected !== false)
    if (preferred.length > 0) return preferred.map((item) => item.id)
    return (operable.length > 0 ? operable : projectCandidates).map((item) => item.id)
  }, [projectCandidates])
  const allCandidateIds = useMemo(
    () => [...stashCandidates.map((item) => item.id), ...branchCandidates.map((item) => item.id), ...selectableProjectIds, ...itemCandidates.map((item) => item.id)],
    [branchCandidates, itemCandidates, selectableProjectIds, stashCandidates]
  )
  const defaultSelectedCandidateIds = useMemo(
    () => [...stashCandidates.map((item) => item.id), ...branchCandidates.map((item) => item.id), ...defaultSelectedProjectIds, ...itemCandidates.map((item) => item.id)],
    [branchCandidates, defaultSelectedProjectIds, itemCandidates, stashCandidates]
  )
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([])
  const [groupingDraft, setGroupingDraft] = useState<AgentProjectGroupingCardData | null>(null)
  const activeGroupingPlan = groupingDraft ?? groupingPreviewPlan
  const effectiveGroupingArgs = useMemo(() => (activeGroupingPlan ? buildApplyProjectGroupingArgs(activeGroupingPlan) : null), [activeGroupingPlan])
  const selectedSet = new Set(selectedCandidateIds)
  const totalCandidates = allCandidateIds.length
  const selectedCount = allCandidateIds.filter((id) => selectedSet.has(id)).length
  const allCandidatesSelected = totalCandidates > 0 && selectedCount === totalCandidates
  const partiallySelected = selectedCount > 0 && selectedCount < totalCandidates

  useEffect(() => {
    setSelectedCandidateIds(approvalCard?.selectedIds ?? defaultSelectedCandidateIds)
  }, [activeApproval?.id, approvalCard?.selectedIds, defaultSelectedCandidateIds])

  useEffect(() => {
    setGroupingDraft(null)
  }, [activeApproval?.id])

  if (!activeApproval) return null

  const isDestructive = activeApproval.risk === 'destructive'
  const isReadonly = activeApproval.risk === 'readonly'
  const isCalmCard = Boolean(activeGroupingPlan) && !isDestructive
  const checkboxTone: CheckboxTone = isDestructive ? 'fail' : isCalmCard ? 'accent' : 'warn'
  const riskLabel = isDestructive ? t('gitAgent.approvalRiskDestructive') : isReadonly ? t('gitAgent.approvalRiskReadonly') : t('gitAgent.approvalRiskWrite')
  const steps = activeApproval.steps && activeApproval.steps.length > 1 ? activeApproval.steps : null
  const askCount = steps ? steps.filter((step) => step.decision === 'ask').length : 1
  const hasStashChecklist = stashCandidates.length > 0
  const hasBranchChecklist = branchCandidates.length > 0
  const hasProjectChecklist = projectCandidates.length > 0
  const hasItemChecklist = itemCandidates.length > 0
  const hasChecklist = hasStashChecklist || hasBranchChecklist || hasProjectChecklist || hasItemChecklist
  const missingBranchPreview = (activeApproval.tool === 'yggit_cleanup_branches' || steps?.some((step) => step.tool === 'yggit_cleanup_branches')) && !hasBranchChecklist

  const toggleCandidateId = (id: string) => {
    setSelectedCandidateIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const locateItem = (e: React.MouseEvent, section: 'stash' | 'local' | 'remote', id: string) => {
    e.preventDefault()
    e.stopPropagation()
    if (spotlight?.locateSidebarItem) {
      spotlight.locateSidebarItem(section, id)
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:locate_sidebar_item', { detail: { section, id } }))
    }
  }

  const handleDecision = async (approved: boolean, extraOptions?: { pilotLimit?: number; resumeRepoIds?: string[]; resumeItemIds?: string[]; selectedIds?: string[] }) => {
    if (submitting) return
    setSubmitting(approved ? 'approve' : 'deny')
    try {
      const groupingSelectedIds = activeGroupingPlan && effectiveGroupingArgs ? effectiveGroupingArgs.moves.map((m) => m.projectId) : undefined
      const baseOptions =
        approved && hasChecklist ? { selectedIds: extraOptions?.selectedIds ?? selectedCandidateIds } : approved && groupingSelectedIds ? { selectedIds: groupingSelectedIds } : {}
      const mergedOptions =
        approved && (hasChecklist || Boolean(groupingSelectedIds) || extraOptions)
          ? {
              ...baseOptions,
              ...(extraOptions ?? {}),
            }
          : undefined
      if (isPersistedCard && messageId && resolveApprovalCard) {
        await resolveApprovalCard(messageId, approved, mergedOptions)
      } else if (mergedOptions) {
        await resolvePendingApproval(approved, mergedOptions)
      } else {
        await resolvePendingApproval(approved)
      }
    } finally {
      setSubmitting(null)
    }
  }

  const handleStopBatch = async () => {
    if (!isPersistedCard || !messageId || !resolveApprovalCard) return
    await resolveApprovalCard(messageId, true, { stop: true })
  }

  const displaySummary = resolveDisplayApprovalSummary(activeApproval.summary, activeApproval.tool, activeApproval.args)

  if (isPersistedCard && approvalCard?.batchProgress?.phase === 'running') {
    const progress = approvalCard.batchProgress
    const liveProjects = approvalCard.projectResults ?? []
    const runningLabel = t('gitAgent.approvalBatchRunning', {
      done: String(progress.completed),
      total: String(progress.total),
    })
    return (
      <div
        id={`agent-card-${activeApproval.id}`}
        className={cn('flex min-w-0 max-w-full flex-col gap-2 overflow-hidden rounded-xl border border-accent/40 bg-panel-2/70 p-2.5 text-xs', className)}
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-ink">
            <LuShieldCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate" title={displaySummary}>
              {displaySummary}
            </span>
          </div>
          <Badge className="shrink-0" tone="accent" loading>
            <span>{runningLabel}</span>
          </Badge>
        </div>
        {liveProjects.length > 0 ? (
          <div className="max-h-56 divide-y divide-line/60 overflow-y-auto rounded-lg border border-line/70 bg-panel/80">
            <ProjectCandidateRows candidates={liveProjects} selectedSet={EMPTY_SELECTED_SET} selectable={false} />
          </div>
        ) : null}
        <div className="flex items-center justify-end gap-2 pt-0.5">
          <Button type="button" size="sm" variant="neutral" onClick={() => void handleStopBatch()}>
            <LuSquare className="size-3" aria-hidden="true" />
            <span>{t('gitAgent.approvalStopBatch')}</span>
          </Button>
        </div>
      </div>
    )
  }

  if (isPersistedCard && cardStatus !== 'pending') {
    const projectResultsList = approvalCard?.projectResults ?? []
    const hasSucceededProject = projectResultsList.some((p) => p.status === 'succeeded' || p.status === 'already_up_to_date') || (approvalCard?.batchProgress?.succeeded ?? 0) > 0
    const hasFailedProject = projectResultsList.some((p) => p.status === 'failed')
    const hasSkippedProject = projectResultsList.some((p) => p.status === 'skipped')
    const rawResultSummary = approvalCard?.resultSummary?.trim() || ''
    const summaryIndicatesAllFailed =
      projectResultsList.length === 0 &&
      /(?:成功\s*0\s*个|0\s+succeeded)/i.test(rawResultSummary) &&
      /(?:失败|failed|无效|无拉取权限|远端仓库不存在|认证失效|网络连接异常|分支历史已分叉|not allowed)/i.test(rawResultSummary)

    const pausedBatch = approvalCard?.batchProgress?.phase === 'paused' ? approvalCard.batchProgress : null
    const remainingRepoIds = pausedBatch?.remainingRepoIds ?? []
    const remainingCount = pausedBatch?.remainingCount ?? remainingRepoIds.length
    const isPausedWithRemaining = Boolean(pausedBatch && remainingRepoIds.length > 0)
    const effectiveError = cardStatus === 'error' || (!isPausedWithRemaining && hasFailedProject && !hasSucceededProject) || summaryIndicatesAllFailed
    const effectivePartialWarn = !effectiveError && (isPausedWithRemaining || (cardStatus === 'approved' && (hasFailedProject || hasSkippedProject)))
    const statusTone = effectiveError ? 'fail' : effectivePartialWarn ? 'warn' : cardStatus === 'rejected' ? 'neutral' : 'ok'
    const statusLabel = effectiveError
      ? t('gitAgent.approvalCardStatusError') || 'Failed'
      : cardStatus === 'rejected'
        ? t('gitAgent.approvalCardStatusRejected') || 'Rejected'
        : t('gitAgent.approvalCardStatusApproved') || 'Executed'
    const selectedSetResolved = new Set(approvalCard?.selectedIds ?? allCandidateIds)
    const deferredTierCandidates =
      !isPausedWithRemaining && cardStatus === 'approved' ? projectCandidates.filter((c) => c.operable !== false && !selectedSetResolved.has(c.id)) : []
    const deferredTierRepoIds = Array.from(new Set(deferredTierCandidates.map((c) => c.repoId).filter(Boolean)))
    const deferredTierItemIds = Array.from(new Set(deferredTierCandidates.flatMap((c) => c.itemIds ?? []).filter(Boolean)))
    const resolvedStashItems = cardStatus === 'approved' ? stashCandidates.filter((c) => selectedSetResolved.has(c.id)) : []
    const resolvedBranchItems = cardStatus === 'approved' ? branchCandidates.filter((c) => selectedSetResolved.has(c.id)) : []
    const resolvedProjectHints: SpotlightProjectTarget[] = (projectResultsList.length > 0 ? projectResultsList : projectCandidates).map((item) => ({
      id: item.repoId || item.id,
      name: item.name,
      ...(item.remoteUrl ? { httpsUrl: item.remoteUrl } : {}),
      ...(item.localPath ? { localPath: item.localPath } : {}),
      ...(item.status ? { status: item.status } : {}),
    }))
    const fallbackProjectMarkdown =
      !rawResultSummary && cardStatus !== 'rejected' && projectResultsList.length > 0
        ? projectResultsList
            .map((item) =>
              formatBatchItemMarkdownLine({
                repoAlias: item.name,
                branch: item.branch,
                reasonMessage: item.reasonMessage,
                suggestion: item.suggestion,
              })
            )
            .join('\n')
        : ''
    const displayResultContent = rawResultSummary || fallbackProjectMarkdown || (effectiveError ? t('gitAgent.agentErrGeneric') : '')
    const isAutoReceipt = activeApproval.id.startsWith('auto_app_')
    return (
      <div className={cn('flex min-w-0 max-w-full flex-col gap-1', className)}>
        {!hideSourceQuote && approvalCard?.sourceQuote && <AgentMessageQuote quote={approvalCard.sourceQuote} align="start" />}
        <div
          id={`agent-card-${activeApproval.id}`}
          className={cn(
            'flex min-w-0 max-w-full flex-col gap-1.5 overflow-hidden rounded-xl border p-2.5 text-xs',
            isAutoReceipt ? 'border-info/30 bg-info/[0.04]' : 'border-line/80 bg-panel-2/60'
          )}
        >
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-ink">
              {isAutoReceipt ? (
                <LuZap className="size-3.5 shrink-0 text-info" aria-hidden="true" />
              ) : (
                <LuShieldCheck className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
              )}
              <span className="truncate" title={displaySummary}>
                {displaySummary}
              </span>
            </div>
            <Badge className="shrink-0" tone={statusTone}>
              {statusLabel}
            </Badge>
          </div>
          {resolvedStashItems.length > 0 ? (
            <ul className="space-y-0.5 pl-5 text-[11px] text-ink-soft list-disc">
              {resolvedStashItems.map((item) => (
                <li key={item.id} className="truncate">
                  {formatConciseStashLabel(item.subject, item.sourceBranch, item.id)}
                </li>
              ))}
            </ul>
          ) : resolvedBranchItems.length > 0 ? (
            <ul className="space-y-0.5 pl-5 text-[11px] text-ink-soft list-disc">
              {resolvedBranchItems.map((item) => (
                <li key={item.id} className="truncate font-mono">
                  {item.name}
                </li>
              ))}
            </ul>
          ) : displayResultContent && displayResultContent !== statusLabel.trim() ? (
            <div className={cn('text-[11px] leading-relaxed', effectiveError && projectResultsList.length === 0 && !summaryIndicatesAllFailed ? 'text-fail' : 'text-ink-soft')}>
              <AgentFormattedMessage content={displayResultContent} projectHints={resolvedProjectHints} />
            </div>
          ) : null}
          {isPausedWithRemaining ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2">
              <span className="text-[11px] font-medium text-warn">
                {pausedBatch?.pauseReason === 'pilot'
                  ? t('gitAgent.approvalBatchPausedPilot', { count: String(remainingCount) })
                  : pausedBatch?.pauseReason === 'rate_limited'
                    ? t('gitAgent.approvalBatchPausedRateLimit', { count: String(remainingCount) })
                    : t('gitAgent.approvalBatchPausedStopped', { count: String(remainingCount) })}
              </span>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {remainingCount > 5 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="neutral"
                    disabled={submitting !== null}
                    onClick={() => void handleDecision(true, { pilotLimit: 5, resumeRepoIds: remainingRepoIds })}
                  >
                    <span>{t('gitAgent.approvalContinueNext', { count: '5' })}</span>
                  </Button>
                ) : null}
                <Button type="button" size="sm" variant="accent" disabled={submitting !== null} onClick={() => void handleDecision(true, { resumeRepoIds: remainingRepoIds })}>
                  <LuPlay className="size-3" aria-hidden="true" />
                  <span>{t('gitAgent.approvalContinueRemaining', { count: String(remainingCount) })}</span>
                </Button>
              </div>
            </div>
          ) : deferredTierCandidates.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2">
              <span className="text-[11px] font-medium text-warn">{t('gitAgent.approvalBatchNextTierReady', { count: String(deferredTierCandidates.length) })}</span>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {deferredTierRepoIds.length > 5 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="neutral"
                    disabled={submitting !== null}
                    onClick={() =>
                      void handleDecision(true, {
                        pilotLimit: 5,
                        selectedIds: deferredTierCandidates.map((c) => c.id),
                        resumeRepoIds: deferredTierRepoIds,
                        resumeItemIds: deferredTierItemIds,
                      })
                    }
                  >
                    <span>{t('gitAgent.approvalContinueNext', { count: '5' })}</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="accent"
                  disabled={submitting !== null}
                  onClick={() =>
                    void handleDecision(true, {
                      selectedIds: deferredTierCandidates.map((c) => c.id),
                      resumeRepoIds: deferredTierRepoIds,
                      resumeItemIds: deferredTierItemIds,
                    })
                  }
                >
                  <LuPlay className="size-3" aria-hidden="true" />
                  <span>{t('gitAgent.approvalContinueNextTier', { count: String(deferredTierCandidates.length) })}</span>
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      id={`agent-card-${activeApproval.id}`}
      role="alertdialog"
      aria-label={t('gitAgent.approvalTitle')}
      className={cn(
        'flex min-w-0 max-w-full flex-col gap-2 overflow-hidden rounded-xl border p-3 text-xs shadow-xs',
        isDestructive ? 'border-fail/40 bg-fail/10' : isCalmCard ? 'border-line bg-panel' : 'border-warn/40 bg-warn/10',
        compact && 'p-2.5',
        className
      )}
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-ink">
          {isDestructive ? (
            <LuShieldAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
          ) : (
            <LuShieldCheck className={cn('size-3.5 shrink-0', isCalmCard ? 'text-accent' : 'text-warn')} aria-hidden="true" />
          )}
          <span className="truncate">{t('gitAgent.approvalTitle')}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {activeApproval.scope && (
            <Badge tone={activeApproval.scope === 'remote' ? 'warn' : 'neutral'}>
              {activeApproval.scope === 'remote' ? t('gitAgent.approvalScopeRemote') : t('gitAgent.approvalScopeLocal')}
            </Badge>
          )}
          <Badge tone={isDestructive ? 'fail' : isReadonly || isCalmCard ? 'accent' : 'warn'}>{riskLabel}</Badge>
        </div>
      </div>

      {missingBranchPreview ? (
        <p className="text-[11px] leading-relaxed text-ink-soft break-words [overflow-wrap:anywhere]">{t('gitAgent.branchAudit.cleanupPreviewUnavailable')}</p>
      ) : steps || !hasBranchChecklist ? (
        <p className="text-[11px] leading-relaxed text-ink-soft break-words [overflow-wrap:anywhere]">
          {steps ? t('gitAgent.approvalBatchSummary', { count: steps.length, askCount }) : displaySummary}
        </p>
      ) : null}

      {hasBranchChecklist && approvalCard?.repo && (
        <p className="truncate text-[11px] text-ink-soft" title={approvalCard.repo}>
          {t('gitAgent.branchAudit.cleanupRepository', { repo: approvalCard.repo })}
        </p>
      )}

      {activeGroupingPlan && <ProjectGroupingBoard plan={activeGroupingPlan} compact selectionMode="checkbox" disabled={submitting !== null} onChange={setGroupingDraft} />}

      {hasChecklist && (
        <div className="overflow-hidden rounded-lg border border-line/70 bg-panel">
          <div className="flex items-center justify-between border-b border-line bg-panel-2/60 px-2.5 py-1.5 text-[11px] text-ink-soft">
            <Checkbox
              size="sm"
              tone={checkboxTone}
              checked={allCandidatesSelected}
              indeterminate={partiallySelected}
              disabled={submitting !== null}
              aria-label={t('gitAgent.approvalStashSelectAll')}
              label={t('gitAgent.approvalStashSelectAll')}
              labelClassName="font-medium text-ink text-[11px]"
              onCheckedChange={() => {
                setSelectedCandidateIds(allCandidatesSelected ? [] : allCandidateIds)
              }}
            />
            <span className="inline-flex items-center gap-1 tabular-nums text-[11px] text-ink">
              {hasStashChecklist && (
                <>
                  <LuArchive className="size-3 text-ink" aria-hidden="true" />
                  <span>
                    {t('gitAgent.approvalStashPreviewTitle', { selected: stashCandidates.filter((item) => selectedSet.has(item.id)).length, total: stashCandidates.length })}
                  </span>
                </>
              )}
              {hasBranchChecklist && (
                <>
                  <LuGitBranch className="size-3 text-ink" aria-hidden="true" />
                  <span>
                    {t('gitAgent.approvalBranchPreviewTitle', { selected: branchCandidates.filter((item) => selectedSet.has(item.id)).length, total: branchCandidates.length })}
                  </span>
                </>
              )}
              {hasProjectChecklist && (
                <>
                  <LuFolderGit2 className="size-3 text-ink" aria-hidden="true" />
                  <span>
                    {t('gitAgent.approvalProjectPreviewTitle', {
                      selected: selectableProjectIds.filter((id) => selectedSet.has(id)).length,
                      total: selectableProjectIds.length,
                    })}
                  </span>
                </>
              )}
              {hasItemChecklist && !hasStashChecklist && !hasBranchChecklist && !hasProjectChecklist && (
                <span>{`${itemCandidates.filter((item) => selectedSet.has(item.id)).length}/${itemCandidates.length}`}</span>
              )}
            </span>
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-line/50">
            <ApprovalItemChecklistRows items={itemCandidates} selectedSet={selectedSet} disabled={submitting !== null} tone={checkboxTone} onToggle={toggleCandidateId} />
            {stashCandidates.map((item) => {
              const checked = selectedSet.has(item.id)
              const resolved = spotlight?.sidebarStashesMap?.get(item.id)
              const fullSubject = resolved?.subject?.trim() || item.subject?.trim() || item.id
              const displayName = formatConciseStashLabel(fullSubject, item.sourceBranch, item.id)
              const tooltipStash: GitStash = resolved ?? {
                name: item.id,
                hash: '',
                base: '',
                date: item.date || '',
                subject: item.subject || item.id,
              }
              const meta = [item.date, typeof item.ageDays === 'number' ? `${item.ageDays}d` : '', item.sourceBranch].filter(Boolean).join(' · ')
              const locateAria = t('gitAgent.locateStashTooltip', { stash: item.id }) || `Locate ${item.id} in Stash panel`
              return (
                <div key={item.id} className={cn('flex items-start gap-2 px-2.5 py-1.5 text-[11px] hover:bg-[var(--overlay-06)] transition-opacity', !checked && 'opacity-55')}>
                  <Checkbox
                    size="sm"
                    tone={checkboxTone}
                    checked={checked}
                    disabled={submitting !== null}
                    onCheckedChange={() => toggleCandidateId(item.id)}
                    aria-label={displayName}
                    className="mt-0.5 shrink-0"
                  />
                  <div className="min-w-0 flex-1 leading-tight">
                    <Tooltip content={<StashTooltipContent stash={tooltipStash} />} placement="left">
                      <button
                        type="button"
                        onClick={(e) => locateItem(e, 'stash', item.id)}
                        aria-label={locateAria}
                        className="block w-full truncate text-left font-medium text-ink underline decoration-ink/35 underline-offset-2 hover:text-ink/80 hover:decoration-ink transition-colors cursor-pointer"
                      >
                        {displayName}
                      </button>
                    </Tooltip>
                    <div className="truncate font-mono text-[10px] text-ink-soft mt-0.5">{meta}</div>
                  </div>
                </div>
              )
            })}
            <BranchCandidateRows candidates={branchCandidates} selectedSet={selectedSet} disabled={submitting !== null} tone={checkboxTone} onToggleItem={toggleCandidateId} />
            <ProjectCandidateRows candidates={projectCandidates} selectedSet={selectedSet} disabled={submitting !== null} tone={checkboxTone} onToggleItem={toggleCandidateId} />
          </div>
        </div>
      )}

      {steps ? (
        <ol className="flex flex-col gap-1.5 rounded-md border border-line/70 bg-panel p-2">
          {steps.map((step, idx) => {
            const stepRiskTone = step.risk === 'destructive' ? 'fail' : step.risk === 'readonly' ? 'accent' : 'warn'
            const isAskStep = step.decision === 'ask'
            const stepLabel =
              step.tool === 'run_git_command' || !isStructuredToolPreview(step.commandPreview) ? step.commandPreview || step.summary : step.summary || step.commandPreview
            return (
              <li
                key={`${step.tool}-${idx}`}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-1.5 rounded border px-2 py-1 text-[11px]',
                  isAskStep ? 'border-warn/50 bg-warn/10' : 'border-line/50 bg-panel-2/60'
                )}
              >
                <div className={cn('flex min-w-0 flex-1 items-center gap-1.5 text-ink break-words', !isStructuredToolPreview(stepLabel) && 'font-mono')}>
                  <span className="font-semibold text-ink">{idx + 1}.</span>
                  <span className="truncate">{stepLabel}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Badge tone={step.scope === 'remote' ? 'warn' : 'neutral'}>
                    {step.scope === 'remote' ? t('gitAgent.approvalScopeRemote') : t('gitAgent.approvalScopeLocal')}
                  </Badge>
                  <Badge tone={stepRiskTone}>{isAskStep ? t('gitAgent.approvalRuleAskBadge') : t('gitAgent.approvalRuleAutoBadge')}</Badge>
                </div>
              </li>
            )
          })}
        </ol>
      ) : activeApproval.commandPreview && !isStructuredToolPreview(activeApproval.commandPreview) && activeApproval.commandPreview !== activeApproval.summary ? (
        <div className="flex items-start gap-1.5 rounded-md border border-line/70 bg-panel px-2.5 py-1.5 font-mono text-[11px] text-ink break-all">
          <LuTerminal className="mt-0.5 size-3.5 shrink-0 text-ink" aria-hidden="true" />
          <span>{activeApproval.commandPreview}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
        <Button type="button" size="sm" variant="neutral" disabled={submitting !== null} onClick={() => void handleDecision(false)}>
          <span>{t('gitAgent.approvalDeny')}</span>
        </Button>
        {hasProjectChecklist &&
        isPersistedCard &&
        !hasStashChecklist &&
        !hasBranchChecklist &&
        new Set(projectCandidates.filter((c) => selectedSet.has(c.id)).map((c) => c.repoId)).size > 5 ? (
          <Button type="button" size="sm" variant="neutral" disabled={submitting !== null} onClick={() => void handleDecision(true, { pilotLimit: 5 })}>
            <span>{t('gitAgent.approvalRunPilot', { count: '5' })}</span>
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant={isDestructive ? 'fail' : 'accent'}
          disabled={
            submitting !== null ||
            missingBranchPreview ||
            (hasChecklist && selectedCount === 0) ||
            (Boolean(activeGroupingPlan) && (effectiveGroupingArgs?.moves.length ?? 0) === 0)
          }
          onClick={() => void handleDecision(true)}
        >
          {activeGroupingPlan && effectiveGroupingArgs ? (
            <>
              {submitting === 'approve' ? <Spinner className="size-3" /> : <LuCheck className="size-3.5" aria-hidden="true" />}
              <span>{t('gitAgent.projectGroupingApplyAction', { count: effectiveGroupingArgs.moves.length })}</span>
            </>
          ) : hasChecklist ? (
            <span>
              {(hasProjectChecklist || hasItemChecklist) && !hasStashChecklist && !hasBranchChecklist && !isDestructive
                ? t('gitAgent.approvalRunSelected') || 'Run selected'
                : t('gitAgent.approvalApproveSelected') || 'Delete'}
            </span>
          ) : (
            <>
              {submitting === 'approve' ? <Spinner className="size-3" /> : <LuCheck className="size-3.5" aria-hidden="true" />}
              <span>{t('gitAgent.approvalApprove')}</span>
            </>
          )}
        </Button>
      </div>
    </div>
  )
}
