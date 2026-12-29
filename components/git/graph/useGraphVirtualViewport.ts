'use client'

import { type Ref, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { type graphScene, ROW } from '@/lib/git/graph-scene'
import type { GitHistorySegment } from '@/lib/git/history-segments'
import { GIT_WORKTREE_HASH, type GitCommit, type GitStash, type GitWorktree } from '@/lib/git/types'
import { measureUnobscuredScrollViewport } from '@/lib/git/unobscured-viewport'

const BUCKET_ROWS = 4
const OVERSCAN_ROWS = 16
const FALLBACK_VIEWPORT_ROWS = 24

export type GraphRowRange = {
  start: number
  end: number
}

export type VirtualSegmentEntry = {
  segment: GitHistorySegment
  worktree: GitWorktree | null
  stashes: GitStash[]
  scene: ReturnType<typeof graphScene>
}

type ViewportMetrics = {
  top: number
  height: number
  segmentTops: Record<string, number>
}

function findRowIndexInEntry(entry: VirtualSegmentEntry, targetLower: string): number {
  const { segment, scene } = entry
  const commits = segment.commits
  for (let rowIndex = 0; rowIndex < scene.rows.length; rowIndex++) {
    const row = scene.rows[rowIndex]
    if (row.kind === 'worktree') {
      if (targetLower === GIT_WORKTREE_HASH.toLowerCase()) return rowIndex
      continue
    }
    if (row.kind === 'stash') {
      const hash = row.stash.hash.toLowerCase()
      if (hash === targetLower || hash.startsWith(targetLower)) return rowIndex
      continue
    }
    const commit = commits[row.index]
    if (!commit) continue
    const hash = commit.hash.toLowerCase()
    const short = commit.short.toLowerCase()
    if (hash === targetLower || short === targetLower || hash.startsWith(targetLower)) {
      return rowIndex
    }
  }
  return -1
}

function mergeScrollRefs(el: HTMLDivElement | null, innerRef: { current: HTMLDivElement | null }, forwardedRef?: Ref<HTMLDivElement>) {
  innerRef.current = el
  if (!forwardedRef) return
  if (typeof forwardedRef === 'function') {
    forwardedRef(el)
    return
  }
  ;(forwardedRef as { current: HTMLDivElement | null }).current = el
}

function sameSegmentTops(a: Record<string, number>, b: Record<string, number>): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (a[key] !== b[key]) return false
  }
  return true
}

function computeSegmentRange(rowCount: number, segmentTop: number, viewportTop: number, viewportHeight: number): GraphRowRange {
  if (rowCount <= 0) return { start: 0, end: 0 }
  const effectiveHeight = viewportHeight > 0 ? viewportHeight : ROW * FALLBACK_VIEWPORT_ROWS
  const localTop = viewportTop - segmentTop
  const localBottom = viewportTop + effectiveHeight - segmentTop
  const rawFirst = Math.floor(localTop / ROW)
  const rawLast = Math.ceil(localBottom / ROW)

  if (rawLast < -OVERSCAN_ROWS || rawFirst >= rowCount + OVERSCAN_ROWS) {
    return { start: 0, end: 0 }
  }

  const clampedFirst = Math.max(0, rawFirst)
  const clampedLast = Math.min(rowCount, Math.max(0, rawLast))
  const bucketStart = Math.floor(clampedFirst / BUCKET_ROWS) * BUCKET_ROWS
  const bucketEnd = Math.ceil(clampedLast / BUCKET_ROWS) * BUCKET_ROWS

  return {
    start: Math.max(0, bucketStart - OVERSCAN_ROWS),
    end: Math.min(rowCount, bucketEnd + OVERSCAN_ROWS),
  }
}

/**
 * Computes quantized row windows per commit graph segment and keeps programmatic hash reveals synchronized with DOM mounting.
 */
export function useGraphVirtualViewport({
  segmentScenes,
  forwardedScrollRef,
  focusRequest,
  revealHash,
}: {
  segmentScenes: VirtualSegmentEntry[]
  forwardedScrollRef?: Ref<HTMLDivElement>
  focusRequest?: { hash: string } | null
  revealHash?: string
}) {
  const scrollViewportRef = useRef<HTMLDivElement | null>(null)
  const segmentElsRef = useRef(new Map<string, HTMLDivElement>())
  const lastFocusRequestRef = useRef<typeof focusRequest>(null)
  const lastRevealHashRef = useRef<string | undefined>(undefined)

  const [metrics, setMetrics] = useState<ViewportMetrics>({
    top: 0,
    height: 0,
    segmentTops: {},
  })

  const setScrollViewportRef = useCallback(
    (el: HTMLDivElement | null) => {
      mergeScrollRefs(el, scrollViewportRef, forwardedScrollRef)
    },
    [forwardedScrollRef]
  )

  const registerSegmentEl = useCallback((segmentId: string, el: HTMLDivElement | null) => {
    if (el) {
      segmentElsRef.current.set(segmentId, el)
    } else {
      segmentElsRef.current.delete(segmentId)
    }
  }, [])

  const measureViewport = useCallback(() => {
    const el = scrollViewportRef.current
    if (!el) return
    const nextTop = el.scrollTop
    const nextHeight = el.clientHeight
    const nextSegmentTops: Record<string, number> = {}
    let fallbackTop = 0
    for (const entry of segmentScenes) {
      const segEl = segmentElsRef.current.get(entry.segment.id)
      const measuredTop = segEl ? segEl.offsetTop : fallbackTop
      nextSegmentTops[entry.segment.id] = measuredTop
      fallbackTop = measuredTop + entry.scene.height
    }
    setMetrics((prev) =>
      prev.top === nextTop && prev.height === nextHeight && sameSegmentTops(prev.segmentTops, nextSegmentTops)
        ? prev
        : { top: nextTop, height: nextHeight, segmentTops: nextSegmentTops }
    )
  }, [segmentScenes])

  useLayoutEffect(() => {
    measureViewport()
    const el = scrollViewportRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measureViewport)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measureViewport])

  const revealTargetHash = useCallback(
    (hash: string, align: 'center' | 'nearest') => {
      const el = scrollViewportRef.current
      if (!el) return false
      const targetLower = hash.trim().toLowerCase()
      if (!targetLower) return false
      let fallbackTop = 0
      for (const entry of segmentScenes) {
        const segEl = segmentElsRef.current.get(entry.segment.id)
        const segTop = segEl ? segEl.offsetTop : (metrics.segmentTops[entry.segment.id] ?? fallbackTop)
        const rowIndex = findRowIndexInEntry(entry, targetLower)
        if (rowIndex >= 0) {
          const rowTop = segTop + rowIndex * ROW
          const viewHeight = el.clientHeight > 0 ? el.clientHeight : ROW * FALLBACK_VIEWPORT_ROWS
          const { topOffset, bottomInset, visibleHeight } = measureUnobscuredScrollViewport(el, viewHeight)
          if (align === 'center') {
            const desiredTopInView = topOffset + Math.max(0, (visibleHeight - ROW) / 2)
            el.scrollTop = Math.max(0, rowTop - desiredTopInView)
          } else if (rowTop < el.scrollTop + topOffset) {
            el.scrollTop = Math.max(0, rowTop - topOffset)
          } else if (rowTop + ROW > el.scrollTop + viewHeight - bottomInset) {
            el.scrollTop = Math.max(0, rowTop + ROW - (viewHeight - bottomInset))
          }
          measureViewport()
          return true
        }
        fallbackTop = segTop + entry.scene.height
      }
      return false
    },
    [measureViewport, metrics.segmentTops, segmentScenes]
  )

  useLayoutEffect(() => {
    if (!focusRequest?.hash || lastFocusRequestRef.current === focusRequest) return
    if (revealTargetHash(focusRequest.hash, 'center')) {
      lastFocusRequestRef.current = focusRequest
    }
  }, [focusRequest, revealTargetHash])

  useLayoutEffect(() => {
    if (!revealHash) {
      lastRevealHashRef.current = undefined
      return
    }
    if (lastRevealHashRef.current === revealHash) return
    if (revealTargetHash(revealHash, 'nearest')) {
      lastRevealHashRef.current = revealHash
    }
  }, [revealHash, revealTargetHash])

  const prevRangesRef = useRef<Record<string, GraphRowRange>>({})

  const segmentRanges = useMemo(() => {
    const next: Record<string, GraphRowRange> = {}
    let fallbackTop = 0
    for (const entry of segmentScenes) {
      const segId = entry.segment.id
      const segTop = metrics.segmentTops[segId] ?? fallbackTop
      const computed = computeSegmentRange(entry.scene.rows.length, segTop, metrics.top, metrics.height)
      const prev = prevRangesRef.current[segId]
      next[segId] = prev && prev.start === computed.start && prev.end === computed.end ? prev : computed
      fallbackTop = segTop + entry.scene.height
    }
    prevRangesRef.current = next
    return next
  }, [metrics.height, metrics.segmentTops, metrics.top, segmentScenes])

  return {
    setScrollViewportRef,
    registerSegmentEl,
    measureViewport,
    revealTargetHash,
    segmentRanges,
  }
}

export type { GitCommit }
