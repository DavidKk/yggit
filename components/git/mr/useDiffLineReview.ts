'use client'

import { useCallback, useEffect, useState } from 'react'

import type { CodeLineContextState } from '@/components/git/mr/CodeLineContextMenu'
import { resolveCodeSelection } from '@/components/git/mr/codeLineSelection'
import type { MrCodeReviewBridge } from '@/components/git/mr/GitPaneReviewSlot'
import type { ReviewCommentSide } from '@/lib/git/platform-mr-types'

export interface ActiveInlineComposerState {
  lineNo: number
  side: ReviewCommentSide
  initialBody: string
}

/**
 * Coordinates code line right-click context menus (selection/line quoting & copy)
 * plus inline MR review composer state within a single code container.
 */
export function useDiffLineReview({
  path,
  containerRef,
  mrReview,
  defaultSide = 'source',
  sideLabel,
  canComment = false,
}: {
  path: string
  containerRef: React.RefObject<HTMLElement | null>
  mrReview?: MrCodeReviewBridge | null
  defaultSide?: ReviewCommentSide
  sideLabel?: string
  canComment?: boolean
}) {
  const [contextMenu, setContextMenu] = useState<(CodeLineContextState & { targetSide: ReviewCommentSide }) | null>(null)
  const [composer, setComposer] = useState<ActiveInlineComposerState | null>(null)

  useEffect(() => {
    setContextMenu(null)
    setComposer(null)
  }, [path, mrReview?.mrNumber])

  const openContextMenu = useCallback(
    (event: React.MouseEvent, params: { lineNo?: number; lineText: string; side?: ReviewCommentSide; canCommentLine?: boolean; sideLabelOverride?: string }) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('[data-mr-review-interactive="true"], input, textarea')) return
      const lineNo = params.lineNo
      if (!lineNo || lineNo <= 0) return

      event.preventDefault()
      event.stopPropagation()

      const selection = resolveCodeSelection({
        container: containerRef.current,
        clickedLineNo: lineNo,
        fallbackLineText: params.lineText,
      })

      setContextMenu({
        anchor: { x: event.clientX, y: event.clientY },
        filePath: path,
        selection,
        sideLabel: params.sideLabelOverride ?? sideLabel,
        canComment: Boolean(params.canCommentLine ?? canComment),
        commentLineNo: lineNo,
        targetSide: params.side ?? defaultSide,
      })
    },
    [canComment, containerRef, defaultSide, path, sideLabel]
  )

  const openComposer = useCallback(
    (lineNo: number, side: ReviewCommentSide = defaultSide, initialBody = '') => {
      setComposer({ lineNo, side, initialBody })
    },
    [defaultSide]
  )

  const closeComposer = useCallback(() => {
    setComposer(null)
  }, [])

  const submitComposer = useCallback(
    async (lineNo: number, side: ReviewCommentSide, body: string) => {
      if (!mrReview) return
      await mrReview.onSubmitComment({ line: lineNo, side, body })
      setComposer(null)
    },
    [mrReview]
  )

  return {
    contextMenu,
    closeContextMenu: () => setContextMenu(null),
    composer,
    openComposer,
    closeComposer,
    submitComposer,
    openContextMenu,
  }
}
