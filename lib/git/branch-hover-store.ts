'use client'

import { useSyncExternalStore } from 'react'

const HOVER_DELAY_MS = 1000

let currentBranch: string | null = null
let hoverTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function setHoverBranch(next: string | null) {
  if (currentBranch === next) return
  currentBranch = next
  emit()
}

/** Schedule a delayed branch-lineage hover highlight without triggering page-root re-renders. */
export function scheduleBranchHoverPreview(branchName: string, delayMs = HOVER_DELAY_MS) {
  if (!branchName) return
  if (hoverTimer !== null) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    setHoverBranch(branchName)
  }, delayMs)
}

/** Cancel any pending hover timer and clear the active branch-lineage highlight. */
export function clearBranchHoverPreview() {
  if (hoverTimer !== null) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  setHoverBranch(null)
}

export function getBranchHoverPreviewSnapshot(): string | null {
  return currentBranch
}

function subscribeBranchHoverPreview(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Subscribe only the commit graph to hovered branch changes. */
export function useBranchHoverPreview(): string | null {
  return useSyncExternalStore(subscribeBranchHoverPreview, getBranchHoverPreviewSnapshot, () => null)
}
