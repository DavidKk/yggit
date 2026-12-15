'use client'

import React from 'react'
import { LuBot, LuCheckCheck, LuEyeOff, LuX } from 'react-icons/lu'

import { Button, Tooltip } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'

interface WorkdeskSelectionActionBarProps {
  selectedCount: number
  totalCount: number
  canIgnore: boolean
  isIgnoring?: boolean
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  onSelectAll: () => void
  onClearSelection: () => void
  onAddToAgent: () => void
  onIgnoreSelected?: () => void
}

/**
 * Sticky floating action pill at the bottom of the Workdesk task item list
 * when two or more items are selected via Cmd/Ctrl+Click, Shift+Click, or Cmd+A.
 */
export function WorkdeskSelectionActionBar({
  selectedCount,
  totalCount,
  canIgnore,
  isIgnoring = false,
  t,
  onSelectAll,
  onClearSelection,
  onAddToAgent,
  onIgnoreSelected,
}: WorkdeskSelectionActionBarProps) {
  if (selectedCount < 2) return null

  const allSelected = totalCount > 0 && selectedCount >= totalCount

  return (
    <div
      className="pointer-events-none absolute bottom-[72px] left-1/2 z-floating -translate-x-1/2 animate-in fade-in slide-in-from-bottom-2 duration-150"
      data-testid="workdesk-selection-action-bar"
    >
      <div className="pointer-events-auto flex w-auto max-w-[calc(100%-24px)] items-center gap-2 whitespace-nowrap rounded-full border border-accent/40 bg-panel/95 px-3.5 py-1.5 shadow-xl backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="whitespace-nowrap text-[11px] font-semibold text-ink">{t('workdesk.detail.selectedCount' as MessageKey, { count: selectedCount })}</span>
          {!allSelected && (
            <Tooltip content={t('workdesk.detail.selectAllBtn' as MessageKey)} placement="top">
              <button
                type="button"
                onClick={onSelectAll}
                className="inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-full px-1.5 text-[10px] font-medium text-accent hover:bg-accent/10 transition-colors"
                data-testid="workdesk-selection-select-all-btn"
              >
                <LuCheckCheck className="size-3" aria-hidden="true" />
                <span>{t('workdesk.detail.selectAllBtn' as MessageKey)}</span>
              </button>
            </Tooltip>
          )}
        </div>

        <div className="h-3.5 w-px shrink-0 bg-line" aria-hidden="true" />

        <div className="flex shrink-0 items-center gap-1.5">
          {canIgnore && onIgnoreSelected && (
            <Tooltip content={t('workdesk.detail.ignoreSelectedBtn' as MessageKey)} placement="top">
              <Button type="button" size="xs" variant="ghost" loading={isIgnoring} disabled={isIgnoring} onClick={onIgnoreSelected} data-testid="workdesk-selection-ignore-btn">
                <LuEyeOff className="mr-1 size-3" aria-hidden="true" />
                <span>{t('workdesk.detail.ignoreSelectedBtn' as MessageKey)}</span>
              </Button>
            </Tooltip>
          )}

          <Button type="button" size="xs" variant="accent" onClick={onAddToAgent} data-testid="workdesk-selection-agent-btn">
            <LuBot className="mr-1 size-3" aria-hidden="true" />
            <span>{t('workdesk.detail.addToAgentBtn' as MessageKey)}</span>
          </Button>

          <Tooltip content={t('workdesk.detail.clearSelectionBtn' as MessageKey)} placement="top">
            <button
              type="button"
              onClick={onClearSelection}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-hover hover:text-ink transition-colors"
              aria-label={t('workdesk.detail.clearSelectionBtn' as MessageKey)}
              data-testid="workdesk-selection-clear-btn"
            >
              <LuX className="size-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}
