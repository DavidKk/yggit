/**
 * Measures the unobscured vertical region of a Git history scroll container by subtracting
 * overlapping floating UI overlays (bottom quick-answer card, pill bar, assistive reminder,
 * and top spotlight navigator).
 */

export interface UnobscuredViewportMetrics {
  topOffset: number
  bottomInset: number
  visibleHeight: number
}

const MIN_VISIBLE_BAND_PX = 72
const TOP_BREATHING_PX = 12
const BOTTOM_BREATHING_PX = 16
const HORIZONTAL_OVERLAP_MARGIN_PX = 16

function isVisibleOverlay(el: HTMLElement): { visible: boolean; rect: DOMRect } {
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) {
    return { visible: false, rect }
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none' || Number.parseFloat(style.opacity || '1') === 0) {
      return { visible: false, rect }
    }
  }
  return { visible: true, rect }
}

function overlapsHorizontally(a: DOMRect, b: DOMRect): boolean {
  return b.right > a.left + HORIZONTAL_OVERLAP_MARGIN_PX && b.left < a.right - HORIZONTAL_OVERLAP_MARGIN_PX
}

export function measureUnobscuredScrollViewport(scrollEl: HTMLElement, fallbackHeight?: number, minTopOffset = 28): UnobscuredViewportMetrics {
  const scrollRect = scrollEl.getBoundingClientRect()
  const viewHeight = scrollEl.clientHeight > 0 ? scrollEl.clientHeight : scrollRect.height > 0 ? scrollRect.height : (fallbackHeight ?? 600)

  if (typeof document === 'undefined' || scrollRect.height <= 0 || scrollRect.width <= 0) {
    const safeTop = Math.min(minTopOffset, Math.max(0, viewHeight - MIN_VISIBLE_BAND_PX))
    return {
      topOffset: safeTop,
      bottomInset: 0,
      visibleHeight: Math.max(MIN_VISIBLE_BAND_PX, viewHeight - safeTop),
    }
  }

  let topOffset = minTopOffset
  let bottomInset = 0

  const topOverlays = document.querySelectorAll<HTMLElement>('[data-git-top-overlay]')
  for (const overlay of topOverlays) {
    const { visible, rect } = isVisibleOverlay(overlay)
    if (!visible || !overlapsHorizontally(scrollRect, rect)) continue
    if (rect.bottom > scrollRect.top && rect.bottom < scrollRect.top + scrollRect.height * 0.45) {
      topOffset = Math.max(topOffset, rect.bottom - scrollRect.top + TOP_BREATHING_PX)
    }
  }

  const bottomOverlays = document.querySelectorAll<HTMLElement>('[data-git-bottom-overlay]')
  for (const overlay of bottomOverlays) {
    const { visible, rect } = isVisibleOverlay(overlay)
    if (!visible || !overlapsHorizontally(scrollRect, rect)) continue
    if (rect.top < scrollRect.bottom && rect.top > scrollRect.top + scrollRect.height * 0.18) {
      bottomInset = Math.max(bottomInset, scrollRect.bottom - rect.top + BOTTOM_BREATHING_PX)
    }
  }

  const maxAllowedObstruction = Math.max(0, viewHeight - MIN_VISIBLE_BAND_PX)
  if (topOffset > maxAllowedObstruction) {
    topOffset = maxAllowedObstruction
    bottomInset = 0
  } else if (topOffset + bottomInset > maxAllowedObstruction) {
    bottomInset = Math.max(0, maxAllowedObstruction - topOffset)
  }

  return {
    topOffset,
    bottomInset,
    visibleHeight: Math.max(MIN_VISIBLE_BAND_PX, viewHeight - topOffset - bottomInset),
  }
}
