'use client'

import React, { type ReactNode, useEffect } from 'react'
import { LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { cn } from '@/lib/utils'

export interface MobileBottomSheetProps {
  open: boolean
  title: string
  subtitle?: string
  heightClassName?: string
  onClose: () => void
  headerAction?: ReactNode
  children: ReactNode
}

export function MobileBottomSheet({ open, title, subtitle, heightClassName = 'max-h-[75dvh]', onClose, headerAction, children }: MobileBottomSheetProps) {
  const t = useT()

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-modal flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-black/45 backdrop-blur-[1px] animate-in fade-in duration-150" onClick={onClose} aria-hidden="true" />
      <div
        className={cn(
          'relative z-10 flex w-full flex-col overflow-hidden rounded-t-2xl border-t border-line bg-panel pb-[max(8px,env(safe-area-inset-bottom))] shadow-2xl animate-in slide-in-from-bottom duration-200',
          heightClassName
        )}
      >
        <div className="flex flex-col items-center pt-2 pb-1">
          <span className="h-1 w-9 rounded-full bg-line" aria-hidden="true" />
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/70 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <h3 className="m-0 truncate text-xs font-semibold text-ink">{title}</h3>
            {subtitle ? <p className="m-0 mt-0.5 truncate font-mono text-[11px] text-ink-soft">{subtitle}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerAction}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close') || 'Close'}
              className="inline-flex size-8 items-center justify-center rounded-lg text-ink-soft active:bg-[var(--overlay-08)]"
            >
              <LuX className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}
