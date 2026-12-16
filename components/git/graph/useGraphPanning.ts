'use client'

import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'

export interface GraphEdgeState {
  left: boolean
  right: boolean
  scrollLeft: number
}

/**
 * Manages horizontal graph panning with a two-phase "Scroll-Settle & Spring" lifecycle:
 * 1. Active scroll/drag (`isHorizontalPanning = true`): unlocks sticky node clamping so the canvas
 *    scrolls natively on the GPU compositor with zero per-frame React re-renders.
 * 2. Settle (`scrollend` / pointer release / 140ms idle): commits final `scrollLeft` once and triggers
 *    a spring transition (`isSpringSettling = true`) that glides off-viewport nodes into sticky slots.
 */
export function useGraphHorizontalViewport({
  frameRef,
  graphScrollRef,
  branchRef,
  graphRef,
  contentWidth,
  onDismissHover,
}: {
  frameRef: RefObject<HTMLDivElement | null>
  graphScrollRef: RefObject<HTMLDivElement | null>
  branchRef: MutableRefObject<number>
  graphRef: MutableRefObject<number>
  contentWidth: number
  onDismissHover: Dispatch<SetStateAction<null>> | (() => void)
}) {
  const [graphEdge, setGraphEdge] = useState<GraphEdgeState>({ left: false, right: false, scrollLeft: 0 })
  const [isHorizontalPanning, setIsHorizontalPanning] = useState(false)
  const [isSpringSettling, setIsSpringSettling] = useState(false)

  const isHorizontalPanningRef = useRef(false)
  const isPointerDraggingRef = useRef(false)
  const settledScrollLeftRef = useRef(0)
  const immediateSyncRafRef = useRef<number | null>(null)
  const panSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const springClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dismissHoverRef = useRef(onDismissHover)
  dismissHoverRef.current = onDismissHover

  const syncSiblingPanContainers = useCallback(
    (sourceNode: HTMLElement, scrollLeft: number) => {
      frameRef.current?.style.setProperty('--git-graph-scroll-x', `${scrollLeft}px`)
      if (!frameRef.current) return
      for (const el of frameRef.current.querySelectorAll<HTMLElement>('[data-git-graph-pan]')) {
        if (el !== sourceNode && Math.abs(el.scrollLeft - scrollLeft) > 0.5) {
          el.scrollLeft = scrollLeft
        }
      }
    },
    [frameRef]
  )

  const syncGraphEdgeImmediate = useCallback(() => {
    if (isHorizontalPanningRef.current || isPointerDraggingRef.current) return
    if (panSettleTimerRef.current !== null) {
      clearTimeout(panSettleTimerRef.current)
      panSettleTimerRef.current = null
    }
    if (springClearTimerRef.current !== null) {
      clearTimeout(springClearTimerRef.current)
      springClearTimerRef.current = null
    }
    setIsSpringSettling((prev) => (prev ? false : prev))
    const node = graphScrollRef.current || frameRef.current?.querySelector<HTMLDivElement>('[data-git-graph-pan]')
    if (!node) return
    const max = Math.max(0, node.scrollWidth - node.clientWidth)
    const scrollLeft = node.scrollLeft
    const left = scrollLeft > 1
    const right = scrollLeft < max - 1
    settledScrollLeftRef.current = scrollLeft
    setGraphEdge((prev) => {
      if (prev.scrollLeft !== scrollLeft) {
        dismissHoverRef.current(null)
      }
      return prev.left === left && prev.right === right && prev.scrollLeft === scrollLeft ? prev : { left, right, scrollLeft }
    })
    syncSiblingPanContainers(node, scrollLeft)
  }, [frameRef, graphScrollRef, syncSiblingPanContainers])

  const scheduleImmediateEdgeSync = useCallback(() => {
    if (immediateSyncRafRef.current !== null) cancelAnimationFrame(immediateSyncRafRef.current)
    immediateSyncRafRef.current = requestAnimationFrame(() => {
      immediateSyncRafRef.current = null
      syncGraphEdgeImmediate()
    })
  }, [syncGraphEdgeImmediate])

  const settleHorizontalPan = useCallback(() => {
    if (isPointerDraggingRef.current) return
    if (panSettleTimerRef.current !== null) {
      clearTimeout(panSettleTimerRef.current)
      panSettleTimerRef.current = null
    }
    const node = graphScrollRef.current || frameRef.current?.querySelector<HTMLDivElement>('[data-git-graph-pan]')
    if (!node) return
    const max = Math.max(0, node.scrollWidth - node.clientWidth)
    const scrollLeft = node.scrollLeft
    const left = scrollLeft > 1
    const right = scrollLeft < max - 1
    const wasPanning = isHorizontalPanningRef.current
    isHorizontalPanningRef.current = false
    settledScrollLeftRef.current = scrollLeft
    syncSiblingPanContainers(node, scrollLeft)

    if (wasPanning) {
      setIsSpringSettling(true)
      if (springClearTimerRef.current !== null) clearTimeout(springClearTimerRef.current)
      springClearTimerRef.current = setTimeout(() => {
        springClearTimerRef.current = null
        setIsSpringSettling(false)
      }, 320)
    }

    setIsHorizontalPanning(false)
    setGraphEdge((prev) => (prev.left === left && prev.right === right && prev.scrollLeft === scrollLeft ? prev : { left, right, scrollLeft }))
  }, [frameRef, graphScrollRef, syncSiblingPanContainers])

  const handleHorizontalPanScroll = useCallback(() => {
    if (immediateSyncRafRef.current !== null) {
      cancelAnimationFrame(immediateSyncRafRef.current)
      immediateSyncRafRef.current = null
    }
    const node = graphScrollRef.current || frameRef.current?.querySelector<HTMLDivElement>('[data-git-graph-pan]')
    if (!node) return
    const scrollLeft = node.scrollLeft
    syncSiblingPanContainers(node, scrollLeft)

    if (!isHorizontalPanningRef.current && Math.abs(scrollLeft - settledScrollLeftRef.current) <= 0.5) {
      return
    }

    if (!isHorizontalPanningRef.current) {
      if (springClearTimerRef.current !== null) {
        clearTimeout(springClearTimerRef.current)
        springClearTimerRef.current = null
      }
      setIsSpringSettling((prev) => (prev ? false : prev))
      isHorizontalPanningRef.current = true
      setIsHorizontalPanning(true)
      dismissHoverRef.current(null)
    }

    if (panSettleTimerRef.current !== null) clearTimeout(panSettleTimerRef.current)
    panSettleTimerRef.current = setTimeout(settleHorizontalPan, 140)
  }, [frameRef, graphScrollRef, settleHorizontalPan, syncSiblingPanContainers])

  useEffect(() => {
    return () => {
      if (immediateSyncRafRef.current !== null) cancelAnimationFrame(immediateSyncRafRef.current)
      if (panSettleTimerRef.current !== null) clearTimeout(panSettleTimerRef.current)
      if (springClearTimerRef.current !== null) clearTimeout(springClearTimerRef.current)
    }
  }, [])

  useGraphPanning({
    frameRef,
    graphScrollRef,
    branchRef,
    graphRef,
    contentWidth,
    syncGraphEdge: handleHorizontalPanScroll,
    isPointerDraggingRef,
    onDragSettle: settleHorizontalPan,
  })

  return {
    graphEdge,
    isHorizontalPanning,
    isSpringSettling,
    handleHorizontalPanScroll,
    syncGraphEdgeImmediate,
    scheduleImmediateEdgeSync,
  }
}

export function useGraphPanning({
  frameRef,
  graphScrollRef,
  branchRef,
  graphRef,
  contentWidth,
  syncGraphEdge,
  isPointerDraggingRef,
  onDragSettle,
}: {
  frameRef: RefObject<HTMLDivElement | null>
  graphScrollRef: RefObject<HTMLDivElement | null>
  branchRef: MutableRefObject<number>
  graphRef: MutableRefObject<number>
  contentWidth: number
  syncGraphEdge: () => void
  isPointerDraggingRef?: MutableRefObject<boolean>
  onDragSettle?: () => void
}) {
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return

    const handleWheel = (e: WheelEvent) => {
      const hasHorizontalDelta = Math.abs(e.deltaX) > 0
      const isShiftWheel = e.shiftKey && Math.abs(e.deltaY) > 0
      const isAltWheel = e.altKey && Math.abs(e.deltaY) > 0

      // Let standard vertical scroll pass through immediately without any DOM layout queries
      if (!hasHorizontalDelta && !isShiftWheel && !isAltWheel) {
        return
      }

      const pan = graphScrollRef.current || frame.querySelector<HTMLElement>('[data-git-graph-pan]')
      if (!pan) return
      const maxScroll = Math.max(0, pan.scrollWidth - pan.clientWidth)
      if (maxScroll <= 0) return

      const rect = frame.getBoundingClientRect()
      const isOverGraph = e.clientX >= rect.left + branchRef.current && e.clientX <= rect.left + branchRef.current + graphRef.current
      if (!isOverGraph) return

      // Ignore accidental trackpad horizontal jitter while scrolling vertically through commits
      if (hasHorizontalDelta && !isShiftWheel && !isAltWheel && Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.2) {
        return
      }

      const delta = hasHorizontalDelta ? e.deltaX : e.deltaY
      const prev = pan.scrollLeft
      const nextScrollLeft = Math.max(0, Math.min(maxScroll, pan.scrollLeft + delta))
      if (nextScrollLeft !== prev) {
        e.preventDefault()
        for (const el of frame.querySelectorAll<HTMLElement>('[data-git-graph-pan]')) {
          el.scrollLeft = nextScrollLeft
        }
        syncGraphEdge()
      }
    }

    let dragStartX = 0
    let dragStartScroll = 0
    let isDragging = false
    let pointerCaptured = false
    let cleanupDrag: (() => void) | undefined
    let cleanupClick: (() => void) | undefined

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 1) return
      const pan = graphScrollRef.current || frame.querySelector<HTMLElement>('[data-git-graph-pan]')
      if (!pan) return
      const maxScroll = Math.max(0, pan.scrollWidth - pan.clientWidth)
      if (maxScroll <= 0) return

      const rect = frame.getBoundingClientRect()
      const isOverGraph = e.clientX >= rect.left + branchRef.current && e.clientX <= rect.left + branchRef.current + graphRef.current
      if (!isOverGraph) return

      const target = e.target as HTMLElement | null
      if (target?.closest('button') || target?.closest('[role="button"]') || target?.closest('a') || target?.closest('[data-split-handle]')) {
        return
      }

      cleanupDrag?.()
      cleanupClick?.()
      dragStartX = e.clientX
      dragStartScroll = pan.scrollLeft
      isDragging = false
      pointerCaptured = true

      const handlePointerMove = (moveEvt: PointerEvent) => {
        if (!pointerCaptured) return
        const dx = moveEvt.clientX - dragStartX
        if (!isDragging && Math.abs(dx) > 3) {
          isDragging = true
          if (isPointerDraggingRef) isPointerDraggingRef.current = true
          frame.style.userSelect = 'none'
          frame.style.cursor = 'grabbing'
        }
        if (isDragging) {
          const nextScrollLeft = Math.max(0, Math.min(maxScroll, dragStartScroll - dx))
          for (const el of frame.querySelectorAll<HTMLElement>('[data-git-graph-pan]')) {
            el.scrollLeft = nextScrollLeft
          }
          syncGraphEdge()
        }
      }

      const handlePointerUp = (upEvt: PointerEvent) => {
        const wasDragging = isDragging
        const suppressClick = wasDragging && upEvt.type === 'pointerup'
        cleanupDrag?.()
        if (wasDragging) {
          onDragSettle?.()
        }
        if (suppressClick) {
          upEvt.stopPropagation()
          const captureClick = (clickEvt: MouseEvent) => {
            clickEvt.stopPropagation()
            clickEvt.preventDefault()
            cleanupClick?.()
          }
          const timer = window.setTimeout(() => cleanupClick?.(), 0)
          cleanupClick = () => {
            window.clearTimeout(timer)
            window.removeEventListener('click', captureClick, true)
            cleanupClick = undefined
          }
          window.addEventListener('click', captureClick, true)
        }
      }

      cleanupDrag = () => {
        window.removeEventListener('pointermove', handlePointerMove)
        window.removeEventListener('pointerup', handlePointerUp)
        window.removeEventListener('pointercancel', handlePointerUp)
        frame.style.userSelect = ''
        frame.style.cursor = ''
        pointerCaptured = false
        isDragging = false
        if (isPointerDraggingRef) isPointerDraggingRef.current = false
        cleanupDrag = undefined
      }

      window.addEventListener('pointermove', handlePointerMove)
      window.addEventListener('pointerup', handlePointerUp)
      window.addEventListener('pointercancel', handlePointerUp)
    }

    const handleScrollEnd = (event: Event) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.hasAttribute('data-git-graph-pan')) return
      if (isPointerDraggingRef?.current) return
      onDragSettle?.()
    }

    frame.addEventListener('wheel', handleWheel, { passive: false })
    frame.addEventListener('pointerdown', handlePointerDown)
    frame.addEventListener('scrollend', handleScrollEnd, true)

    return () => {
      frame.removeEventListener('wheel', handleWheel)
      frame.removeEventListener('pointerdown', handlePointerDown)
      frame.removeEventListener('scrollend', handleScrollEnd, true)
      cleanupDrag?.()
      cleanupClick?.()
    }
  }, [branchRef, contentWidth, frameRef, graphRef, graphScrollRef, isPointerDraggingRef, onDragSettle, syncGraphEdge])
}
