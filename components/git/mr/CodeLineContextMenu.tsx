'use client'

import { useMemo } from 'react'
import { LuBookmarkMinus, LuBookmarkPlus, LuCopy, LuFileCode, LuHash, LuLink, LuMessageSquarePlus, LuQuote } from 'react-icons/lu'

import { useOptionalMarkedLines } from '@/components/git/diff/MarkedLinesContext'
import { type FloatingAnchor, FloatingMenu, type FloatingMenuItem } from '@/components/git/FloatingMenu'
import { buildSuggestionTemplate, formatCodeLocationLabel, type ResolvedCodeSelection } from '@/components/git/mr/codeLineSelection'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { quoteCodeLinesToAgent } from '@/lib/agent/agent-quote'
import { copyToClipboard } from '@/lib/clipboard'
import type { ReviewCommentSide } from '@/lib/git/platform-mr-types'

export interface CodeLineContextState {
  anchor: FloatingAnchor
  filePath: string
  selection: ResolvedCodeSelection
  sideLabel?: string
  canComment?: boolean
  commentLineNo?: number
  targetSide?: ReviewCommentSide
}

interface Props {
  context: CodeLineContextState | null
  repoId?: string
  branch?: string
  commitHash?: string
  mrNumber?: number
  onClose: () => void
  onStartComment?: (params: { lineNo: number; initialBody?: string }) => void
}

/**
 * Right-click FloatingMenu for code lines across GitCodePane and Unified Hunk views:
 * supports MR inline review commenting, suggestion quoting, quoting code ranges to Git Agent, and clipboard copy.
 */
export function CodeLineContextMenu({ context, repoId, branch, commitHash, mrNumber, onClose, onStartComment }: Props) {
  const t = useT()
  const notify = useNotification()
  const lineMarks = useOptionalMarkedLines()

  const items = useMemo<FloatingMenuItem[]>(() => {
    if (!context) return []
    const { filePath, selection, sideLabel, canComment, commentLineNo, targetSide } = context
    const markSide = targetSide === 'target' ? ('L' as const) : ('R' as const)
    const locationLabel = formatCodeLocationLabel(filePath, selection.startLine, selection.endLine)
    const result: FloatingMenuItem[] = []

    if (canComment && commentLineNo && onStartComment) {
      result.push({
        key: 'mr-comment-line',
        label: t('git.mr.contextCommentLine'),
        icon: <LuMessageSquarePlus className="size-3.5" aria-hidden="true" />,
        onSelect: () => {
          onStartComment({ lineNo: commentLineNo })
        },
      })
      result.push({
        key: 'mr-comment-suggestion',
        label: selection.isMultiLine ? t('git.mr.contextSuggestRange') : t('git.mr.contextSuggestLine'),
        icon: <LuFileCode className="size-3.5" aria-hidden="true" />,
        onSelect: () => {
          onStartComment({
            lineNo: selection.isMultiLine ? selection.endLine : commentLineNo,
            initialBody: buildSuggestionTemplate(selection.code),
          })
        },
      })
    }

    if (lineMarks) {
      const alreadyMarked = lineMarks.isRangeMarked(markSide, selection.startLine, selection.endLine)
      result.push({
        key: 'toggle-line-mark',
        label: alreadyMarked
          ? t('git.diff.unmarkSelection') || 'Unmark lines'
          : selection.isMultiLine
            ? t('git.diff.markSelection') || 'Mark selected lines'
            : t('git.diff.markSingleLine') || 'Mark line',
        icon: alreadyMarked ? <LuBookmarkMinus className="size-3.5" aria-hidden="true" /> : <LuBookmarkPlus className="size-3.5" aria-hidden="true" />,
        dividerBefore: result.length > 0,
        onSelect: () => {
          lineMarks.markRange(markSide, selection.startLine, selection.endLine, 'toggle')
        },
      })
      result.push({
        key: 'mark-and-copy-share-link',
        label: t('git.diff.markAndCopyLink') || 'Mark & copy share link',
        icon: <LuLink className="size-3.5" aria-hidden="true" />,
        onSelect: () => {
          const serialized = lineMarks.markRange(markSide, selection.startLine, selection.endLine, 'add')
          void lineMarks.copyShareLink(serialized)
        },
      })
    }

    result.push({
      key: 'quote-code-agent',
      label: selection.isMultiLine ? t('git.mr.contextQuoteRangeToAgent') : t('git.mr.contextQuoteLineToAgent'),
      icon: <LuQuote className="size-3.5" aria-hidden="true" />,
      dividerBefore: result.length > 0,
      onSelect: () => {
        quoteCodeLinesToAgent({
          filePath,
          startLine: selection.startLine,
          endLine: selection.endLine,
          code: selection.code,
          sideLabel,
          branch,
          commitHash,
          mrNumber,
          repoId,
        })
      },
    })

    result.push({
      key: 'copy-code',
      label: selection.isMultiLine ? t('git.mr.contextCopySelection') : t('git.mr.contextCopyLine'),
      icon: <LuCopy className="size-3.5" aria-hidden="true" />,
      dividerBefore: true,
      onSelect: () => {
        void copyToClipboard(selection.code).then(() => {
          notify.success(t('git.mr.copiedCodeSuccess'))
        })
      },
    })

    result.push({
      key: 'copy-location',
      label: t('git.mr.contextCopyLocation', { location: locationLabel }),
      icon: <LuHash className="size-3.5" aria-hidden="true" />,
      onSelect: () => {
        void copyToClipboard(locationLabel).then(() => {
          notify.success(t('git.mr.copiedLocationSuccess'))
        })
      },
    })

    return result
  }, [branch, commitHash, context, lineMarks, mrNumber, notify, onStartComment, repoId, t])

  if (!context || items.length === 0) return null

  return (
    <FloatingMenu
      anchor={context.anchor}
      ariaLabel={formatCodeLocationLabel(context.filePath, context.selection.startLine, context.selection.endLine)}
      color="var(--accent)"
      onClose={onClose}
      items={items}
    />
  )
}
