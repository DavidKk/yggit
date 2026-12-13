'use client'

import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuCheck, LuCircleCheck, LuCircleX, LuExternalLink, LuGitMerge, LuLoaderCircle, LuTriangleAlert, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge } from '@/components/sk'
import { useFloatingPanel } from '@/components/sk/useFloatingPanel'
import { type CommitCheckItem, type CommitCheckStatus, isSafeHttpUrl, openSafeExternalUrl, summarizeCommitChecks } from '@/lib/git/commit-checks'
import { cn } from '@/lib/utils'

export interface CommitChecksBadgeProps {
  checks: CommitCheckItem[]
  /** Active branch tips (HEAD / local or remote branch refs) keep full saturation; historical intermediate commits dim visually. */
  isActiveTip: boolean
  className?: string
}

const PILL_CLASS_BY_STATUS: Record<CommitCheckStatus, string> = {
  error: 'px-1 gap-0.5 text-[10px] font-semibold tabular-nums border-fail/70 bg-fail/20 text-fail hover:bg-fail/30',
  warn: 'px-1 gap-0.5 text-[10px] font-semibold tabular-nums border-warn/55 bg-warn/15 text-warn hover:bg-warn/25',
  pending: 'px-1 gap-0.5 text-[10px] font-medium tabular-nums border-info/50 bg-info/10 text-info hover:bg-info/20',
  pass: 'w-4 border-transparent bg-transparent text-ok/65 hover:border-ok/40 hover:bg-ok/10 hover:text-ok',
}

function CheckRowStatusIcon({ status, severityKind }: { status: CommitCheckStatus; severityKind?: 'failure' | 'risk' }) {
  switch (status) {
    case 'error':
      return severityKind === 'risk' ? (
        <LuTriangleAlert className="mt-0.5 size-3.5 shrink-0 text-fail" aria-hidden="true" />
      ) : (
        <LuCircleX className="mt-0.5 size-3.5 shrink-0 text-fail" aria-hidden="true" />
      )
    case 'warn':
      return <LuTriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden="true" />
    case 'pending':
      return <LuLoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin text-info motion-reduce:animate-none" aria-hidden="true" />
    case 'pass':
      return <LuCircleCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden="true" />
  }
}

/**
 * Single-slot aggregated status pill for commit rows.
 * Renders unambiguous anomaly counts (`× N`, `! N`), pending progress, or a muted hollow check (`✓`),
 * dims historical intermediate commits (`opacity-40`) unless hovered, and discloses all check items in a hover/click popover.
 */
export function CommitChecksBadge({ checks, isActiveTip, className }: CommitChecksBadgeProps) {
  const t = useT()
  const summary = useMemo(() => summarizeCommitChecks(checks), [checks])
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popoverId = useId()

  useEffect(() => {
    setMounted(true)
    return () => {
      if (openTimerRef.current) clearTimeout(openTimerRef.current)
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  const panelStyle = useFloatingPanel({
    open,
    anchorRef,
    panelRef,
    maxHeight: 280,
    widthMode: 'content',
  })

  useEffect(() => {
    if (!open) return
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return
      setOpen(false)
      setPinned(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setPinned(false)
      anchorRef.current?.focus()
    }
    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [open])

  if (!summary) return null

  const clearTimers = () => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const scheduleOpen = () => {
    clearTimers()
    openTimerRef.current = setTimeout(() => {
      setOpen(true)
    }, 60)
  }

  const scheduleClose = () => {
    if (pinned) return
    clearTimers()
    closeTimerRef.current = setTimeout(() => {
      setOpen(false)
    }, 140)
  }

  const ariaLabel = summary.items.map((item) => (item.summary ? `${item.label}: ${item.summary}` : item.label)).join(' · ')

  const pillContent =
    summary.status === 'error' ? (
      <>
        {summary.hasFailure ? <LuX className="size-3 shrink-0" strokeWidth={2.4} aria-hidden="true" /> : <LuTriangleAlert className="size-2.5 shrink-0" aria-hidden="true" />}
        <span>{summary.errorCount}</span>
      </>
    ) : summary.status === 'warn' ? (
      <>
        <LuTriangleAlert className="size-2.5 shrink-0" aria-hidden="true" />
        <span>{summary.warnCount}</span>
      </>
    ) : summary.status === 'pending' ? (
      <>
        <LuLoaderCircle className="size-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {summary.pendingCount > 1 ? <span>{summary.pendingCount}</span> : null}
      </>
    ) : (
      <LuCheck className="size-3 shrink-0" aria-hidden="true" />
    )

  const handleItemActivate = (item: CommitCheckItem) => {
    if (item.onAction) {
      item.onAction()
    } else {
      openSafeExternalUrl(item.url)
    }
    setOpen(false)
    setPinned(false)
  }

  const popover =
    open && mounted
      ? createPortal(
          <div
            ref={panelRef}
            id={popoverId}
            role="dialog"
            aria-label={t('git.mr.checksTitle')}
            style={panelStyle}
            onPointerEnter={clearTimers}
            onPointerLeave={scheduleClose}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            className="z-popover w-[320px] overflow-hidden rounded-md border border-line bg-panel shadow-lg"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-1.5 text-[11px] leading-4">
              <span className="font-semibold text-ink">{t('git.mr.checksTitle')}</span>
              <span className="text-[10px] text-ink-soft">{!isActiveTip ? t('git.mr.checksHistoryHint') : t('git.mr.checksBadgeSummary', { count: summary.items.length })}</span>
            </div>
            <div className="max-h-[220px] divide-y divide-line/60 overflow-y-auto py-0.5">
              {summary.items.map((item) => {
                const interactive = Boolean(item.onAction || isSafeHttpUrl(item.url))
                const ActionIcon = isSafeHttpUrl(item.url) ? LuExternalLink : LuGitMerge
                const rowInner = (
                  <>
                    <CheckRowStatusIcon status={item.status} severityKind={item.severityKind} />
                    <div className="min-w-0 flex-1 text-left">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-ink">{item.label}</span>
                        {item.badgeLabel ? (
                          <Badge tone={item.badgeTone ?? 'neutral'} size="mini" dot={false} data-check-item-badge={item.badgeTone ?? 'neutral'}>
                            {item.badgeLabel}
                          </Badge>
                        ) : null}
                      </div>
                      {item.summary ? <div className="mt-0.5 whitespace-normal break-words text-[11px] leading-snug text-ink-soft">{item.summary}</div> : null}
                    </div>
                    {interactive ? (
                      <ActionIcon
                        className="mt-0.5 size-3.5 shrink-0 text-ink-soft opacity-70 transition-opacity group-hover/check:opacity-100"
                        aria-label={item.url ? t('git.mr.checksOpenExternal') : t('git.mr.checksInspectConflict')}
                      />
                    ) : null}
                  </>
                )

                return interactive ? (
                  <button
                    key={item.id}
                    type="button"
                    data-check-item-status={item.status}
                    data-check-item-category={item.category}
                    onClick={() => handleItemActivate(item)}
                    className="group/check flex w-full cursor-pointer items-start gap-2 px-2.5 py-1.5 transition-colors hover:bg-[var(--overlay-08)]"
                  >
                    {rowInner}
                  </button>
                ) : (
                  <div key={item.id} data-check-item-status={item.status} data-check-item-category={item.category} className="flex items-start gap-2 px-2.5 py-1.5">
                    {rowInner}
                  </div>
                )
              })}
            </div>
          </div>,
          document.body
        )
      : null

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        data-commit-checks-status={summary.status}
        data-commit-checks-decay={isActiveTip ? 'active' : 'historical'}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onPointerEnter={scheduleOpen}
        onPointerLeave={scheduleClose}
        onClick={(event) => {
          event.stopPropagation()
          clearTimers()
          if (open && pinned) {
            setOpen(false)
            setPinned(false)
          } else {
            setPinned(true)
            setOpen(true)
          }
        }}
        className={cn(
          'relative z-20 inline-flex h-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[3.5px] border leading-none transition-all select-none',
          PILL_CLASS_BY_STATUS[summary.status],
          !isActiveTip && !open ? 'opacity-40 group-hover/commit:opacity-100 group-focus-within/commit:opacity-100' : 'opacity-100',
          className
        )}
      >
        {pillContent}
      </button>
      {popover}
    </>
  )
}
