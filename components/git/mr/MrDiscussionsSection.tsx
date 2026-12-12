'use client'

import { LuMessageSquare } from 'react-icons/lu'

import { InlineReviewComposer } from '@/components/git/mr/InlineReviewComposer'
import { InlineReviewThreadCard } from '@/components/git/mr/InlineReviewThreadCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { EmptyState } from '@/components/sk'
import type { PlatformReviewThread } from '@/lib/git/platform-mr-types'

interface Props {
  threads: PlatformReviewThread[]
  loading?: boolean
  canPostGeneral?: boolean
  currentUsername?: string
  onJumpToInlineThread?: (thread: PlatformReviewThread) => void
  onReplyThread?: (threadId: string, body: string) => Promise<void>
  onToggleResolve?: (threadId: string, resolved: boolean) => Promise<void>
  onEditNote?: (threadId: string, noteId: string, body: string) => Promise<void>
  onDeleteNote?: (threadId: string, noteId: string) => Promise<void>
  onPostGeneralComment?: (body: string) => Promise<void>
}

/**
 * Discussions & timeline review comments section rendered inside MrDetailView below the description body.
 */
export function MrDiscussionsSection({
  threads,
  loading = false,
  canPostGeneral = false,
  currentUsername,
  onJumpToInlineThread,
  onReplyThread,
  onToggleResolve,
  onEditNote,
  onDeleteNote,
  onPostGeneralComment,
}: Props) {
  const t = useT()

  const formatThreadLocation = (thread: PlatformReviewThread): string | undefined => {
    const pos = thread.position
    if (!pos) return undefined
    const line = pos.newLine ?? pos.oldLine
    if (!line) return pos.filePath
    const sideLabel = pos.side === 'target' ? t('git.mr.sideTargetLabel') : t('git.mr.sideSourceLabel')
    return t('git.mr.inlineLocationLabel', { file: pos.filePath, line, side: sideLabel })
  }

  return (
    <div className="border-t border-line py-3">
      <div className="mb-2.5 flex items-center gap-2">
        <div className="relative flex items-center">
          <span className="absolute -left-[11px] h-3.5 w-[3px] shrink-0 rounded-full bg-accent" aria-hidden="true" />
          <h4 className="m-0 text-xs font-semibold text-ink">{t('git.mr.discussionsHeading', { count: threads.length })}</h4>
        </div>
      </div>

      {loading && threads.length === 0 ? (
        <div className="space-y-2" aria-hidden="true">
          <div className="h-12 rounded-md bg-[color-mix(in_oklab,var(--ink)_6%,transparent)]" />
          <div className="h-12 rounded-md bg-[color-mix(in_oklab,var(--ink)_6%,transparent)]" />
        </div>
      ) : threads.length === 0 ? (
        <EmptyState density="compact" className="min-h-28 py-7" icon={<LuMessageSquare className="size-5 opacity-60" aria-hidden="true" />} title={t('git.mr.noDiscussions')} />
      ) : (
        <div className="flex flex-col gap-2">
          {threads.map((thread) => (
            <InlineReviewThreadCard
              key={thread.id}
              thread={thread}
              className="w-full"
              locationBadge={formatThreadLocation(thread)}
              outdated={Boolean(thread.position?.outdated)}
              currentUsername={currentUsername}
              onJumpToLocation={thread.position && onJumpToInlineThread ? () => onJumpToInlineThread(thread) : undefined}
              onReply={onReplyThread}
              onToggleResolve={onToggleResolve}
              onEditNote={onEditNote}
              onDeleteNote={onDeleteNote}
            />
          ))}
        </div>
      )}

      {canPostGeneral && onPostGeneralComment ? (
        <div className="mt-3">
          <InlineReviewComposer mode="general" autoFocus={false} placeholder={t('git.mr.addGeneralCommentPlaceholder')} onSubmit={onPostGeneralComment} />
        </div>
      ) : null}
    </div>
  )
}
