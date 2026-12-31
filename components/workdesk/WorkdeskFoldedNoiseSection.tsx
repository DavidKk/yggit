'use client'

import React, { useEffect, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuEye } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, ScrollArea } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

import { WorkdeskCard } from './WorkdeskCard'
import { WorkdeskTaskItemCard } from './WorkdeskTaskItemCard'

export function WorkdeskFoldedBoardSection({
  foldedCards,
  foldedItemCount,
  expanded,
  onToggleExpanded,
  onSelectFoldedCard,
}: {
  foldedCards: readonly WorkCard[]
  foldedItemCount: number
  expanded: boolean
  onToggleExpanded: () => void
  onSelectFoldedCard: (cardId: string, firstItemId?: string) => void
}) {
  const t = useT()
  if (foldedCards.length === 0 || foldedItemCount <= 0) return null

  return (
    <div data-testid="workdesk-folded-board-section" className="w-full shrink-0">
      <button
        type="button"
        data-testid="workdesk-folded-board-toggle"
        aria-expanded={expanded}
        onClick={onToggleExpanded}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-line/80 bg-panel-2/35 px-3.5 py-2 text-left text-xs text-ink-muted transition-colors hover:border-accent/40 hover:bg-panel-2/65 hover:text-ink"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          {expanded ? <LuChevronDown className="size-3.5 shrink-0" aria-hidden="true" /> : <LuChevronRight className="size-3.5 shrink-0" aria-hidden="true" />}
          <LuEye className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
          <span className="truncate font-medium">
            {t('workdesk.filter.foldedBoardSummary' as MessageKey, {
              items: foldedItemCount,
              cards: foldedCards.length,
            }) || `${foldedItemCount} noise-reduced tasks folded across ${foldedCards.length} cards`}
          </span>
        </span>
        <span className="shrink-0 text-[11px] font-medium text-accent">
          {expanded ? t('workdesk.filter.collapseFoldedAction' as MessageKey) || 'Collapse' : t('workdesk.filter.expandFoldedAction' as MessageKey) || 'Expand to view'}
        </span>
      </button>

      {expanded && (
        <ScrollArea indicator="vertical" reserveGutter={false} className="mt-2 max-h-40 rounded-xl border border-dashed border-line/60 bg-panel-2/20" scrollClassName="p-2.5">
          <div data-testid="workdesk-folded-board-grid" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {foldedCards.map((card) => (
              <div key={`folded:${card.id}`} className="opacity-80 transition-opacity duration-150 hover:opacity-100">
                <WorkdeskCard
                  card={card}
                  noWrapperMargin
                  onSelect={(id, rect) => {
                    void rect
                    onSelectFoldedCard(id, card.itemIds?.[0])
                  }}
                />
              </div>
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  )
}

export function WorkdeskFoldedDetailItemsSection({
  foldedItems,
  primaryCount,
  activeItemId,
  onItemClick,
  onQuoteItem,
  t,
}: {
  foldedItems: readonly WorkItem[]
  primaryCount: number
  activeItemId?: string
  onItemClick: (event: React.MouseEvent | React.KeyboardEvent, item: WorkItem) => void
  onQuoteItem: (item: WorkItem) => void
  t: ReturnType<typeof useT>
}) {
  const hasActiveInsideFolded = Boolean(activeItemId && foldedItems.some((item) => item.id === activeItemId))
  const [expanded, setExpanded] = useState<boolean>(() => primaryCount === 0 || hasActiveInsideFolded)

  useEffect(() => {
    if (primaryCount === 0 || hasActiveInsideFolded) {
      setExpanded(true)
    }
  }, [hasActiveInsideFolded, primaryCount])

  if (foldedItems.length === 0) return null

  return (
    <div data-testid="workdesk-folded-detail-section" className="mt-1 flex flex-col gap-2.5 border-t border-dashed border-line/70 pt-2.5">
      <button
        type="button"
        data-testid="workdesk-folded-detail-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-line/75 bg-panel/60 px-2.5 py-1.5 text-left text-[11px] font-medium text-ink-muted transition-colors hover:border-accent/40 hover:bg-panel hover:text-ink"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          {expanded ? <LuChevronDown className="size-3 shrink-0" aria-hidden="true" /> : <LuChevronRight className="size-3 shrink-0" aria-hidden="true" />}
          <span className="truncate">{t('workdesk.filter.foldedDetailHeading' as MessageKey, { count: foldedItems.length }) || `Noise-reduced items (${foldedItems.length})`}</span>
        </span>
        <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-mono text-[10px]">
          {foldedItems.length}
        </Badge>
      </button>

      {expanded && (
        <div data-testid="workdesk-folded-detail-list" className="flex flex-col gap-2.5">
          {foldedItems.map((item, idx) => {
            const isFocused = item.id === activeItemId
            return (
              <div key={`folded-item:${item.id}`} className={cn('transition-opacity duration-150', isFocused ? 'opacity-100' : 'opacity-75 hover:opacity-100')}>
                <WorkdeskTaskItemCard
                  item={item}
                  itemIndex={primaryCount + idx}
                  isMultiple={false}
                  isGathering={false}
                  isDealing={false}
                  isFocused={isFocused}
                  isInMultiSelect={false}
                  isMultiSelectActive={false}
                  selectedCount={0}
                  isItemDragging={false}
                  isItemOver={false}
                  onDragStart={() => {}}
                  onDragEnd={() => {}}
                  onDragOver={() => {}}
                  onDragLeave={() => {}}
                  onDrop={() => {}}
                  onCardClick={onItemClick}
                  onQuoteAgent={() => onQuoteItem(item)}
                  t={t}
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
