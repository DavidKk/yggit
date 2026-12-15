'use client'

import React, { Fragment, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuCheck, LuChevronRight, LuInfo, LuTriangleAlert } from 'react-icons/lu'

import type { FloatingMenuItem } from '@/lib/git/branch-context-menu'
import { markEscapeHandled } from '@/lib/ui/escape-guard'
import { cn } from '@/lib/utils'

export type { FloatingMenuItem }

export type FloatingAnchor = { x: number; y: number; width?: number }

export interface FloatingMenuProps {
  anchor: FloatingAnchor
  ariaLabel: string
  color: string
  onClose: () => void
  children?: ReactNode
  items?: FloatingMenuItem[]
  variant?: 'context' | 'overlay'
  ignoreRef?: RefObject<HTMLElement | null>
  onMouseEnter?: () => void
  onMouseLeave?: () => void
}

/**
 * Universal Floating Context Menu / Dropdown overlay.
 * Supports:
 * - Direct coordinate positioning with boundary clamps
 * - Multi-level grouped items with separator lines
 * - Cascading submenus with automatic left/right overflow flip
 * - Single-click execution with modal confirmation handled by action handlers
 */
export function FloatingMenu({ anchor, ariaLabel, color, onClose, children, items, variant = 'context', ignoreRef, onMouseEnter, onMouseLeave }: FloatingMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const isOverlay = variant === 'overlay'

  // Calculate initial position directly to avoid (0,0) flash
  const initialPos = useMemo(() => {
    if (typeof window === 'undefined') return anchor
    const estimatedW = isOverlay ? Math.max(192, anchor.width || 0) : 236
    const estimatedH = 260
    const left = isOverlay
      ? Math.max(8, Math.min(anchor.x, window.scrollX + window.innerWidth - estimatedW - 8))
      : Math.max(8, Math.min(anchor.x, window.innerWidth - estimatedW - 8))
    const top = isOverlay
      ? Math.max(8, Math.min(anchor.y, window.scrollY + window.innerHeight - estimatedH - 8))
      : Math.max(8, Math.min(anchor.y, window.innerHeight - estimatedH - 8))
    return { x: left, y: top }
  }, [anchor, isOverlay])

  const [position, setPosition] = useState(initialPos)
  const [activeSubmenu, setActiveSubmenu] = useState<{
    key: string
    items: FloatingMenuItem[]
    anchorRect: DOMRect
  } | null>(null)
  const [hoveredTip, setHoveredTip] = useState<{
    item: FloatingMenuItem
    anchorRect: DOMRect
  } | null>(null)

  const submenuTimerRef = useRef<number | null>(null)
  const hoverTipTimerRef = useRef<number | null>(null)

  const clearHoverTip = useCallback(() => {
    if (hoverTipTimerRef.current !== null) {
      window.clearTimeout(hoverTipTimerRef.current)
      hoverTipTimerRef.current = null
    }
    setHoveredTip(null)
  }, [])

  const scheduleHoverTip = useCallback((item: FloatingMenuItem, el: HTMLElement) => {
    if (hoverTipTimerRef.current !== null) {
      window.clearTimeout(hoverTipTimerRef.current)
      hoverTipTimerRef.current = null
    }
    const hasNote = Boolean(item.howItWorks || item.defectWarning)
    if (!hasNote || (item.children && item.children.length > 0)) {
      setHoveredTip(null)
      return
    }
    const anchorRect = el.getBoundingClientRect()
    hoverTipTimerRef.current = window.setTimeout(() => {
      setHoveredTip({ item, anchorRect })
      hoverTipTimerRef.current = null
    }, 180)
  }, [])

  useLayoutEffect(() => {
    const node = menuRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const left = isOverlay
      ? Math.max(8, Math.min(anchor.x, window.scrollX + window.innerWidth - rect.width - 8))
      : Math.max(8, Math.min(anchor.x, window.innerWidth - rect.width - 8))
    const top = isOverlay
      ? Math.max(8, Math.min(anchor.y, window.scrollY + window.innerHeight - rect.height - 8))
      : Math.max(8, Math.min(anchor.y, window.innerHeight - rect.height - 8))
    setPosition({ x: left, y: top })
  }, [anchor, isOverlay])

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return
      if (menuRef.current?.contains(event.target)) return
      if (event.target.closest('[data-git-floating-submenu]')) return
      if (ignoreRef?.current?.contains(event.target)) return
      onClose()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        markEscapeHandled(event)
        onClose()
      }
    }
    const handleScroll = (event: Event) => {
      if (event.target instanceof Element && (menuRef.current?.contains(event.target) || event.target.closest('[data-git-floating-submenu]'))) return
      onClose()
    }
    const handleWheel = (event: WheelEvent) => {
      if (event.target instanceof Element && (menuRef.current?.contains(event.target) || event.target.closest('[data-git-floating-submenu]'))) return
      if (Math.hypot(event.deltaX, event.deltaY) > 3) {
        onClose()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('scroll', handleScroll, { capture: true, passive: true })
    window.addEventListener('wheel', handleWheel, { capture: true, passive: true })
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('wheel', handleWheel, true)
      if (submenuTimerRef.current !== null) window.clearTimeout(submenuTimerRef.current)
      if (hoverTipTimerRef.current !== null) window.clearTimeout(hoverTipTimerRef.current)
    }
  }, [ignoreRef, onClose])

  const openSubmenuFor = useCallback((item: FloatingMenuItem, target: HTMLElement) => {
    if (submenuTimerRef.current !== null) {
      window.clearTimeout(submenuTimerRef.current)
      submenuTimerRef.current = null
    }
    const rect = target.getBoundingClientRect()
    setActiveSubmenu({
      key: item.key,
      items: item.children || [],
      anchorRect: rect,
    })
  }, [])

  const closeSubmenuWithDelay = useCallback((delayMs = 180) => {
    if (submenuTimerRef.current !== null) {
      window.clearTimeout(submenuTimerRef.current)
    }
    submenuTimerRef.current = window.setTimeout(() => {
      setActiveSubmenu(null)
      submenuTimerRef.current = null
    }, delayMs)
  }, [])

  const cancelCloseSubmenu = useCallback(() => {
    if (submenuTimerRef.current !== null) {
      window.clearTimeout(submenuTimerRef.current)
      submenuTimerRef.current = null
    }
  }, [])

  return createPortal(
    <>
      <div
        ref={menuRef}
        role={variant === 'context' ? 'menu' : 'list'}
        aria-label={ariaLabel}
        data-git-floating-menu=""
        className={cn(
          variant === 'overlay'
            ? 'absolute z-context-menu min-w-48 max-w-[min(24rem,calc(100vw-16px))] max-h-[min(240px,calc(100vh-16px))] overflow-y-auto rounded-lg bg-panel p-0 shadow-lg outline-none'
            : 'fixed z-context-menu w-[236px] min-w-[220px] max-w-[min(260px,calc(100vw-16px))] max-h-[min(480px,calc(100vh-16px))] overflow-y-auto overflow-x-visible rounded-xl border border-line bg-panel p-1.5 shadow-2xl outline-none animate-in fade-in zoom-in-95 duration-100'
        )}
        style={{
          left: position.x,
          top: position.y,
          minWidth: variant === 'overlay' ? anchor.width : undefined,
        }}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {items
          ? items.map((item, index) => {
              const prevItem = index > 0 ? items[index - 1] : undefined
              const showDivider = Boolean(item.dividerBefore || (prevItem && prevItem.group && item.group && prevItem.group !== item.group))
              return (
                <Fragment key={item.key}>
                  {showDivider ? <div className="my-1 border-t border-line/60" role="separator" /> : null}
                  <FloatingMenuItemRow
                    item={item}
                    color={color}
                    onClose={onClose}
                    isSubmenuActive={activeSubmenu?.key === item.key}
                    onHoverItem={(hoveredItem, el) => {
                      if (hoveredItem.children && hoveredItem.children.length > 0) {
                        clearHoverTip()
                        openSubmenuFor(hoveredItem, el)
                      } else {
                        closeSubmenuWithDelay(120)
                        scheduleHoverTip(hoveredItem, el)
                      }
                    }}
                    onLeaveItem={() => {
                      clearHoverTip()
                      closeSubmenuWithDelay(180)
                    }}
                    onClickItem={(clickedItem, el) => {
                      clearHoverTip()
                      openSubmenuFor(clickedItem, el)
                    }}
                  />
                </Fragment>
              )
            })
          : children}
      </div>

      {/* Cascading Submenu Flyout */}
      {activeSubmenu && (
        <FloatingSubmenu
          anchorRect={activeSubmenu.anchorRect}
          items={activeSubmenu.items}
          color={color}
          onClose={() => {
            clearHoverTip()
            onClose()
          }}
          onMouseEnter={cancelCloseSubmenu}
          onMouseLeave={() => {
            clearHoverTip()
            closeSubmenuWithDelay(180)
          }}
          onHoverLeafItem={scheduleHoverTip}
          onLeaveLeafItem={clearHoverTip}
        />
      )}

      {/* Leaf Item Explanation & Defect Hover Card */}
      {hoveredTip ? <FloatingMenuHoverCard item={hoveredTip.item} anchorRect={hoveredTip.anchorRect} /> : null}
    </>,
    document.body
  )
}

function FloatingMenuItemRow({
  item,
  onClose,
  color: _color,
  isSubmenuActive = false,
  onHoverItem,
  onLeaveItem,
  onClickItem,
}: {
  item: FloatingMenuItem
  onClose: () => void
  color?: string
  isSubmenuActive?: boolean
  onHoverItem?: (item: FloatingMenuItem, el: HTMLElement) => void
  onLeaveItem?: () => void
  onClickItem?: (item: FloatingMenuItem, el: HTMLElement) => void
}) {
  const rowRef = useRef<HTMLButtonElement | null>(null)
  const hasChildren = Boolean(item.children && item.children.length > 0)

  const handlePointerEnter = () => {
    if (rowRef.current) {
      onHoverItem?.(item, rowRef.current)
    }
  }

  const handlePointerLeave = () => {
    onLeaveItem?.()
  }

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (hasChildren && rowRef.current) {
      onClickItem?.(item, rowRef.current)
      return
    }

    onClose()
    void item.onSelect?.()
  }

  return (
    <div className="relative w-full" onMouseEnter={handlePointerEnter} onMouseLeave={handlePointerLeave}>
      <button
        ref={rowRef}
        type="button"
        role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
        aria-checked={item.checked}
        data-menu-key={item.key}
        disabled={item.disabled}
        onClick={handleClick}
        className={cn(
          'relative flex h-[34px] w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1 text-left text-xs font-medium transition-colors select-none',
          isSubmenuActive ? 'bg-[var(--overlay-10)] text-ink' : '',
          item.danger ? 'text-fail hover:bg-fail/15 hover:text-fail' : 'text-ink hover:bg-[var(--overlay-10)] hover:text-ink',
          item.disabled && 'opacity-40 cursor-not-allowed'
        )}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1 truncate">
          {item.icon}
          <span className="truncate">{item.label}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 ml-1">
          {item.checked ? <LuCheck className="size-3.5 text-accent" aria-hidden="true" /> : null}
          {item.badge && <span className="rounded bg-[var(--overlay-10)] px-1.5 py-0.5 text-[10px] font-mono font-medium text-ink-soft">{item.badge}</span>}
          {item.shortcut && <span className="text-[11px] font-mono text-ink-soft/70">{item.shortcut}</span>}
          {hasChildren && <LuChevronRight className="size-3.5 text-ink-soft/70 shrink-0" aria-hidden />}
        </div>
      </button>
    </div>
  )
}

function FloatingSubmenu({
  anchorRect,
  items,
  color,
  onClose,
  onMouseEnter,
  onMouseLeave,
  onHoverLeafItem,
  onLeaveLeafItem,
}: {
  anchorRect: DOMRect
  items: FloatingMenuItem[]
  color: string
  onClose: () => void
  onMouseEnter: () => void
  onMouseLeave: () => void
  onHoverLeafItem: (item: FloatingMenuItem, el: HTMLElement) => void
  onLeaveLeafItem: () => void
}) {
  const submenuRef = useRef<HTMLDivElement | null>(null)

  const submenuWidth = 236
  const fitsRight = typeof window !== 'undefined' ? anchorRect.right + submenuWidth + 8 <= window.innerWidth : true
  const initialLeft = fitsRight ? anchorRect.right - 2 : Math.max(8, anchorRect.left - submenuWidth + 2)
  const initialTop = typeof window !== 'undefined' ? Math.max(8, Math.min(anchorRect.top - 4, window.innerHeight - 280)) : anchorRect.top

  const [pos, setPos] = useState({ left: initialLeft, top: initialTop })

  useLayoutEffect(() => {
    const node = submenuRef.current
    if (!node) return
    const sRect = node.getBoundingClientRect()

    let left = fitsRight ? anchorRect.right - 2 : anchorRect.left - sRect.width + 2
    if (left + sRect.width > window.innerWidth - 8) {
      left = Math.max(8, anchorRect.left - sRect.width + 2)
    }
    let top = anchorRect.top - 4
    if (top + sRect.height > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - sRect.height - 8)
    }
    setPos({ left, top })
  }, [anchorRect, fitsRight])

  return createPortal(
    <div
      ref={submenuRef}
      role="menu"
      data-git-floating-submenu=""
      className={cn(
        'fixed z-context-submenu w-[236px] min-w-[220px] max-w-[min(260px,calc(100vw-16px))] overflow-hidden rounded-xl border border-line bg-panel p-1.5 shadow-2xl outline-none animate-in fade-in zoom-in-95 duration-100',
        fitsRight
          ? 'before:absolute before:-left-3 before:top-0 before:bottom-0 before:w-4 before:content-[""]'
          : 'before:absolute before:-right-3 before:top-0 before:bottom-0 before:w-4 before:content-[""]'
      )}
      style={{
        left: pos.left,
        top: pos.top,
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((child, idx) => {
        const prev = idx > 0 ? items[idx - 1] : undefined
        const showDiv = Boolean(child.dividerBefore || (prev?.group && child.group && prev.group !== child.group))
        return (
          <Fragment key={child.key}>
            {showDiv && <div className="my-1 border-t border-line/60" role="separator" />}
            <FloatingMenuItemRow item={child} onClose={onClose} color={color} onHoverItem={onHoverLeafItem} onLeaveItem={onLeaveLeafItem} />
          </Fragment>
        )
      })}
    </div>,
    document.body
  )
}

function FloatingMenuHoverCard({ item, anchorRect }: { item: FloatingMenuItem; anchorRect: DOMRect }) {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const estW = 268
  const fitsRight = typeof window !== 'undefined' ? anchorRect.right + estW + 14 <= window.innerWidth : true
  const initialLeft = fitsRight ? anchorRect.right + 8 : Math.max(8, anchorRect.left - estW - 8)
  const initialTop = typeof window !== 'undefined' ? Math.max(8, Math.min(anchorRect.top - 4, window.innerHeight - 160)) : anchorRect.top
  const [pos, setPos] = useState({ left: initialLeft, top: initialTop })

  useLayoutEffect(() => {
    const node = cardRef.current
    if (!node || typeof window === 'undefined') return
    const rect = node.getBoundingClientRect()
    let left = anchorRect.right + 8
    if (left + rect.width > window.innerWidth - 8) {
      left = Math.max(8, anchorRect.left - rect.width - 8)
    }
    const top = Math.max(8, Math.min(anchorRect.top - 4, window.innerHeight - rect.height - 8))
    setPos({ left, top })
  }, [anchorRect])

  const toneClass =
    item.defectTone === 'fail'
      ? 'border-fail/30 bg-fail/8 text-fail'
      : item.defectTone === 'warn'
        ? 'border-warn/30 bg-warn/10 text-warn'
        : 'border-line/70 bg-panel-2 text-ink-soft'

  return createPortal(
    <div
      ref={cardRef}
      role="tooltip"
      data-git-floating-hovercard=""
      style={{ left: pos.left, top: pos.top }}
      className="pointer-events-none fixed z-context-submenu w-[268px] max-w-[calc(100vw-16px)] rounded-xl border border-line bg-panel p-2.5 text-xs shadow-2xl animate-in fade-in duration-100"
    >
      <div className="font-semibold text-ink">{item.label}</div>
      {item.howItWorks ? (
        <div className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-soft">
          <LuInfo className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span>{item.howItWorks}</span>
        </div>
      ) : null}
      {item.defectWarning ? (
        <div className={cn('mt-2 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px] leading-snug', toneClass)}>
          <LuTriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{item.defectWarning}</span>
        </div>
      ) : null}
    </div>,
    document.body
  )
}
