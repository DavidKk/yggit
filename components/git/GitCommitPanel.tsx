'use client'

import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { type FloatingMenuItem } from '@/components/git/RefChipsCell'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { VirtualList } from '@/components/sk'
import type { BranchComparisonDiffRequest } from '@/lib/git/branch-compare'
import { detectCaseIssuesInFileChanges } from '@/lib/git/case-sensitivity'
import type { ConflictSeverity, ConflictSummaryCounts } from '@/lib/git/conflict-types'
import { getGitDriver } from '@/lib/git/driver'
import type { PlatformMergeRequestDetail } from '@/lib/git/platform-mr-types'
import { GIT_WORKTREE_HASH, type GitCommit, type GitCommitChanges, type GitFileChange } from '@/lib/git/types'
import { isBoolean, useGitUiPref } from '@/lib/git/ui-prefs'

import { CaseSensitivityBanner } from './commit-panel/CaseSensitivityBanner'
import { CommitPanelHeader } from './commit-panel/CommitPanelHeader'
import { CommitPanelOverlays } from './commit-panel/CommitPanelOverlays'
import { CommitSearchFallbackEmpty } from './commit-panel/CommitSearchFallbackEmpty'
import {
  areCommitPanelPropsEqual,
  buildTree,
  type ChangeCounts,
  type ConflictCounts,
  type FileView,
  filterAndSortCommitFiles,
  flattenPathRows,
  flattenTreeRows,
  folderPaths,
  getAncestorPaths,
  groupByPath,
  isFileView,
  mergeOpenPathsForFiles,
  tally,
  type WorktreeLayout,
} from './commit-panel/commitTreeUtils'
import { GitCommitBox } from './commit-panel/GitCommitBox'
import { PathRows } from './commit-panel/PathRows'
import { TreeRows } from './commit-panel/TreeRows'
import { useCommitPanelActions } from './commit-panel/useCommitPanelActions'
import { useCommitPanelContextMenus } from './commit-panel/useCommitPanelContextMenus'
import { useCommitPanelFocus } from './commit-panel/useCommitPanelFocus'
import { useWorktreeAiCompose } from './commit-panel/useWorktreeAiCompose'
import { useWorktreeShortcuts } from './commit-panel/useWorktreeShortcuts'
import { WorktreeFileSections } from './commit-panel/WorktreeFileSections'

type Props = {
  repo: string
  remoteUrl?: string
  commit: GitCommit
  width: number
  /** Panel heading; defaults to 'Files'. */
  title?: string
  conflictFiles?: string[]
  conflictFileCounts?: Record<string, number | null>
  conflictFileResolutions?: Record<string, ConflictSummaryCounts>
  defaultConflictsOnly?: boolean
  selectedPath: string
  selectedScope?: 'unstaged' | 'staged'
  onSelect: (path: string, status: string, scope?: 'unstaged' | 'staged') => void
  onOpenFileHistory?: (path: string) => void
  onOpenFileBlame?: (path: string) => void
  onFilesLoaded?: (files: GitFileChange[]) => void
  onChangesLoaded?: (changes: GitCommitChanges) => void
  onBothTouchedLoaded?: (files: string[]) => void
  onCommitSuccess?: (params: { hash?: string; subject: string; remainingFilesCount?: number }) => void
  onClose: () => void
  onRefresh?: () => Promise<void> | void
  mrDetail?: PlatformMergeRequestDetail | null
  onOpenMrView?: () => void
  diffRequest?: BranchComparisonDiffRequest | null
  subHeaderSlot?: ReactNode
  subHeaderKey?: string
  footerSlot?: ReactNode
  footerKey?: string
}

function GitCommitPanelInner({
  repo,
  commit,
  width,
  title,
  conflictFiles,
  conflictFileCounts,
  conflictFileResolutions,
  defaultConflictsOnly = false,
  selectedPath,
  selectedScope,
  onSelect,
  onOpenFileHistory,
  onOpenFileBlame,
  onFilesLoaded,
  onChangesLoaded,
  onBothTouchedLoaded,
  onCommitSuccess,
  onClose,
  onRefresh,
  mrDetail,
  onOpenMrView,
  diffRequest = null,
  subHeaderSlot = null,
  footerSlot = null,
}: Props) {
  const t = useT()
  const notify = useNotification()
  const optionalConfirm = useOptionalConfirm()
  const confirm = optionalConfirm ?? (() => Promise.resolve(true))
  const panelTitle = title ?? t('git.panel.files')
  const isWorktree = commit.hash === GIT_WORKTREE_HASH
  const panelRef = useRef<HTMLElement>(null)
  const [changes, setChanges] = useState<GitCommitChanges | null>(null)
  const [allFiles, setAllFiles] = useState<GitFileChange[] | null>(null)
  const [error, setError] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const [stagedQuery, setStagedQuery] = useState('')
  const [unstagedQuery, setUnstagedQuery] = useState('')
  const [conflictsOnly, setConflictsOnly] = useState(defaultConflictsOnly)
  const [selectedSeverities, setSelectedSeverities] = useState<ConflictSeverity[]>([])
  const defaultConflictsOnlyRef = useRef(defaultConflictsOnly)
  defaultConflictsOnlyRef.current = defaultConflictsOnly

  const resetFileFilters = useCallback(() => {
    setFileQuery('')
    setStagedQuery('')
    setUnstagedQuery('')
    setConflictsOnly(defaultConflictsOnlyRef.current)
    setSelectedSeverities([])
  }, [])

  useEffect(() => {
    setConflictsOnly(defaultConflictsOnly)
    setSelectedSeverities([])
  }, [defaultConflictsOnly])

  useEffect(() => {
    resetFileFilters()
  }, [repo, resetFileFilters])

  useEffect(() => {
    window.addEventListener('yggit:clear_searches', resetFileFilters)
    return () => window.removeEventListener('yggit:clear_searches', resetFileFilters)
  }, [resetFileFilters])

  // Layout preference: split vs unified
  const [worktreeLayout, setWorktreeLayout] = useState<WorktreeLayout>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('yggit.ui.worktree-layout')
      if (saved === 'split' || saved === 'unified') return saved
    }
    return 'split'
  })

  // Bottom Panel Mode: Commit vs Stash
  const [bottomTab, setBottomTab] = useState<'commit' | 'stash'>('commit')
  const [commitSummary, setCommitSummary] = useState('')
  const [commitDesc, setCommitDesc] = useState('')
  const [amendCommit, setAmendCommit] = useState(false)
  const [pushAfterCommit, setPushAfterCommit] = useState(false)
  const [skipGitHooks, setSkipGitHooks] = useState(false)
  const [stashTitle, setStashTitle] = useState('')
  const [stashDesc, setStashDesc] = useState('')
  const [isCommitting, setIsCommitting] = useState(false)
  const [isStashing, setIsStashing] = useState(false)

  // 3 Collapsible panels state
  const [openStaged, setOpenStaged] = useState(true)
  const [openUnstaged, setOpenUnstaged] = useState(true)
  const [openCommit, setOpenCommit] = useState(true)
  const [commitSettingsAnchor, setCommitSettingsAnchor] = useState<{ x: number; y: number } | null>(null)
  const commitSettingsBtnRef = useRef<HTMLButtonElement>(null)
  const commitSummaryRef = useRef<HTMLInputElement>(null)
  const commitDescRef = useRef<HTMLTextAreaElement>(null)
  const stashDescRef = useRef<HTMLTextAreaElement>(null)

  // Inline new file dialog
  const [newFileDialog, setNewFileDialog] = useState<{ folderPath: string; fileName: string } | null>(null)

  const conflictCounts = useMemo<ConflictCounts>(
    () => Object.assign(Object.create(null), Object.fromEntries((conflictFiles ?? []).map((file) => [file, conflictFileCounts?.[file] ?? null]))),
    [conflictFiles, conflictFileCounts]
  )
  const conflictFileCount = Object.keys(conflictCounts).length
  const filterConflicts = (conflictsOnly || selectedSeverities.length > 0) && conflictFileCount > 0
  const [contextMenu, setContextMenu] = useState<{
    anchor: { x: number; y: number }
    items: FloatingMenuItem[]
    ariaLabel: string
  } | null>(null)
  const fileNeedle = fileQuery.trim().toLowerCase()
  const [preferredView, setView] = useGitUiPref('commit.fileView', 'tree' as FileView, isFileView)
  const view = (isWorktree || Boolean(diffRequest)) && preferredView === 'all' ? 'tree' : preferredView
  const [expandDefault, setExpandDefault] = useGitUiPref('commit.treeExpandDefault', true, isBoolean)
  const [openPaths, setOpenPaths] = useState<Set<string>>(() => new Set())
  const expandDefaultRef = useRef(expandDefault)
  expandDefaultRef.current = expandDefault
  const selectedPathRef = useRef(selectedPath)
  selectedPathRef.current = selectedPath
  const onFilesLoadedRef = useRef(onFilesLoaded)
  onFilesLoadedRef.current = onFilesLoaded
  const onChangesLoadedRef = useRef(onChangesLoaded)
  onChangesLoadedRef.current = onChangesLoaded
  const onBothTouchedLoadedRef = useRef(onBothTouchedLoaded)
  onBothTouchedLoadedRef.current = onBothTouchedLoaded
  const tRef = useRef(t)
  tRef.current = t
  const prevCommitHashRef = useRef(commit.hash)

  const handleToggleLayout = (nextMode: WorktreeLayout) => {
    setWorktreeLayout(nextMode)
    if (typeof window !== 'undefined') {
      localStorage.setItem('yggit.ui.worktree-layout', nextMode)
    }
  }

  useEffect(() => {
    let cancelled = false
    setChanges(null)
    setAllFiles(null)
    setError('')
    setFileQuery('')
    setStagedQuery('')
    setUnstagedQuery('')
    setConflictsOnly(defaultConflictsOnlyRef.current)
    setSelectedSeverities([])
    if (prevCommitHashRef.current !== commit.hash) {
      prevCommitHashRef.current = commit.hash
      setOpenPaths(new Set())
    }
    const driver = getGitDriver()
    const previewBase = diffRequest?.previewBase
    const previewHead = diffRequest?.previewHead
    const perspective = diffRequest?.perspective
    driver
      .readCommitDiff({
        repo,
        hash: commit.hash,
        tree: true,
        ...(previewBase && previewHead ? { perspective, previewBase, previewHead } : {}),
      })
      .then((body) => {
        if (cancelled) return
        if (!body || !body.files) {
          setError(tRef.current('git.errors.readChanges'))
          return
        }
        setChanges(body)
        onChangesLoadedRef.current?.(body)
        onFilesLoadedRef.current?.(body.files || [])
        onBothTouchedLoadedRef.current?.(body.bothTouchedFiles || [])
        setOpenPaths((prev) => mergeOpenPathsForFiles(prev, body.files, expandDefaultRef.current, selectedPathRef.current))
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : tRef.current('git.errors.readChanges'))
      })
    return () => {
      cancelled = true
    }
  }, [repo, commit.hash, diffRequest?.perspective, diffRequest?.previewBase, diffRequest?.previewHead])

  useEffect(() => {
    if (view !== 'all' || allFiles || !changes) return
    let cancelled = false
    const driver = getGitDriver()
    driver
      .readCommitDiff({ repo, hash: commit.hash, tree: true, all: true })
      .then((body) => {
        if (cancelled) return
        if (!body || !body.files) {
          setError(tRef.current('git.errors.readTree'))
          return
        }
        setAllFiles(body.files)
        setOpenPaths((prev) => mergeOpenPathsForFiles(prev, body.files, expandDefaultRef.current, selectedPathRef.current))
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : tRef.current('git.errors.readTree'))
      })
    return () => {
      cancelled = true
    }
  }, [view, allFiles, changes, repo, commit.hash])

  // Auto-expand ancestors whenever selectedPath changes
  useEffect(() => {
    if (!selectedPath) return
    const ancestors = getAncestorPaths(selectedPath)
    if (ancestors.length === 0) return
    setOpenPaths((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const anc of ancestors) {
        if (!next.has(anc)) {
          next.add(anc)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [selectedPath])

  // Handle Amend commit auto filling
  useEffect(() => {
    if (!amendCommit) return
    let active = true
    const driver = getGitDriver()
    driver
      .getLastCommit(repo)
      .then((last) => {
        if (!active) return
        if (last.summary) {
          setCommitSummary(last.summary)
          setCommitDesc(last.description || '')
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [amendCommit, repo])

  const changedFiles = useMemo<GitFileChange[]>(() => {
    const files = [...new Map((changes?.files || []).map((file) => [file.path, file])).values()]
    const paths = new Set(files.map((file) => file.path))
    return [
      ...files,
      ...Object.keys(conflictCounts)
        .filter((path) => !paths.has(path))
        .map((path): GitFileChange => ({ path, oldPath: '', status: 'M', conflict: true })),
    ]
  }, [changes?.files, conflictCounts])

  const stagedFiles = useMemo(() => changedFiles.filter((f) => f.staged), [changedFiles])
  const unstagedFiles = useMemo(() => changedFiles.filter((f) => f.unstaged ?? !f.staged), [changedFiles])

  const filteredStagedFiles = useMemo(() => {
    const q = stagedQuery.trim().toLowerCase()
    return stagedFiles.filter((f) => !q || f.path.toLowerCase().includes(q))
  }, [stagedFiles, stagedQuery])

  const filteredUnstagedFiles = useMemo(() => {
    const q = unstagedQuery.trim().toLowerCase()
    return unstagedFiles.filter((f) => !q || f.path.toLowerCase().includes(q))
  }, [unstagedFiles, unstagedQuery])

  const filteredChangedFiles = useMemo(
    () => filterAndSortCommitFiles(changedFiles, fileNeedle, filterConflicts, conflictCounts, selectedSeverities, conflictFileResolutions),
    [changedFiles, fileNeedle, filterConflicts, conflictCounts, selectedSeverities, conflictFileResolutions]
  )

  const filteredAllFiles = useMemo(() => {
    if (!allFiles) return null
    return filterAndSortCommitFiles(allFiles, fileNeedle, filterConflicts, conflictCounts, selectedSeverities, conflictFileResolutions)
  }, [allFiles, fileNeedle, filterConflicts, conflictCounts, selectedSeverities, conflictFileResolutions])

  const changedTree = useMemo(() => buildTree(filteredChangedFiles), [filteredChangedFiles])
  const pathGroups = useMemo(() => groupByPath(filteredChangedFiles), [filteredChangedFiles])
  const allTree = useMemo(() => buildTree(filteredAllFiles || []), [filteredAllFiles])
  const activeTree = view === 'all' ? allTree : changedTree
  const folders = useMemo(() => folderPaths(activeTree), [activeTree])
  const treeCounts = useMemo(() => {
    const index = new Map<string, ChangeCounts>()
    for (const node of activeTree) tally(node, conflictCounts, index, conflictFileResolutions)
    return index
  }, [activeTree, conflictCounts, conflictFileResolutions])

  const isSearching = Boolean(fileNeedle || filterConflicts)
  const treeRows = useMemo(() => flattenTreeRows(activeTree, openPaths, isSearching), [activeTree, openPaths, isSearching])
  const pathRows = useMemo(() => flattenPathRows(pathGroups), [pathGroups])

  const allOpen = folders.length > 0 && folders.every((path) => openPaths.has(path))
  const canExpand = (view === 'tree' || view === 'all') && folders.length > 0
  const badgeCount = view === 'all' ? (filteredAllFiles?.length ?? filteredChangedFiles.length) : filteredChangedFiles.length

  useEffect(() => {
    if ((fileNeedle || filterConflicts) && folders.length > 0) {
      setOpenPaths(new Set(folders))
    }
  }, [fileNeedle, filterConflicts, folders])

  const handleFocusSelectedFile = useCommitPanelFocus({
    panelRef,
    selectedPath,
    treeRows,
    setOpenPaths,
  })

  const toggleFolder = (path: string) => {
    setOpenPaths((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const setFolderOpen = (path: string, next: boolean) => {
    setOpenPaths((prev) => {
      const copy = new Set(prev)
      if (next) copy.add(path)
      else copy.delete(path)
      return copy
    })
  }

  const pendingStageCountRef = useRef(0)

  const handleOptimisticFilesChange = useCallback((nextFiles: GitFileChange[]) => {
    setChanges((prev) => (prev ? { ...prev, files: nextFiles } : prev))
    onFilesLoadedRef.current?.(nextFiles)
  }, [])

  const reloadDiff = useCallback(async () => {
    if (pendingStageCountRef.current > 0) return
    try {
      const driver = getGitDriver()
      const body = await driver.readCommitDiff({ repo, hash: commit.hash, tree: true })
      if (pendingStageCountRef.current > 0) return
      if (body?.files) {
        setChanges(body)
        onFilesLoaded?.(body.files)
      }
    } catch {
      // ignore
    }
  }, [repo, commit.hash, onFilesLoaded])

  // Automatically refresh working tree diff when window regains focus or Edge observer detects changes
  useEffect(() => {
    if (!isWorktree) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const onFocus = () => {
      if (pendingStageCountRef.current > 0) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (pendingStageCountRef.current === 0) {
          void reloadDiff()
        }
      }, 150)
    }
    const onWorktreeChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ repo?: string }>).detail
      if (!detail || detail.repo !== repo || pendingStageCountRef.current > 0) return
      void reloadDiff()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('yggit:worktree_changed', onWorktreeChanged)
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('yggit:worktree_changed', onWorktreeChanged)
    }
  }, [isWorktree, reloadDiff, repo])

  const serverCaseIssues = changes?.caseIssues
  const activeCaseIssues = useMemo(
    () => (serverCaseIssues && serverCaseIssues.length > 0 ? serverCaseIssues : detectCaseIssuesInFileChanges(changedFiles)),
    [changedFiles, serverCaseIssues]
  )

  const {
    handleStage,
    handleUnstage,
    handleDiscard,
    handleDiscardAll,
    handleStageAll,
    handleUnstageAll,
    handleFixCaseIssues,
    handleCommitSubmit,
    handleStashSubmit,
    handleCreatePatch,
    handleIgnore,
    handleCreateFileSubmit,
    flushPendingStageOps,
    inProgressConflict,
    isAbortingConflict,
    handleAbortConflict,
  } = useCommitPanelActions({
    repo,
    files: changes?.files || [],
    caseIssues: activeCaseIssues,
    stagedFiles,
    unstagedFiles,
    onOptimisticFilesChange: handleOptimisticFilesChange,
    pendingStageCountRef,
    commitSummary,
    setCommitSummary,
    commitDesc,
    setCommitDesc,
    amendCommit,
    setAmendCommit,
    skipGitHooks,
    pushAfterCommit,
    setIsCommitting,
    stashTitle,
    setStashTitle,
    stashDesc,
    setStashDesc,
    setIsStashing,
    newFileDialog,
    setNewFileDialog,
    reloadDiff,
    onRefresh,
    onCommitSuccess,
    onSelect,
    notify,
    confirm,
  })

  // AI commit message composer
  const { aiComposing, handleAiCompose } = useWorktreeAiCompose({
    repo,
    stagedFiles,
    unstagedFiles,
    setCommitSummary,
    setCommitDesc,
    notify,
  })

  // File & Folder Context Menus
  const { handleFileContextMenu, handleFolderContextMenu } = useCommitPanelContextMenus({
    repo,
    commit,
    isWorktree,
    changedFiles,
    openPaths,
    toggleFolder,
    handleStage,
    handleUnstage,
    handleDiscard,
    handleIgnore,
    handleCreatePatch,
    reloadDiff,
    flushPendingStageOps,
    onRefresh,
    onOpenFileHistory,
    onOpenFileBlame,
    onSelect,
    setNewFileDialog,
    setContextMenu,
    notify,
  })

  // Worktree keyboard shortcuts & list navigation
  const handleFocusCommitMessage = useCallback(() => {
    setBottomTab('commit')
    setOpenCommit(true)
    window.requestAnimationFrame(() => {
      commitSummaryRef.current?.focus({ preventScroll: false })
      commitSummaryRef.current?.select()
    })
  }, [])

  const hasBottomContent = bottomTab === 'stash' ? Boolean(stashTitle.trim() || stashDesc.trim()) : Boolean(commitSummary.trim() || commitDesc.trim())
  const expandBottomCommit = isWorktree && worktreeLayout === 'split' && !openUnstaged && !openStaged && openCommit && hasBottomContent

  const { handlePanelKeyDown } = useWorktreeShortcuts({
    panelRef,
    isWorktree,
    hasUnstagedFiles: unstagedFiles.length > 0,
    hasStagedFiles: stagedFiles.length > 0,
    onStageAll: handleStageAll,
    onUnstageAll: handleUnstageAll,
    onFocusCommitMessage: handleFocusCommitMessage,
    onToggleLayout: () => handleToggleLayout(worktreeLayout === 'split' ? 'unified' : 'split'),
    onAiCompose: () => {
      setBottomTab('commit')
      setOpenCommit(true)
      void handleAiCompose()
    },
  })

  const handleAllFilesLoaded = useCallback((files: GitFileChange[]) => {
    setAllFiles(files)
    setOpenPaths((prev) => mergeOpenPathsForFiles(prev, files, expandDefaultRef.current, selectedPathRef.current))
  }, [])

  const handleSelectFromAllFiles = useCallback(
    (path: string, status: string) => {
      setView('all')
      onSelect(path, status)
    },
    [onSelect, setView]
  )

  return (
    <aside
      ref={panelRef}
      data-git-find="files"
      data-git-tree
      data-git-tree-root
      className="@container/tree-panel relative z-20 flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-l border-line bg-panel outline-none"
      style={{ width: `var(--git-tree-w, ${width}px)` }}
      aria-label={panelTitle}
      tabIndex={-1}
      onKeyDown={handlePanelKeyDown}
    >
      {/* Single Clean Top Header & View Options Menu */}
      <CommitPanelHeader
        panelTitle={panelTitle}
        badgeCount={badgeCount}
        changes={changes}
        selectedPath={selectedPath}
        onLocateCurrentFile={handleFocusSelectedFile}
        isWorktree={isWorktree}
        worktreeLayout={worktreeLayout}
        onToggleLayout={handleToggleLayout}
        fileQuery={fileQuery}
        setFileQuery={setFileQuery}
        view={view}
        setView={setView}
        canExpand={canExpand}
        allOpen={allOpen}
        onToggleExpandAll={() => {
          const next = !allOpen
          setExpandDefault(next)
          setOpenPaths(next ? new Set(folders) : new Set())
        }}
        onClose={onClose}
        conflictFileCount={conflictFileCount}
        conflictFileResolutions={conflictFileResolutions}
        filterConflicts={filterConflicts}
        setConflictsOnly={(next) => {
          setConflictsOnly(next)
          if (!next) setSelectedSeverities([])
        }}
        selectedSeverities={selectedSeverities}
        onSeverityChange={setSelectedSeverities}
        mrNumber={mrDetail?.number}
        mrProvider={mrDetail?.provider}
        onOpenMrView={onOpenMrView}
        hideAllFilesView={Boolean(diffRequest)}
        repo={repo}
        commitHash={commit.hash}
        diffRequest={diffRequest}
      />
      {subHeaderSlot}

      {/* Main Content Area */}
      {error ? (
        <p className="m-0 px-3 py-2 text-xs text-fail">{error}</p>
      ) : !changes || (view === 'all' && !allFiles) ? (
        <div className="flex flex-col gap-2 px-3 py-2" aria-hidden>
          <div className="h-7 rounded-md bg-[color-mix(in_oklab,var(--ink)_8%,transparent)]" />
          <div className="h-7 rounded-md bg-[color-mix(in_oklab,var(--ink)_8%,transparent)]" />
          <div className="h-7 rounded-md bg-[color-mix(in_oklab,var(--ink)_8%,transparent)]" />
        </div>
      ) : isWorktree && worktreeLayout === 'split' ? (
        <WorktreeFileSections
          openUnstaged={openUnstaged}
          setOpenUnstaged={setOpenUnstaged}
          openStaged={openStaged}
          setOpenStaged={setOpenStaged}
          unstagedFiles={unstagedFiles}
          stagedFiles={stagedFiles}
          filteredUnstagedFiles={filteredUnstagedFiles}
          filteredStagedFiles={filteredStagedFiles}
          unstagedQuery={unstagedQuery}
          setUnstagedQuery={setUnstagedQuery}
          stagedQuery={stagedQuery}
          setStagedQuery={setStagedQuery}
          handleStageAll={handleStageAll}
          handleUnstageAll={handleUnstageAll}
          view={view}
          selectedPath={selectedPath}
          selectedScope={selectedScope}
          conflictCounts={conflictCounts}
          onSelect={onSelect}
          handleFileContextMenu={handleFileContextMenu}
          handleFolderContextMenu={handleFolderContextMenu}
          handleStage={handleStage}
          handleUnstage={handleUnstage}
          handleDiscard={handleDiscard}
          handleDiscardAll={handleDiscardAll}
          repo={repo}
          openPaths={openPaths}
          toggleFolder={toggleFolder}
          setFolderOpen={setFolderOpen}
          isSearching={isSearching}
          collapseEmptyFill={expandBottomCommit}
        />
      ) : (view === 'all' ? !filteredAllFiles?.length : !filteredChangedFiles.length) ? (
        <CommitSearchFallbackEmpty
          repo={repo}
          commitHash={commit.hash}
          query={fileQuery}
          canFallbackAllFiles={!isWorktree && !diffRequest && view !== 'all' && !filterConflicts}
          allFiles={allFiles}
          onAllFilesLoaded={handleAllFilesLoaded}
          onSelectFromAllFiles={handleSelectFromAllFiles}
          onSwitchToAllFiles={() => setView('all')}
          fallbackTitle={
            fileNeedle ? t('git.sidebar.noMatches') : diffRequest ? t('git.operations.branchCompareNoChanges') || t('git.commit.noChanges') : t('git.commit.noChanges')
          }
          fallbackMessage={fileNeedle ? t('git.sidebar.noMatchesHint') : diffRequest ? '' : t('git.commit.noChangesMsg')}
        />
      ) : view === 'path' ? (
        <VirtualList
          key="path"
          count={pathRows.length}
          rowHeight={28}
          getRowId={(index) => pathRows[index].id}
          aria-label={t('git.commit.pathListAria')}
          renderRow={(index) => {
            const row = pathRows[index]
            return (
              <PathRows
                groups={[row.group]}
                headerOnly={row.header}
                fileOnly={!row.header}
                selected={selectedPath}
                conflictCounts={conflictCounts}
                conflictFileResolutions={conflictFileResolutions}
                onSelect={onSelect}
                onFileContextMenu={handleFileContextMenu}
                onFolderContextMenu={handleFolderContextMenu}
                isWorktree={isWorktree}
                onStage={handleStage}
                onUnstage={handleUnstage}
                onDiscard={handleDiscard}
                repo={repo}
              />
            )
          }}
        />
      ) : (
        <VirtualList
          key={view}
          count={treeRows.length}
          rowHeight={28}
          getRowId={(index) => treeRows[index].node.path}
          aria-label={t(view === 'all' ? 'git.commit.allFilesAria' : 'git.commit.treeAria')}
          renderRow={(index) => {
            const row = treeRows[index]
            return (
              <TreeRows
                nodes={[row.node]}
                depth={row.depth}
                parentId={row.parentId}
                counts={treeCounts}
                open={openPaths}
                selected={selectedPath}
                conflictCounts={conflictCounts}
                conflictFileResolutions={conflictFileResolutions}
                onToggle={toggleFolder}
                onSetOpen={setFolderOpen}
                onSelect={onSelect}
                onFileContextMenu={handleFileContextMenu}
                onFolderContextMenu={handleFolderContextMenu}
                isWorktree={isWorktree}
                onStage={handleStage}
                onUnstage={handleUnstage}
                onDiscard={handleDiscard}
                isSearching={isSearching}
                recursive={false}
                repo={repo}
              />
            )
          }}
        />
      )}

      {/* Case-sensitivity warning bar on macOS / case-colliding index */}
      {isWorktree && <CaseSensitivityBanner issues={activeCaseIssues} onFix={handleFixCaseIssues} />}

      {/* Panel 3: Commit & Stash Panel (Image 3 & 4) */}
      {isWorktree && (
        <GitCommitBox
          openCommit={openCommit}
          setOpenCommit={setOpenCommit}
          bottomTab={bottomTab}
          setBottomTab={setBottomTab}
          commitSettingsBtnRef={commitSettingsBtnRef}
          pushAfterCommit={pushAfterCommit}
          skipGitHooks={skipGitHooks}
          setCommitSettingsAnchor={setCommitSettingsAnchor}
          commitSummary={commitSummary}
          setCommitSummary={setCommitSummary}
          commitDesc={commitDesc}
          setCommitDesc={setCommitDesc}
          commitSummaryRef={commitSummaryRef}
          commitDescRef={commitDescRef}
          handleCommitSubmit={handleCommitSubmit}
          handleAiCompose={() => void handleAiCompose()}
          aiComposing={aiComposing}
          isCommitting={isCommitting}
          amendCommit={amendCommit}
          setAmendCommit={setAmendCommit}
          stagedFiles={stagedFiles}
          unstagedFiles={unstagedFiles}
          stashTitle={stashTitle}
          setStashTitle={setStashTitle}
          stashDesc={stashDesc}
          setStashDesc={setStashDesc}
          stashDescRef={stashDescRef}
          handleStashSubmit={handleStashSubmit}
          isStashing={isStashing}
          inProgressConflict={inProgressConflict}
          isAbortingConflict={isAbortingConflict}
          handleAbortConflict={handleAbortConflict}
          expandToFill={expandBottomCommit}
        />
      )}

      {!isWorktree ? footerSlot : null}
      <CommitPanelOverlays
        commitSettingsAnchor={commitSettingsAnchor}
        setCommitSettingsAnchor={setCommitSettingsAnchor}
        commitSettingsBtnRef={commitSettingsBtnRef}
        pushAfterCommit={pushAfterCommit}
        setPushAfterCommit={setPushAfterCommit}
        skipGitHooks={skipGitHooks}
        setSkipGitHooks={setSkipGitHooks}
        contextMenu={contextMenu}
        setContextMenu={setContextMenu}
        newFileDialog={newFileDialog}
        setNewFileDialog={setNewFileDialog}
        onSubmitNewFile={handleCreateFileSubmit}
      />
    </aside>
  )
}

export const GitCommitPanel = memo(GitCommitPanelInner, areCommitPanelPropsEqual)
