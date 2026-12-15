'use client'

import Link from 'next/link'
import React from 'react'
import { LuBot, LuCheckCheck, LuEyeOff, LuFolderArchive, LuSlidersHorizontal, LuX } from 'react-icons/lu'

import { Tooltip } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

interface WorkdeskTaskListHeaderProps {
  cardTitle: string
  totalCount: number
  selectedCount: number
  isMultiSelectActive: boolean
  canIgnoreSelected: boolean
  isIgnoringSelected: boolean
  isWatchTask: boolean
  settingsHref: string
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  onSelectAll: () => void
  onClearSelection: () => void
  onSendSelectedToAgent: () => void
  onIgnoreSelected: () => void
  onQuoteWholeCard: () => void
  onCollapse: () => void
}

/**
 * Top-left header bar for WorkdeskTaskDetailView.
 * Swaps standard task actions for Select All / Deselect All + selected batch actions during multi-select.
 */
export function WorkdeskTaskListHeader({
  cardTitle,
  totalCount,
  selectedCount,
  isMultiSelectActive,
  canIgnoreSelected,
  isIgnoringSelected,
  isWatchTask,
  settingsHref,
  t,
  onSelectAll,
  onClearSelection,
  onSendSelectedToAgent,
  onIgnoreSelected,
  onQuoteWholeCard,
  onCollapse,
}: WorkdeskTaskListHeaderProps) {
  const settingsLabel = isWatchTask ? t('workdesk.customTasks.manageBtn' as MessageKey) || 'Watch Rules' : t('workdesk.programTasks.settingsBtn' as MessageKey) || 'Task Settings'

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line px-3 bg-panel-2/60 select-none animate-in fade-in duration-200">
      <div className="flex min-w-0 items-center gap-2">
        <LuFolderArchive className="size-4 shrink-0 text-accent" aria-hidden="true" />
        <span className="truncate text-xs font-bold text-ink" title={cardTitle}>
          {cardTitle}
        </span>
        <span className="shrink-0 rounded-full bg-line/60 px-1.5 py-0.2 text-[10px] font-semibold text-ink-muted" data-testid="workdesk-detail-count-badge">
          {isMultiSelectActive ? `${selectedCount}/${totalCount}` : totalCount}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {isMultiSelectActive ? (
          <>
            {canIgnoreSelected && (
              <Tooltip content={t('workdesk.detail.ignoreSelectedBtn' as MessageKey)} placement="bottom">
                <button
                  type="button"
                  disabled={isIgnoringSelected}
                  onClick={onIgnoreSelected}
                  className="flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink disabled:opacity-50 active:scale-95 transition-colors cursor-pointer outline-hidden"
                  aria-label={t('workdesk.detail.ignoreSelectedBtn' as MessageKey)}
                  data-testid="workdesk-selection-ignore-btn"
                >
                  <LuEyeOff className="size-3.5" aria-hidden="true" />
                </button>
              </Tooltip>
            )}
            <Tooltip content={t('workdesk.detail.quoteSelectedToAgent' as MessageKey, { count: selectedCount })} placement="bottom">
              <button
                type="button"
                onClick={onSendSelectedToAgent}
                className="flex size-6 items-center justify-center rounded-md text-accent hover:bg-accent/15 active:scale-95 transition-colors cursor-pointer outline-hidden"
                aria-label={t('workdesk.detail.quoteSelectedToAgent' as MessageKey, { count: selectedCount })}
                data-testid="workdesk-selection-agent-btn"
              >
                <LuBot className="size-3.5" aria-hidden="true" />
              </button>
            </Tooltip>
            <div className="mx-0.5 h-3.5 w-px bg-line" aria-hidden="true" />
            <Tooltip content={t((selectedCount < totalCount ? 'workdesk.detail.selectAllBtn' : 'workdesk.detail.clearSelectionBtn') as MessageKey)} placement="bottom">
              <button
                type="button"
                onClick={selectedCount < totalCount ? onSelectAll : onClearSelection}
                className={cn(
                  'flex size-6 items-center justify-center rounded-md active:scale-95 transition-colors cursor-pointer outline-hidden',
                  selectedCount < totalCount ? 'text-ink-muted hover:bg-accent/15 hover:text-accent' : 'bg-accent/15 text-accent hover:bg-accent/25'
                )}
                aria-label={t((selectedCount < totalCount ? 'workdesk.detail.selectAllBtn' : 'workdesk.detail.clearSelectionBtn') as MessageKey)}
                aria-pressed={selectedCount >= totalCount}
                data-all-selected={selectedCount >= totalCount ? 'true' : undefined}
                data-testid="workdesk-selection-toggle-all-btn"
              >
                <LuCheckCheck className="size-3.5" aria-hidden="true" />
              </button>
            </Tooltip>
          </>
        ) : (
          <>
            <Tooltip content={t('git.operations.quoteToAgent') || 'Quote to Yggi'} placement="bottom">
              <button
                type="button"
                onClick={onQuoteWholeCard}
                className="flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-accent/15 hover:text-accent active:scale-95 transition-colors cursor-pointer outline-hidden"
                aria-label={t('git.operations.quoteToAgent') || 'Quote to Yggi'}
                data-testid="workdesk-detail-agent-btn"
              >
                <LuBot className="size-3.5" aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip content={settingsLabel} placement="bottom">
              <Link
                href={settingsHref}
                className="flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink transition-colors"
                aria-label={settingsLabel}
                data-testid="workdesk-detail-settings-link"
              >
                <LuSlidersHorizontal className="size-3.5" aria-hidden="true" />
              </Link>
            </Tooltip>
            <Tooltip content={t('workdesk.detail.closeTaskSet')} placement="bottom">
              <button
                type="button"
                onClick={onCollapse}
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink active:scale-95 transition-colors cursor-pointer outline-hidden"
                aria-label={t('workdesk.detail.closeTaskSet')}
                data-testid="workdesk-detail-close-btn"
              >
                <LuX className="size-4" aria-hidden="true" />
              </button>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  )
}
