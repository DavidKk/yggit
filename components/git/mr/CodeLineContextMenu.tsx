'use client'

import { useMemo } from 'react'
import { LuCopy, LuFileCode, LuHash, LuMessageSquarePlus, LuQuote } from 'react-icons/lu'

import { type FloatingAnchor, FloatingMenu, type FloatingMenuItem } from '@/components/git/FloatingMenu'
import { buildSuggestionTemplate, formatCodeLocationLabel, type ResolvedCodeSelection } from '@/components/git/mr/codeLineSelection'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { quoteCodeLinesToAgent } from '@/lib/agent/agent-quote'
import { copyToClipboard } from '@/lib/clipboard'

export interface CodeLineContextState {
  anchor: FloatingAnchor
  filePath: string
  selection: ResolvedCodeSelection
  sideLabel?: string
  canComment?: boolean
  commentLineNo?: number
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

  const items = useMemo<FloatingMenuItem[]>(() => {
    if (!context) return []
    const { filePath, selection, sideLabel, canComment, commentLineNo } = context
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
  }, [branch, commitHash, context, mrNumber, notify, onStartComment, repoId, t])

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
