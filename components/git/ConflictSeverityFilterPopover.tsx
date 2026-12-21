'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuCheck, LuChevronDown, LuCircleAlert, LuFileWarning, LuInfo, LuListFilter, LuOctagonAlert, LuShieldAlert, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useFloatingPanel } from '@/components/sk/useFloatingPanel'
import { styleForConflictSeverity } from '@/lib/git/conflict-severity-ui'
import type { ConflictSeverity } from '@/lib/git/conflict-types'
import { cn } from '@/lib/utils'

const SEVERITY_ITEMS: Array<{
  key: ConflictSeverity
  labelKey: 'severityCritical' | 'severityHigh' | 'severityMedium' | 'severityLow'
  Icon: typeof LuOctagonAlert
}> = [
  { key: 'critical', labelKey: 'severityCritical', Icon: LuOctagonAlert },
  { key: 'high', labelKey: 'severityHigh', Icon: LuTriangleAlert },
  { key: 'medium', labelKey: 'severityMedium', Icon: LuCircleAlert },
  { key: 'low', labelKey: 'severityLow', Icon: LuInfo },
]

const TRIGGER_ICONS = {
  filter: LuListFilter,
  alert: LuTriangleAlert,
  severity: LuShieldAlert,
} as const

export interface ConflictSeverityFilterPopoverProps {
  counts: Record<ConflictSeverity, number>
  selected: ConflictSeverity[]
  onChange: (next: ConflictSeverity[]) => void
  totalConflictCount?: number
  conflictsOnly?: boolean
  onConflictsOnlyChange?: (next: boolean) => void
  extraEditCount?: number
  onJumpToExtraEdit?: () => void
  ariaLabel: string
  tooltip?: string
  icon?: 'filter' | 'alert' | 'severity'
  highestSeverity?: ConflictSeverity
  showChevron?: boolean
  showAllTiers?: boolean
}

/** Compact Icon Button + Multi-select Popover for conflict severity filtering without toolbar width jitter. */
export function ConflictSeverityFilterPopover({
  counts,
  selected,
  onChange,
  totalConflictCount,
  conflictsOnly,
  onConflictsOnlyChange,
  extraEditCount = 0,
  onJumpToExtraEdit,
  ariaLabel,
  tooltip,
  icon = 'filter',
  highestSeverity,
  showChevron = true,
  showAllTiers = false,
}: ConflictSeverityFilterPopoverProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    setMounted(true)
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
    function onDocMouseDown(event: MouseEvent) {
      const target = event.target as Node
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return
      setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      anchorRef.current?.focus()
    }
    document.addEventListener('mousedown', onDocMouseDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const visibleSeverities = showAllTiers ? SEVERITY_ITEMS : SEVERITY_ITEMS.filter(({ key }) => counts[key] > 0)
  if (visibleSeverities.length === 0 && extraEditCount <= 0 && !onConflictsOnlyChange) return null

  const activeCount = selected.length > 0 ? selected.length : 0
  const hasFilter = activeCount > 0 || Boolean(conflictsOnly)
  const activeColor = styleForConflictSeverity(selected[0] ?? highestSeverity).textClass
  const TriggerIcon = TRIGGER_ICONS[icon]

  const toggleSeverity = (key: ConflictSeverity) => {
    const next = selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key]
    onChange(next)
    if (next.length > 0 && onConflictsOnlyChange && !conflictsOnly) {
      onConflictsOnlyChange(true)
    }
  }

  const handleReset = () => {
    onChange([])
    onConflictsOnlyChange?.(false)
  }

  const button = (
    <button
      ref={anchorRef}
      type="button"
      data-severity-popover-trigger=""
      aria-label={ariaLabel}
      aria-expanded={open}
      aria-haspopup="menu"
      aria-controls={open ? menuId : undefined}
      aria-pressed={hasFilter || undefined}
      onClick={(event) => {
        event.stopPropagation()
        setOpen((prev) => {
          const nextOpen = !prev
          if (nextOpen && onConflictsOnlyChange && !conflictsOnly && selected.length === 0) {
            onConflictsOnlyChange(true)
          }
          return nextOpen
        })
      }}
      className={cn(
        'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded border-0 bg-transparent px-1.5 text-xs transition-colors outline-none',
        'hover:bg-[var(--overlay-08)] focus-visible:ring-1 focus-visible:ring-accent',
        hasFilter ? cn('bg-[var(--overlay-08)]', activeColor) : icon !== 'filter' && highestSeverity ? activeColor : 'text-ink-soft hover:text-ink'
      )}
    >
      <TriggerIcon className="size-4 shrink-0" aria-hidden="true" />
      {activeCount > 0 ? (
        <span data-testid="severity-selected-count" className="rounded-full bg-accent/20 px-1 py-0.5 font-mono text-[10px] leading-none font-semibold text-accent tabular-nums">
          {activeCount}
        </span>
      ) : null}
      {showChevron ? <LuChevronDown className="size-2.5 shrink-0 opacity-75" aria-hidden="true" /> : null}
    </button>
  )

  const popover =
    open && mounted
      ? createPortal(
          <div
            ref={panelRef}
            id={menuId}
            role="menu"
            aria-label={ariaLabel}
            style={panelStyle}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            className="z-popover w-[216px] overflow-hidden rounded-md border border-line bg-panel shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-line px-2.5 py-1.5 text-[11px] leading-4">
              <span className="inline-flex items-center font-semibold leading-4 text-ink">{t('git.commit.severityFilterTitle')}</span>
              <button
                type="button"
                data-severity-reset=""
                disabled={!hasFilter}
                onClick={handleReset}
                className={cn(
                  'inline-flex cursor-pointer items-center rounded px-1 py-0.5 text-[11px] leading-4 transition-colors',
                  hasFilter ? 'text-accent hover:bg-[var(--overlay-08)]' : 'cursor-default text-ink-soft/45'
                )}
              >
                {t('git.commit.resetFilter')}
              </button>
            </div>
            <div className="py-1">
              {onConflictsOnlyChange ? (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={Boolean(conflictsOnly)}
                  data-filter-item="conflicts-only"
                  onClick={() => {
                    const next = !conflictsOnly
                    onConflictsOnlyChange(next)
                    if (!next) onChange([])
                  }}
                  className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 px-2.5 text-left text-xs leading-4 text-ink transition-colors hover:bg-[var(--overlay-08)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <LuTriangleAlert className={cn('size-3.5 shrink-0', activeColor)} aria-hidden="true" />
                    <span className="flex min-w-0 items-baseline gap-1">
                      <span className="truncate leading-4">{t('git.commit.conflictsOnly')}</span>
                      {typeof totalConflictCount === 'number' ? <span className="shrink-0 text-xs leading-4 text-ink-soft tabular-nums">({totalConflictCount})</span> : null}
                    </span>
                  </span>
                  {conflictsOnly ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
                </button>
              ) : null}
              {onConflictsOnlyChange && visibleSeverities.length > 0 ? <div className="my-1 border-t border-line/70" /> : null}
              {visibleSeverities.map(({ key, labelKey, Icon }) => {
                const count = counts[key]
                const checked = selected.includes(key)
                const style = styleForConflictSeverity(key)
                const disabledTier = showAllTiers && count === 0 && !checked
                return (
                  <button
                    key={key}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={checked}
                    disabled={disabledTier}
                    data-severity-option={key}
                    onClick={() => toggleSeverity(key)}
                    className={cn(
                      'flex h-8 w-full items-center justify-between gap-2 px-2.5 text-left text-xs leading-4 transition-colors',
                      disabledTier ? 'cursor-default text-ink-soft/45' : 'cursor-pointer text-ink hover:bg-[var(--overlay-08)]'
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon className={cn('size-3.5 shrink-0', disabledTier ? 'text-ink-soft/45' : style.textClass)} aria-hidden="true" />
                      <span className="flex min-w-0 items-baseline gap-1">
                        <span className="truncate leading-4">{t(`git.commit.${labelKey}`)}</span>
                        <span className="shrink-0 text-xs leading-4 text-ink-soft tabular-nums">({count})</span>
                      </span>
                    </span>
                    {checked ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
                  </button>
                )
              })}
              {extraEditCount > 0 && onJumpToExtraEdit ? (
                <>
                  {visibleSeverities.length > 0 ? <div className="my-1 border-t border-line/70" /> : null}
                  <button
                    type="button"
                    role="menuitem"
                    data-severity-option="extra-edits"
                    onClick={() => {
                      onJumpToExtraEdit()
                      setOpen(false)
                    }}
                    className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 px-2.5 text-left text-xs leading-4 text-ink transition-colors hover:bg-[var(--overlay-08)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <LuFileWarning className={cn('size-3.5 shrink-0', styleForConflictSeverity('high').textClass)} aria-hidden="true" />
                      <span className="truncate leading-4">{t('git.diff.evilMergeCount', { count: extraEditCount })}</span>
                    </span>
                  </button>
                </>
              ) : null}
            </div>
          </div>,
          document.body
        )
      : null

  return (
    <>
      {tooltip && !open ? (
        <Tooltip content={tooltip} placement="bottom">
          {button}
        </Tooltip>
      ) : (
        button
      )}
      {popover}
    </>
  )
}
