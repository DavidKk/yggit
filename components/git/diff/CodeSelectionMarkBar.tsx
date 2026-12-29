'use client'

import { type RefObject, useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuBookmark, LuBookmarkMinus, LuBookmarkPlus, LuChevronDown, LuChevronUp, LuLink, LuQuote, LuX } from 'react-icons/lu'

import { useOptionalMarkedLines } from '@/components/git/diff/MarkedLinesContext'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Tooltip } from '@/components/sk'
import { quoteCodeLinesToAgent } from '@/lib/agent/agent-quote'
import { formatLineMarksBadge, type LineMarkSide } from '@/lib/git/line-marks'

interface SelectionSnapshot {
  top: number
  left: number
  side: LineMarkSide
  startLine: number
  endLine: number
  code: string
}

function isInteractiveAncestor(node: Node | null): boolean {
  let cur: Node | null = node
  while (cur) {
    if (cur instanceof HTMLElement) {
      if (cur.dataset.mrReviewInteractive === 'true' || cur.dataset.lineMarkBar === 'true' || cur.tagName === 'TEXTAREA' || cur.tagName === 'INPUT' || cur.tagName === 'BUTTON') {
        return true
      }
    }
    cur = cur.parentNode
  }
  return false
}

/**
 * Floating capsule shown immediately when the user drag-selects text across code lines:
 * allows pinning/unpinning the line range, one-click mark & copy share URL, or quoting to Yggi.
 */
export function CodeSelectionMarkBar({
  containerRef,
  repoId,
  branch,
  commitHash,
}: {
  containerRef: RefObject<HTMLElement | null>
  repoId?: string
  branch?: string
  commitHash?: string
}) {
  const t = useT()
  const lineMarks = useOptionalMarkedLines()
  const [snap, setSnap] = useState<SelectionSnapshot | null>(null)

  const inspectSelection = useCallback(() => {
    if (typeof window === 'undefined' || !containerRef.current || !lineMarks) {
      setSnap(null)
      return
    }
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !selection.toString().trim()) {
      setSnap(null)
      return
    }
    if (isInteractiveAncestor(selection.anchorNode) || isInteractiveAncestor(selection.focusNode)) {
      setSnap(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (!containerRef.current.contains(range.commonAncestorContainer)) {
      setSnap(null)
      return
    }

    const rowEls = Array.from(containerRef.current.querySelectorAll<HTMLElement>('[data-code-line-no]'))
    const intersected = rowEls.filter((el) => {
      try {
        return range.intersectsNode(el)
      } catch {
        return false
      }
    })
    const parsedRows = intersected
      .map((el) => ({
        lineNo: Number(el.dataset.codeLineNo),
        side: (el.dataset.codeLineSide === 'L' ? 'L' : 'R') as LineMarkSide,
        text: el.dataset.codeLineText ?? '',
      }))
      .filter((item) => Number.isInteger(item.lineNo) && item.lineNo > 0)

    if (parsedRows.length === 0) {
      setSnap(null)
      return
    }

    // Group on the dominant/first selected side so range bounds stay monotonic on a single file side
    const primarySide = parsedRows[0].side
    const sameSideRows = parsedRows.filter((item) => item.side === primarySide)
    const nums = sameSideRows.map((item) => item.lineNo)
    const startLine = Math.min(...nums)
    const endLine = Math.max(...nums)
    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      setSnap(null)
      return
    }

    const placeAbove = rect.top > 52
    const top = placeAbove ? Math.max(8, rect.top - 40) : Math.min(window.innerHeight - 44, rect.bottom + 8)
    const left = Math.max(16, Math.min(window.innerWidth - 320, rect.left + rect.width / 2 - 140))

    setSnap({
      top,
      left,
      side: primarySide,
      startLine,
      endLine,
      code: intersected.map((el) => el.dataset.codeLineText ?? '').join('\n') || selection.toString(),
    })
  }, [containerRef, lineMarks])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleMouseUp = () => {
      window.setTimeout(inspectSelection, 10)
    }
    const handleSelectionChange = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) setSnap(null)
    }
    const handleScroll = () => setSnap(null)

    window.addEventListener('mouseup', handleMouseUp)
    document.addEventListener('selectionchange', handleSelectionChange)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('mouseup', handleMouseUp)
      document.removeEventListener('selectionchange', handleSelectionChange)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [inspectSelection])

  if (!snap || !lineMarks || typeof document === 'undefined') return null

  const alreadyMarked = lineMarks.isRangeMarked(snap.side, snap.startLine, snap.endLine)
  const hasOtherMarks = lineMarks.ranges.length > 0 && !alreadyMarked

  const clearDomSelection = () => {
    window.getSelection()?.removeAllRanges()
    setSnap(null)
  }

  return createPortal(
    <div
      data-line-mark-bar="true"
      role="toolbar"
      aria-label={t('git.diff.lineMarkToolbarAria') || 'Code selection actions'}
      style={{ top: snap.top, left: snap.left }}
      onMouseDown={(e) => {
        // Keep selection intact until button click runs
        e.preventDefault()
        e.stopPropagation()
      }}
      className="fixed z-popover flex h-8 items-center gap-0.5 rounded-lg border border-line bg-panel/95 px-1.5 text-xs text-ink shadow-xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-100"
    >
      <button
        type="button"
        onClick={() => {
          lineMarks.markRange(snap.side, snap.startLine, snap.endLine, alreadyMarked ? 'remove' : 'add')
          clearDomSelection()
        }}
        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-medium text-ink transition-colors hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300"
      >
        {alreadyMarked ? <LuBookmarkMinus className="size-3.5 text-amber-500" aria-hidden /> : <LuBookmarkPlus className="size-3.5 text-amber-500" aria-hidden />}
        <span>
          {alreadyMarked
            ? t('git.diff.unmarkSelection') || 'Unmark'
            : hasOtherMarks
              ? t('git.diff.appendMarkSelection') || 'Add mark'
              : t('git.diff.markSelection') || 'Mark lines'}
        </span>
      </button>
      <span className="h-3.5 w-px bg-line" aria-hidden />
      <button
        type="button"
        onClick={() => {
          const nextSerialized = lineMarks.markRange(snap.side, snap.startLine, snap.endLine, 'add')
          void lineMarks.copyShareLink(nextSerialized)
          clearDomSelection()
        }}
        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-medium text-accent transition-colors hover:bg-accent/12"
      >
        <LuLink className="size-3.5" aria-hidden />
        <span>{t('git.diff.markAndCopyLink') || 'Mark & copy link'}</span>
      </button>
      <span className="h-3.5 w-px bg-line" aria-hidden />
      <button
        type="button"
        onClick={() => {
          quoteCodeLinesToAgent({
            filePath: lineMarks.filePath,
            startLine: snap.startLine,
            endLine: snap.endLine,
            code: snap.code,
            branch,
            commitHash,
            repoId,
          })
          clearDomSelection()
        }}
        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-medium text-ink-soft transition-colors hover:bg-[var(--overlay-08)] hover:text-ink"
      >
        <LuQuote className="size-3.5" aria-hidden />
        <span>{t('git.diff.askYggiSelection') || 'Ask Yggi'}</span>
      </button>
    </div>,
    document.body
  )
}

/**
 * Compact pill mounted in the right action zone of `GitFileDiffHeader` / `GitLogFilePanel`
 * whenever 1+ line ranges are marked: supports stepping across ranges, copying share URL, and clearing.
 */
export function MarkedLinesToolbarPill({ singleFileView = false }: { singleFileView?: boolean }) {
  const t = useT()
  const lineMarks = useOptionalMarkedLines()
  if (!lineMarks || lineMarks.ranges.length === 0) return null

  const { ranges, totalLines, activeRangeIndex, stepMarkedRange, copyShareLink, clearMarks } = lineMarks
  const summaryLabel = formatLineMarksBadge(ranges, singleFileView)
  const countTooltip = `${t('git.diff.markedLinesCount', { count: totalLines }) || `${totalLines} lines marked`} (${summaryLabel})`

  return (
    <div
      data-testid="marked-lines-toolbar-pill"
      className="mr-1 inline-flex h-7 shrink-0 items-center gap-0.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 text-xs text-ink"
    >
      <Tooltip content={countTooltip} placement="bottom">
        <button
          type="button"
          onClick={() => stepMarkedRange(0)}
          className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1 font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300 tabular-nums hover:bg-amber-500/15"
          aria-label={countTooltip}
        >
          <LuBookmark className="size-3 shrink-0 fill-current" aria-hidden />
          <span>{ranges.length > 1 ? `${activeRangeIndex + 1}/${ranges.length}` : summaryLabel}</span>
        </button>
      </Tooltip>

      {ranges.length > 1 ? (
        <div className="flex items-center">
          <Button
            variant="plain"
            size="mini"
            className="size-5"
            aria-label={t('git.diff.prevMarkedRange') || 'Previous marked range'}
            title={t('git.diff.prevMarkedRange') || 'Previous marked range'}
            onClick={() => stepMarkedRange(-1)}
          >
            <LuChevronUp className="size-3" aria-hidden />
          </Button>
          <Button
            variant="plain"
            size="mini"
            className="size-5"
            aria-label={t('git.diff.nextMarkedRange') || 'Next marked range'}
            title={t('git.diff.nextMarkedRange') || 'Next marked range'}
            onClick={() => stepMarkedRange(1)}
          >
            <LuChevronDown className="size-3" aria-hidden />
          </Button>
        </div>
      ) : null}

      <Tooltip content={t('git.diff.copyMarkedShareLink') || 'Copy share link'} placement="bottom">
        <Button
          variant="plain"
          size="mini"
          className="size-5 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
          aria-label={t('git.diff.copyMarkedShareLink') || 'Copy share link'}
          onClick={() => void copyShareLink()}
        >
          <LuLink className="size-3" aria-hidden />
        </Button>
      </Tooltip>

      <Tooltip content={t('git.diff.clearMarkedLines') || 'Clear marks (Esc)'} placement="bottom">
        <Button
          variant="plain"
          size="mini"
          className="size-5 text-ink-soft hover:bg-amber-500/20 hover:text-ink"
          aria-label={t('git.diff.clearMarkedLines') || 'Clear marks (Esc)'}
          onClick={clearMarks}
        >
          <LuX className="size-3" aria-hidden />
        </Button>
      </Tooltip>
    </div>
  )
}
