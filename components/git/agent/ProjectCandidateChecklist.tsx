'use client'

import React from 'react'
import { LuFolderGit2, LuGitBranch } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Checkbox } from '@/components/sk'
import type { ClientServerPendingApprovalProjectCandidate } from '@/lib/agent/local-server-sync'
import { cn } from '@/lib/utils'

import { ProjectLocateChip } from './ProjectLocateChip'

interface ProjectCandidateRowsProps {
  candidates: ClientServerPendingApprovalProjectCandidate[]
  selectedSet: ReadonlySet<string>
  disabled?: boolean
  selectable?: boolean
  onToggleItem?: (id: string) => void
}

function statusBadgeForCandidate(
  item: ClientServerPendingApprovalProjectCandidate,
  t: ReturnType<typeof useT>
): { tone: 'ok' | 'warn' | 'fail' | 'neutral'; label: string } | null {
  switch (item.status) {
    case 'succeeded':
      return { tone: 'ok', label: t('gitAgent.projectStatusSucceeded') || 'Synced' }
    case 'already_up_to_date':
      return { tone: 'neutral', label: t('gitAgent.projectStatusUpToDate') || 'Up to date' }
    case 'failed':
      return { tone: 'fail', label: t('gitAgent.projectStatusFailed') || 'Failed' }
    case 'skipped':
      return { tone: 'warn', label: t('gitAgent.projectStatusSkipped') || 'Skipped' }
    default:
      return item.operable === false ? { tone: 'warn', label: t('gitAgent.projectStatusSkipped') || 'Skipped' } : null
  }
}

/** Shared list rows for reviewing, selecting, and switching target projects in batch cards. */
export function ProjectCandidateRows({ candidates, selectedSet, disabled = false, selectable = true, onToggleItem }: ProjectCandidateRowsProps) {
  const t = useT()
  return (
    <>
      {candidates.map((item) => {
        const isBlockedInPreflight = selectable && item.operable === false
        const checked = !isBlockedInPreflight && selectedSet.has(item.id)
        const statusBadge = statusBadgeForCandidate(item, t)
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
                {statusBadge && (
                  <Badge tone={statusBadge.tone} className="text-[10px] py-0">
                    {statusBadge.label}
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
