'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useAgentQuoteGlobalShortcut } from '@/components/git/agent/agentQuoteShortcut'
import { GitCommitPanel } from '@/components/git/GitCommitPanel'
import { GitDebug } from '@/components/git/GitDebug'
import { GIT_FIND_EVENT, useGitFindShortcut } from '@/components/git/gitFind'
import { isEditableElement, isTerminalOrOverlayActive, matchBranchShortcut } from '@/components/git/gitShortcuts'
import { GitSidebar } from '@/components/git/GitSidebar'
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
import { useGitProjectActions } from '@/components/git/hooks/useGitProjectActions'
import { useOptimisticGitActions } from '@/components/git/hooks/useOptimisticGitActions'
import { useSegmentedHistory } from '@/components/git/hooks/useSegmentedHistory'
import { useSoloBranchQuerySync } from '@/components/git/hooks/useSoloBranchQuerySync'
import { GitLogActiveFileViewer, GitLogBlockingOverlay, GitLogBranchModals, GitLogNoRepoState } from '@/components/git/log-page/GitLogFilePanel'
import { GitLogHeader } from '@/components/git/log-page/GitLogHeader'
import { GitLogHistoryPane } from '@/components/git/log-page/GitLogHistoryPane'
import { type GitLogPageProps, highlightOf, isError, isGitSelection, selectionFor, SIDEBAR_MIN, syncApplyViewUrl, TREE_MIN } from '@/components/git/log-page/gitLogUtils'
import { PanelSplitter } from '@/components/git/PanelSplitter'
import { useGitSidebarWebMcp } from '@/components/git/sidebar/useGitSidebarWebMcp'
import { useMergeConflicts } from '@/components/git/useMergeConflicts'
import { useT } from '@/components/i18n/LocaleProvider'
import { useInWorkspaceHeader } from '@/components/layout/WorkspaceHeaderContext'
import { useNotification } from '@/components/notification/useNotification'
import { getDriverMode, getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import { buildPendingCommitPlaceholder } from '@/lib/git/history-segments'
import { type GitHistoryBranch, gitSelectionHash } from '@/lib/git/scope'
import {
  GIT_WORKTREE_COMMIT,
  GIT_WORKTREE_HASH,
  type GitCommit,
  type GitLogView,
  type GitProjectView,
  type GitRemoteCheck,
  type GitSelection,
  gitStashAsCommit,
} from '@/lib/git/types'
import { isPositiveNumber, readGitUiPref, repoPrefKey, useGitUiPref, writeGitUiPref } from '@/lib/git/ui-prefs'

export function GitLogPage({ initial, initialCommitHash, initialFilePath, initialFileView, initialSoloBranch, initialPersistence: _initialPersistence }: GitLogPageProps) {
  const t = useT()
  const router = useRouter()
  const notification = useNotification()
  const failed = isError(initial)
  const [view, setView] = useState<GitLogView | null>(failed ? null : initial)
  const [error, setError] = useState(failed ? initial.error : '')
  const selectionRepo = failed ? '' : view?.repo || ('repo' in initial ? initial.repo : '')
  const selectionFallback: GitSelection = view ? selectionFor(view) : failed ? { kind: 'all' } : selectionFor(initial)
  const [selection, setSelection] = useGitUiPref(selectionRepo ? repoPrefKey(selectionRepo, 'selection') : 'git.selection.none', selectionFallback, isGitSelection)
  const [busy, setBusy] = useState(false)
  const [progressStage, setProgressStage] = useState('')
  const [picking, setPicking] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [projectSearchRequest, setProjectSearchRequest] = useState(0)
  const [projects, setProjects] = useState<GitProjectView[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const projectsRef = useRef<GitProjectView[]>(projects)
  projectsRef.current = projects
  const foldersRef = useRef<string[]>(folders)
  foldersRef.current = folders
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
  const fileView = useGitFileViewState({ initialCommitHash, initialFilePath, initialFileView })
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
    setFileDetailTab,
    setCommitFiles,
    conflictViewActive,
    setConflictViewActive,
    filePanel,
    setFilePanel,
    selectCommitFile,
    stepFile,
    closeFileDiff,
    toggleConflictView,
    openConflictView,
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

  const { conflicts } = useMergeConflicts({
    repo: view?.repo,
    commits,
    selectedHash,
    loading: busy,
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
  const soloBranch = historyFilter.filter?.branches.length === 1 ? historyFilter.filter.branches[0] : null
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
  async function setSoloBranch(name: string | null, isRemote?: boolean) {
    if (!name) clearPendingBranch()
    const remote = isRemote ?? (!view?.branches.some((branch) => branch.name === name) && view?.remotes.some((branch) => branch.name === name))
    const kind = remote ? 'remote' : 'local'
    const result = await setBranchFilter(name ? [{ kind, name }] : [])
    if (!result.ok && result.error?.code !== 'context_stale') notification.error(t('git.page.noCommitsInRef'))
  }
  useEffect(() => {
    function onOpenProjectMenu() {
      setMenuOpen(true)
    }
    window.addEventListener('yggit:open_project_menu', onOpenProjectMenu)
    return () => window.removeEventListener('yggit:open_project_menu', onOpenProjectMenu)
  }, [])
  useEffect(() => {
    const host = projectFindRef.current
    if (!host) return
    function onFind() {
      setMenuOpen(true)
      setProjectSearchRequest((tick) => tick + 1)
    }
    host.addEventListener(GIT_FIND_EVENT, onFind)
    return () => host.removeEventListener(GIT_FIND_EVENT, onFind)
  }, [])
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

  const applyCatalog = useCallback((body: { projects?: GitProjectView[]; folders?: string[] }) => {
    if (Array.isArray(body.projects)) setProjects(body.projects)
    if (Array.isArray(body.folders)) setFolders(body.folders)
  }, [])

  const refreshProjects = useCallback(async () => {
    try {
      const driver = getGitDriver()
      const catalog = await driver.getProjects()
      applyCatalog(catalog)
    } catch {
      if (getDriverMode() === 'local') {
        const response = await fetch('/api/git/projects')
        const body = (await response.json()) as { ok?: boolean; projects?: GitProjectView[]; folders?: string[] }
        if (response.ok && body.ok !== false) applyCatalog(body)
      }
    }
  }, [applyCatalog])

  const viewRef = useRef(view)
  viewRef.current = view

  const selectedHashRef = useRef(selectedHash)
  selectedHashRef.current = selectedHash
  const selectedFileRef = useRef(selectedFile)
  selectedFileRef.current = selectedFile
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

  function applyView(next: GitLogView) {
    onViewLoaded()
    const prevRepo = viewRef.current?.repo
    const isRepoSwitch = Boolean(prevRepo && prevRepo !== next.repo && !prevRepo.includes(next.repo) && !next.repo.includes(prevRepo))
    const nextSelection = readGitUiPref(repoPrefKey(next.repo, 'selection'), isGitSelection) || selectionFor(next)
    setView(next)
    if (!historyFilter.applied.current) setSelection(nextSelection)
    resetHistory(next.commits, next.hasMore, next.startIndex ?? 0)
    if (isRepoSwitch) {
      clearPendingBranch()
      historyFilter.clear()
      setConflictViewActive(false)
      setSelectedHash('')
      setSelectedFile('')
      setSelectedStatus('')
      setSelectedWorktreeScope(undefined)
      setFocusRequest(null)
    }
    setSoloRemote(null)
    writeGitUiPref(repoPrefKey(next.repo, 'sectionQueries'), {})
    syncApplyViewUrl({
      next,
      projects,
      isRepoSwitch,
      selectedHash: selectedHashRef.current,
      selectedFile: selectedFileRef.current,
      shareView: shareViewRef.current,
      worktreeScope: selectedWorktreeScopeRef.current,
      branch: activeBranchQueryRef.current,
    })
  }

  const selectedStash = view?.stashes.find((item) => item.hash === selectedHash)
  const matchedCommit = commits.find((commit) => commit.hash === selectedHash || (selectedHash && selectedHash.length >= 6 && commit.hash.startsWith(selectedHash)))
  const selected =
    selectedHash === GIT_WORKTREE_HASH
      ? GIT_WORKTREE_COMMIT
      : selectedStash
        ? gitStashAsCommit(selectedStash)
        : matchedCommit || buildPendingCommitPlaceholder(view, selectedHash, selection)
  const selectedIsWorktree = selectedHash === GIT_WORKTREE_HASH

  const { handleLocateCommit, handleCommitFilesLoaded } = useGitCommitSelection({
    view,
    viewRef,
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
    setCommitFiles,
    setSelection,
    setView,
  })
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

  useEffect(() => {
    void refreshProjects()
    function onDriverModeChanged(e: Event) {
      const customEvent = e as CustomEvent<GitDriverMode | { mode: GitDriverMode; targetRepo?: string; targetUrl?: string }>
      const detail = customEvent.detail
      const targetRepo = typeof detail === 'object' && detail !== null ? detail.targetRepo : undefined
      const repoToReload = targetRepo || viewRef.current?.repo || ''
      if (repoToReload) void loadRef.current(repoToReload)
      void refreshProjects()
    }
    function onProjectsUpdated() {
      void refreshProjects()
    }
    window.addEventListener('yggit:driver_mode_changed', onDriverModeChanged)
    window.addEventListener('yggit:projects_updated', onProjectsUpdated)
    return () => {
      window.removeEventListener('yggit:driver_mode_changed', onDriverModeChanged)
      window.removeEventListener('yggit:projects_updated', onProjectsUpdated)
    }
  }, [refreshProjects, loadRef])

  const { runWithGraphRollback, handleCommitSuccess } = useOptimisticGitActions({
    viewRef,
    commitsRef,
    setView,
    setCommits,
    onError: (msg) => notification.error(msg),
    edgeErrorHandler: { notify: notification, t, onReload: (repo) => loadRef.current(repo) },
  })

  const {
    handleAddWorktree,
    handleCheckoutBranch,
    handlePushBranch,
    handlePullBranch,
    handleDeleteBranch,
    handleRenameBranch,
    executeRenameBranch,
    handleCreateBranch,
    executeCreateBranch,
  } = useGitBranchActions({
    view,
    loadRef,
    onRefresh: forceRefresh,
    notification,
    setBusy,
    setProgressStage,
    setRenameModal,
    setCreateBranchModal,
    runWithGraphRollback,
  })

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!view || busy || menuOpen || event.defaultPrevented) return
      if (isEditableElement(event.target) || isTerminalOrOverlayActive(event.target)) return
      if (document.querySelector('[data-git-sidebar]')) return
      if (matchBranchShortcut(event) === 'createBranch') {
        event.preventDefault()
        event.stopPropagation()
        handleCreateBranch('')
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [view, busy, menuOpen, handleCreateBranch])

  const { chooseFolder, addRemote, createFolder, moveProject, deleteFolder, renameFolder, clearFolder, setProjectLabel, removeProject, cloneProject } = useGitProjectActions({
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

  return (
    <div
      ref={worldRef}
      data-git-world-tree
      aria-busy={busy || undefined}
      className="flex h-full min-h-0 flex-1 flex-col bg-paper text-ink"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 70% 45% at 12% -10%, color-mix(in oklab, var(--wt-primary) 12%, transparent), transparent 55%), radial-gradient(ellipse 50% 40% at 88% 110%, color-mix(in oklab, var(--wt-secondary) 14%, transparent), transparent 50%)',
      }}
    >
      {process.env.NODE_ENV === 'development' ? <GitDebug /> : null}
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
          chooseFolder={chooseFolder}
          addRemote={addRemote}
          cloneProject={cloneProject}
          createFolder={createFolder}
          deleteFolder={deleteFolder}
          renameFolder={renameFolder}
          clearFolder={clearFolder}
          setProjectLabel={setProjectLabel}
          removeProject={removeProject}
          moveProject={moveProject}
          refreshProjects={refreshProjects}
          silentRefresh={forceRefresh}
          onCreateBranch={executeCreateBranch}
          t={t}
        />

        {!view ? (
          <GitLogNoRepoState
            error={error}
            onChooseFolder={() => {
              void reauthorizeFailedRepo().then((handled) => {
                if (!handled) void chooseFolder()
              })
            }}
            onOpenMenu={() => setMenuOpen(true)}
            t={t}
          />
        ) : (
          <div ref={frameRef} className="relative flex min-h-0 flex-1 overflow-hidden" style={frameStyle}>
            {filePanel || (selected && (selectedFile || (conflictViewActive && conflicts[selected.hash]))) ? (
              selected ? (
                <GitLogActiveFileViewer
                  repo={view.repo}
                  selected={selected}
                  commits={displayCommits}
                  conflicts={conflicts}
                  fileView={fileView}
                  stepFile={stepFile}
                  closeFileDiff={closeFileDiff}
                  toggleConflictView={toggleConflictView}
                  onOpenConflictView={handleOpenConflictView}
                  onLocateCommit={handleLocateCommit}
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
                  onSoloBranch={setSoloBranch}
                  soloRemote={soloRemote}
                  onSoloRemote={setSoloRemote}
                  hiddenRemotes={hiddenRemotes}
                  onToggleHideRemote={(remote) => setHiddenRemotes((prev) => (prev.includes(remote) ? prev.filter((r) => r !== remote) : [...prev, remote]))}
                  onSelect={select}
                  onOpenRepo={(repo) => void load(repo)}
                  onSwitchWorktree={(worktreePath) => void load(worktreePath, { worktreeSwitch: true })}
                  onAddWorktree={handleAddWorktree}
                  onCheckoutBranch={handleCheckoutBranch}
                  onCreateBranch={handleCreateBranch}
                  onDeleteBranch={handleDeleteBranch}
                  onRenameBranch={handleRenameBranch}
                  onPushBranch={handlePushBranch}
                  onPullBranch={handlePullBranch}
                  onBranchHoverStart={handleBranchHoverStart}
                  onBranchHoverEnd={handleBranchHoverEnd}
                  onRefresh={forceRefresh}
                  runWithGraphRollback={runWithGraphRollback}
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
                  locateStatus={locateStatus}
                  soloBranch={soloBranch}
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
                  onCheckoutBranch={handleCheckoutBranch}
                  onCreateBranch={handleCreateBranch}
                  onDeleteBranch={handleDeleteBranch}
                  onRenameBranch={handleRenameBranch}
                  onPushBranch={handlePushBranch}
                  onPullBranch={handlePullBranch}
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
                  onSetSelectedHash={setSelectedHash}
                  onSetSelectedFile={setSelectedFile}
                  onSetSelectedStatus={setSelectedStatus}
                  onSetConflictViewActive={setConflictViewActive}
                />
              </>
            )}
            {selected ? (
              <>
                <PanelSplitter
                  label={t('git.splitter.tree')}
                  value={treeWidth}
                  min={TREE_MIN}
                  max={720}
                  line={false}
                  onResize={resizeTree}
                  onResizeEnd={commitTree}
                  onAutoFit={fitTree}
                />
                <GitCommitPanel
                  repo={view.repo}
                  remoteUrl={view.remoteUrl}
                  commit={selected}
                  width={treeWidth}
                  title={selectedIsWorktree ? t('git.panel.worktree') : t('git.panel.files')}
                  conflictFiles={conflicts[selected.hash]?.conflictFiles}
                  conflictFileCounts={conflicts[selected.hash]?.conflictFileCounts}
                  conflictFileResolutions={conflicts[selected.hash]?.fileResolutions}
                  defaultConflictsOnly={conflictViewActive}
                  selectedPath={filePanel ? filePanel.path : selectedFile}
                  selectedScope={selectedWorktreeScope}
                  onFilesLoaded={handleCommitFilesLoaded}
                  onCommitSuccess={handleCommitSuccess}
                  onRefresh={forceRefresh}
                  onSelect={(path, status, scope) => {
                    selectCommitFile(path, status, conflicts[selected.hash], scope)
                  }}
                  onOpenFileHistory={(path) => {
                    setSelectedFile(path)
                    setFilePanel({ type: 'history', path, hash: selected?.hash })
                  }}
                  onOpenFileBlame={(path) => {
                    setSelectedFile(path)
                    setFilePanel({ type: 'blame', path, hash: selected?.hash })
                  }}
                  onClose={() => {
                    setSelectedHash('')
                    setSelectedFile('')
                    setSelectedStatus('')
                    setSelectedWorktreeScope(undefined)
                    setFileDetailTab('diff')
                    setLineageHashes(null)
                    setConflictViewActive(false)
                    setFilePanel(null)
                  }}
                />
              </>
            ) : null}
          </div>
        )}

        <GitLogBlockingOverlay busy={busy} progressStage={progressStage} t={t} />
        <GitLogBranchModals
          renameModal={renameModal}
          setRenameModal={setRenameModal}
          executeRenameBranch={executeRenameBranch}
          createBranchModal={createBranchModal}
          setCreateBranchModal={setCreateBranchModal}
          executeCreateBranch={executeCreateBranch}
          busy={busy}
        />
      </div>
    </div>
  )
}
