'use client'

import React from 'react'
import { LuBot } from 'react-icons/lu'

import { Tooltip } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { WorkItem } from '@/lib/workdesk/types'

import { getItemCardSummary, localizeWorkdeskItemName, localizeWorkdeskSummary } from './workdesk-detail-helpers'

interface WorkdeskTaskItemCardProps {
  item: WorkItem
  itemIndex: number
  isMultiple: boolean
  isGathering: boolean
  isDealing: boolean
  isFocused: boolean
  isInMultiSelect: boolean
  isMultiSelectActive: boolean
  selectedCount: number
  isItemDragging: boolean
  isItemOver: boolean
  onDragStart: (itemId: string) => void
  onDragEnd: () => void
  onDragOver: (itemId: string) => void
  onDragLeave: () => void
  onDrop: (e: React.DragEvent, targetId: string) => void
  onCardClick: (event: React.MouseEvent | React.KeyboardEvent, item: WorkItem) => void
  onQuoteAgent: () => void
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}

export const WORKDESK_DEAL_KEYFRAMES = `
@keyframes workdeskCardDealDown {
  0% {
    transform: translate(var(--deal-x, 0px), var(--deal-y, 0px)) rotate(var(--deal-rot, 0deg));
    opacity: var(--deal-start-opacity, 1);
  }
  25% {
    opacity: 1;
  }
  100% {
    transform: translate(0px, 0px) rotate(0deg);
    opacity: 1;
  }
}
@keyframes workdeskCardGatherUp {
  0% {
    transform: translate(0px, 0px) rotate(0deg);
    opacity: 1;
  }
  75% {
    opacity: var(--gather-mid-opacity, 1);
  }
  100% {
    transform: translate(var(--deal-x, 0px), var(--deal-y, 0px)) rotate(var(--deal-rot, 0deg));
    opacity: var(--gather-end-opacity, 1);
  }
}
`

function renderStateDot(state: 'safe' | 'warn' | 'bad') {
  if (state === 'safe') return <span className="h-3.5 w-1 shrink-0 rounded-full bg-[#28a388]" aria-hidden="true" />
  if (state === 'warn') return <span className="h-3.5 w-1 shrink-0 rounded-full bg-[#d8a646]" aria-hidden="true" />
  return <span className="h-3.5 w-1 shrink-0 rounded-full bg-[#d96c61]" aria-hidden="true" />
}

/**
 * Individual task finding card inside WorkdeskTaskDetailView's left navigation list.
 * Supports Finder-style Shift/Cmd multi-select visual states and context-aware Agent quoting.
 */
export function WorkdeskTaskItemCard({
  item,
  itemIndex,
  isMultiple,
  isGathering,
  isDealing,
  isFocused,
  isInMultiSelect,
  isMultiSelectActive,
  selectedCount,
  isItemDragging,
  isItemOver,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onCardClick,
  onQuoteAgent,
  t,
}: WorkdeskTaskItemCardProps) {
  // Deal geometry: Items 1 and 2 start stacked directly behind item 0 (offsets +4px, +6px)
  // and physically deal downwards out of the deck rather than shrinking inside.
  const dealX = itemIndex === 1 ? '4px' : itemIndex >= 2 ? '6px' : '0px'
  const dealY = itemIndex === 1 ? '-70px' : itemIndex >= 2 ? `${-(itemIndex * 74) + 6}px` : '0px'
  const dealRot = itemIndex === 1 ? '0.6deg' : itemIndex >= 2 ? '1.2deg' : '0deg'
  const dealStartOpacity = itemIndex <= 2 ? '1' : '0'
  const gatherMidOpacity = itemIndex <= 2 ? '1' : '0.4'
  const gatherEndOpacity = itemIndex <= 2 ? '1' : '0'

  const quoteTooltip =
    isMultiSelectActive && isInMultiSelect ? t('workdesk.detail.quoteSelectedToAgent' as MessageKey, { count: selectedCount }) : t('git.operations.quoteToAgent') || 'Quote to Yggi'

  return (
    <div
      data-testid={itemIndex === 1 && isMultiple ? 'card-stack-layer-middle' : itemIndex === 2 && isMultiple ? 'card-stack-layer-bottom' : undefined}
      className="relative shrink-0 select-none origin-top-left"
      style={
        {
          zIndex: Math.max(1, 30 - itemIndex),
          '--deal-x': dealX,
          '--deal-y': dealY,
          '--deal-rot': dealRot,
          '--deal-start-opacity': dealStartOpacity,
          '--gather-mid-opacity': gatherMidOpacity,
          '--gather-end-opacity': gatherEndOpacity,
          animation:
            isGathering && itemIndex > 0
              ? `workdeskCardGatherUp 220ms cubic-bezier(0.2, 0.8, 0.2, 1) ${Math.max(0, 3 - Math.min(itemIndex, 3)) * 20}ms both`
              : isDealing && itemIndex > 0
                ? `workdeskCardDealDown 340ms cubic-bezier(0.16, 1, 0.3, 1) ${Math.min(itemIndex - 1, 5) * 45}ms both`
                : undefined,
        } as React.CSSProperties
      }
    >
      <div
        draggable={true}
        data-item-id={item.id}
        data-multi-selected={isInMultiSelect ? 'true' : undefined}
        onDragStart={(e) => {
          e.stopPropagation()
          e.dataTransfer.setData('text/plain', item.id)
          e.dataTransfer.effectAllowed = 'move'
          onDragStart(item.id)
        }}
        onDragEnd={onDragEnd}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          onDragOver(item.id)
        }}
        onDragLeave={onDragLeave}
        onDrop={(e) => onDrop(e, item.id)}
        onClick={(e) => onCardClick(e, item)}
        className={cn(
          'group relative z-10 flex h-[62px] min-h-[62px] w-full cursor-pointer flex-col justify-center rounded-xl border p-2.5 shadow-xs transition-all duration-150 select-none shrink-0',
          isInMultiSelect
            ? 'border-accent/65 bg-accent/10 ring-1 ring-accent/25 dark:border-emerald-500/60 dark:bg-emerald-950/35'
            : isFocused
              ? 'border-[#b5ddd4] bg-[#f8fcfa] shadow-xs dark:border-emerald-700/60 dark:bg-emerald-950/30'
              : 'border-line bg-panel hover:border-[#b5ddd4] hover:bg-[#f8fcfa] hover:shadow-sm dark:hover:border-emerald-700/50 dark:hover:bg-emerald-950/20',
          isItemDragging && 'opacity-40 scale-[0.98]',
          isItemOver && 'ring-1 ring-accent',
          'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent/40'
        )}
        role="button"
        tabIndex={0}
        aria-pressed={isInMultiSelect || isFocused}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onCardClick(e, item)
          }
        }}
        aria-label={`${item.repoAlias ? `${item.repoAlias} · ${localizeWorkdeskItemName(item.name, t)}` : localizeWorkdeskItemName(item.name, t)} - ${localizeWorkdeskSummary(item.summary, t)}`}
      >
        {/* Top row: Title + Quick Quote to Agent + Status Dot */}
        <div className="flex w-full items-start justify-between gap-2">
          <span className="line-clamp-1 text-xs font-semibold leading-tight text-ink transition-colors group-hover:text-ink-vivid">
            {item.repoAlias ? `${item.repoAlias} · ${localizeWorkdeskItemName(item.name, t)}` : localizeWorkdeskItemName(item.name, t)}
          </span>

          {/* Right Status Dot & Agent Quick Action */}
          <div className="flex shrink-0 items-center gap-1.5 -mr-0.5">
            <Tooltip content={quoteTooltip} placement="top">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onQuoteAgent()
                }}
                className={cn(
                  'flex size-5 items-center justify-center rounded-md text-ink-muted hover:bg-accent/15 hover:text-accent transition-all duration-150 cursor-pointer',
                  isInMultiSelect ? 'opacity-100 text-accent' : 'opacity-0 group-hover:opacity-100'
                )}
                aria-label={quoteTooltip}
              >
                <LuBot className="size-3" aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip
              content={
                item.state === 'safe'
                  ? t('workdesk.ui.stateSafeTooltip' as MessageKey)
                  : item.state === 'warn'
                    ? t('workdesk.ui.stateWarnTooltip' as MessageKey)
                    : t('workdesk.ui.stateBadTooltip' as MessageKey)
              }
              placement="top"
            >
              <span className="inline-flex items-center cursor-default">{renderStateDot(item.state)}</span>
            </Tooltip>
          </div>
        </div>

        {/* Bottom row: Item summary */}
        <div className="mt-1 flex items-center gap-3 text-[11px] font-medium leading-tight text-ink-muted">
          <span className="line-clamp-1">{getItemCardSummary(item.summary, t)}</span>
        </div>
      </div>
    </div>
  )
}
