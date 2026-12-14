'use client'

import { useMemo } from 'react'
import {
  LuCheck,
  LuCircleX,
  LuClock,
  LuFileText,
  LuFileWarning,
  LuGitCommitHorizontal,
  LuGitMerge,
  LuGitPullRequest,
  LuLoader,
  LuThumbsUp,
  LuTriangleAlert,
  LuUser,
  LuX,
} from 'react-icons/lu'

import { formatPipelineStatusLabel } from '@/components/git/mr/BranchCiBadge'
import { MrDescriptionMarkdown } from '@/components/git/mr/MrDescriptionMarkdown'
import { MrDiscussionsSection } from '@/components/git/mr/MrDiscussionsSection'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { MrViewTabs } from '@/components/git/mr/MrViewTabs'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, EmptyState, ScrollArea, Tooltip } from '@/components/sk'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import type { MrDetailLogNavigation } from '@/lib/git/mr-links'
import type { PlatformMergeRequestDetail, PlatformReviewThread } from '@/lib/git/platform-mr-types'
import { LOCALE_HTML_LANG } from '@/lib/i18n/locales'

interface Props {
  detail: PlatformMergeRequestDetail
  logNavigation?: MrDetailLogNavigation | null
  threads?: PlatformReviewThread[]
  threadsLoading?: boolean
  currentUsername?: string
  onJumpToInlineThread?: (thread: PlatformReviewThread) => void
  onReplyThread?: (threadId: string, body: string) => Promise<void>
  onToggleResolveThread?: (threadId: string, resolved: boolean) => Promise<void>
  onEditNote?: (threadId: string, noteId: string, body: string) => Promise<void>
  onDeleteNote?: (threadId: string, noteId: string) => Promise<void>
  onPostGeneralComment?: (body: string) => Promise<void>
  onApprove?: (opts?: { unapprove?: boolean; body?: string }) => Promise<void>
  approving?: boolean
  onOpenConflictFile?: (path: string) => void
  onOpenContentView?: () => void
  onClose?: () => void
  /** False when the workspace right-hand `GitCommitPanel` already displays the conflict files. */
  showConflictFiles?: boolean
  /** False when nested under `GitFileDiffHeader` which already renders the `h-10` top toolbar. */
  showTopBar?: boolean
}

/**
 * Full-bleed flat Merge Request view following the standard Yggit file-viewer layout:
 * an `h-10` top toolbar aligned with the right panel header, followed by a divided content header and full description body.
 */
export function MrDetailView({
  detail,
  logNavigation = null,
  threads,
  threadsLoading = false,
  currentUsername,
  onJumpToInlineThread,
  onReplyThread,
  onToggleResolveThread,
  onEditNote,
  onDeleteNote,
  onPostGeneralComment,
  onApprove,
  approving = false,
  onOpenConflictFile,
  onOpenContentView,
  onClose,
  showConflictFiles = true,
  showTopBar = true,
}: Props) {
  const t = useT()
  const locale = useLocaleCode()
  const updatedDisplay = useMemo(() => {
    if (!detail.updatedAt) return null
    const parsed = Date.parse(detail.updatedAt)
    if (Number.isNaN(parsed)) return null
    const relative = formatCommitAgo(detail.updatedAt, locale)
    const exact = new Intl.DateTimeFormat(LOCALE_HTML_LANG[locale] || 'en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(parsed))
    return { relative, exact }
  }, [detail.updatedAt, locale])
  const prefix = detail.provider === 'gitlab' ? '!' : '#'
  const stateLabel =
    detail.state === 'merged' ? t('git.mr.stateMerged') : detail.state === 'closed' ? t('git.mr.stateClosed') : detail.isDraft ? t('git.mr.stateDraft') : t('git.mr.stateOpen')
  const stateTone = detail.state === 'merged' ? 'accent' : detail.state === 'open' && !detail.isDraft ? 'ok' : 'neutral'
  const conflictFiles = detail.previewConflictFiles ?? []
  const renderConflictSidebar = showConflictFiles && detail.state === 'open' && Boolean(detail.previewConflictFiles)
  const StatusIcon = detail.state === 'merged' ? LuGitMerge : LuGitPullRequest
  const hasConflicts = detail.mergeableStatus === 'conflicting' || conflictFiles.length > 0

  const authorName = detail.author?.name || detail.author?.username || ''
  const involvedCommits = useMemo(() => {
    if (logNavigation?.involvedCommitHashes && logNavigation.involvedCommitHashes.length > 0) {
      return logNavigation.involvedCommitHashes
    }
    return detail.headSha ? [detail.headSha] : []
  }, [detail.headSha, logNavigation?.involvedCommitHashes])
  const involvedLabel = involvedCommits.length === 1 ? t('git.mr.involvedCommitsSingle') : t('git.mr.involvedCommitsLabel', { count: involvedCommits.length })

  const renderAuthorChip = (className: string) => {
    if (!authorName) return null
    const content = (
      <>
        <LuUser className="size-3" aria-hidden="true" />
        <span className="max-w-[120px] truncate">{authorName}</span>
      </>
    )
    return logNavigation?.onLocateAuthor ? (
      <Tooltip content={t('git.mr.locateAuthorInLog')}>
        <button
          type="button"
          onClick={() => logNavigation.onLocateAuthor?.(authorName, detail.headSha)}
          data-mr-author={authorName}
          className={`${className} cursor-pointer text-ink-soft hover:text-accent hover:underline transition-colors`}
        >
          {content}
        </button>
      </Tooltip>
    ) : (
      <span className={`${className} text-ink-soft`}>{content}</span>
    )
  }
  const renderBranchChip = (branch: string, kind: 'source' | 'target') =>
    logNavigation?.onLocateBranch ? (
      <Tooltip content={t('git.mr.locateBranchInLog')}>
        <button
          type="button"
          onClick={() => logNavigation.onLocateBranch?.(branch, kind)}
          data-mr-branch={branch}
          className="cursor-pointer text-ink-soft hover:text-accent hover:underline transition-colors"
        >
          {branch}
        </button>
      </Tooltip>
    ) : (
      <span className="text-ink-soft">{branch}</span>
    )
  const approvedByMe = Boolean(currentUsername && detail.approvals?.approvedBy?.some((username) => username.toLowerCase() === currentUsername.toLowerCase()))
  const canToggleUnapprove = detail.provider === 'gitlab'
  const linkActions = (
    <div className="flex shrink-0 items-center gap-1">
      {detail.state === 'open' && onApprove ? (
        approvedByMe ? (
          <Button
            variant="plain"
            size="mini"
            data-mr-approve-btn
            aria-label={canToggleUnapprove ? t('git.mr.unapproveAction') : t('git.mr.approvedByMe')}
            aria-pressed={true}
            tooltip={canToggleUnapprove ? t('git.mr.unapproveAction') : t('git.mr.approvedByMe')}
            loading={approving}
            disabled={!canToggleUnapprove}
            className="bg-[color-mix(in_oklab,var(--ok)_14%,transparent)] text-ok hover:enabled:bg-[color-mix(in_oklab,var(--ok)_22%,transparent)] disabled:opacity-90"
            onClick={() => {
              if (canToggleUnapprove) void onApprove({ unapprove: true })
            }}
          >
            <LuThumbsUp className="size-3.5" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            variant="plain"
            size="mini"
            data-mr-approve-btn
            aria-label={t('git.mr.approveAction')}
            aria-pressed={false}
            tooltip={approving ? t('git.mr.approvingAction') : t('git.mr.approveAction')}
            loading={approving}
            className="text-ink-soft hover:enabled:bg-[color-mix(in_oklab,var(--ok)_12%,transparent)] hover:enabled:text-ok"
            onClick={() => void onApprove({ unapprove: false })}
          >
            <LuThumbsUp className="size-3.5" aria-hidden="true" />
          </Button>
        )
      ) : null}
      <Tooltip content={t('git.mr.openInBrowser')}>
        <Button variant="plain" size="mini" aria-label={t('git.mr.openInBrowser')} onClick={() => window.open(detail.webUrl, '_blank', 'noopener,noreferrer')}>
          <MrProviderIcon provider={detail.provider} className="size-3.5" />
        </Button>
      </Tooltip>
      {onClose ? (
        <Tooltip content={t('common.close')}>
          <Button variant="plain" size="mini" aria-label={t('common.close')} onClick={onClose}>
            <LuX className="size-3.5" aria-hidden="true" />
          </Button>
        </Tooltip>
      ) : null}
    </div>
  )

  return (
    <div id="git-mr-view" role="tabpanel" aria-label={t('git.mr.detailTabLabel')} className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
      {showTopBar ? (
        <header className="grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line px-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <StatusIcon className="size-4 shrink-0 text-accent" aria-hidden="true" />
            <h2 className="m-0 shrink-0 font-mono text-xs font-semibold text-ink">
              {prefix}
              {detail.number}
            </h2>
            <Badge tone={stateTone} size="mini" className="shrink-0">
              {stateLabel}
            </Badge>
            {hasConflicts ? (
              <Badge tone="fail" size="mini" className="inline-flex shrink-0 items-center gap-1">
                <LuTriangleAlert className="size-3" aria-hidden="true" />
                {t('git.mr.mergeableConflicting')}
              </Badge>
            ) : null}
          </div>
          <div className="justify-self-center flex min-w-0 items-center justify-center gap-2">
            {onOpenContentView ? <MrViewTabs activeTab="mr" hasConflicts={hasConflicts} className="shrink-0" onSelectMr={() => {}} onSelectContent={onOpenContentView} /> : null}
          </div>
          <div className="flex items-center justify-end gap-1">{linkActions}</div>
        </header>
      ) : null}

      <div className={renderConflictSidebar ? 'flex min-h-0 flex-1 flex-col md:flex-row' : 'flex min-h-0 flex-1 flex-col'}>
        <ScrollArea className="min-h-0 min-w-0 flex-1" indicator="vertical" reserveGutter={false}>
          <div className="w-full px-5 text-xs">
            <div className="border-b border-line py-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {!showTopBar || detail.pipelineStatus || (detail.approvals && detail.approvals.approved > 0) ? (
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      {!showTopBar ? (
                        <>
                          <StatusIcon className="size-4 shrink-0 text-accent" aria-hidden="true" />
                          <span className="font-mono text-xs font-semibold text-ink-soft">
                            {prefix}
                            {detail.number}
                          </span>
                          <Badge tone={stateTone} className="text-[11px]">
                            {stateLabel}
                          </Badge>
                          {detail.mergeableStatus === 'conflicting' || conflictFiles.length > 0 ? (
                            <Badge tone="fail" className="inline-flex items-center gap-1 text-[11px]">
                              <LuTriangleAlert className="size-3" aria-hidden="true" />
                              {t('git.mr.mergeableConflicting')}
                            </Badge>
                          ) : null}
                        </>
                      ) : null}
                      {detail.pipelineStatus
                        ? (() => {
                            const statusText = formatPipelineStatusLabel(detail.pipelineStatus, t)
                            const ciBadge = (
                              <Badge
                                tone={detail.pipelineStatus === 'failed' ? 'fail' : detail.pipelineStatus === 'success' ? 'ok' : 'neutral'}
                                className="inline-flex items-center gap-1 text-[11px]"
                              >
                                {detail.pipelineStatus === 'running' || detail.pipelineStatus === 'pending' ? (
                                  <LuLoader className="size-3 animate-spin" aria-hidden="true" />
                                ) : null}
                                {detail.pipelineStatus === 'failed' ? <LuCircleX className="size-3" aria-hidden="true" /> : null}
                                {detail.pipelineStatus === 'success' ? <LuCheck className="size-3" aria-hidden="true" /> : null}
                                {statusText}
                              </Badge>
                            )
                            if (detail.pipelineWebUrl) {
                              return (
                                <Tooltip content={`${statusText} · ${t('git.mr.openInBrowser')}`}>
                                  <button
                                    type="button"
                                    onClick={() => window.open(detail.pipelineWebUrl, '_blank', 'noopener,noreferrer')}
                                    className="inline-flex cursor-pointer items-center rounded transition-opacity hover:opacity-85"
                                  >
                                    {ciBadge}
                                  </button>
                                </Tooltip>
                              )
                            }
                            return ciBadge
                          })()
                        : null}
                      {detail.approvals && detail.approvals.approved > 0 ? (
                        detail.approvals.approvedBy && detail.approvals.approvedBy.length > 0 ? (
                          <Tooltip content={t('git.mr.approvedByList', { users: detail.approvals.approvedBy.join(', ') })}>
                            <span className="inline-flex items-center gap-1 text-[11px] text-ok font-medium">
                              <LuThumbsUp className="size-3" aria-hidden="true" />
                              {t('git.mr.approvalsCount', { count: detail.approvals.approved })}
                            </span>
                          </Tooltip>
                        ) : (
                          <span className="text-[11px] text-ink-soft">{t('git.mr.approvalsCount', { count: detail.approvals.approved })}</span>
                        )
                      ) : null}
                    </div>
                  ) : null}

                  <h3 className="m-0 text-[13.5px] font-bold leading-snug text-ink">{detail.title}</h3>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-ink-soft">
                    <span className="inline-flex flex-wrap items-center gap-2 font-mono">
                      {renderBranchChip(detail.sourceBranch, 'source')}
                      <span aria-hidden="true">→</span>
                      {renderBranchChip(detail.targetBranch, 'target')}
                      {detail.mergeMethod ? <span>· {detail.mergeMethod}</span> : null}
                    </span>
                    {renderAuthorChip('inline-flex items-center gap-1.5 border-l border-line pl-3')}
                    {involvedCommits.length > 0 ? (
                      logNavigation?.onMarkInvolvedCommits ? (
                        <Tooltip content={t('git.mr.involvedCommitsTooltip')}>
                          <button
                            type="button"
                            onClick={() => logNavigation.onMarkInvolvedCommits?.(involvedCommits, detail.headSha)}
                            data-mr-involved-commits
                            className="inline-flex cursor-pointer items-center gap-1.5 border-l border-line pl-3 font-medium text-accent hover:underline transition-colors"
                          >
                            <LuGitCommitHorizontal className="size-3.5" aria-hidden="true" />
                            <span>{involvedLabel}</span>
                          </button>
                        </Tooltip>
                      ) : (
                        <span data-mr-involved-commits className="inline-flex items-center gap-1.5 border-l border-line pl-3 text-ink-soft">
                          <LuGitCommitHorizontal className="size-3.5" aria-hidden="true" />
                          <span>{involvedLabel}</span>
                        </span>
                      )
                    ) : null}
                  </div>
                </div>
                {updatedDisplay || !showTopBar ? (
                  <div className="flex shrink-0 items-center gap-2">
                    {updatedDisplay ? (
                      <Tooltip content={updatedDisplay.exact}>
                        <span data-mr-updated-at className="inline-flex items-center gap-1 text-[11px] text-ink-soft">
                          <LuClock className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                          <span>{t('git.mr.updatedAtLabel', { time: updatedDisplay.relative })}</span>
                        </span>
                      </Tooltip>
                    ) : null}
                    {!showTopBar ? linkActions : null}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="py-2.5">
              <div className="mb-2.5 flex items-center gap-2">
                <div className="relative flex items-center">
                  <span className="absolute -left-[11px] h-3.5 w-[3px] shrink-0 rounded-full bg-accent" aria-hidden="true" />
                  <h4 className="m-0 text-xs font-semibold text-ink">{t('git.mr.descriptionHeading')}</h4>
                </div>
              </div>
              {detail.description?.trim() ? (
                <MrDescriptionMarkdown value={detail.description} className="[&>*:first-child]:mt-0" />
              ) : (
                <EmptyState density="compact" className="min-h-24 py-6" icon={<LuFileText className="size-5 opacity-60" aria-hidden="true" />} title={t('git.mr.noDescription')} />
              )}
            </div>
            {threads !== undefined ? (
              <MrDiscussionsSection
                threads={threads}
                loading={threadsLoading}
                canPostGeneral={detail.state === 'open'}
                currentUsername={currentUsername}
                onJumpToInlineThread={onJumpToInlineThread}
                onReplyThread={onReplyThread}
                onToggleResolve={onToggleResolveThread}
                onEditNote={onEditNote}
                onDeleteNote={onDeleteNote}
                onPostGeneralComment={onPostGeneralComment}
              />
            ) : null}
          </div>
        </ScrollArea>

        {renderConflictSidebar ? (
          <aside className="flex min-h-0 shrink-0 flex-col border-t border-line bg-paper-2/30 md:w-72 md:border-t-0 md:border-l">
            <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-2 text-xs font-medium text-ink">
              <LuFileWarning className={conflictFiles.length > 0 ? 'size-3.5 text-fail' : 'size-3.5 text-ok'} aria-hidden="true" />
              <span>{conflictFiles.length > 0 ? t('git.mr.conflictFilesHeading', { count: conflictFiles.length }) : t('git.mr.previewCleanHint')}</span>
            </div>
            {conflictFiles.length > 0 ? (
              <ScrollArea className="min-h-0 flex-1" indicator="vertical">
                <div className="flex flex-col gap-0.5 p-2">
                  {conflictFiles.map((filePath) => {
                    const regionCount = detail.previewConflictFileCounts?.[filePath]
                    return (
                      <button
                        key={filePath}
                        type="button"
                        onClick={() => onOpenConflictFile?.(filePath)}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-left font-mono text-[11px] text-ink hover:bg-[var(--overlay-08)]"
                      >
                        <span className="truncate">{filePath}</span>
                        {typeof regionCount === 'number' ? (
                          <Badge tone="fail" size="mini" className="shrink-0">
                            {t('git.commit.conflictLocations', { count: regionCount })}
                          </Badge>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </ScrollArea>
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  )
}
