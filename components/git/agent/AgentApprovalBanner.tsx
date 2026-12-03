'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { LuArchive, LuCheck, LuShieldAlert, LuShieldCheck, LuTerminal } from 'react-icons/lu'

import { StashTooltipContent } from '@/components/git/sidebar/StashTooltipContent'
import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Spinner, Tooltip } from '@/components/sk'
import { useAgent } from '@/lib/agent/agent-context'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { formatConciseStashLabel } from '@/lib/agent/stash-audit-helper'
import type { AgentPersistedApprovalCard } from '@/lib/agent/types'
import type { GitStash } from '@/lib/git/types'
import { cn } from '@/lib/utils'

interface Props {
  compact?: boolean
  className?: string
  messageId?: string
  approvalCard?: AgentPersistedApprovalCard
}

export function AgentApprovalBanner({ compact = false, className, messageId, approvalCard }: Props) {
  const t = useT()
  const { pendingApproval, resolvePendingApproval, resolveApprovalCard } = useAgent()
  const spotlight = useOptionalSpotlight()
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null)
  const activeApproval = approvalCard?.approval ?? (approvalCard ? null : pendingApproval)
  const isPersistedCard = Boolean(approvalCard && messageId)
  const cardStatus = approvalCard?.status ?? 'pending'
  const stashCandidates = useMemo(() => activeApproval?.stashCandidates ?? [], [activeApproval?.stashCandidates])
  const [selectedStashIds, setSelectedStashIds] = useState<string[]>([])
  const selectAllRef = useRef<HTMLInputElement | null>(null)
  const selectedSet = new Set(selectedStashIds)
  const selectedCount = stashCandidates.filter((item) => selectedSet.has(item.id)).length
  const allStashesSelected = stashCandidates.length > 0 && selectedCount === stashCandidates.length
  const partiallySelected = selectedCount > 0 && selectedCount < stashCandidates.length

  useEffect(() => {
    setSelectedStashIds(approvalCard?.selectedIds ?? stashCandidates.map((item) => item.id))
  }, [activeApproval?.id, approvalCard?.selectedIds, stashCandidates])

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = partiallySelected
    }
  }, [partiallySelected])

  if (!activeApproval) return null

  const isDestructive = activeApproval.risk === 'destructive'
  const isReadonly = activeApproval.risk === 'readonly'
  const riskLabel = isDestructive ? t('gitAgent.approvalRiskDestructive') : isReadonly ? t('gitAgent.approvalRiskReadonly') : t('gitAgent.approvalRiskWrite')
  const steps = activeApproval.steps && activeApproval.steps.length > 1 ? activeApproval.steps : null
  const askCount = steps ? steps.filter((step) => step.decision === 'ask').length : 1
  const hasStashChecklist = stashCandidates.length > 0

  const toggleStashId = (id: string) => {
    setSelectedStashIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const locateStash = (e: React.MouseEvent, stashId: string) => {
    e.preventDefault()
    e.stopPropagation()
    if (spotlight?.locateSidebarItem) {
      spotlight.locateSidebarItem('stash', stashId)
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:locate_sidebar_item', { detail: { section: 'stash', id: stashId } }))
    }
  }

  const handleDecision = async (approved: boolean) => {
    if (submitting) return
    setSubmitting(approved ? 'approve' : 'deny')
    try {
      const options = approved && hasStashChecklist ? { selectedIds: selectedStashIds } : undefined
      if (isPersistedCard && messageId && resolveApprovalCard) {
        await resolveApprovalCard(messageId, approved, options)
      } else if (options) {
        await resolvePendingApproval(approved, options)
      } else {
        await resolvePendingApproval(approved)
      }
    } finally {
      setSubmitting(null)
    }
  }

  if (isPersistedCard && cardStatus !== 'pending') {
    const statusTone = cardStatus === 'approved' ? 'ok' : cardStatus === 'rejected' ? 'neutral' : 'fail'
    const statusLabel =
      cardStatus === 'approved'
        ? t('gitAgent.approvalCardStatusApproved') || 'Executed'
        : cardStatus === 'rejected'
          ? t('gitAgent.approvalCardStatusRejected') || 'Rejected'
          : t('gitAgent.approvalCardStatusError') || 'Failed'
    const selectedSetResolved = new Set(approvalCard?.selectedIds ?? stashCandidates.map((c) => c.id))
    const resolvedStashItems = cardStatus === 'approved' ? stashCandidates.filter((c) => selectedSetResolved.has(c.id)) : []
    return (
      <div className={cn('flex flex-col gap-1.5 rounded-xl border border-line/80 bg-panel-2/60 p-2.5 text-xs', className)}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-medium text-ink">
            <LuShieldCheck className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
            <span className="truncate">{activeApproval.summary}</span>
          </div>
          <Badge tone={statusTone}>{statusLabel}</Badge>
        </div>
        {resolvedStashItems.length > 0 ? (
          <ul className="space-y-0.5 pl-5 text-[11px] text-ink-soft list-disc">
            {resolvedStashItems.map((item) => (
              <li key={item.id} className="truncate">
                {formatConciseStashLabel(item.subject, item.sourceBranch, item.id)}
              </li>
            ))}
          </ul>
        ) : (
          approvalCard?.resultSummary && <p className="text-[11px] text-ink-soft break-words">{approvalCard.resultSummary}</p>
        )}
      </div>
    )
  }

  return (
    <div
      role="alertdialog"
      aria-label={t('gitAgent.approvalTitle')}
      className={cn(
        'flex flex-col gap-2 rounded-xl border p-3 text-xs shadow-xs',
        isDestructive ? 'border-fail/40 bg-fail/10' : 'border-warn/40 bg-warn/10',
        compact && 'p-2.5',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-ink">
          {isDestructive ? (
            <LuShieldAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
          ) : (
            <LuShieldCheck className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
          )}
          <span>{t('gitAgent.approvalTitle')}</span>
        </div>
        <div className="flex items-center gap-1">
          {activeApproval.scope && (
            <Badge tone={activeApproval.scope === 'remote' ? 'warn' : 'neutral'}>
              {activeApproval.scope === 'remote' ? t('gitAgent.approvalScopeRemote') : t('gitAgent.approvalScopeLocal')}
            </Badge>
          )}
          <Badge tone={isDestructive ? 'fail' : isReadonly ? 'accent' : 'warn'}>{riskLabel}</Badge>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-ink-soft">{steps ? t('gitAgent.approvalBatchSummary', { count: steps.length, askCount }) : activeApproval.summary}</p>

      {hasStashChecklist && (
        <div className="overflow-hidden rounded-lg border border-line/70 bg-panel">
          <div className="flex items-center justify-between border-b border-line bg-panel-2/60 px-2.5 py-1.5 text-[11px] text-ink-soft">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium text-ink">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allStashesSelected}
                disabled={submitting !== null}
                aria-label={t('gitAgent.approvalStashSelectAll')}
                className="size-3.5 shrink-0 accent-[var(--fail)] cursor-pointer rounded"
                onChange={() => {
                  setSelectedStashIds(allStashesSelected ? [] : stashCandidates.map((item) => item.id))
                }}
              />
              <span>{t('gitAgent.approvalStashSelectAll')}</span>
            </label>
            <span className="inline-flex items-center gap-1 tabular-nums text-[11px] text-ink">
              <LuArchive className="size-3 text-ink" aria-hidden="true" />
              <span>{t('gitAgent.approvalStashPreviewTitle', { selected: selectedCount, total: stashCandidates.length })}</span>
            </span>
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-line/50">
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
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={submitting !== null}
                    onChange={() => toggleStashId(item.id)}
                    aria-label={displayName}
                    className="mt-0.5 size-3.5 shrink-0 accent-[var(--fail)] cursor-pointer rounded"
                  />
                  <div className="min-w-0 flex-1 leading-tight">
                    <Tooltip content={<StashTooltipContent stash={tooltipStash} />} placement="left">
                      <button
                        type="button"
                        onClick={(e) => locateStash(e, item.id)}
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
          </div>
        </div>
      )}

      {steps ? (
        <ol className="flex flex-col gap-1.5 rounded-md border border-line/70 bg-panel p-2">
          {steps.map((step, idx) => {
            const stepRiskTone = step.risk === 'destructive' ? 'fail' : step.risk === 'readonly' ? 'accent' : 'warn'
            const isAskStep = step.decision === 'ask'
            return (
              <li
                key={`${step.tool}-${idx}`}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-1.5 rounded border px-2 py-1 text-[11px]',
                  isAskStep ? 'border-warn/50 bg-warn/10' : 'border-line/50 bg-panel-2/60'
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-ink break-all">
                  <span className="font-semibold text-ink">{idx + 1}.</span>
                  <span className="truncate">{step.commandPreview}</span>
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
      ) : (
        <div className="flex items-start gap-1.5 rounded-md border border-line/70 bg-panel px-2.5 py-1.5 font-mono text-[11px] text-ink break-all">
          <LuTerminal className="mt-0.5 size-3.5 shrink-0 text-ink" aria-hidden="true" />
          <span>{activeApproval.commandPreview}</span>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-0.5">
        <Button type="button" size="sm" variant="neutral" disabled={submitting !== null} onClick={() => void handleDecision(false)}>
          <span>{t('gitAgent.approvalDeny')}</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant={isDestructive ? 'fail' : 'accent'}
          disabled={submitting !== null || (hasStashChecklist && selectedStashIds.length === 0)}
          onClick={() => void handleDecision(true)}
        >
          {hasStashChecklist ? (
            <span>{t('gitAgent.approvalApproveSelected') || 'Delete'}</span>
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
