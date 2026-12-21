'use client'

import { type Dispatch, type RefObject, type SetStateAction, useMemo, useState } from 'react'
import { LuEye, LuX } from 'react-icons/lu'

import { GitHistory } from '@/components/git/GitHistory'
import type { LocateStatusState } from '@/components/git/GitLocateBanner'
import { GitMergePanel } from '@/components/git/GitMergePanel'
import { CommitAttributionFilterBar } from '@/components/git/log-page/CommitAttributionFilterBar'
import { useT } from '@/components/i18n/LocaleProvider'
import { EmptyState } from '@/components/sk'
import { useTeamDirectory } from '@/components/team/useTeamDirectory'
import {
  collectAvailableAgentNames,
  collectAvailableAuthorNames,
  type CommitAttributionFilter,
  computeFilteredCommitHashSet,
  INITIAL_COMMIT_ATTRIBUTION_FILTER,
} from '@/lib/git/commit-filter'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import type { GitHistorySegment } from '@/lib/git/history-segments'
import type { MrLogFindRequest } from '@/lib/git/mr-links'
import type { GitHistoryBranch } from '@/lib/git/scope'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView } from '@/lib/git/types'

interface GitLogHistoryPaneProps {
  sectionLabel: string
  emptyTitle: string
  emptyMessage: string
  emptyHint: string
  scopeMiss: boolean
  error: string
  view: GitLogView
  scope: string
  filterBranches: GitHistoryBranch[]
  onClearBranchFilter: () => void
  commits: GitCommit[]
  segments: GitHistorySegment[]
  hasMore: boolean
  hasPrev: boolean
  startIndex: number
  highlight: string
  lineageHashes: string[] | null
  lineageSet: Set<string> | null
  selectedHash: string
  selected: GitCommit | null
  conflicts: Record<string, MergeConflictRecord>
  historyScrollRef: RefObject<HTMLDivElement | null>
  focusRequest: { hash: string } | null
  pendingFind?: MrLogFindRequest | null
  onConsumePendingFind?: (nonce: number) => void
  locateStatus: LocateStatusState | null
  activeHoverBranch?: string | null
  soloBranch: GitHistoryBranch | null
  soloBranches?: readonly GitHistoryBranch[]
  soloRemote: string | null
  hiddenRemotes: string[]
  onJumpToLocated: (hash: string) => void
  onCancelLocate: () => void
  onDismissLocate: () => void
  onJumpTop: () => void
  onHistoryInteraction: () => void
  onBranchHoverStart: (branchName: string) => void
  onBranchHoverEnd: () => void
  onOpenConflictView: (hash?: string, file?: string) => void
  onSoloBranch: (branch: string | null, isRemote?: boolean) => void
  onCheckoutBranch: (branch: string, isRemote?: boolean) => Promise<void> | void
  onMergeBranch?: (branch: string) => Promise<void> | void
  onRebaseBranch?: (branch: string) => Promise<void> | void
  onCreateBranch: (branch: string, startPoint?: string) => Promise<void> | void
  onDeleteBranch: (branch: string) => Promise<void> | void
  onRenameBranch: (oldName: string) => Promise<void> | void
  onPushBranch: (branch: string) => Promise<void> | void
  onPullBranch: (branch: string) => Promise<void> | void
  onPage: (scope: string, next: GitCommit[], more: boolean, nextHasPrev?: boolean, nextStartIndex?: number) => void
  onPagePrepend: (newCommits: GitCommit[], nextHasPrev: boolean, nextStartIndex: number) => void
  onAppendSegment: (segmentId: string, newCommits: GitCommit[], nextHasMore: boolean) => void
  onPrependSegment: (segmentId: string, newCommits: GitCommit[], newStartIndex: number) => void
  onMergeSegment: (commits: GitCommit[], more: boolean, startIndex: number) => void
  onRefresh: () => Promise<void> | void
  onSetLineageHashes: Dispatch<SetStateAction<string[] | null>>
  onLocateCommit: (hash: string) => void
  onSetSelectedHash: Dispatch<SetStateAction<string>>
  onSetSelectedFile: Dispatch<SetStateAction<string>>
  onSetSelectedStatus: Dispatch<SetStateAction<string>>
  onSetConflictViewActive: Dispatch<SetStateAction<boolean>>
}

/**
 * Center history workspace pane combining the segmented commit graph, locate pill, and merge lineage panel.
 */
export function GitLogHistoryPane({
  sectionLabel,
  emptyTitle,
  emptyMessage,
  emptyHint,
  scopeMiss,
  error,
  view,
  scope,
  filterBranches,
  onClearBranchFilter,
  commits,
  segments,
  hasMore,
  hasPrev,
  startIndex,
  highlight,
  lineageHashes,
  lineageSet,
  selectedHash,
  selected,
  conflicts,
  historyScrollRef,
  focusRequest,
  pendingFind,
  onConsumePendingFind,
  locateStatus,
  activeHoverBranch,
  soloBranch,
  soloBranches,
  soloRemote,
  hiddenRemotes,
  onJumpToLocated,
  onCancelLocate,
  onDismissLocate,
  onJumpTop,
  onHistoryInteraction,
  onBranchHoverStart,
  onBranchHoverEnd,
  onOpenConflictView,
  onSoloBranch,
  onCheckoutBranch,
  onMergeBranch,
  onRebaseBranch,
  onCreateBranch,
  onDeleteBranch,
  onRenameBranch,
  onPushBranch,
  onPullBranch,
  onPage,
  onPagePrepend,
  onAppendSegment,
  onPrependSegment,
  onMergeSegment,
  onRefresh,
  onSetLineageHashes,
  onLocateCommit,
  onSetSelectedHash,
  onSetSelectedFile,
  onSetSelectedStatus,
  onSetConflictViewActive,
}: GitLogHistoryPaneProps) {
  const t = useT()
  const { directory } = useTeamDirectory()
  const [attributionFilter, setAttributionFilter] = useState<CommitAttributionFilter>(INITIAL_COMMIT_ATTRIBUTION_FILTER)
  const allLoadedCommits = useMemo(() => (segments.length > 0 ? segments.flatMap((s) => s.commits) : commits), [commits, segments])
  const availableAgents = useMemo(() => collectAvailableAgentNames(allLoadedCommits), [allLoadedCommits])
  const availableAuthors = useMemo(() => collectAvailableAuthorNames(allLoadedCommits), [allLoadedCommits])
  const matchedHashes = useMemo(() => computeFilteredCommitHashSet(allLoadedCommits, attributionFilter, directory), [allLoadedCommits, attributionFilter, directory])
  const attributionFilterControl =
    !scopeMiss && allLoadedCommits.length > 0 ? (
      <CommitAttributionFilterBar
        filter={attributionFilter}
        onChange={setAttributionFilter}
        availableAgents={availableAgents}
        availableAuthors={availableAuthors}
        matchedCount={matchedHashes ? matchedHashes.size : allLoadedCommits.length}
        totalCount={allLoadedCommits.length}
      />
    ) : null
  const filtered = filterBranches.length > 0
  const resolvedSoloBranches = soloBranches ?? filterBranches
  const allFilterNames = filterBranches.map((branch) => branch.name).join(', ')
  const headerSummary =
    filterBranches.length === 1
      ? filterBranches[0]!.name
      : t('git.operations.soloMultiSummary', { count: filterBranches.length }) || `Showing only ${filterBranches.length} branches`
  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-l border-line" aria-label={sectionLabel}>
      {error ? <p className="m-0 px-3 py-2 text-xs text-fail">{error}</p> : null}
      {filtered ? (
        <div data-testid="solo-branch-toolbar-header" className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-1 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-ink" title={allFilterNames}>
            <LuEye aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
            <span className="truncate">{headerSummary}</span>
          </span>
          <button
            type="button"
            data-testid="solo-branch-clear-all"
            className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-1 text-accent transition-colors hover:bg-panel-2"
            onClick={onClearBranchFilter}
          >
            <LuX aria-hidden="true" className="size-3" />
            {t('git.operations.exitSolo')}
          </button>
        </div>
      ) : null}
      {scopeMiss ? (
        <EmptyState title={emptyTitle} message={emptyMessage} hint={emptyHint} density="panel" />
      ) : (
        <GitHistory
          repo={view.repo}
          remoteUrl={view.remoteUrl}
          remoteSources={view.remoteSources}
          scope={scope}
          commits={commits}
          segments={segments}
          hasMore={hasMore}
          hasPrev={hasPrev}
          startIndex={startIndex}
          worktree={filtered ? null : view.worktree}
          stashes={filtered ? undefined : view.stashes}
          highlight={highlight}
          lineageHashes={lineageSet}
          remoteNames={[...new Set(view.remotes.map((item) => item.remote))]}
          worktreeBranches={view.worktrees.filter((item) => item.branch && !item.current).map((item) => item.branch)}
          selectedHash={selectedHash}
          matchedHashes={matchedHashes}
          messageHeaderRight={attributionFilterControl}
          conflicts={conflicts}
          scrollRef={historyScrollRef}
          focusRequest={focusRequest}
          pendingFind={pendingFind}
          onConsumePendingFind={onConsumePendingFind}
          locateStatus={locateStatus}
          onJumpToLocated={onJumpToLocated}
          onCancelLocate={onCancelLocate}
          onDismissLocate={onDismissLocate}
          onJumpTop={onJumpTop}
          onLocateCommit={onLocateCommit}
          onHistoryInteraction={onHistoryInteraction}
          activeHoverBranch={activeHoverBranch}
          onBranchHoverStart={onBranchHoverStart}
          onBranchHoverEnd={onBranchHoverEnd}
          onSelect={(commit) => {
            onSetSelectedHash(commit.hash)
            onSetSelectedFile('')
            onSetSelectedStatus('')
            onSetLineageHashes(null)
            onSetConflictViewActive(false)
          }}
          onSelectWorktree={() => {
            onSetSelectedHash(GIT_WORKTREE_HASH)
            onSetSelectedFile('')
            onSetSelectedStatus('')
            onSetLineageHashes(null)
            onSetConflictViewActive(false)
          }}
          onOpenConflictView={onOpenConflictView}
          currentBranch={view.branch}
          soloBranch={soloBranch}
          soloBranches={resolvedSoloBranches}
          onSoloBranch={onSoloBranch}
          soloRemote={soloRemote}
          hiddenRemotes={hiddenRemotes}
          onCheckoutBranch={onCheckoutBranch}
          onMergeBranch={onMergeBranch}
          onRebaseBranch={onRebaseBranch}
          onCreateBranch={onCreateBranch}
          onDeleteBranch={onDeleteBranch}
          onRenameBranch={onRenameBranch}
          onPushBranch={onPushBranch}
          onPullBranch={onPullBranch}
          onPage={onPage}
          onPagePrepend={onPagePrepend}
          onAppendSegment={onAppendSegment}
          onPrependSegment={onPrependSegment}
          onMergeSegment={onMergeSegment}
          onRefresh={onRefresh}
        />
      )}
      {selected && selected.hash !== GIT_WORKTREE_HASH ? (
        <GitMergePanel
          repo={view.repo}
          remoteUrl={view.remoteUrl}
          commit={selected}
          commits={commits}
          conflict={conflicts[selected.hash]}
          highlighted={Boolean(lineageHashes && lineageHashes.length > 0)}
          onHighlight={(active, hashes) => {
            if (!active || !hashes) {
              onSetLineageHashes(null)
            } else {
              onSetLineageHashes(hashes)
            }
          }}
          onLocate={onLocateCommit}
          onOpenConflictView={() => onOpenConflictView(selected.hash)}
        />
      ) : null}
    </section>
  )
}
