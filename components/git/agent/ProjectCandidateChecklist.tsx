'use client'

import React from 'react'
import { LuCircleCheck, LuCircleX, LuFolderGit2, LuGitBranch, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Checkbox, type CheckboxTone } from '@/components/sk'
import type { ClientServerPendingApprovalProjectCandidate } from '@/lib/agent/local-server-sync'
import { cn } from '@/lib/utils'

import { ProjectLocateChip } from './ProjectLocateChip'

interface ProjectCandidateRowsProps {
  candidates: ClientServerPendingApprovalProjectCandidate[]
  selectedSet: ReadonlySet<string>
  disabled?: boolean
  selectable?: boolean
  tone?: CheckboxTone
  onToggleItem?: (id: string) => void
}

function statusBadgeForCandidate(
  item: ClientServerPendingApprovalProjectCandidate,
  t: ReturnType<typeof useT>
): { tone: 'ok' | 'warn' | 'fail' | 'neutral'; label: string; iconStatus: 'ok' | 'up_to_date' | 'fail' | 'warn' } | null {
  switch (item.status) {
    case 'succeeded':
      return { tone: 'ok', label: t('gitAgent.projectStatusSucceeded') || 'Synced', iconStatus: 'ok' }
    case 'already_up_to_date':
      return { tone: 'neutral', label: t('gitAgent.projectStatusUpToDate') || 'Up to date', iconStatus: 'up_to_date' }
    case 'failed':
      return { tone: 'fail', label: t('gitAgent.projectStatusFailed') || 'Failed', iconStatus: 'fail' }
    case 'skipped':
      return { tone: 'warn', label: t('gitAgent.projectStatusSkipped') || 'Skipped', iconStatus: 'warn' }
    default:
      return item.operable === false ? { tone: 'warn', label: t('gitAgent.projectStatusSkipped') || 'Skipped', iconStatus: 'warn' } : null
  }
}

function CandidateStatusIcon({ status }: { status: 'ok' | 'up_to_date' | 'fail' | 'warn' }) {
  if (status === 'fail') return <LuCircleX className="size-3 shrink-0 text-fail" aria-hidden="true" />
  if (status === 'warn') return <LuTriangleAlert className="size-3 shrink-0 text-warn" aria-hidden="true" />
  return <LuCircleCheck className={status === 'up_to_date' ? 'size-3 shrink-0 text-ok/80' : 'size-3 shrink-0 text-ok'} aria-hidden="true" />
}

/** Shared list rows for reviewing, selecting, and switching target projects in batch cards. */
export function ProjectCandidateRows({ candidates, selectedSet, disabled = false, selectable = true, tone = 'accent', onToggleItem }: ProjectCandidateRowsProps) {
  const t = useT()
  const hasMultiTier = candidates.some((c) => (c.severityTier ?? 1) >= 2)
  return (
    <>
      {candidates.map((item) => {
        const isBlockedInPreflight = selectable && item.operable === false
        const checked = !isBlockedInPreflight && selectedSet.has(item.id)
        const statusBadge = statusBadgeForCandidate(item, t)
        const tierLabel =
          item.severityTier === 3
            ? t('gitAgent.projectTierBad') || 'L3 · High risk'
            : item.severityTier === 2
              ? t('gitAgent.projectTierWarn') || 'L2 · Confirm'
              : item.severityTier === 1 && hasMultiTier
                ? t('gitAgent.projectTierSafe') || 'L1 · Safe'
                : ''
        const reasonWithSuggestion = item.reasonMessage ? `${item.reasonMessage}${item.suggestion ? ` (${item.suggestion})` : ''}` : item.suggestion || ''
        const metaParts = [item.remote || item.origin, reasonWithSuggestion].filter(Boolean)

        return (
          <div
            key={item.id}
            className={cn('flex items-start gap-2 px-2.5 py-1.5 text-[11px] hover:bg-[var(--overlay-06)] transition-opacity', selectable && !checked && 'opacity-60')}
          >
            {selectable && onToggleItem && (
              <Checkbox
                size="sm"
                tone={tone}
                checked={checked}
                disabled={disabled || isBlockedInPreflight}
                onCheckedChange={() => onToggleItem(item.id)}
                aria-label={item.name}
                className="mt-0.5 shrink-0"
              />
            )}
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex flex-wrap items-center gap-1.5">
                <ProjectLocateChip
                  project={{
                    id: item.repoId || item.id,
                    name: item.name,
                    ...(item.remoteUrl ? { httpsUrl: item.remoteUrl } : {}),
                    ...(item.localPath ? { localPath: item.localPath } : {}),
                  }}
                />
                {item.branch && (
                  <span className="inline-flex max-w-full items-center gap-1 rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                    <LuGitBranch className="size-2.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.branch}</span>
                  </span>
                )}
                {tierLabel && (
                  <Badge tone={item.severityTier === 3 ? 'fail' : item.severityTier === 2 ? 'warn' : 'ok'} dot={false} className="py-0 text-[10px]">
                    {tierLabel}
                  </Badge>
                )}
                {statusBadge && (
                  <Badge tone={statusBadge.tone} data-candidate-status={statusBadge.iconStatus} className="inline-flex items-center gap-1 py-0 text-[10px]">
                    <CandidateStatusIcon status={statusBadge.iconStatus} />
                    <span>{statusBadge.label}</span>
                  </Badge>
                )}
              </div>
              {metaParts.length > 0 && <div className="mt-0.5 break-words [overflow-wrap:anywhere] text-[10.5px] text-ink-soft">{metaParts.join(' · ')}</div>}
            </div>
          </div>
        )
      })}
    </>
  )
}

interface ProjectCandidateChecklistProps {
  candidates: ClientServerPendingApprovalProjectCandidate[]
  selectedSet: ReadonlySet<string>
  disabled?: boolean
  onToggleAll: () => void
  onToggleItem: (id: string) => void
}

/** Standalone bordered checklist box with select-all header for project-targeted suggestion cards. */
export function ProjectCandidateChecklist({ candidates, selectedSet, disabled = false, onToggleAll, onToggleItem }: ProjectCandidateChecklistProps) {
  const t = useT()
  const operableCandidates = candidates.filter((item) => item.operable !== false)
  const selectablePool = operableCandidates.length > 0 ? operableCandidates : candidates
  const selectedCount = selectablePool.filter((item) => selectedSet.has(item.id)).length
  const allSelected = selectablePool.length > 0 && selectedCount === selectablePool.length
  const indeterminate = selectedCount > 0 && selectedCount < selectablePool.length

  if (candidates.length === 0) return null

  return (
    <div className="overflow-hidden rounded-md border border-line/70 bg-panel">
      <div className="flex items-center justify-between gap-2 border-b border-line/60 bg-[var(--overlay-04)] px-2.5 py-1.5 text-[11px]">
        <div className="inline-flex items-center gap-2 font-medium text-ink">
          <Checkbox
            size="sm"
            checked={allSelected}
            indeterminate={indeterminate}
            disabled={disabled}
            onCheckedChange={onToggleAll}
            aria-label={t('gitAgent.approvalStashSelectAll')}
          />
          <span className="inline-flex items-center gap-1.5">
            <LuFolderGit2 className="size-3 text-ink" aria-hidden="true" />
            <span>
              {t('gitAgent.approvalProjectPreviewTitle', {
                selected: selectedCount,
                total: selectablePool.length,
              })}
            </span>
          </span>
        </div>
        <button type="button" disabled={disabled} onClick={onToggleAll} className="cursor-pointer text-[10.5px] font-medium text-accent hover:underline disabled:opacity-50">
          {allSelected ? t('gitAgent.approvalStashClearAll') || 'Clear' : t('gitAgent.approvalStashSelectAll') || 'Select all'}
        </button>
      </div>
      <div className="max-h-48 divide-y divide-line/50 overflow-y-auto">
        <ProjectCandidateRows candidates={candidates} selectedSet={selectedSet} disabled={disabled} onToggleItem={onToggleItem} />
      </div>
    </div>
  )
}
