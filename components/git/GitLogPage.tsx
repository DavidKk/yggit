'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useAgentQuoteGlobalShortcut } from '@/components/git/agent/agentQuoteShortcut'
import { GitCommitPanel } from '@/components/git/GitCommitPanel'
import { GitDebug } from '@/components/git/GitDebug'
import { GitFileDiff } from '@/components/git/GitFileDiff'
import { GIT_FIND_EVENT, useGitFindShortcut } from '@/components/git/gitFind'
import { GitSidebar } from '@/components/git/GitSidebar'
import { useGitBranchActions } from '@/components/git/hooks/useGitBranchActions'
import { useGitCommitSelection } from '@/components/git/hooks/useGitCommitSelection'
import { useGitHistoryFilter } from '@/components/git/hooks/useGitHistoryFilter'
import { useGitLogAutoSync } from '@/components/git/hooks/useGitLogAutoSync'
import { useGitLogNavigation } from '@/components/git/hooks/useGitLogNavigation'
import { useGitLogPanelLayout } from '@/components/git/hooks/useGitLogPanelLayout'
import { useGitLogRepoLoader } from '@/components/git/hooks/useGitLogRepoLoader'
import { useGitProjectActions } from '@/components/git/hooks/useGitProjectActions'
import { useOptimisticGitActions } from '@/components/git/hooks/useOptimisticGitActions'
import { useSegmentedHistory } from '@/components/git/hooks/useSegmentedHistory'
import { GitLogBlockingOverlay, GitLogBranchModals, GitLogFilePanel, GitLogNoRepoState } from '@/components/git/log-page/GitLogFilePanel'
import { GitLogHeader } from '@/components/git/log-page/GitLogHeader'
import { GitLogHistoryPane } from '@/components/git/log-page/GitLogHistoryPane'
import { type GitLogPageProps, highlightOf, isError, isGitSelection, selectionFor, SIDEBAR_MIN, TREE_MIN } from '@/components/git/log-page/gitLogUtils'
import { PanelSplitter } from '@/components/git/PanelSplitter'
import { useGitSidebarWebMcp } from '@/components/git/sidebar/useGitSidebarWebMcp'
import { useMergeConflicts } from '@/components/git/useMergeConflicts'
import { useT } from '@/components/i18n/LocaleProvider'
import { useInWorkspaceHeader } from '@/components/layout/WorkspaceHeaderContext'
import { useNotification } from '@/components/notification/useNotification'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { getDriverMode, getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import { buildPendingCommitPlaceholder } from '@/lib/git/history-segments'
import { makeShareUrl } from '@/lib/git/resolver'
import { type GitHistoryBranch, gitSelectionHash } from '@/lib/git/scope'
import {
  GIT_WORKTREE_COMMIT,
  GIT_WORKTREE_HASH,
  type GitCommit,
  type GitFileChange,
  type GitLogView,
  type GitProjectView,
  type GitRemoteCheck,
  type GitSelection,
  gitStashAsCommit,
} from '@/lib/git/types'
import { isPositiveNumber, readGitUiPref, repoPrefKey, useGitUiPref, writeGitUiPref } from '@/lib/git/ui-prefs'

export function GitLogPage({ initial, initialCommitHash, initialFilePath, initialPersistence: _initialPersistence }: GitLogPageProps) {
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
  const [focusRequest, setFocusRequest] = useState<{ hash: string } | null>(initialCommitHash ? { hash: initialCommitHash } : null)
  const [selectedHash, setSelectedHash] = useState(initialCommitHash || '')
  const [selectedFile, setSelectedFile] = useState(() => initialFilePath || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('file') || '' : ''))
  const [selectedStatus, setSelectedStatus] = useState('')
  const [fileDetailTab, setFileDetailTab] = useState<'diff' | 'history' | 'blame'>('diff')
  const [commitFiles, setCommitFiles] = useState<GitFileChange[]>([])
  const [conflictViewActive, setConflictViewActive] = useState(false)

  const currentFileIndex = useMemo(() => {
    if (!commitFiles.length || !selectedFile) return -1
    return commitFiles.findIndex((f) => f.path === selectedFile)
  }, [commitFiles, selectedFile])

  const stepFile = useCallback(
    (delta: number) => {
      if (commitFiles.length <= 1 || currentFileIndex === -1) return
      const file = commitFiles[(currentFileIndex + delta + commitFiles.length) % commitFiles.length]
      setConflictViewActive(false)
      setSelectedFile(file.path)
      setSelectedStatus(file.status)
    },
    [commitFiles, currentFileIndex]
  )
  const [lineageHashes, setLineageHashes] = useState<string[] | null>(null)
  const lineageSet = useMemo(() => (lineageHashes && lineageHashes.length > 0 ? new Set(lineageHashes) : null), [lineageHashes])
  const [sidebarWidth, setSidebarWidth] = useGitUiPref('layout.sidebarWidth', 256, isPositiveNumber)
  const [treeWidth, setTreeWidth] = useGitUiPref('layout.treeWidth', 320, isPositiveNumber)
  const [filePanel, setFilePanel] = useState<{ type: 'history' | 'blame'; path: string; hash?: string } | null>(null)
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
    (hash?: string, file?: string) => {
      if (hash) {
        setSelectedHash(hash)
        setFocusRequest({ hash })
      }
      const targetHash = hash || selectedHash
      const conflictRecord = conflicts[targetHash]
      const targetFile = file || (conflictRecord?.conflictFiles && conflictRecord.conflictFiles[0]) || ''
      if (targetFile) {
        setSelectedFile(targetFile)
        setSelectedStatus('M')
      }
      setConflictViewActive(true)
    },
    [selectedHash, conflicts]
  )

  const spotlight = useOptionalSpotlight()
  const agent = useOptionalAgent()
  useEffect(() => {
    if (view?.repo && agent?.setActiveRepo) {
      agent.setActiveRepo(view.repo)
    }
    const currentBranch = view?.head || view?.branch || ''
    if (currentBranch && agent?.setActiveBranch) {
      agent.setActiveBranch(currentBranch)
    }
  }, [view?.repo, view?.head, view?.branch, agent])
  useEffect(() => {
    if (spotlight?.registerNavigateHandler) {
      return spotlight.registerNavigateHandler((hash) => {
        setSelectedHash(hash)
        setFocusRequest({ hash })
      })
    }
  }, [spotlight])

  useEffect(() => {
    if (spotlight?.codeAnnotation) {
      const ann = spotlight.codeAnnotation
      if (ann.commitHash && ann.commitHash !== selectedHash) {
        setSelectedHash(ann.commitHash)
        setFocusRequest({ hash: ann.commitHash })
      }
      if (ann.file && ann.file !== selectedFile) {
        setConflictViewActive(false)
        setSelectedFile(ann.file)
      }
    }
  }, [spotlight?.codeAnnotation, selectedHash, selectedFile])

  // 3-second hover timer for branch spotlight
  const scope = historyFilter.filter?.scope ?? (view ? '*' : '')
  const soloBranch = historyFilter.filter?.branches.length === 1 ? historyFilter.filter.branches[0] : null
  const { activeHoverBranch, handleBranchHoverStart, handleBranchHoverEnd, select, locateStatus, cancelLocate, dismissLocate, jumpToLocated, jumpToTop, markHistoryInteraction } =
    useGitLogNavigation({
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
    })
  function setBranchFilter(branches: GitHistoryBranch[]) {
    return historyFilter.setBranchFilter(branches, () => {
      cancelLocate()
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
  async function setSoloBranch(name: string | null, isRemote?: boolean) {
    const remote = isRemote ?? (!view?.branches.some((branch) => branch.name === name) && view?.remotes.some((branch) => branch.name === name))
    const kind = remote ? 'remote' : 'local'
    const result = await setBranchFilter(name ? [{ kind, name }] : [])
    if (!result.ok && result.error?.code !== 'context_stale') notification.error(t('git.page.noCommitsInRef'))
  }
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
  const filePanelRef = useRef(filePanel)
  filePanelRef.current = filePanel

  const isMainOverview = !selectedFile && !filePanel && !conflictViewActive
  const { silentRefresh, refreshAfterMutation } = useGitLogAutoSync({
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
  const { sidebarControls, onLoadStart, onViewLoaded } = useGitSidebarWebMcp({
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
      setConflictViewActive(false)
      setSelectedHash('')
      setSelectedFile('')
      setSelectedStatus('')
      setFocusRequest(null)
    }
    setSoloRemote(null)
    writeGitUiPref(repoPrefKey(next.repo, 'sectionQueries'), {})
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:clear_searches', { detail: { repo: next.repo } }))
      const matchProject = projects.find((p) => p.localPath === next.repo || p.id === next.repo || (next.repo && p.localPath && next.repo.endsWith(p.localPath)))
      const remoteUrl = matchProject?.httpsUrl || next.remoteUrl || next.remoteSources?.find((r) => r.name === 'origin')?.url || next.remoteSources?.[0]?.url
      const activeHash = isRepoSwitch ? undefined : selectedHashRef.current || undefined
      const activeFile = isRepoSwitch ? undefined : selectedFileRef.current || undefined
      const canonical = makeShareUrl(remoteUrl || next.repo, { remoteUrl, hash: activeHash, file: activeFile })
      const currentTarget = `${window.location.pathname}${window.location.search}`
      if (canonical && currentTarget !== canonical) {
        window.history.replaceState(window.history.state, '', canonical)
      }
    }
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

  const { load, loadRef } = useGitLogRepoLoader({
    view,
    projects,
    initialCommitHash,
    selectedHash,
    selectedFile,
    applyView,
    onLoadStart: (repo) => {
      if (onLoadStart(repo)) historyFilter.clear()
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
    window.addEventListener('yggit:driver_mode_changed', onDriverModeChanged)
    return () => window.removeEventListener('yggit:driver_mode_changed', onDriverModeChanged)
  }, [refreshProjects, loadRef])

  const { runWithGraphRollback, handleCommitSuccess } = useOptimisticGitActions({
    viewRef,
    commitsRef,
    setView,
    setCommits,
    onError: (msg) => notification.error(msg),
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
    notification,
    setBusy,
    setProgressStage,
    setRenameModal,
    setCreateBranchModal,
    runWithGraphRollback,
  })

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
          silentRefresh={silentRefresh}
          onCreateBranch={executeCreateBranch}
          t={t}
        />

        {!view ? (
          <GitLogNoRepoState error={error} onChooseFolder={() => void chooseFolder()} onOpenMenu={() => setMenuOpen(true)} t={t} />
        ) : (
          <div ref={frameRef} className="relative flex min-h-0 flex-1 overflow-hidden" style={frameStyle}>
            {filePanel ? (
              <GitLogFilePanel
                repo={view.repo}
                filePanel={filePanel}
                selectedHash={selected?.hash}
                onToggleType={() => setFilePanel((prev) => (prev ? { ...prev, type: prev.type === 'history' ? 'blame' : 'history' } : null))}
                onClose={() => setFilePanel(null)}
                onLocateCommit={handleLocateCommit}
                t={t}
              />
            ) : selected && (selectedFile || (conflictViewActive && conflicts[selected.hash])) ? (
              <GitFileDiff
                repo={view.repo}
                hash={selected.hash}
                path={selectedFile || conflicts[selected.hash]?.conflictFiles?.[0] || ''}
                status={selectedStatus}
                commit={selected}
                commits={commits}
                conflict={conflicts[selected.hash]}
                isConflictActive={conflictViewActive}
                onToggleConflict={(active) => setConflictViewActive(active)}
                fileIndex={currentFileIndex >= 0 ? currentFileIndex : undefined}
                fileCount={commitFiles.length > 0 ? commitFiles.length : undefined}
                onPrevFile={commitFiles.length > 1 ? () => stepFile(-1) : undefined}
                onNextFile={commitFiles.length > 1 ? () => stepFile(1) : undefined}
                hasConflict={Boolean(
                  conflicts[selected.hash]?.hasConflict &&
                  (conflicts[selected.hash]?.conflictFiles?.includes(selectedFile) || conflicts[selected.hash]?.unresolvedConflictFiles?.includes(selectedFile))
                )}
                onOpenConflictView={() => handleOpenConflictView(selected.hash, selectedFile)}
                initialTab={fileDetailTab}
                onTabChange={setFileDetailTab}
                onOpenFileHistory={(path) => {
                  setSelectedFile(path)
                  setFilePanel({ type: 'history', path, hash: selected?.hash })
                }}
                onOpenFileBlame={(path) => {
                  setSelectedFile(path)
                  setFilePanel({ type: 'blame', path, hash: selected?.hash })
                }}
                onLocateCommit={handleLocateCommit}
                onClose={() => {
                  setConflictViewActive(false)
                  setSelectedFile('')
                  setSelectedStatus('')
                  setFileDetailTab('diff')
                }}
              />
            ) : (
              <>
                <GitSidebar
                  key={view.repo}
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
                  onAddWorktree={handleAddWorktree}
                  onCheckoutBranch={handleCheckoutBranch}
                  onCreateBranch={handleCreateBranch}
                  onDeleteBranch={handleDeleteBranch}
                  onRenameBranch={handleRenameBranch}
                  onPushBranch={handlePushBranch}
                  onPullBranch={handlePullBranch}
                  onBranchHoverStart={handleBranchHoverStart}
                  onBranchHoverEnd={handleBranchHoverEnd}
                  onRefresh={silentRefresh}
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
                  commits={commits}
                  segments={segments}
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
                  activeHoverBranch={activeHoverBranch}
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
                  onRefresh={silentRefresh}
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
                  selectedPath={filePanel ? filePanel.path : selectedFile}
                  onFilesLoaded={handleCommitFilesLoaded}
                  onCommitSuccess={handleCommitSuccess}
                  onRefresh={silentRefresh}
                  onSelect={(path, status) => {
                    if (path !== selectedFile) setConflictViewActive(false)
                    setSelectedFile(path)
                    setSelectedStatus(status)
                    setFileDetailTab('diff')
                    if (filePanel) {
                      setFilePanel((prev) => (prev ? { ...prev, path } : null))
                    }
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
