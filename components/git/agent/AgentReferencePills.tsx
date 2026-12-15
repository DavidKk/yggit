'use client'

import React, { useEffect, useRef, useState } from 'react'
import { LuBot, LuChevronUp, LuSparkles, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import type { AgentReference } from '@/lib/agent/agent-quote'
import { markEscapeHandled } from '@/lib/ui/escape-guard'
import { cn } from '@/lib/utils'

interface AgentReferencePillsProps {
  references: AgentReference[]
  variant: 'bar' | 'sidebar'
  onRemoveIndex: (index: number) => void
  onClearAll: () => void
}

function getReferenceTooltip(ref: AgentReference): string {
  return ref.summary ? `${ref.title} — ${ref.summary}` : ref.title
}

/**
 * Shared reference chip bar for GitAgentBar (`bar`) and AgentWorkspace (`sidebar`).
 * Supports single and cumulative multi-item Workdesk/Git references.
 */
export function AgentReferencePills({ references, variant, onRemoveIndex, onClearAll }: AgentReferencePillsProps) {
  const t = useT()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const showOverflowPopover = variant === 'bar' && references.length > 1 && popoverOpen

  useEffect(() => {
    if (!showOverflowPopover) return
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setPopoverOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        markEscapeHandled(event)
        event.stopPropagation()
        setPopoverOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [showOverflowPopover])

  if (references.length === 0) return null

  const removeLabel = t('common.remove') || 'Remove'

  if (variant === 'sidebar') {
    return (
      <div className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto px-2.5 pt-2" data-testid="agent-reference-pills-sidebar">
        {references.map((ref, idx) => (
          <span
            key={`${ref.kind || 'ref'}-${ref.itemId || ref.title}-${idx}`}
            className="flex max-w-full items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent animate-in fade-in zoom-in-95 duration-150"
            title={getReferenceTooltip(ref)}
          >
            {ref.kind === 'skill' ? (
              <LuSparkles className="size-3 shrink-0 text-accent" aria-hidden="true" />
            ) : (
              <LuBot className="size-3 shrink-0 text-accent" aria-hidden="true" />
            )}
            <span className="truncate">{ref.title}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onRemoveIndex(idx)
              }}
              className="ml-0.5 cursor-pointer rounded-full p-0.5 text-accent/70 hover:bg-accent/20 hover:text-accent focus:outline-none"
              title={removeLabel}
              aria-label={removeLabel}
            >
              <LuX className="size-3" />
            </button>
          </span>
        ))}
        {references.length >= 2 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onClearAll()
            }}
            className="cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-medium text-ink-muted hover:bg-hover hover:text-ink transition-colors"
            data-testid="agent-reference-clear-all"
          >
            {t('gitAgent.clearAllReferences') || 'Clear all'}
          </button>
        )}
      </div>
    )
  }

  const primary = references[0]
  const extraCount = references.length - 1

  return (
    <div ref={containerRef} className="relative flex shrink-0 items-center gap-1" data-testid="agent-reference-pills-bar">
      <span
        className={cn(
          'flex shrink-0 items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent animate-in fade-in zoom-in-95 duration-150',
          extraCount > 0 ? 'max-w-[132px]' : 'max-w-[160px]'
        )}
        title={getReferenceTooltip(primary)}
      >
        {primary.kind === 'skill' ? (
          <LuSparkles className="size-3 shrink-0 text-accent" aria-hidden="true" />
        ) : (
          <LuBot className="size-3 shrink-0 text-accent" aria-hidden="true" />
        )}
        <span className="truncate">{primary.title}</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRemoveIndex(0)
          }}
          className="ml-0.5 cursor-pointer rounded-full p-0.5 text-accent/70 hover:bg-accent/20 hover:text-accent focus:outline-none"
          title={t('common.remove') || 'Remove reference'}
          aria-label={t('common.remove') || 'Remove reference'}
        >
          <LuX className="size-2.5" />
        </button>
      </span>

      {extraCount > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setPopoverOpen((prev) => !prev)
          }}
          className={cn(
            'inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded-full border px-1.5 text-[10px] font-semibold transition-colors',
            popoverOpen ? 'border-accent bg-accent text-white' : 'border-accent/40 bg-accent/10 text-accent hover:bg-accent/20'
          )}
          title={t('gitAgent.moreReferencesHint', { count: references.length }) || `${references.length} referenced items`}
          aria-expanded={popoverOpen}
          data-testid="agent-reference-more-btn"
        >
          <span>+{extraCount}</span>
          <LuChevronUp className={cn('size-2.5 transition-transform duration-150', popoverOpen && 'rotate-180')} aria-hidden="true" />
        </button>
      )}

      {showOverflowPopover && (
        <div
          className="absolute bottom-full left-0 z-30 mb-2 w-72 rounded-xl border border-line bg-panel p-2 shadow-lg animate-in fade-in slide-in-from-bottom-1 duration-150"
          onClick={(e) => e.stopPropagation()}
          data-testid="agent-reference-popover"
        >
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold text-ink">{t('gitAgent.moreReferencesHint', { count: references.length }) || `${references.length} referenced items`}</span>
            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false)
                onClearAll()
              }}
              className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium text-ink-muted hover:bg-hover hover:text-ink"
              data-testid="agent-reference-popover-clear-all"
            >
              {t('gitAgent.clearAllReferences') || 'Clear all'}
            </button>
          </div>
          <div className="flex max-h-48 flex-col gap-1 overflow-y-auto pr-0.5">
            {references.map((ref, idx) => (
              <span
                key={`${ref.kind || 'ref'}-${ref.itemId || ref.title}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent/5 px-2 py-1 text-[11px] text-ink"
                title={getReferenceTooltip(ref)}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <LuBot className="size-3 shrink-0 text-accent" aria-hidden="true" />
                  <span className="truncate font-medium">{ref.title}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (references.length <= 2) setPopoverOpen(false)
                    onRemoveIndex(idx)
                  }}
                  className="shrink-0 cursor-pointer rounded-full p-0.5 text-ink-muted hover:bg-hover hover:text-ink"
                  title={removeLabel}
                  aria-label={removeLabel}
                >
                  <LuX className="size-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
