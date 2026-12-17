import { COL, PAD, xAt } from '@/lib/git/graph-scene'

/** Minimum width of the graph column (single centered node + left/right pan-able rails). */
export const GRAPH_MIN_WIDTH = 38

/** At or below this width, left & right sticky gutters merge into a single centered node column. */
export const GRAPH_SINGLE_COL_THRESHOLD = 50

/** Width of the left/right sticky overflow node columns in medium-narrow viewports. */
export const GRAPH_STICKY_GUTTER_WIDTH = 26

/** Inset from the viewport left/right edge for the center X of left-pinned and right-pinned nodes. */
const STICKY_SIDE_INSET = 14

export type GraphPinnedSide = 'left' | 'right' | null

export interface GraphViewportLayout {
  viewWidth: number
  scrollLeft: number
  contentWidth: number
  canvasWidth: number
  maxLaneCount: number
  /** Width of the left sticky node column (`26px` when scrolled right past lane 0 in medium mode, else `0`). */
  leftGutterWidth: number
  /** Width of the right sticky node column (`26px` when off-right lanes exist in medium mode, else `0`). */
  rightGutterWidth: number
  /** True when the column is narrowed enough (`<= 50px`) that all nodes align into a single centered column. */
  compact: boolean
  /** True during active horizontal panning so nodes stay on natural rails without per-frame sticky re-renders. */
  freePan: boolean
}

export interface ResolvedGraphNodePosition {
  railX: number
  displayX: number
  pinned: boolean
  /** Which sticky edge (`'left'` or `'right'`) this node is pinned to in medium-narrow mode (`null` when unpinned or in single-column `compact` mode). */
  pinnedSide: GraphPinnedSide
  tether: { x1: number; x2: number } | null
}

/**
 * Compute horizontal viewport parameters for the Git graph column.
 * Always preserves the full unbroken branch rails canvas so horizontal scrolling works at every width.
 */
export function buildGraphViewportLayout(params: { viewWidth: number; scrollLeft: number; maxLaneCount: number; freePan?: boolean }): GraphViewportLayout {
  const viewWidth = Math.max(GRAPH_MIN_WIDTH, Number.isFinite(params.viewWidth) && params.viewWidth > 0 ? params.viewWidth : GRAPH_MIN_WIDTH)
  const maxLaneCount = Math.max(1, Math.floor(params.maxLaneCount || 1))
  const contentWidth = Math.max(PAD + maxLaneCount * COL, GRAPH_MIN_WIDTH)
  const compact = viewWidth <= GRAPH_SINGLE_COL_THRESHOLD && contentWidth > viewWidth
  const freePan = Boolean(params.freePan) && contentWidth > viewWidth
  const canvasWidth = !compact && contentWidth > viewWidth ? Math.max(contentWidth + 4, viewWidth) : Math.max(contentWidth, viewWidth)
  const maxScroll = Math.max(0, canvasWidth - viewWidth)
  const scrollLeft = Math.max(0, Math.min(maxScroll, Number.isFinite(params.scrollLeft) ? params.scrollLeft : 0))
  const viewRight = scrollLeft + viewWidth

  const firstLaneX = xAt(0)
  const lastLaneX = xAt(maxLaneCount - 1)
  const leftGutterWidth = !freePan && !compact && contentWidth > viewWidth && firstLaneX < scrollLeft + STICKY_SIDE_INSET ? GRAPH_STICKY_GUTTER_WIDTH : 0
  const rightGutterWidth = !freePan && !compact && contentWidth > viewWidth && lastLaneX > viewRight - STICKY_SIDE_INSET ? GRAPH_STICKY_GUTTER_WIDTH : 0

  return {
    viewWidth,
    scrollLeft,
    contentWidth,
    canvasWidth,
    maxLaneCount,
    leftGutterWidth,
    rightGutterWidth,
    compact,
    freePan,
  }
}

/** Resolve a node's visible X coordinate (left sticky when off-left, natural rail when inside live window, right sticky when off-right, or centered at min width). */
export function resolveGraphNodePosition(lane: number, nodeRadius: number, viewport: GraphViewportLayout): ResolvedGraphNodePosition {
  return resolveGraphPointPosition(xAt(Math.max(0, lane)), nodeRadius, viewport)
}

/** Resolve a raw scene X coordinate (`wip` dot or `stash` mark) against the scrollable viewport. */
export function resolveGraphPointPosition(rawX: number, nodeRadius: number, viewport: GraphViewportLayout): ResolvedGraphNodePosition {
  if (viewport.freePan) {
    return {
      railX: rawX,
      displayX: rawX,
      pinned: false,
      pinnedSide: null,
      tether: null,
    }
  }

  const viewLeft = viewport.scrollLeft
  const viewRight = viewport.scrollLeft + viewport.viewWidth

  let displayX = rawX
  let pinned = false
  let pinnedSide: GraphPinnedSide = null

  if (viewport.compact) {
    displayX = viewLeft + Math.round(viewport.viewWidth / 2)
    pinned = Math.abs(rawX - displayX) > 0.5
  } else if (viewport.leftGutterWidth > 0 || viewport.rightGutterWidth > 0) {
    const minVisibleX = viewport.leftGutterWidth > 0 ? viewLeft + viewport.leftGutterWidth - 1 : viewLeft + STICKY_SIDE_INSET
    const maxVisibleX = viewport.rightGutterWidth > 0 ? viewRight - viewport.rightGutterWidth + 1 : viewRight - STICKY_SIDE_INSET

    if (rawX < minVisibleX) {
      displayX = viewLeft + STICKY_SIDE_INSET
      pinned = true
      pinnedSide = 'left'
    } else if (rawX > maxVisibleX) {
      displayX = viewRight - STICKY_SIDE_INSET
      pinned = true
      pinnedSide = 'right'
    }
  }

  let tether: { x1: number; x2: number } | null = null
  if (pinnedSide === 'right') {
    const x1 = viewLeft + viewport.leftGutterWidth
    const x2 = displayX - nodeRadius
    if (x2 > x1 + 1) {
      tether = { x1, x2 }
    }
  } else if (pinnedSide === 'left') {
    const x1 = viewLeft
    const x2 = displayX - nodeRadius
    if (x2 > x1 + 1) {
      tether = { x1, x2 }
    }
  } else if (pinned && viewport.compact) {
    if (rawX < displayX - nodeRadius - 1) {
      const x1 = Math.max(viewLeft, rawX)
      const x2 = displayX - nodeRadius
      if (x2 > x1 + 1) tether = { x1, x2 }
    } else if (rawX > displayX + nodeRadius + 1) {
      const x1 = displayX + nodeRadius
      const x2 = Math.min(viewRight - 2, rawX)
      if (x2 > x1 + 1) tether = { x1, x2 }
    }
  }

  return {
    railX: rawX,
    displayX,
    pinned,
    pinnedSide,
    tether,
  }
}
