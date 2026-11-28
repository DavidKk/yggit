'use client'

import { useCallback } from 'react'

import { useGitFileViewerWebMcp } from '@/components/git/diff/useGitFileViewerWebMcp'
import type { LocateStatusState } from '@/components/git/GitLocateBanner'
import { useGitHistoryWebMcp } from '@/components/git/history/useGitHistoryWebMcp'
import type { useGitFileViewState } from '@/components/git/hooks/useGitFileViewState'
import type { useSegmentedHistory } from '@/components/git/hooks/useSegmentedHistory'
import type { SidebarToolSource } from '@/components/git/sidebar/webmcp-tools'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { getGitDriver } from '@/lib/git/driver'
import type { GitHistoryBranch } from '@/lib/git/scope'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView, type GitSelection } from '@/lib/git/types'

interface BridgeOptions {
  webMcpScope: string | null
  webMcpSource: SidebarToolSource | null
  webMcpWritable: boolean
  view: GitLogView | null
  scope: string
  selected: GitCommit | null
  history: ReturnType<typeof useSegmentedHistory>
  fileView: ReturnType<typeof useGitFileViewState>
  lineageHashes: string[] | null
  conflicts: Record<string, MergeConflictRecord>
  filterBranches: GitHistoryBranch[]
  soloRemote: string | null
  locateStatus: LocateStatusState | null
  isCurrentHistory: () => boolean
  select: (selection: GitSelection) => void
  handleLocateCommit: (hash: string) => void
  jumpToTop: () => void
  onPage: (scope: string, next: GitCommit[], more: boolean, nextHasPrev?: boolean, nextStartIndex?: number) => void
  handleOpenConflictView: (hash?: string, file?: string) => void
  setBranchFilter: (branches: GitHistoryBranch[]) => Promise<unknown>
  setLineageHashes: (hashes: string[] | null) => void
  refresh: (isActive: () => boolean) => Promise<void>
}

export function useGitLogWebMcpBridge({
  webMcpScope,
  webMcpSource,
  webMcpWritable,
  view,
  scope,
  selected,
  history,
  fileView,
  lineageHashes,
  conflicts,
  filterBranches,
  soloRemote,
  locateStatus,
  isCurrentHistory,
  select,
  handleLocateCommit,
  jumpToTop,
  onPage,
  handleOpenConflictView,
  setBranchFilter,
  setLineageHashes,
  refresh,
}: BridgeOptions) {
  const { commits, segments, hasMore, hasPrev, appendSegment } = history
  const {
    selectedHash,
    selectedFile,
    selectedStatus,
    commitFiles,
    currentFileIndex,
    fileDetailTab,
    fileViewMode,
    conflictViewActive,
    conflictViewMode,
    filePanel,
    selectCommitFile,
    stepFile,
    closeFileDiff,
    setSelectedHash,
    setSelectedFile,
    setSelectedStatus,
    setConflictViewActive,
    setConflictViewMode,
    setFileDetailTab,
    setFileViewMode,
    setFilePanel,
  } = fileView

  const activeLineageHashes = lineageHashes ?? []
  const highlighted = activeLineageHashes.length > 0

  const loadMoreHistory = useCallback(async () => {
    const repo = view?.repo
    if (!hasMore || !repo || !scope || !isCurrentHistory()) return
    const lastSeg = segments[segments.length - 1]
    const skip = lastSeg ? lastSeg.startIndex + lastSeg.commits.length : commits.length
    const body = await getGitDriver().readLog({ repo, ref: scope, skip, take: 100 })
    if (!body?.commits) return
    if (lastSeg && lastSeg.startIndex > 0) {
      appendSegment(lastSeg.id, body.commits, body.hasMore === true)
    } else {
      onPage(scope, body.commits, body.hasMore === true)
    }
  }, [appendSegment, commits.length, hasMore, isCurrentHistory, onPage, scope, segments, view])

  const placeholderView: GitLogView = view ?? {
    repo: '',
    displayPath: '',
    branch: '',
    head: '',
    branches: [],
    remotes: [],
    stashes: [],
    tags: [],
    worktrees: [],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }

  useGitHistoryWebMcp({
    scope: webMcpScope,
    source: webMcpSource,
    writable: webMcpWritable,
    view: placeholderView,
    commits,
    segments,
    hasMore,
    hasPrev,
    selectedHash,
    selectedFile,
    conflictViewActive,
    highlighted,
    lineageHashes: activeLineageHashes,
    conflicts,
    filterBranches,
    soloRemote,
    locateStatus,
    selectCommit: (commit) => {
      setFilePanel(null)
      setConflictViewActive(false)
      setSelectedFile('')
      setSelectedStatus('')
      setSelectedHash(commit.hash)
      setLineageHashes(null)
    },
    selectWorktree: () => {
      setFilePanel(null)
      setConflictViewActive(false)
      setSelectedFile('')
      setSelectedStatus('')
      setSelectedHash(GIT_WORKTREE_HASH)
      setLineageHashes(null)
    },
    locateCommit: handleLocateCommit,
    jumpToTop,
    highlightLineage: (active, hashes) => {
      setLineageHashes(active && hashes && hashes.length > 0 ? hashes : null)
    },
    openConflictView: handleOpenConflictView,
    clearBranchFilter: () => setBranchFilter([]),
    compareBranchWithWorkdir: (branchName, isRemote) => {
      setFilePanel(null)
      select({ kind: isRemote ? 'remote' : 'local', name: branchName })
    },
    loadMoreHistory,
    refresh,
  })

  useGitFileViewerWebMcp({
    scope: webMcpScope,
    source: webMcpSource,
    view: placeholderView,
    selected: selected ?? null,
    selectedHash,
    selectedFile,
    selectedStatus,
    commitFiles,
    currentFileIndex,
    fileDetailTab,
    fileViewMode,
    conflictViewActive,
    conflictViewMode,
    filePanel,
    conflict: selectedHash ? conflicts[selectedHash] : undefined,
    selectCommitFile,
    stepFile,
    closeFileViewer: closeFileDiff,
    openConflictView: handleOpenConflictView,
    setConflictViewActive,
    setConflictViewMode,
    setFileDetailTab,
    setFileViewMode,
    setFilePanel,
  })
}
