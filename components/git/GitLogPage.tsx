'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useMemo, useRef, useState } from 'react'

import { useAgentQuoteGlobalShortcut } from '@/components/git/agent/agentQuoteShortcut'
import { resolveFolderGuidePreviewProps, setGitUiDebugPreviewFolderGuide, useGitUiDebugPreviewFolderGuide } from '@/components/git/git-ui-debug'
import { GitLogDevDebug } from '@/components/git/GitDebug'
import { useGitFindShortcut } from '@/components/git/gitFind'
import { GitSidebar } from '@/components/git/GitSidebar'
import { useBranchComparison } from '@/components/git/hooks/useBranchComparison'
import { useGitAgentSpotlightSync } from '@/components/git/hooks/useGitAgentSpotlightSync'
import { useGitBranchActions } from '@/components/git/hooks/useGitBranchActions'
import { useGitCommitSelection } from '@/components/git/hooks/useGitCommitSelection'
import { useGitFileViewState } from '@/components/git/hooks/useGitFileViewState'
import { useGitHistoryFilter } from '@/components/git/hooks/useGitHistoryFilter'
import { useGitHubCommitAvatars } from '@/components/git/hooks/useGitHubCommitAvatars'
import { useGitLogAutoSync } from '@/components/git/hooks/useGitLogAutoSync'
import { useGitLogNavigation } from '@/components/git/hooks/useGitLogNavigation'
import { useGitLogPanelLayout } from '@/components/git/hooks/useGitLogPanelLayout'
import { useGitLogRepoLoader } from '@/components/git/hooks/useGitLogRepoLoader'
import { useGitLogWebMcpBridge } from '@/components/git/hooks/useGitLogWebMcpBridge'
import { useGitLogWindowEvents } from '@/components/git/hooks/useGitLogWindowEvents'
import { useGitProjectActions } from '@/components/git/hooks/useGitProjectActions'
import { useGitProjectCatalogState } from '@/components/git/hooks/useGitProjectCatalogState'
import { useOptimisticGitActions } from '@/components/git/hooks/useOptimisticGitActions'
import { useSegmentedHistory } from '@/components/git/hooks/useSegmentedHistory'
import { useSelectedMrContext } from '@/components/git/hooks/useSelectedMrContext'
import { computeNextSoloBranches, normalizeSoloBranchTargets, useSoloBranchQuerySync } from '@/components/git/hooks/useSoloBranchQuerySync'
import { GIT_WORLD_TREE_BG_STYLE, GitLogActiveFileViewer, GitLogNoRepoState, GitLogRightCommitPane, GitLogWorkspaceOverlays } from '@/components/git/log-page/GitLogFilePanel'
import { GitLogHeader } from '@/components/git/log-page/GitLogHeader'
import { GitLogHistoryPane } from '@/components/git/log-page/GitLogHistoryPane'
import {
  type GitLogPageProps,
  highlightOf,
  isError,
  isGitSelection,
  prepareAppliedGitLogView,
  resolveBaseSelectedCommit,
  selectionFor,
  SIDEBAR_MIN,
} from '@/components/git/log-page/gitLogUtils'
import { PanelSplitter } from '@/components/git/PanelSplitter'
import { useGitSidebarWebMcp } from '@/components/git/sidebar/useGitSidebarWebMcp'
import { useMergeConflicts } from '@/components/git/useMergeConflicts'
import { useT } from '@/components/i18n/LocaleProvider'
import { useInWorkspaceHeader } from '@/components/layout/WorkspaceHeaderContext'
import { useNotification } from '@/components/notification/useNotification'
import { getDriverMode } from '@/lib/git/driver'
import { dispatchWorktreeSwitch } from '@/lib/git/edge-worktree-switch'
import { type GitHistoryBranch, gitSelectionHash } from '@/lib/git/scope'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView, type GitRemoteCheck, type GitSelection } from '@/lib/git/types'
import { isPositiveNumber, repoPrefKey, useGitUiPref } from '@/lib/git/ui-prefs'

export function GitLogPage({
  initial,
  initialPendingLoad,
  initialSharedTarget,
  initialCommitHash,
  initialFilePath,
  initialFileView,
  initialMarkedLines,
  initialSoloBranch,
  initialPersistence: _initialPersistence,
}: GitLogPageProps) {
  const t = useT()
  const router = useRouter()
  const notification = useNotification()
  const failed = isError(initial)
  const [view, setView] = useState<GitLogView | null>(failed ? null : initial)
  const [error, setError] = useState(failed ? initial.error : '')
  const selectionRepo = failed ? '' : view?.repo || ('repo' in initial ? initial.repo : '')
  const selectionFallback: GitSelection = view ? selectionFor(view) : failed ? { kind: 'all' } : selectionFor(initial)
  const [selection, setSelection] = useGitUiPref(selectionRepo ? repoPrefKey(selectionRepo, 'selection') : 'git.selection.none', selectionFallback, isGitSelection)
  const [busy, setBusy] = useState(() => Boolean(initialPendingLoad && !failed && !initial.repo))
  const [progressStage, setProgressStage] = useState('')
  const [picking, setPicking] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [projectSearchRequest, setProjectSearchRequest] = useState(0)
  const folderGuidePreview = useGitUiDebugPreviewFolderGuide()
  const { projects, folders, projectsRef, foldersRef, applyCatalog, refreshProjects } = useGitProjectCatalogState()
  const baseHistory = useSegmentedHistory(failed ? null : initial)
  const historyFilter = useGitHistoryFilter(view)
  const { isCurrent: isCurrentHistory } = historyFilter
  const activeHistory = historyFilter.filter ? historyFilter.history : baseHistory
  const {
    segments,
    commits,
    hasMore,
    hasPrev,
    startIndex,
    mergeSegment,
    appendSegment,
    prependSegment,
    resetHistory: activeResetHistory,
    setHasPrev: activeSetHasPrev,
  } = activeHistory
  const { setCommits, setHasMore, setHasPrev, setStartIndex, resetHistory } = baseHistory
  const commitsRef = useRef<GitCommit[]>(baseHistory.commits)
  commitsRef.current = baseHistory.commits
  const startIndexRef = useRef<number>(baseHistory.startIndex)
  startIndexRef.current = baseHistory.startIndex
  const fileView = useGitFileViewState({ initialCommitHash, initialFilePath, initialFileView, initialMarkedLines })
  const {
    focusRequest,
    setFocusRequest,
    selectedHash,
    setSelectedHash,
    selectedFile,
    setSelectedFile,
    selectedStatus,
    setSelectedStatus,
    selectedWorktreeScope,
    setSelectedWorktreeScope,
    conflictViewActive,
    setConflictViewActive,
    filePanel,
    setFilePanel,
    closeFileDiff,
    openConflictView,
    openMrView,
    shareView,
  } = fileView
  const [lineageHashes, setLineageHashes] = useState<string[] | null>(null)
  const lineageSet = useMemo(() => (lineageHashes && lineageHashes.length > 0 ? new Set(lineageHashes) : null), [lineageHashes])
  const [sidebarWidth, setSidebarWidth] = useGitUiPref('layout.sidebarWidth', 256, isPositiveNumber)
  const [treeWidth, setTreeWidth] = useGitUiPref('layout.treeWidth', 320, isPositiveNumber)
  const [remoteCheck] = useState<GitRemoteCheck | null>(null)
  const [soloRemote, setSoloRemote] = useState<string | null>(null)
  const [hiddenRemotes, setHiddenRemotes] = useState<string[]>([])
  const [renameModal, setRenameModal] = useState<{ open: boolean; oldName: string }>({ open: false, oldName: '' })
  const [createBranchModal, setCreateBranchModal] = useState<{ open: boolean; startPoint?: string; currentBranch?: string }>({ open: false })
  const worldRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const anchorRef = useRef<HTMLButtonElement>(null)
  const projectFindRef = useRef<HTMLDivElement>(null)
  const historyScrollRef = useRef<HTMLDivElement | null>(null)
  useGitFindShortcut(worldRef)
  const inWorkspace = useInWorkspaceHeader()

  const isSelectedMerge = useMemo(() => (commits.find((c) => c.hash === selectedHash)?.parents?.length ?? 0) >= 2, [commits, selectedHash])
  const { conflicts } = useMergeConflicts({
    repo: view?.repo,
    commits,
    selectedHash,
    loading: busy,
    enabled: (!selectedFile && !filePanel) || conflictViewActive || isSelectedMerge,
    scrollRef: historyScrollRef,
  })

  const handleOpenConflictView = useCallback(
    (hash?: string, file?: string) => openConflictView(hash, file, conflicts[hash || selectedHash]),
    [conflicts, openConflictView, selectedHash]
  )

  const locateCommitRef = useRef<(hash: string) => void>(() => undefined)

  useGitAgentSpotlightSync({
    view,
    selectedHash,
    selectedFile,
    setSelectedHash,
    setSelectedFile,
    setFocusRequest,
    setConflictViewActive,
    onLocateCommit: (hash) => locateCommitRef.current(hash),
  })

  // 3-second hover timer for branch spotlight
  const scope = historyFilter.filter?.scope ?? (view ? '*' : '')
  const soloBranches = historyFilter.filter?.branches ?? []
  const soloBranch = soloBranches.length === 1 ? soloBranches[0] : null
  const { handleBranchHoverStart, handleBranchHoverEnd, select, locateStatus, cancelLocate, dismissLocate, jumpToLocated, jumpToTop, markHistoryInteraction } = useGitLogNavigation(
    {
      view,
      scope,
      isCurrentHistory: historyFilter.isCurrent,
      commits,
      segments,
      startIndex,
      historyScrollRef,
      setSelection,
      onMergeSegment: mergeSegment,
      setSelectedHash,
      setSelectedFile,
      setSelectedStatus,
      setLineageHashes,
      setConflictViewActive,
      setFocusRequest,
    }
  )
  function setBranchFilter(branches: GitHistoryBranch[], options?: { preserveSelection?: boolean }) {
    return historyFilter.setBranchFilter(branches, () => {
      cancelLocate()
      if (options?.preserveSelection) return
      const first = branches[0]
      if (first) setSelection(first)
      setSelectedHash(first && view ? gitSelectionHash(view, first) : '')
      setFocusRequest(null)
      setSelectedFile('')
      setSelectedStatus('')
      setLineageHashes(null)
      setConflictViewActive(false)
      setFilePanel(null)
    })
  }
  const { activeBranchQuery, activeBranchQueryRef, clearPendingBranch } = useSoloBranchQuerySync({
    initialSoloBranch,
    view,
    activeBranches: historyFilter.filter?.branches ?? [],
    historyApplied: Boolean(historyFilter.filter),
    setBranchFilter,
  })
  async function setSoloBranches(nextBranches: GitHistoryBranch[]) {
    const deduped = normalizeSoloBranchTargets(nextBranches)
    if (deduped.length === 0) clearPendingBranch()
    const result = await setBranchFilter(deduped)
    if (!result.ok && result.error?.code !== 'context_stale') notification.error(t('git.page.noCommitsInRef'))
  }
  async function setSoloBranch(name: string | null, isRemote?: boolean) {
    await setSoloBranches(computeNextSoloBranches(historyFilter.filter?.branches ?? [], name, isRemote, view))
  }
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const scopeRef = useRef('')
  const onPage = useCallback(
    (pageScope: string, next: GitCommit[], more: boolean, nextHasPrev?: boolean, nextStartIndex?: number) => {
      if (pageScope !== scope || !isCurrentHistory()) return
      if (nextStartIndex !== undefined) {
        mergeSegment(next, more, nextStartIndex)
        return
      }
      activeResetHistory(next, more, 0)
      if (nextHasPrev !== undefined) activeSetHasPrev(nextHasPrev)
    },
    [mergeSegment, activeResetHistory, activeSetHasPrev, scope, isCurrentHistory]
  )

  const handlePagePrepend = useCallback(
    (newCommits: GitCommit[], _nextHasPrev: boolean, nextStartIndex: number) => {
      if (isCurrentHistory() && segments[0]) {
        prependSegment(segments[0].id, newCommits, nextStartIndex)
      }
    },
    [prependSegment, segments, isCurrentHistory]
  )

  const viewRef = useRef(view)
  viewRef.current = view

  const selectedHashRef = useRef(selectedHash)
  selectedHashRef.current = selectedHash
  const selectedFileRef = useRef(selectedFile)
  selectedFileRef.current = selectedFile
  const markedLinesRef = useRef(fileView.markedLines)
  markedLinesRef.current = fileView.markedLines
  const selectedWorktreeScopeRef = useRef(selectedWorktreeScope)
  selectedWorktreeScopeRef.current = selectedWorktreeScope
  const shareViewRef = useRef(shareView)
  shareViewRef.current = shareView
  const filePanelRef = useRef(filePanel)
  filePanelRef.current = filePanel

  const isMainOverview = !selectedFile && !filePanel && !conflictViewActive
  const { forceRefresh, refreshAfterMutation } = useGitLogAutoSync({
    busy,
    view,
    viewRef,
    scopeRef,
    startIndexRef,
    commitsRef,
    selectedHashRef,
    selectedFileRef,
    isMainOverview,
    setView,
    setCommits,
    setHasMore,
    setHasPrev,
    setStartIndex,
    setSelectedFile,
    setSelectedStatus,
    setConflictViewActive,
    setSelectedHash,
    setSelection,
  })
  const { sidebarControls, onLoadStart, onViewLoaded, webMcpScope, webMcpSource, webMcpWritable } = useGitSidebarWebMcp({
    view,
    selection,
    historyBranches: historyFilter.filter?.branches ?? [],
    setBranchFilter,
    select: (next) => {
      setFilePanel(null)
      select(next)
    },
    openRepo: (repo): void => {
      void load(repo)
    },
    switchWorktree: (worktreePath): void => {
      void load(worktreePath, { worktreeSwitch: true })
    },
    cancelLocate,
    refreshAfterStash: refreshAfterMutation,
  })

  function applyView(next: GitLogView, options?: { locate?: string }) {
    onViewLoaded()
    const { isRepoSwitch, shouldResetFileState, nextSelection, locatedHash } = prepareAppliedGitLogView({
      next,
      prevRepo: viewRef.current?.repo,
      rawLocate: options?.locate,
      projects,
      selectedHash: selectedHashRef.current,
      selectedFile: selectedFileRef.current,
      markedLines: markedLinesRef.current,
      shareView: shareViewRef.current,
      worktreeScope: selectedWorktreeScopeRef.current,
      branch: activeBranchQueryRef.current,
    })
    viewRef.current = next
    setView(next)
    if (!historyFilter.applied.current) setSelection(nextSelection)
    resetHistory(next.commits, next.hasMore, next.startIndex ?? 0)
    if (isRepoSwitch) {
      clearPendingBranch()
      historyFilter.clear()
      setSelectedWorktreeScope(undefined)
    }
    if (shouldResetFileState) {
      setConflictViewActive(false)
      setSelectedFile('')
      setSelectedStatus('')
      setFilePanel(null)
    }
    if (isRepoSwitch || locatedHash) {
      setSelectedHash(locatedHash || '')
      setFocusRequest(locatedHash ? { hash: locatedHash } : null)
    }
    setSoloRemote(null)
    if (options?.locate && !locatedHash) queueMicrotask(() => locateCommitRef.current(options.locate!))
  }

  const branchComparison = useBranchComparison({
    view,
    commits,
    selectedFile,
    setSelectedHash,
    setSelectedFile,
    setSelectedStatus,
    setFilePanel,
    setConflictViewActive,
    setLineageHashes,
    selectBranch: select,
  })
  const activeIsComparison = Boolean(branchComparison.session && branchComparison.comparisonCommit)
  const selected = branchComparison.comparisonCommit ?? resolveBaseSelectedCommit(view, commits, selectedHash, selection)
  const selectedIsWorktree = !activeIsComparison && selectedHash === GIT_WORKTREE_HASH

  const { handleLocateCommit: rawLocateCommit, handleCommitFilesLoaded } = useGitCommitSelection({
    view,
    viewRef,
    selectedHashRef,
    scope,
    isCurrentHistory: historyFilter.isCurrent,
    commits,
    selectedIsWorktree,
    selectedFile,
    setFilePanel,
    setSelectedFile,
    setSelectedStatus,
    setConflictViewActive,
    setLineageHashes,
    setSelectedHash,
    setFocusRequest,
    setCommits,
    setHasMore,
    setHasPrev,
    setStartIndex,
    onMergeSegment: mergeSegment,
    setCommitFiles: fileView.setCommitFiles,
    setSelection,
    setView,
  })
  const handleLocateCommit = useCallback(
    (hash: string) => {
      branchComparison.closeComparison()
      return rawLocateCommit(hash)
    },
    [branchComparison, rawLocateCommit]
  )
  locateCommitRef.current = handleLocateCommit

  const { frameStyle, resizeSidebar, resizeTree, commitSidebar, commitTree, fitSidebar, fitTree } = useGitLogPanelLayout({
    frameRef,
    sidebarWidth,
    setSidebarWidth,
    treeWidth,
    setTreeWidth,
    selected: Boolean(selected),
    selectedFile,
    selectedFileRef,
    filePanelRef,
    busy,
    menuOpen,
    setFilePanel,
    setSelectedFile,
    setSelectedStatus,
    setSelectedHash,
    onDismissSelection: branchComparison.closeComparison,
  })

  useAgentQuoteGlobalShortcut({
    repo: view?.repo,
    currentBranch: view?.branch,
    selectedHash,
    selectedFile,
    selectedStatus,
    commits,
  })

  scopeRef.current = scope

  const { load, loadRef, reauthorizeFailedRepo } = useGitLogRepoLoader({
    view,
    projects,
    initialCommitHash,
    selectedHash,
    selectedFile,
    markedLines: fileView.markedLines,
    shareView,
    worktreeScope: selectedWorktreeScope,
    branchQuery: activeBranchQuery,
    applyView,
    onLoadStart: (repo) => {
      if (onLoadStart(repo)) {
        clearPendingBranch()
        historyFilter.clear()
      }
    },
    setView,
    setCommits,
    setHasMore,
    setSelection,
    setSelectedHash,
    setSelectedFile,
    setSelectedStatus,
    setLineageHashes,
    setConflictViewActive,
    setError,
    onError: (msg) => notification.error(msg),
    setBusy,
    setProgressStage,
    t,
  })

  const { runWithGraphRollback, handleCommitSuccess } = useOptimisticGitActions({
    viewRef,
    commitsRef,
    setView,
    setCommits,
    onError: (msg) => notification.error(msg),
    edgeErrorHandler: { notify: notification, t, onReload: (repo) => loadRef.current(repo) },
  })

  const branchActions = useGitBranchActions({
    view,
    loadRef,
    onRefresh: forceRefresh,
    notification,
    setBusy,
    setProgressStage,
    setRenameModal,
    setCreateBranchModal,
    runWithGraphRollback,
    onConflictDetected: () => {
      branchComparison.closeComparison()
      setSelectedHash(GIT_WORKTREE_HASH)
      setSelectedFile('')
      setSelectedStatus('')
      setConflictViewActive(false)
      setLineageHashes(null)
      setFilePanel(null)
    },
  })

  useGitLogWindowEvents({
    view,
    viewRef,
    loadRef,
    projectFindRef,
    busy,
    menuOpen,
    setMenuOpen,
    setProjectSearchRequest,
    refreshProjects,
    handleCreateBranch: branchActions.handleCreateBranch,
  })

  const projectActions = useGitProjectActions({
    view,
    scope,
    t,
    notification,
    applyCatalog,
    projectsRef,
    foldersRef,
    refreshProjects,
    closeMenu,
    load,
    setPicking,
    setBusy,
    setProgressStage,
    setError,
    setView,
    setCommits,
    setHasMore,
    setSelection,
    setSelectedHash,
    setSelectedFile,
  })

  const highlight = view ? highlightOf(view, selection) : ''
  const scopeMiss = Boolean(view && commits.length === 0)
  const { commits: displayCommits, segments: displaySegments } = useGitHubCommitAvatars(view, commits, segments)
  const mr = useSelectedMrContext({
    view,
    commits,
    selected,
    selectedConflict: selected ? conflicts[selected.hash] : undefined,
    onLocateCommit: handleLocateCommit,
    onSelectHash: setSelectedHash,
    onSelectFile: setSelectedFile,
    onOpenConflictView: openConflictView,
    onOpenMrView: openMrView,
    onReturnToLog: closeFileDiff,
    onSelectSelection: select,
    onSetLineageHashes: setLineageHashes,
  })

  useGitLogWebMcpBridge({
    webMcpScope,
    webMcpSource,
    webMcpWritable,
    view,
    scope,
    selected,
    history: activeHistory,
    fileView,
    lineageHashes,
    conflicts,
    filterBranches: historyFilter.filter?.branches ?? [],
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
    refresh: refreshAfterMutation,
  })

  const closeRightFileTree = () => {
    branchComparison.closeComparison()
    closeFileDiff()
    setSelectedHash('')
    setLineageHashes(null)
    setFilePanel(null)
  }

  return (
    <div ref={worldRef} data-git-world-tree aria-busy={busy || undefined} className="flex h-full min-h-0 flex-1 flex-col bg-paper text-ink" style={GIT_WORLD_TREE_BG_STYLE}>
      {process.env.NODE_ENV === 'development' ? <GitLogDevDebug /> : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-panel/80">
        <GitLogHeader
          inWorkspace={inWorkspace}
          view={view}
          viewRef={viewRef}
          busy={busy}
          picking={picking}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          closeMenu={closeMenu}
          anchorRef={anchorRef}
          projectFindRef={projectFindRef}
          projects={projects}
          folders={folders}
          projectSearchRequest={projectSearchRequest}
          load={load}
          routerPush={(href) => router.push(href)}
          {...projectActions}
          refreshProjects={refreshProjects}
          silentRefresh={forceRefresh}
          onCreateBranch={branchActions.executeCreateBranch}
          t={t}
        />

        {!view && busy && !error && folderGuidePreview === 'off' ? (
          <div className="flex min-h-0 flex-1" aria-hidden="true" />
        ) : !view || folderGuidePreview !== 'off' ? (
          <GitLogNoRepoState
            {...resolveFolderGuidePreviewProps(folderGuidePreview, error)}
            initialSharedTarget={initialSharedTarget}
            hasProjects={projects.length > 0}
            onChooseFolder={() => {
              if (folderGuidePreview !== 'off') return setGitUiDebugPreviewFolderGuide('off')
              void reauthorizeFailedRepo().then((handled) => (!handled ? void projectActions.chooseFolder() : undefined))
            }}
            onOpenMenu={() => setMenuOpen(true)}
            t={t}
          />
        ) : (
          <div ref={frameRef} className="relative flex min-h-0 flex-1 overflow-hidden" style={frameStyle}>
            {filePanel ||
            (selected &&
              (selectedFile || (fileView.mrViewActive && mr.mrDetail) || (conflictViewActive && (conflicts[selected.hash] || mr.mrDetail?.previewConflictFiles?.length)))) ? (
              selected ? (
                <GitLogActiveFileViewer
                  repo={view.repo}
                  remoteUrl={view.remoteUrl}
                  branchQuery={activeBranchQuery}
                  selected={selected}
                  commits={displayCommits}
                  conflicts={conflicts}
                  fileView={fileView}
                  stepFile={fileView.stepFile}
                  closeFileDiff={closeFileDiff}
                  toggleConflictView={fileView.toggleConflictView}
                  onOpenConflictView={handleOpenConflictView}
                  onLocateCommit={handleLocateCommit}
                  bothTouchedFiles={mr.bothTouchedFiles}
                  mrDetail={activeIsComparison ? null : mr.mrDetail}
                  mrReviewState={activeIsComparison ? null : mr.mrReviewState}
                  mrLogNav={activeIsComparison ? null : mr.mrLogNav}
                  diffRequest={branchComparison.diffRequest}
                  t={t}
                />
              ) : null
            ) : (
              <>
                <GitSidebar
                  key={view.worktrees[0]?.path || view.repo}
                  controlsRef={sidebarControls}
                  view={view}
                  selection={selection}
                  width={sidebarWidth}
                  remoteUpdates={remoteCheck?.updates || []}
                  soloBranch={soloBranch}
                  soloBranches={soloBranches}
                  onSoloBranch={setSoloBranch}
                  onSetSoloBranches={setSoloBranches}
                  onViewBranchChanges={(name, isRemote) => {
                    branchComparison.openForSingleBranch(name, isRemote)
                  }}
                  onCompareBranches={(first, second) => {
                    branchComparison.openForBranchPair(first, second)
                  }}
                  soloRemote={soloRemote}
                  onSoloRemote={setSoloRemote}
                  hiddenRemotes={hiddenRemotes}
                  onToggleHideRemote={(remote) => setHiddenRemotes((prev) => (prev.includes(remote) ? prev.filter((r) => r !== remote) : [...prev, remote]))}
                  onSelect={(next) => {
                    branchComparison.closeComparison()
                    select(next)
                  }}
                  onOpenRepo={(repo) => void load(repo)}
                  onSwitchWorktree={(wt) =>
                    dispatchWorktreeSwitch({
                      driverMode: getDriverMode(),
                      mainRepoId: view.repo,
                      worktreePath: wt,
                      worktrees: view.worktrees,
                      loadLocal: (p) => void load(p, { worktreeSwitch: true }),
                      onSelectEdge: (next) => (branchComparison.closeComparison(), select(next)),
                      notifyInfo: (msg) => notification.info(msg),
                      t: (k, p) => t(k as Parameters<typeof t>[0], p),
                    })
                  }
                  onSelectWorktreeChanges={() => {
                    closeRightFileTree()
                    setSelectedHash(GIT_WORKTREE_HASH)
                  }}
                  onAddWorktree={branchActions.handleAddWorktree}
                  onCheckoutBranch={branchActions.handleCheckoutBranch}
                  onMergeBranch={branchActions.handleMergeBranch}
                  onRebaseBranch={branchActions.handleRebaseBranch}
                  onCreateBranch={branchActions.handleCreateBranch}
                  onDeleteBranch={branchActions.handleDeleteBranch}
                  onRenameBranch={branchActions.handleRenameBranch}
                  onPushBranch={branchActions.handlePushBranch}
                  onPullBranch={branchActions.handlePullBranch}
                  onBranchHoverStart={handleBranchHoverStart}
                  onBranchHoverEnd={handleBranchHoverEnd}
                  onRefresh={forceRefresh}
                  runWithGraphRollback={runWithGraphRollback}
                  onSelectMr={(item) => {
                    branchComparison.closeComparison()
                    void mr.handleSelectMr(item)
                  }}
                />
                <PanelSplitter
                  label={t('git.splitter.sidebar')}
                  value={sidebarWidth}
                  min={SIDEBAR_MIN}
                  max={640}
                  line={false}
                  onResize={resizeSidebar}
                  onResizeEnd={commitSidebar}
                  onAutoFit={fitSidebar}
                />
                <GitLogHistoryPane
                  key={historyFilter.revision}
                  sectionLabel={t('git.section.history')}
                  emptyTitle={view.branches.length === 0 ? t('git.page.noBranch') : t('git.page.noCommits')}
                  emptyMessage={view.branches.length === 0 ? t('git.page.noBranchMessage') : t('git.page.noCommitsInRef')}
                  emptyHint={view.branches.length === 0 ? t('git.page.noBranchHint') : t('git.page.noCommitsHint')}
                  scopeMiss={scopeMiss}
                  error={error}
                  view={view}
                  scope={scope}
                  filterBranches={historyFilter.filter?.branches ?? []}
                  onClearBranchFilter={() => void setBranchFilter([])}
                  commits={displayCommits}
                  segments={displaySegments}
                  hasMore={hasMore}
                  hasPrev={hasPrev}
                  startIndex={startIndex}
                  highlight={highlight}
                  lineageHashes={lineageHashes}
                  lineageSet={lineageSet}
                  selectedHash={selectedHash}
                  selected={selected}
                  conflicts={conflicts}
                  historyScrollRef={historyScrollRef}
                  focusRequest={focusRequest}
                  pendingFind={mr.pendingLogFind}
                  onConsumePendingFind={mr.consumePendingLogFind}
                  locateStatus={locateStatus}
                  soloBranch={soloBranch}
                  soloBranches={soloBranches}
                  soloRemote={soloRemote}
                  hiddenRemotes={hiddenRemotes}
                  onJumpToLocated={jumpToLocated}
                  onCancelLocate={cancelLocate}
                  onDismissLocate={dismissLocate}
                  onJumpTop={jumpToTop}
                  onHistoryInteraction={markHistoryInteraction}
                  onBranchHoverStart={handleBranchHoverStart}
                  onBranchHoverEnd={handleBranchHoverEnd}
                  onOpenConflictView={handleOpenConflictView}
                  onSoloBranch={setSoloBranch}
                  onCheckoutBranch={branchActions.handleCheckoutBranch}
                  onMergeBranch={branchActions.handleMergeBranch}
                  onRebaseBranch={branchActions.handleRebaseBranch}
                  onCreateBranch={branchActions.handleCreateBranch}
                  onDeleteBranch={branchActions.handleDeleteBranch}
                  onRenameBranch={branchActions.handleRenameBranch}
                  onPushBranch={branchActions.handlePushBranch}
                  onPullBranch={branchActions.handlePullBranch}
                  onPage={onPage}
                  onPagePrepend={handlePagePrepend}
                  onAppendSegment={(...args) => {
                    if (historyFilter.isCurrent()) appendSegment(...args)
                  }}
                  onPrependSegment={(...args) => {
                    if (historyFilter.isCurrent()) prependSegment(...args)
                  }}
                  onMergeSegment={(...args) => {
                    if (historyFilter.isCurrent()) mergeSegment(...args)
                  }}
                  onRefresh={forceRefresh}
                  onSetLineageHashes={setLineageHashes}
                  onLocateCommit={handleLocateCommit}
                  onSetSelectedHash={(next) => {
                    branchComparison.closeComparison()
                    setSelectedHash(next)
                  }}
                  onSetSelectedFile={setSelectedFile}
                  onSetSelectedStatus={setSelectedStatus}
                  onSetConflictViewActive={setConflictViewActive}
                />
              </>
            )}
            {selected ? (
              <GitLogRightCommitPane
                view={view}
                selected={selected}
                selectedIsWorktree={selectedIsWorktree}
                activeIsComparison={activeIsComparison}
                branchComparison={branchComparison}
                treeWidth={treeWidth}
                resizeTree={resizeTree}
                commitTree={commitTree}
                fitTree={fitTree}
                conflicts={conflicts}
                conflictViewActive={conflictViewActive}
                filePanel={filePanel}
                selectedFile={selectedFile}
                selectedWorktreeScope={selectedWorktreeScope}
                mr={mr}
                handleCommitFilesLoaded={handleCommitFilesLoaded}
                handleCommitSuccess={handleCommitSuccess}
                forceRefresh={forceRefresh}
                openMrView={openMrView}
                selectCommitFile={fileView.selectCommitFile}
                setSelectedFile={setSelectedFile}
                setFilePanel={setFilePanel}
                closeRightFileTree={closeRightFileTree}
                t={t}
              />
            ) : null}
          </div>
        )}

        <GitLogWorkspaceOverlays
          busy={busy}
          progressStage={progressStage}
          t={t}
          repo={view && !isError(view) ? view.repo : undefined}
          remoteUrl={view && !isError(view) ? mr.mrDetail?.remoteUrl || view.remoteUrl : undefined}
          currentBranch={view && !isError(view) ? view.branch : undefined}
          onRollbackCompleted={forceRefresh}
          existingBranches={view && !isError(view) ? view.branches.map((b) => b.name) : undefined}
          rename={{ modal: renameModal, setModal: setRenameModal, execute: branchActions.executeRenameBranch }}
          createBranch={{ modal: createBranchModal, setModal: setCreateBranchModal, execute: branchActions.executeCreateBranch }}
        />
      </div>
    </div>
  )
}
