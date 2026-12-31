'use client'

import { Fragment, type ReactNode, type Ref, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { Badge, type BadgeTone } from '@/components/sk/Badge'
import { FORM_CONTROL_H } from '@/components/sk/control'
import { Tooltip } from '@/components/sk/Tooltip/Tooltip'
import { cn } from '@/lib/utils'

export type SegmentedNavItem<T extends string> = {
  id: T
  label: string
  /** Optional count or short status rendered inside a dedicated `<Badge size="mini" dot={false}>`. */
  badge?: number | string
  /** Optional active badge tone (defaults to `'accent'` when active, `'neutral'` when inactive). */
  badgeTone?: BadgeTone
  /** Optional icon; when provided without `showLabel`, renders icon-only with label as aria/tooltip. */
  icon?: ReactNode
  /** Keep text label visible alongside `icon`. */
  showLabel?: boolean
  /** Optional trailing icon rendered after the text label (e.g. dropdown chevron). */
  trailingIcon?: ReactNode
  /** Optional content panel ID; automatically wires tab/tabpanel ARIA linkage. */
  panelId?: string
  /** Optional `data-testid` forwarded to the tab button. */
  testId?: string
  /** Optional tooltip shown on hover/focus (suppressed when `ariaExpanded` is true). */
  tooltip?: string
  /** Optional ref forwarded to the tab button (e.g. popover anchor). */
  buttonRef?: Ref<HTMLButtonElement>
  ariaExpanded?: boolean
  ariaControls?: string
}

export type SegmentedNavSize = 'mini' | 'sm' | 'md'

export type SegmentedNavProps<T extends string> = {
  items: readonly SegmentedNavItem<T>[]
  value: T
  onChange: (id: T) => void
  'aria-label': string
  className?: string
  size?: SegmentedNavSize
}

const LINK_SELECTOR = '[data-header-nav-link]'

type IndicatorState = { left: number; width: number; opacity: number }

function measureIndicator(nav: HTMLElement, target: HTMLElement): IndicatorState {
  const navRect = nav.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const rawLeft = targetRect.left - navRect.left + nav.scrollLeft - nav.clientLeft
  const left = Math.floor(rawLeft)
  const right = Math.ceil(rawLeft + targetRect.width)
  return {
    left,
    width: Math.max(0, right - left),
    opacity: 1,
  }
}

/** 工单 SegmentedHeaderNav + HeaderNavIndicator 同款交互：凹槽底、滑动指示、hover/focus 跟随 */
export function SegmentedNav<T extends string>({ items, value, onChange, 'aria-label': ariaLabel, className, size = 'md' }: SegmentedNavProps<T>) {
  const navRef = useRef<HTMLElement>(null)
  const [indicator, setIndicator] = useState<IndicatorState>({ left: 0, width: 0, opacity: 0 })
  const [ready, setReady] = useState(false)

  const syncToActive = useCallback(() => {
    const nav = navRef.current
    if (!nav) return
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
    const active = nav.querySelector<HTMLElement>(`${LINK_SELECTOR}[data-nav-id="${escaped}"]`)
    if (!active) {
      setIndicator((prev) => (prev.opacity === 0 ? prev : { ...prev, opacity: 0 }))
      return
    }
    const next = measureIndicator(nav, active)
    setIndicator((prev) => (prev.left === next.left && prev.width === next.width && prev.opacity === next.opacity ? prev : next))
  }, [value])

  const itemSignature = items.map((item) => `${item.id}:${item.label}:${item.badge ?? ''}:${item.showLabel ? 1 : 0}:${item.trailingIcon ? 1 : 0}`).join('\0')

  useLayoutEffect(() => {
    syncToActive()
    setReady((prev) => (prev ? prev : true))
  }, [syncToActive, itemSignature])

  useEffect(() => {
    const nav = navRef.current
    if (!nav || !ready) return
    const navElement = nav
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
    const active = navElement.querySelector<HTMLElement>(`${LINK_SELECTOR}[data-nav-id="${escaped}"]`)

    function handlePointerOver(event: PointerEvent) {
      const link = (event.target as HTMLElement).closest<HTMLElement>(LINK_SELECTOR)
      if (!link || !navElement.contains(link)) return
      setIndicator(measureIndicator(navElement, link))
    }

    function handlePointerLeave() {
      syncToActive()
    }

    function handleFocusIn(event: FocusEvent) {
      const link = (event.target as HTMLElement).closest<HTMLElement>(LINK_SELECTOR)
      if (link && navElement.contains(link)) {
        setIndicator(measureIndicator(navElement, link))
      }
    }

    function handleFocusOut() {
      window.requestAnimationFrame(() => {
        if (!navElement.contains(document.activeElement)) {
          syncToActive()
        }
      })
    }

    function handleResize() {
      syncToActive()
    }

    let resizeObserver: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncToActive()
      })
      resizeObserver.observe(navElement)
      if (active) resizeObserver.observe(active)
    }

    const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined
    let activeMounted = true
    if (fonts?.ready) {
      void fonts.ready.then(() => {
        if (activeMounted) syncToActive()
      })
    }

    navElement.addEventListener('pointerover', handlePointerOver)
    navElement.addEventListener('pointerleave', handlePointerLeave)
    navElement.addEventListener('focusin', handleFocusIn)
    navElement.addEventListener('focusout', handleFocusOut)
    window.addEventListener('resize', handleResize)

    return () => {
      activeMounted = false
      resizeObserver?.disconnect()
      navElement.removeEventListener('pointerover', handlePointerOver)
      navElement.removeEventListener('pointerleave', handlePointerLeave)
      navElement.removeEventListener('focusin', handleFocusIn)
      navElement.removeEventListener('focusout', handleFocusOut)
      window.removeEventListener('resize', handleResize)
    }
  }, [ready, syncToActive, value])

  return (
    <nav
      ref={navRef}
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'relative box-border flex w-fit max-w-none shrink-0 items-center gap-0.5 overflow-hidden border border-line p-0.5',
        size === 'mini' ? 'h-7 rounded-[0.25rem]' : size === 'sm' ? 'h-8 rounded-[0.25rem]' : cn(FORM_CONTROL_H, 'rounded-[0.2rem]'),
        'bg-[color-mix(in_oklab,var(--inset)_88%,var(--panel))]',
        className
      )}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute top-0.5 bottom-0.5 z-0 rounded-[0.15rem] bg-panel',
          'shadow-[0_1px_2px_rgb(0_0_0/0.28)] ring-1 ring-inset ring-[color-mix(in_oklab,var(--line)_70%,transparent)]',
          'transition-[left,width,opacity] duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none'
        )}
        style={{ left: indicator.left, width: indicator.width, opacity: indicator.opacity }}
      />
      {items.map((item) => {
        const active = item.id === value
        const iconOnly = !!item.icon && !item.showLabel
        const hasBadge = !iconOnly && item.badge !== undefined && item.badge !== null && item.badge !== ''
        const btn = (
          <button
            ref={item.buttonRef}
            type="button"
            role="tab"
            data-header-nav-link=""
            data-nav-id={item.id}
            data-testid={item.testId}
            aria-label={hasBadge ? `${item.label} ${item.badge}` : item.label}
            aria-selected={active}
            aria-expanded={item.ariaExpanded}
            aria-controls={item.ariaControls ?? item.panelId}
            id={item.panelId ? `${item.panelId}-tab` : undefined}
            tabIndex={active ? 0 : -1}
            className={cn(
              'relative z-[1] inline-flex h-full min-h-0 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-[0.15rem] border-0 bg-transparent',
              'font-medium leading-none text-ink-soft no-underline transition-colors hover:text-ink',
              'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_oklab,var(--accent)_55%,transparent)]',
              iconOnly
                ? size === 'mini'
                  ? 'w-6.5 px-0'
                  : size === 'sm'
                    ? 'w-7.5 px-0'
                    : 'w-8 px-0'
                : size === 'mini'
                  ? 'gap-1 px-2 text-[0.72rem]'
                  : size === 'sm'
                    ? 'gap-1 px-2.5 text-[0.75rem]'
                    : 'gap-1.5 px-3 text-[0.8125rem]',
              active && 'text-accent'
            )}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => {
              const index = items.findIndex((candidate) => candidate.id === item.id)
              const next =
                event.key === 'ArrowRight'
                  ? (index + 1) % items.length
                  : event.key === 'ArrowLeft'
                    ? (index - 1 + items.length) % items.length
                    : event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? items.length - 1
                        : -1
              if (next < 0) return
              event.preventDefault()
              onChange(items[next].id)
              navRef.current?.querySelectorAll<HTMLButtonElement>(LINK_SELECTOR)[next]?.focus({ preventScroll: true })
            }}
          >
            {iconOnly ? (
              <span className={cn('inline-flex items-center justify-center [&_svg]:size-full', size === 'mini' ? 'size-3.5' : size === 'sm' ? 'size-4' : 'size-[1.05rem]')}>
                {item.icon}
              </span>
            ) : (
              <>
                {item.icon && (
                  <span className={cn('inline-flex shrink-0 items-center justify-center [&_svg]:size-full', size === 'mini' ? 'size-3' : size === 'sm' ? 'size-3.5' : 'size-4')}>
                    {item.icon}
                  </span>
                )}
                <span className="truncate">{item.label}</span>
                {hasBadge && (
                  <Badge tone={active ? (item.badgeTone ?? 'accent') : 'neutral'} size="mini" dot={false} className="shrink-0 px-1.5 font-mono font-semibold tabular-nums">
                    {item.badge}
                  </Badge>
                )}
                {item.trailingIcon && <span className="inline-flex shrink-0 items-center justify-center">{item.trailingIcon}</span>}
              </>
            )}
          </button>
        )
        const tooltipContent = item.ariaExpanded ? null : iconOnly ? item.label : item.tooltip
        return tooltipContent ? (
          <Tooltip key={item.id} content={tooltipContent} placement="top" touchBehavior="passthrough">
            {btn}
          </Tooltip>
        ) : (
          <Fragment key={item.id}>{btn}</Fragment>
        )
      })}
    </nav>
  )
}
