'use client'

import React, { useEffect, useRef } from 'react'
import { LuCloud, LuGitBranch } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import type { ClientServerPendingApprovalBranchCandidate } from '@/lib/agent/local-server-sync'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { cn } from '@/lib/utils'

interface BranchCandidateRowsProps {
  candidates: ClientServerPendingApprovalBranchCandidate[]
  selectedSet: ReadonlySet<string>
  disabled?: boolean
  onToggleItem: (id: string) => void
}

/** Shared list rows for reviewing, locating, and toggling branch deletion candidates. */
export function BranchCandidateRows({ candidates, selectedSet, disabled = false, onToggleItem }: BranchCandidateRowsProps) {
  const t = useT()
  const spotlight = useOptionalSpotlight()

  const locateBranch = (e: React.MouseEvent, section: 'local' | 'remote', name: string) => {
    e.preventDefault()
    e.stopPropagation()
    if (spotlight?.locateSidebarItem) {
      spotlight.locateSidebarItem(section, name)
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:locate_sidebar_item', { detail: { section, id: name } }))
    }
  }

  return (
    <>
      {candidates.map((item) => {
        const checked = selectedSet.has(item.id)
        const meta = [
          t(`git.sidebar.sections.${item.kind}`),
          typeof item.ageDays === 'number' ? `${item.ageDays}d` : '',
          item.date ? item.date.slice(0, 10) : '',
          item.upstream || '',
        ]
          .filter(Boolean)
          .join(' · ')
        const locateAria = t('gitAgent.locateBranchTooltip', { branch: item.name }) || `Focus branch ${item.name} in sidebar`

        return (
          <div key={item.id} className={cn('flex items-start gap-2 px-2.5 py-1.5 text-[11px] hover:bg-[var(--overlay-06)] transition-opacity', !checked && 'opacity-55')}>
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={() => onToggleItem(item.id)}
              aria-label={`${item.name} (${t(`git.sidebar.sections.${item.kind}`)})`}
              className="mt-0.5 size-3.5 shrink-0 accent-[var(--fail)] cursor-pointer rounded"
            />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={(e) => locateBranch(e, item.kind, item.name)}
                  aria-label={locateAria}
                  className="inline-flex max-w-full items-center gap-1.5 truncate text-left font-medium text-ink underline decoration-ink/35 underline-offset-2 hover:text-ink/80 hover:decoration-ink transition-colors cursor-pointer"
                >
                  {item.kind === 'remote' ? (
                    <LuCloud className="size-3 shrink-0 text-ink-soft" aria-hidden />
                  ) : (
                    <LuGitBranch className="size-3 shrink-0 text-ink-soft" aria-hidden />
                  )}
                  <span className="truncate font-mono">{item.name}</span>
                </button>
                {item.mergedIntoTarget === true && (
                  <span className="rounded px-1 py-0.2 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium">{t('gitAgent.branchAudit.merged')}</span>
                )}
              </div>
              {meta && <div className="truncate font-mono text-[10px] text-ink-soft mt-0.5">{meta}</div>}
            </div>
          </div>
        )
      })}
    </>
  )
}

interface BranchCandidateChecklistProps {
  candidates: ClientServerPendingApprovalBranchCandidate[]
  selectedSet: ReadonlySet<string>
  disabled?: boolean
  onToggleAll: () => void
  onToggleItem: (id: string) => void
}

/** Standalone bordered checklist box with select-all header for suggestion cards. */
export function BranchCandidateChecklist({ candidates, selectedSet, disabled = false, onToggleAll, onToggleItem }: BranchCandidateChecklistProps) {
  const t = useT()
  const selectAllRef = useRef<HTMLInputElement | null>(null)
  const selectedCount = candidates.filter((item) => selectedSet.has(item.id)).length
  const allSelected = candidates.length > 0 && selectedCount === candidates.length

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCount > 0 && selectedCount < candidates.length
    }
  }, [candidates.length, selectedCount])

  if (candidates.length === 0) return null

  return (
    <div className="rounded-md border border-line/70 bg-panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[var(--overlay-04)] border-b border-line/60 text-[11px]">
        <label className={cn('inline-flex items-center gap-2 font-medium text-ink select-none', disabled ? 'cursor-default' : 'cursor-pointer')}>
          <input
            ref={selectAllRef}
            type="checkbox"
            checked={allSelected}
            disabled={disabled}
            onChange={onToggleAll}
            className="size-3.5 shrink-0 accent-[var(--fail)] cursor-pointer rounded"
          />
          <span className="inline-flex items-center gap-1.5">
            <LuGitBranch className="size-3 text-ink" aria-hidden="true" />
            <span>
              {t('gitAgent.approvalBranchPreviewTitle', {
                selected: selectedCount,
                total: candidates.length,
              })}
            </span>
          </span>
        </label>
        <button type="button" disabled={disabled} onClick={onToggleAll} className="text-[10.5px] font-medium text-accent hover:underline cursor-pointer disabled:opacity-50">
          {allSelected ? t('gitAgent.approvalStashClearAll') || 'Clear' : t('gitAgent.approvalStashSelectAll') || 'Select all'}
        </button>
      </div>
      <div className="max-h-48 overflow-y-auto divide-y divide-line/50">
        <BranchCandidateRows candidates={candidates} selectedSet={selectedSet} disabled={disabled} onToggleItem={onToggleItem} />
      </div>
    </div>
  )
}
