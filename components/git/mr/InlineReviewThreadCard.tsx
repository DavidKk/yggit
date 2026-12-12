'use client'

import { useState } from 'react'
import { LuCheck, LuChevronDown, LuChevronRight, LuExternalLink, LuPencil, LuReply, LuRotateCcw, LuTrash2 } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { InlineReviewComposer } from '@/components/git/mr/InlineReviewComposer'
import { MrDescriptionMarkdown } from '@/components/git/mr/MrDescriptionMarkdown'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Tooltip } from '@/components/sk'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import type { PlatformReviewThread } from '@/lib/git/platform-mr-types'
import { LOCALE_HTML_LANG } from '@/lib/i18n/locales'
import { cn } from '@/lib/utils'

interface Props {
  thread: PlatformReviewThread
  active?: boolean
  locationBadge?: string
  outdated?: boolean
  currentUsername?: string
  onJumpToLocation?: () => void
  onReply?: (threadId: string, body: string) => Promise<void>
  onToggleResolve?: (threadId: string, resolved: boolean) => Promise<void>
  onEditNote?: (threadId: string, noteId: string, body: string) => Promise<void>
  onDeleteNote?: (threadId: string, noteId: string) => Promise<void>
  className?: string
}

function formatReviewTime(raw: string, locale: ReturnType<typeof useLocaleCode>) {
  if (!raw) return null
  const ms = Date.parse(raw)
  if (Number.isNaN(ms)) return null
  return {
    relative: formatCommitAgo(raw, locale),
    exact: new Intl.DateTimeFormat(LOCALE_HTML_LANG[locale] || 'en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms)),
  }
}

/**
 * Interactive review discussion card anchored under diff/code lines or in the MR detail discussions section.
 * Resolved threads collapse into a compact single-line toggle by default.
 */
export function InlineReviewThreadCard({
  thread,
  active = false,
  locationBadge,
  outdated = false,
  currentUsername,
  onJumpToLocation,
  onReply,
  onToggleResolve,
  onEditNote,
  onDeleteNote,
  className,
}: Props) {
  const t = useT()
  const locale = useLocaleCode()
  const confirm = useOptionalConfirm()
  const isResolved = Boolean(thread.resolved)
  const [expanded, setExpanded] = useState(!isResolved)
  const [replyOpen, setReplyOpen] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null)

  const firstNote = thread.notes[0]
  const firstAuthor = firstNote?.author?.name || firstNote?.author?.username || 'unknown'

  const handleDeleteNote = async (noteId: string) => {
    if (!onDeleteNote || deletingNoteId === noteId) return
    const ok = confirm
      ? await confirm({
          title: t('git.mr.deleteCommentConfirmTitle'),
          description: t('git.mr.deleteCommentConfirmDesc'),
          confirmLabel: t('git.mr.deleteCommentConfirmBtn'),
          confirmVariant: 'fail',
        })
      : typeof window !== 'undefined'
        ? window.confirm(t('git.mr.deleteCommentConfirmDesc'))
        : false
    if (!ok) return
    setDeletingNoteId(noteId)
    try {
      await onDeleteNote(thread.id, noteId)
    } finally {
      setDeletingNoteId(null)
    }
  }

  const handleToggleResolve = async () => {
    if (!onToggleResolve || resolving) return
    setResolving(true)
    try {
      await onToggleResolve(thread.id, !isResolved)
    } finally {
      setResolving(false)
    }
  }

  if (isResolved && !expanded) {
    return (
      <div
        data-mr-review-interactive="true"
        data-mr-thread-id={thread.id}
        className={cn(
          'my-1 flex w-full items-center justify-between gap-2 rounded-md border border-line bg-panel-2/70 px-2.5 py-1 font-sans text-[11px] text-ink-soft',
          active && 'ring-1 ring-accent',
          className
        )}
      >
        <button type="button" onClick={() => setExpanded(true)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left hover:text-ink">
          <LuChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
          <LuCheck className="size-3.5 shrink-0 text-ok" aria-hidden="true" />
          <span className="truncate">{t('git.mr.resolvedThreadSummary', { author: firstAuthor, count: thread.notes.length })}</span>
        </button>
        {thread.resolvable && onToggleResolve ? (
          <Button variant="plain" size="xs" type="button" disabled={resolving} onClick={() => void handleToggleResolve()}>
            <LuRotateCcw className="size-3" aria-hidden="true" />
            <span>{t('git.mr.unresolveAction')}</span>
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div
      data-mr-review-interactive="true"
      data-mr-thread-id={thread.id}
      onMouseDown={(e) => e.stopPropagation()}
      className={cn(
        'my-1.5 w-full whitespace-normal rounded-md border border-l-[3px] bg-panel font-sans text-xs shadow-xs select-text',
        isResolved ? 'border-line border-l-line-strong' : 'border-line border-l-accent',
        active && 'ring-1 ring-accent',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 bg-panel-2/45 px-4 py-1.5 text-[11px]">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {isResolved ? (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="inline-flex cursor-pointer items-center text-ink-soft hover:text-ink"
              aria-label={t('git.mr.resolvedBadge')}
            >
              <LuChevronDown className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
          <MrProviderIcon provider={thread.provider} className="size-3.5 shrink-0 text-ink-soft" />
          <span className="font-medium text-ink">{firstAuthor}</span>
          {isResolved ? (
            <Badge tone="ok" size="mini" dot={false}>
              {t('git.mr.resolvedBadge')}
            </Badge>
          ) : null}
          {outdated ? (
            <Badge tone="warn" size="mini" dot={false}>
              {t('git.mr.outdatedBadge')}
            </Badge>
          ) : null}
          {thread.reviewState ? (
            <Badge tone={thread.reviewState === 'APPROVED' ? 'ok' : thread.reviewState === 'CHANGES_REQUESTED' ? 'fail' : 'neutral'} size="mini" dot={false}>
              {thread.reviewState === 'APPROVED'
                ? t('git.mr.reviewStateApproved')
                : thread.reviewState === 'CHANGES_REQUESTED'
                  ? t('git.mr.reviewStateChangesRequested')
                  : t('git.mr.reviewStateCommented')}
            </Badge>
          ) : null}
          {locationBadge ? (
            onJumpToLocation ? (
              <button
                type="button"
                onClick={onJumpToLocation}
                className="cursor-pointer rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10px] text-accent hover:underline"
              >
                {locationBadge}
              </button>
            ) : (
              <span className="rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">{locationBadge}</span>
            )
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {thread.resolvable && onToggleResolve ? (
            <Button variant="plain" size="xs" type="button" disabled={resolving} onClick={() => void handleToggleResolve()}>
              {isResolved ? <LuRotateCcw className="size-3" aria-hidden="true" /> : <LuCheck className="size-3" aria-hidden="true" />}
              <span>{isResolved ? t('git.mr.unresolveAction') : t('git.mr.resolveAction')}</span>
            </Button>
          ) : null}
          {firstNote?.webUrl ? (
            <Tooltip content={t('git.mr.openInBrowser')}>
              <a
                href={firstNote.webUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('git.mr.openInBrowser')}
                className="inline-flex size-6 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink"
              >
                <LuExternalLink className="size-3" aria-hidden="true" />
              </a>
            </Tooltip>
          ) : null}
        </div>
      </div>

      <div className="divide-y divide-line/60">
        {thread.notes.map((note) => {
          const authorName = note.author?.name || note.author?.username || 'unknown'
          const timeDisplay = formatReviewTime(note.createdAt, locale)
          const isEditing = editingNoteId === note.id
          const isOwnNote = !currentUsername || note.author?.username?.toLowerCase() === currentUsername.toLowerCase()
          const canMutate = !note.system && !note.id.startsWith('review:') && isOwnNote
          return (
            <div key={note.id} className="group/note px-4 py-2">
              <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-ink-soft">
                <span className="font-medium text-ink">{authorName}</span>
                <div className="flex items-center gap-1">
                  {canMutate && onEditNote && !isEditing ? (
                    <Tooltip content={t('git.mr.editCommentAction')}>
                      <button
                        type="button"
                        onClick={() => setEditingNoteId(note.id)}
                        aria-label={t('git.mr.editCommentAction')}
                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-ink-soft opacity-70 transition hover:bg-[var(--overlay-08)] hover:text-ink hover:opacity-100"
                      >
                        <LuPencil className="size-3" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  ) : null}
                  {canMutate && onDeleteNote && !isEditing ? (
                    <Tooltip content={t('git.mr.deleteCommentAction')}>
                      <button
                        type="button"
                        disabled={deletingNoteId === note.id}
                        onClick={() => void handleDeleteNote(note.id)}
                        aria-label={t('git.mr.deleteCommentAction')}
                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-ink-soft opacity-70 transition hover:bg-[var(--overlay-08)] hover:text-fail hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <LuTrash2 className="size-3" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  ) : null}
                  {timeDisplay ? (
                    <Tooltip content={timeDisplay.exact}>
                      <span>{timeDisplay.relative}</span>
                    </Tooltip>
                  ) : null}
                </div>
              </div>
              {isEditing && onEditNote ? (
                <InlineReviewComposer
                  key={`edit-${note.id}`}
                  compact
                  mode="inline"
                  placeholder={t('git.mr.addGeneralCommentPlaceholder')}
                  submitLabel={t('git.mr.saveCommentAction')}
                  initialValue={note.body}
                  onCancel={() => setEditingNoteId(null)}
                  onSubmit={async (nextBody) => {
                    await onEditNote(thread.id, note.id, nextBody)
                    setEditingNoteId(null)
                  }}
                />
              ) : (
                <MrDescriptionMarkdown value={note.body} className="text-xs [&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
              )}
            </div>
          )
        })}
      </div>

      {thread.canReply && onReply ? (
        <div className="border-t border-line/70 px-4 py-2">
          {replyOpen ? (
            <InlineReviewComposer
              compact
              mode="reply"
              placeholder={t('git.mr.replyPlaceholder')}
              submitLabel={t('git.mr.replyAction')}
              onCancel={() => setReplyOpen(false)}
              onSubmit={async (body) => {
                await onReply(thread.id, body)
                setReplyOpen(false)
              }}
            />
          ) : (
            <button type="button" onClick={() => setReplyOpen(true)} className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-soft hover:text-accent">
              <LuReply className="size-3" aria-hidden="true" />
              <span>{t('git.mr.replyPlaceholder')}</span>
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}
