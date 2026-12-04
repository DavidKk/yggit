'use client'

import React from 'react'
import { LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { cn } from '@/lib/utils'

export interface UndoToastBarProps {
  message: string
  undoLabel?: string
  closeLabel?: string
  placement?: 'top' | 'bottom'
  onUndo: () => void
  onClose: () => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  className?: string
}

/**
 * Compact single-line centered undo bar: short description + text undo button + close icon.
 */
export function UndoToastBar({ message, undoLabel, closeLabel, placement = 'top', onUndo, onClose, onMouseEnter, onMouseLeave, className }: UndoToastBarProps) {
  const t = useT()
  const resolvedUndoLabel = undoLabel || t('gitAgent.undoArchiveSession') || 'Undo'
  const resolvedCloseLabel = closeLabel || t('common.close') || 'Close'

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="undo-toast"
      data-placement={placement}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        'pointer-events-auto inline-flex max-w-full flex-nowrap items-center gap-2.5 whitespace-nowrap rounded-full border border-line/85 bg-panel/95 px-3.5 py-1.5 shadow-[0_8px_24px_rgb(0_0_0_/_0.28)] backdrop-blur-md animate-in fade-in duration-150',
        placement === 'bottom' ? 'slide-in-from-bottom-2' : 'slide-in-from-top-2',
        className
      )}
    >
      <span className="min-w-0 max-w-[14rem] truncate text-xs text-ink sm:max-w-[18rem]" title={message}>
        {message}
      </span>
      <button
        type="button"
        onClick={onUndo}
        className="shrink-0 cursor-pointer border-0 bg-transparent px-1 py-0.5 text-xs font-medium text-accent transition-colors hover:text-accent/80 hover:underline focus-visible:outline-hidden"
      >
        {resolvedUndoLabel}
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={resolvedCloseLabel}
        title={resolvedCloseLabel}
        className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-ink-soft transition-colors hover:bg-[var(--overlay-08)] hover:text-ink focus-visible:outline-hidden"
      >
        <LuX className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}
