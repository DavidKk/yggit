'use client'

import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react'

/**
 * Dynamically hides header items strictly in the supplied `hideOrder` (index 0 hides first)
 * based on real measured DOM widths via `ResizeObserver`, eliminating brittle fixed pixel breakpoints.
 *
 * Usage:
 * - Attach `headerRef` to the `<header>` container
 * - Mark fixed elements (always kept) with `data-header-fixed="true"`
 * - Mark each optional element with `data-header-item="<key>"` matching an entry in `hideOrder`
 */
export function useHeaderOverflowPriority<K extends string>(headerRef: RefObject<HTMLElement | null>, hideOrder: readonly K[], contentKey: string): ReadonlySet<K> {
  const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<K>>(() => new Set())
  const widthCacheRef = useRef<Partial<Record<K, number>>>({})

  const recompute = useCallback(() => {
    const header = headerRef.current
    if (!header) return
    const totalWidth = header.clientWidth
    if (totalWidth <= 0) return

    const styles = window.getComputedStyle(header)
    const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0)
    const interZoneGap = parseFloat(styles.columnGap) || parseFloat(styles.gap) || 0

    let fixedWidth = 0
    header.querySelectorAll<HTMLElement>('[data-header-fixed="true"]').forEach((el) => {
      fixedWidth += el.getBoundingClientRect().width
    })

    const presentKeys: K[] = []
    const itemEls = new Map<K, HTMLElement>()
    const itemGaps = new Map<K, number>()
    header.querySelectorAll<HTMLElement>('[data-header-item]').forEach((el) => {
      const key = el.getAttribute('data-header-item') as K | null
      if (!key) return
      itemEls.set(key, el)
      const parent = el.parentElement
      const parentGap = parent ? parseFloat(window.getComputedStyle(parent).columnGap) || parseFloat(window.getComputedStyle(parent).gap) || 0 : 0
      itemGaps.set(key, parentGap)
      const rectW = el.getBoundingClientRect().width
      if (rectW > 0) {
        widthCacheRef.current[key] = rectW
      }
      presentKeys.push(key)
    })

    // Reserve only actual header padding, inter-zone gap, and a tiny subpixel rounding buffer.
    const presentSet = new Set(presentKeys)
    const orderedPresent = hideOrder.filter((k) => presentSet.has(k))
    let usedWidth = fixedWidth + padX + interZoneGap + 2
    const nextHidden = new Set<K>()

    // Keep items in reverse hide order (highest priority / right-most toolbar buttons kept longest).
    let blocking = false
    for (let i = orderedPresent.length - 1; i >= 0; i -= 1) {
      const key = orderedPresent[i]
      const elWidth = widthCacheRef.current[key] ?? (itemEls.get(key)?.getBoundingClientRect().width || 24)
      const needed = elWidth + (itemGaps.get(key) ?? 0)
      if (!blocking && usedWidth + needed <= totalWidth) {
        usedWidth += needed
      } else {
        blocking = true
        nextHidden.add(key)
      }
    }

    setHiddenKeys((prev) => {
      if (prev.size === nextHidden.size && [...nextHidden].every((k) => prev.has(k))) {
        return prev
      }
      return nextHidden
    })
  }, [headerRef, hideOrder])

  useLayoutEffect(() => {
    const header = headerRef.current
    if (!header || typeof window === 'undefined') return
    recompute()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => recompute())
    ro.observe(header)
    return () => ro.disconnect()
  }, [contentKey, headerRef, recompute])

  // Re-measure after items become visible so stale cached widths immediately correct before paint.
  useLayoutEffect(() => {
    recompute()
  }, [hiddenKeys, recompute])

  return hiddenKeys
}
