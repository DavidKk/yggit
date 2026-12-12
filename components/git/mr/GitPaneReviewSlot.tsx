'use client'

import { useState } from 'react'
import { LuChevronDown, LuChevronRight, LuHistory, LuMessageSquare, LuMessageSquarePlus } from 'react-icons/lu'

import { CodeLineContextMenu, type CodeLineContextState } from '@/components/git/mr/CodeLineContextMenu'
import { formatCodeLocationLabel } from '@/components/git/mr/codeLineSelection'
import { InlineReviewComposer } from '@/components/git/mr/InlineReviewComposer'
import { InlineReviewThreadCard } from '@/components/git/mr/InlineReviewThreadCard'
import { useT } from '@/components/i18n/LocaleProvider'
import type { PlatformReviewThread, ReviewCommentSide } from '@/lib/git/platform-mr-types'
import { cn } from '@/lib/utils'

export interface MrCodeReviewBridge {
  mrNumber: number
  branch?: string
  commitHash?: string
  canPostComments: boolean
  currentUsername?: string
  sourceThreadsByLine: Map<number, PlatformReviewThread[]>
  targetThreadsByLine: Map<number, PlatformReviewThread[]>
  outdatedThreads: PlatformReviewThread[]
  onSubmitComment: (params: { line: number; side: ReviewCommentSide; body: string }) => Promise<void>
  onReplyThread: (threadId: string, body: string) => Promise<void>
  onPostGeneralComment?: (body: string) => Promise<void>
  onToggleResolve: (threadId: string, resolved: boolean) => Promise<void>
  onEditNote?: (threadId: string, noteId: string, body: string) => Promise<void>
  onDeleteNote?: (threadId: string, noteId: string) => Promise<void>
}

/** Compact inline thread count pill + hover `+` add-comment button placed cleanly beside code line numbers. */
export function CodeLineGutterReviewTrigger({
  lineNo,
  threadsCount,
  unresolvedCount,
  canComment,
  isHovered,
  onOpenComposer,
}: {
  lineNo?: number
  threadsCount: number
  unresolvedCount: number
  canComment: boolean
  isHovered: boolean
  onOpenComposer: () => void
}) {
  const t = useT()
  if (!lineNo || (threadsCount === 0 && !canComment)) return null

  return (
    <span className="inline-flex w-5 shrink-0 items-center justify-center gap-0.5 select-none" onMouseDown={(e) => e.stopPropagation()}>
      {threadsCount > 0 ? (
        <span
          className={cn(
            'inline-flex items-center gap-0.5 rounded px-1 font-sans text-[10px] leading-4 tabular-nums',
            unresolvedCount > 0 ? 'bg-accent/15 text-accent' : 'bg-panel-2 text-ink-soft'
          )}
          title={t('git.mr.discussionsHeading', { count: threadsCount })}
        >
          <LuMessageSquare className="size-2.5 shrink-0" aria-hidden="true" />
        </span>
      ) : canComment ? (
        <button
          type="button"
          aria-label={t('git.mr.inlineCommentTrigger', { line: lineNo })}
          title={t('git.mr.inlineCommentTrigger', { line: lineNo })}
          onClick={(e) => {
            e.stopPropagation()
            onOpenComposer()
          }}
          className={cn(
            'inline-flex size-4 cursor-pointer items-center justify-center rounded bg-accent text-accent-ink shadow-xs transition-opacity',
            isHovered
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover/coderow:pointer-events-auto group-hover/coderow:opacity-100 group-hover/diffrow:pointer-events-auto group-hover/diffrow:opacity-100'
          )}
        >
          <LuMessageSquarePlus className="size-2.5" aria-hidden="true" />
        </button>
      ) : null}
    </span>
  )
}

/** Collapsible banner at the top of a file pane holding outdated inline MR review comments. */
export function OutdatedThreadsBanner({
  threads,
  currentUsername,
  onReplyThread,
  onToggleResolve,
  onEditNote,
  onDeleteNote,
}: {
  threads: PlatformReviewThread[]
  currentUsername?: string
  onReplyThread?: (threadId: string, body: string) => Promise<void>
  onToggleResolve?: (threadId: string, resolved: boolean) => Promise<void>
  onEditNote?: (threadId: string, noteId: string, body: string) => Promise<void>
  onDeleteNote?: (threadId: string, noteId: string) => Promise<void>
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  if (threads.length === 0) return null

  return (
    <div className="border-b border-line bg-warn/6 px-3 py-1.5 font-sans text-xs">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center gap-1.5 text-left text-[11px] font-medium text-ink hover:text-accent"
      >
        {expanded ? <LuChevronDown className="size-3.5 shrink-0" aria-hidden="true" /> : <LuChevronRight className="size-3.5 shrink-0" aria-hidden="true" />}
        <LuHistory className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
        <span>{t('git.mr.outdatedThreadsHeading', { count: threads.length })}</span>
      </button>
      {expanded ? (
        <div className="mt-2 flex flex-col gap-1.5">
          {threads.map((thread) => (
            <InlineReviewThreadCard
              key={thread.id}
              thread={thread}
              outdated
              currentUsername={currentUsername}
              onReply={onReplyThread}
              onToggleResolve={onToggleResolve}
              onEditNote={onEditNote}
              onDeleteNote={onDeleteNote}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** Renders inline review threads and optional open composer directly underneath a matched code row. */
export function GitRowReviewSlot({
  filePath,
  lineNo,
  sideLabel,
  threads,
  currentUsername,
  composerDraft,
  onCloseComposer,
  onSubmitComment,
  onReplyThread,
  onPostGeneralComment,
  onToggleResolve,
  onEditNote,
  onDeleteNote,
}: {
  filePath: string
  lineNo?: number
  sideLabel?: string
  threads?: PlatformReviewThread[]
  currentUsername?: string
  composerDraft?: string | null
  onCloseComposer?: () => void
  onSubmitComment?: (body: string) => Promise<void>
  onReplyThread?: (threadId: string, body: string) => Promise<void>
  onPostGeneralComment?: (body: string) => Promise<void>
  onToggleResolve?: (threadId: string, resolved: boolean) => Promise<void>
  onEditNote?: (threadId: string, noteId: string, body: string) => Promise<void>
  onDeleteNote?: (threadId: string, noteId: string) => Promise<void>
}) {
  const t = useT()
  const hasThreads = Boolean(threads && threads.length > 0)
  const hasComposer = composerDraft !== null && composerDraft !== undefined && Boolean(lineNo) && Boolean(onSubmitComment)
  if (!hasThreads && !hasComposer) return null

  const title = lineNo ? (sideLabel ? t('git.mr.inlineLocationLabel', { file: filePath, line: lineNo, side: sideLabel }) : formatCodeLocationLabel(filePath, lineNo)) : undefined

  return (
    <div className="sticky left-0 z-10 flex w-[var(--scroll-viewport-w,100%)] max-w-full flex-col gap-1 px-2 py-0.5">
      {threads?.map((thread) => (
        <InlineReviewThreadCard
          key={thread.id}
          thread={thread}
          className="w-full"
          currentUsername={currentUsername}
          onReply={onReplyThread}
          onToggleResolve={onToggleResolve}
          onEditNote={onEditNote}
          onDeleteNote={onDeleteNote}
        />
      ))}
      {hasComposer && onSubmitComment ? (
        <InlineReviewComposer
          compact
          title={title}
          initialValue={composerDraft}
          placeholder={t('git.mr.addInlineCommentPlaceholder')}
          onCancel={onCloseComposer}
          onSubmit={onSubmitComment}
          onPostQuotedGeneral={
            onPostGeneralComment && lineNo
              ? async (body) => {
                  await onPostGeneralComment(`> \`${title || `${filePath}:${lineNo}`}\`\n\n${body}`)
                  onCloseComposer?.()
                }
              : undefined
          }
        />
      ) : null}
    </div>
  )
}

/** Shared context menu portal wrapper used by code panes and diff blocks. */
export function SharedCodeContextMenu({
  context,
  repoId,
  branch,
  commitHash,
  mrNumber,
  onClose,
  onStartComment,
}: {
  context: CodeLineContextState | null
  repoId?: string
  branch?: string
  commitHash?: string
  mrNumber?: number
  onClose: () => void
  onStartComment?: (params: { lineNo: number; initialBody?: string }) => void
}) {
  return <CodeLineContextMenu context={context} repoId={repoId} branch={branch} commitHash={commitHash} mrNumber={mrNumber} onClose={onClose} onStartComment={onStartComment} />
}
