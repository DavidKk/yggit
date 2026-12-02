'use client'

import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef } from 'react'

import type { TreeNode } from '@/components/git/commit-panel/commitTreeUtils'
import { triggerFocusFlash } from '@/lib/git/focus-flash'

/**
 * Manages auto-scrolling to the selected file and manual locate-file focus flash inside GitCommitPanel.
 */
export function useCommitPanelFocus({
  panelRef,
  selectedPath,
  treeRows,
  setOpenPaths,
}: {
  panelRef: RefObject<HTMLElement | null>
  selectedPath: string
  treeRows: Array<{ node: TreeNode; depth: number }>
  setOpenPaths: Dispatch<SetStateAction<Set<string>>>
}) {
  useEffect(() => {
    if (!selectedPath) return
    const timer = setTimeout(() => {
      const scrollEl = panelRef.current?.querySelector('[role="list"]') as HTMLElement | null
      if (!scrollEl) return
      const idx = treeRows.findIndex((row) => row.node.path === selectedPath)
      if (idx < 0) return
      const rowTop = idx * 28
      const rowBottom = rowTop + 28
      if (rowTop < scrollEl.scrollTop || rowBottom > scrollEl.scrollTop + scrollEl.clientHeight) {
        if (typeof scrollEl.scrollTo === 'function') {
          scrollEl.scrollTo({ top: Math.max(0, rowTop - scrollEl.clientHeight / 2 + 14), behavior: 'smooth' })
        } else {
          scrollEl.scrollTop = Math.max(0, rowTop - scrollEl.clientHeight / 2 + 14)
        }
      }
    }, 60)
    return () => clearTimeout(timer)
  }, [panelRef, selectedPath, treeRows])

  const focusFlashCleanupRef = useRef<(() => void) | null>(null)
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current)
      focusFlashCleanupRef.current?.()
    }
  }, [])

  return useCallback(() => {
    if (!selectedPath) return
    const parts = selectedPath.split('/')
    if (parts.length > 1) {
      setOpenPaths((prev) => {
        const next = new Set(prev)
        let accum = ''
        for (let i = 0; i < parts.length - 1; i++) {
          accum = accum ? `${accum}/${parts[i]}` : parts[i]
          next.add(accum)
        }
        return next
      })
    }
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current)
    focusTimerRef.current = setTimeout(() => {
      const scrollEl = panelRef.current?.querySelector('[role="list"]') as HTMLElement | null
      const safePath = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(selectedPath) : selectedPath.replace(/["\\]/g, '\\$&')
      const targetRow = panelRef.current?.querySelector(`[data-git-file-path="${safePath}"]`) as HTMLElement | null
      if (targetRow) {
        targetRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        const flashEl = (targetRow.querySelector('button') as HTMLElement | null) ?? targetRow
        focusFlashCleanupRef.current?.()
        focusFlashCleanupRef.current = triggerFocusFlash(flashEl, panelRef.current)
      } else if (scrollEl) {
        const idx = treeRows.findIndex((row) => row.node.path === selectedPath)
        if (idx >= 0) {
          const rowTop = idx * 28
          scrollEl.scrollTo({ top: Math.max(0, rowTop - scrollEl.clientHeight / 2 + 14), behavior: 'smooth' })
        }
      }
    }, 60)
  }, [panelRef, selectedPath, setOpenPaths, treeRows])
}
