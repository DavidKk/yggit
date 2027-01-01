'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuCodeXml, LuColumns2, LuEye, LuFileClock, LuFileText, LuFingerprint, LuGitCompareArrows, LuListTree, LuRows3 } from 'react-icons/lu'

import { CodeSelectionMarkBar } from '@/components/git/diff/CodeSelectionMarkBar'
import {
  alignFile,
  buildFileChangeMarkers,
  collectDiffChangeBlocks,
  countChanges,
  fileStatus,
  HunkBlock,
  isBoolean,
  isPane,
  isViewport,
  LoadMoreSegmentBar,
  type Mode,
  PlainRows,
  SplitRows,
  type Viewport,
} from '@/components/git/diff/DiffViewHelpers'
import { type DiffHeaderViewMode, GitFileDiffHeader } from '@/components/git/diff/GitFileDiffHeader'
import { GitMergeConflictBody } from '@/components/git/diff/GitMergeConflictBody'
import { useOptionalMarkedLines } from '@/components/git/diff/MarkedLinesContext'
import { MergePerspectiveBar } from '@/components/git/diff/MergePerspectiveBar'
import { useGitConflictComparison } from '@/components/git/diff/useGitConflictComparison'
import { useGitDiffFind } from '@/components/git/diff/useGitDiffFind'
import { useGitFileChanges } from '@/components/git/diff/useGitFileChanges'
import { useWorktreePartialActions } from '@/components/git/diff/useWorktreePartialActions'
import { WorktreeScopeBanner } from '@/components/git/diff/WorktreeDiffActions'
import { gitFileKind, isDualPanePreviewKind, isMediaBinaryKind, isPreviewableFileKind } from '@/components/git/fileKind'
import { GitFileBlameView } from '@/components/git/GitFileBlameView'
import { GitFileHistoryView } from '@/components/git/GitFileHistoryView'
import { type GitFilePane, GitFilePreview } from '@/components/git/GitFilePreview'
import { useGitFindShortcutLabel } from '@/components/git/gitFind'
import { GitFindBox } from '@/components/git/GitFindBox'
import type { useMrReviewThreads } from '@/components/git/hooks/useMrReviewThreads'
import { OutdatedThreadsBanner } from '@/components/git/mr/GitPaneReviewSlot'
import { MrDetailView } from '@/components/git/mr/MrDetailView'
import { useGitBlame } from '@/components/git/useGitBlame'
import { useT } from '@/components/i18n/LocaleProvider'
import { EmptyState, ScrollArea } from '@/components/sk'
import type { BranchComparisonDiffRequest } from '@/lib/git/branch-compare'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import type { MergeComparisonPerspective, PlatformMergeRequestDetail } from '@/lib/git/platform-mr-types'
import { type GitCommit } from '@/lib/git/types'
import { useGitUiPref } from '@/lib/git/ui-prefs'
import { cn } from '@/lib/utils'

type Props = {
  repo: string
  hash: string
  path: string
  status?: string
  worktreeScope?: 'unstaged' | 'staged'
  onWorktreeScopeChange?: (scope: 'unstaged' | 'staged') => void
  commit?: GitCommit
  commits?: GitCommit[]
  conflict?: MergeConflictRecord
  isConflictActive?: boolean
  onToggleConflict?: (active: boolean) => void
  onClose: () => void
  onPrevFile?: () => void
  onNextFile?: () => void
  fileIndex?: number
  fileCount?: number
  hasConflict?: boolean
  onOpenConflictView?: () => void
  initialTab?: 'diff' | 'history' | 'blame'
  onTabChange?: (tab: 'diff' | 'history' | 'blame') => void
  initialFileMode?: 'file' | 'diff'
  onFileModeChange?: (mode: 'file' | 'diff') => void
  conflictViewMode?: '3way' | 'remerge'
  onConflictViewModeChange?: (mode: '3way' | 'remerge') => void
  suppressAutoConflict?: boolean
  stickyConflictCheck?: boolean
  onStickyConflictResolved?: (hasConflict: boolean) => void
  onLocateCommit?: (hash: string) => void
  onOpenFileHistory?: (path: string) => void
  onOpenFileBlame?: (path: string) => void
  bothTouchedFiles?: string[]
  mrDetail?: PlatformMergeRequestDetail | null
  mrReviewState?: ReturnType<typeof useMrReviewThreads> | null
  onOpenMrView?: () => void
  onSelectConflictFile?: (path: string) => void
  diffRequest?: BranchComparisonDiffRequest | null
}

export function GitFileDiff({
  repo,
  hash,
  path,
  status = 'M',
  worktreeScope,
  onWorktreeScopeChange,
  commit,
  commits = [],
  conflict,
  isConflictActive,
  onToggleConflict,
  onClose,
  onPrevFile: _onPrevFile,
  onNextFile: _onNextFile,
  hasConflict,
  onOpenConflictView: _onOpenConflictView,
  initialTab,
  onTabChange,
  initialFileMode,
  onFileModeChange,
  conflictViewMode: conflictViewModeProp,
  onConflictViewModeChange,
  suppressAutoConflict = false,
  stickyConflictCheck = false,
  onStickyConflictResolved,
  onLocateCommit,
  onOpenFileHistory: _onOpenFileHistory,
  onOpenFileBlame: _onOpenFileBlame,
  bothTouchedFiles,
  mrDetail = null,
  mrReviewState = null,
  onOpenMrView,
  onSelectConflictFile,
  diffRequest = null,
}: Props) {
  const t = useT()
  const [tabInternal, setTabInternal] = useState<'diff' | 'history' | 'blame'>(initialTab || 'diff')
  const activeTab = initialTab ?? tabInternal
  const [mrTabSelected, setMrTabSelected] = useState(false)
  const [perspective, setPerspective] = useState<MergeComparisonPerspective>('merge-result')
  const fileMrReview = useMemo(() => (mrDetail ? (mrReviewState?.buildFileBridge(path) ?? null) : null), [mrDetail, mrReviewState, path])
  const { changes, hunks, error, loading, loadingMore, loadMoreContent } = useGitFileChanges(repo, hash, path, {
    perspective: diffRequest?.perspective ?? perspective,
    previewBase: diffRequest?.previewBase ?? mrDetail?.previewTargetTip,
    previewHead: diffRequest?.previewHead ?? mrDetail?.previewSourceTip,
  })

  useEffect(() => {
    setPerspective('merge-result')
    setMrTabSelected(false)
  }, [repo, hash, path])

  useEffect(() => {
    if (!mrDetail) setMrTabSelected(false)
  }, [mrDetail])

  useEffect(() => {
    if (initialTab) setTabInternal(initialTab)
  }, [initialTab])

  const kind = gitFileKind(path)
  const previewable = isPreviewableFileKind(kind)
  const [modeState, setModeState] = useState<{ key: string; value: Mode }>()
  const modeKey = `${hash}:${path}:${previewable}`
  const mode: Mode = initialFileMode ?? (modeState?.key === modeKey ? modeState.value : previewable ? 'file' : 'diff')
  const setMode = useCallback(
    (nextMode: Mode) => {
      setModeState({ key: modeKey, value: nextMode })
      onFileModeChange?.(nextMode)
    },
    [modeKey, onFileModeChange]
  )

  const {
    conflictActive,
    setConflictActive,
    isVirtualPreview,
    p1Hash,
    p2Hash,
    p1Commit,
    p2Commit,
    topology,
    conflictViewMode,
    setConflictViewMode,
    conflictRows,
    patchRows,
    regions,
    filteredCount,
    activeRegion,
    extraEditLines,
    severityFilter,
    setSeverityFilter,
    jumpToExtraEdit,
    activeRemergeTargetLine,
    activeResultTargetLine,
    activeResultSequence,
    conflictLoading,
    remergeLoading,
    conflictNavigation,
    remergeFiles,
    remergeRecord,
    stepConflict,
  } = useGitConflictComparison({
    repo,
    hash,
    path,
    commit,
    commits,
    isConflictActive,
    onToggleConflict,
    conflictViewMode: conflictViewModeProp,
    onConflictViewModeChange,
    preferConflict:
      !diffRequest &&
      !suppressAutoConflict &&
      activeTab === 'diff' &&
      Boolean(changes) &&
      ((mode === 'diff' && (hunks.length === 0 || Boolean(changes?.firstParentEmpty))) || Boolean(mrDetail?.previewConflictFiles?.includes(path))),
    stickyConflictCheck,
    onStickyConflictResolved,
    previewBase: mrDetail?.previewTargetTip,
    previewHead: mrDetail?.previewSourceTip,
  })

  const p1BlameMap = useGitBlame(repo, path, p1Hash)
  const p2BlameMap = useGitBlame(repo, path, p2Hash)
  const resultBlameMap = useGitBlame(repo, path, hash)

  const parentHash = hash === 'WORKTREE' ? 'HEAD' : `${hash}~1`
  const beforeRef = diffRequest ? changes?.mergeBaseHash || diffRequest.previewBase : parentHash
  const afterRef = diffRequest ? (diffRequest.previewHead === 'WORKTREE' ? 'HEAD' : diffRequest.previewHead) : hash
  const beforeBlameMap = useGitBlame(repo, path, beforeRef)
  const afterBlameMap = useGitBlame(repo, path, afterRef)
  const [wordWrap, setWordWrap] = useGitUiPref('diff.wordWrap', false, isBoolean)
  const [viewport, setViewport] = useGitUiPref('diff.viewport', 'group' as Viewport, isViewport)
  const paneKey = kind === 'svg' ? 'preview.svgPane' : 'preview.markdownPane'
  const [pane, setPane] = useGitUiPref(paneKey, 'preview' as GitFilePane, isPane)
  const mark = fileStatus(status, t)
  const StatusIcon = mark.Icon

  const currentView: DiffHeaderViewMode = useMemo(() => {
    if (mrTabSelected && mrDetail) return 'mr'
    if (activeTab === 'history') return 'history'
    if (activeTab === 'blame') return 'blame'
    return mode === 'file' ? 'file' : 'diff'
  }, [mrTabSelected, mrDetail, activeTab, mode])

  const handleOpenMrView = useCallback(() => setMrTabSelected(true), [])
  const handleConflictViewModeChange = useCallback(
    (nextMode: '3way' | 'remerge') => {
      setMrTabSelected(false)
      setConflictViewMode(nextMode)
    },
    [setConflictViewMode]
  )

  const handleViewChange = useCallback(
    (nextView: string) => {
      const v = nextView as DiffHeaderViewMode
      if (v === 'mr') {
        setMrTabSelected(true)
        return
      }
      setMrTabSelected(false)
      if (v === 'file') {
        setMode('file')
        setTabInternal('diff')
        onTabChange?.('diff')
      } else if (v === 'diff') {
        setMode('diff')
        setTabInternal('diff')
        onTabChange?.('diff')
      } else if (v === 'history') {
        setTabInternal('history')
        onTabChange?.('history')
      } else if (v === 'blame') {
        setTabInternal('blame')
        onTabChange?.('blame')
      }
    },
    [setMode, onTabChange]
  )

  const modeItems = useMemo(
    () => [
      { id: 'file' as const, label: t('git.diff.fileView'), icon: <LuFileText />, panelId: 'git-file-view' },
      { id: 'diff' as const, label: t('git.diff.diffView'), icon: <LuGitCompareArrows />, panelId: 'git-diff-view' },
      { id: 'history' as const, label: t('git.operations.fileHistory') || 'File History', icon: <LuFileClock />, panelId: 'git-history-view' },
      { id: 'blame' as const, label: t('git.operations.fileBlame') || 'File Blame', icon: <LuFingerprint />, panelId: 'git-blame-view' },
    ],
    [t]
  )
  const hasMergePerspectives = !diffRequest && (Boolean(commit && commit.parents.length >= 2) || Boolean(mrDetail?.previewTargetTip && mrDetail?.previewSourceTip))
  const fileConflictKnown = Boolean(
    hasConflict || conflict?.hasConflict || remergeRecord?.hasConflict || remergeFiles.includes(path) || mrDetail?.previewConflictFiles?.includes(path) || regions.length > 0
  )
  const isBothTouched = Boolean(bothTouchedFiles?.includes(path) || mrDetail?.previewConflictFiles?.includes(path))
  const headerPerspectiveBar = (
    <MergePerspectiveBar
      visible={hasMergePerspectives && (currentView === 'diff' || (conflictActive && currentView !== 'mr'))}
      value={conflictActive ? 'remerge-3way' : perspective}
      loading={loading}
      onChange={(next) => {
        setMrTabSelected(false)
        setPerspective(next)
        if (next === 'remerge-3way') {
          setConflictActive(true)
        } else if (conflictActive) {
          setConflictActive(false)
        }
      }}
    />
  )
  const paneItems = useMemo(
    () => [
      { id: 'preview' as const, label: t('git.diff.preview'), icon: <LuEye /> },
      { id: 'code' as const, label: t('git.diff.source'), icon: <LuCodeXml /> },
    ],
    [t]
  )
  const viewportItems = useMemo(
    () => [
      { id: 'group' as const, label: t('git.diff.grouped'), icon: <LuListTree /> },
      { id: 'full' as const, label: t('git.diff.full'), icon: <LuRows3 /> },
      { id: 'split' as const, label: t('git.diff.split'), icon: <LuColumns2 /> },
    ],
    [t]
  )
  const resolvedKind = gitFileKind(path, changes?.contentBinary === true)
  const showDiffViewports = resolvedKind === 'text' || isDualPanePreviewKind(resolvedKind)

  const partial = useWorktreePartialActions({
    repo,
    hash,
    path,
    status,
    conflictActive,
    changes,
    baseHunks: hunks,
    externalScope: worktreeScope,
    onExternalScopeChange: onWorktreeScopeChange,
  })
  const activeHunks = partial.displayHunks
  const effectiveWorktreeScope = partial.enabled ? partial.scope : worktreeScope
  const showFilePane = isDualPanePreviewKind(resolvedKind) && (currentView === 'file' || (currentView === 'diff' && viewport === 'group' && activeHunks.length === 0))
  useEffect(() => {
    if (!loading && partial.enabled && (partial.unstagedCount > 0 || partial.stagedCount > 0) && worktreeScope && worktreeScope !== partial.scope) {
      onWorktreeScopeChange?.(partial.scope)
    }
  }, [loading, onWorktreeScopeChange, partial.enabled, partial.scope, partial.stagedCount, partial.unstagedCount, worktreeScope])
  const useStagedContent = partial.enabled && partial.scope === 'staged' && (typeof changes?.stagedContent === 'string' || Boolean(changes?.stagedContentMissing))
  const displayContent = useStagedContent ? changes?.stagedContent : changes?.content
  const displayContentMissing = useStagedContent ? Boolean(changes?.stagedContentMissing) : changes?.contentMissing === true

  const counts = useMemo(() => countChanges(activeHunks), [activeHunks])
  const fileChangeMarkers = useMemo(() => buildFileChangeMarkers(activeHunks), [activeHunks])
  const aligned = useMemo(() => alignFile(displayContent, displayContentMissing, activeHunks), [displayContent, displayContentMissing, activeHunks])

  const sectionRef = useRef<HTMLElement>(null)
  const diffContainerRef = useRef<HTMLDivElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const findShortcut = useGitFindShortcutLabel()
  const lineMarks = useOptionalMarkedLines()
  const autoExpandedKeyRef = useRef('')

  useEffect(() => {
    if (loading || !lineMarks || lineMarks.ranges.length === 0) return
    const checkKey = `${hash}:${path}`
    if (mode === 'diff' && viewport === 'group' && activeHunks.length > 0 && aligned.length > 0 && autoExpandedKeyRef.current !== checkKey) {
      const hasAllInHunks = lineMarks.ranges.every((r) =>
        activeHunks.some((h) =>
          h.lines.some((line) => {
            const side = line.kind === 'del' ? 'L' : 'R'
            const no = side === 'L' ? line.oldNo : (line.newNo ?? line.oldNo)
            return side === r.side && no !== undefined && no >= r.start && no <= r.end
          })
        )
      )
      if (!hasAllInHunks) {
        autoExpandedKeyRef.current = checkKey
        setViewport('full')
        return
      }
    }
    autoExpandedKeyRef.current = checkKey
    lineMarks.notifyContentReady(sectionRef.current)
  }, [activeHunks, aligned.length, hash, lineMarks, loading, mode, path, setViewport, viewport])

  const { showFind, setShowFind, findQuery, setFindQuery, matchIndex, needle, matches, stepMatch } = useGitDiffFind({
    repo,
    path,
    mode,
    viewport,
    content: displayContent,
    aligned,
    hunks: activeHunks,
    sectionRef,
    diffContainerRef,
    findInputRef,
  })

  const hunkOffsets = useMemo(() => {
    const offsets: number[] = []
    let acc = 0
    for (const hunk of activeHunks) {
      offsets.push(acc)
      acc += hunk.lines.length
    }
    return offsets
  }, [activeHunks])

  const fullChangeBlocks = useMemo(() => collectDiffChangeBlocks(aligned.length, (i) => aligned[i].kind === 'add' || aligned[i].kind === 'del'), [aligned])

  const groupChangeBlocks = useMemo(
    () =>
      activeHunks.flatMap((hunk, hIdx) => {
        const offset = hunkOffsets[hIdx] ?? 0
        return collectDiffChangeBlocks(hunk.lines.length, (i) => hunk.lines[i].kind === 'add' || hunk.lines[i].kind === 'del').map((block) => ({
          lineIndex: offset + block.lineIndex,
          count: block.count,
        }))
      }),
    [activeHunks, hunkOffsets]
  )

  const activeChangeBlocks = useMemo(() => {
    if (mode === 'file') return fileChangeMarkers.blocks
    if (viewport === 'full' || viewport === 'split') return fullChangeBlocks
    return groupChangeBlocks
  }, [mode, fileChangeMarkers.blocks, viewport, fullChangeBlocks, groupChangeBlocks])

  const [changeNavigation, setChangeNavigation] = useState({ index: 0, sequence: 1 })
  const activeChangeLineIndex = changeNavigation.sequence > 0 ? activeChangeBlocks[changeNavigation.index]?.lineIndex : undefined

  useEffect(() => {
    setChangeNavigation({ index: 0, sequence: 1 })
  }, [path, hash, viewport])

  const stepChange = useCallback(
    (delta: number) => {
      if (activeChangeBlocks.length === 0) return
      setChangeNavigation((previous) => ({
        index: (previous.index + delta + activeChangeBlocks.length) % activeChangeBlocks.length,
        sequence: previous.sequence + 1,
      }))
    },
    [activeChangeBlocks]
  )

  useEffect(() => {
    if (activeChangeLineIndex === undefined || changeNavigation.sequence === 0) return
    diffContainerRef.current?.querySelector(`[data-diff-line-idx="${activeChangeLineIndex}"]`)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [activeChangeLineIndex, changeNavigation.sequence])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'F7' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'j'))) {
        e.preventDefault()
        stepChange(e.shiftKey ? -1 : 1)
      } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'k')) {
        e.preventDefault()
        stepChange(-1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [stepChange])

  const activeLineIndex = showFind && needle && matches.length > 0 ? matches[matchIndex] : activeChangeLineIndex

  const loadingBar = (
    <div className="flex flex-col gap-2 px-3 py-2" aria-hidden>
      {['w-full', 'w-full', 'w-2/3'].map((widthClass, idx) => (
        <div key={idx} className={cn('h-4 rounded-md bg-[color-mix(in_oklab,var(--ink)_8%,transparent)]', widthClass)} />
      ))}
    </div>
  )

  return (
    <section
      ref={sectionRef}
      tabIndex={0}
      onPointerDown={(event) => {
        if (!(event.target as Element).closest('button,input,textarea,a,[data-git-find="code"]')) sectionRef.current?.focus({ preventScroll: true })
      }}
      data-git-find="diff"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-panel outline-none"
      aria-label={t('git.diff.aria')}
    >
      <CodeSelectionMarkBar containerRef={sectionRef} repoId={repo} branch={mrDetail?.sourceBranch} commitHash={hash} />
      <GitFileDiffHeader
        path={path}
        statusIcon={<StatusIcon className={cn('size-4 shrink-0', mark.className)} aria-label={mark.label} />}
        counts={counts}
        commit={commit}
        conflictActive={conflictActive}
        conflictViewMode={conflictViewMode}
        onConflictViewModeChange={handleConflictViewModeChange}
        currentView={currentView}
        onViewChange={handleViewChange}
        modeItems={modeItems}
        wordWrap={wordWrap}
        onWordWrapChange={setWordWrap}
        showDiffViewports={showDiffViewports}
        viewport={viewport}
        onViewportChange={setViewport}
        viewportItems={viewportItems}
        headerPerspectiveBar={headerPerspectiveBar}
        partialEnabled={partial.enabled}
        partialScope={partial.scope}
        partialHasBothScopes={partial.hasBothScopes}
        partialHasChanges={activeHunks.length > 0}
        onPartialScopeChange={partial.setScope}
        showFilePane={showFilePane}
        resolvedKind={resolvedKind}
        pane={pane}
        onPaneChange={setPane}
        paneItems={paneItems}
        regions={regions}
        extraEditLines={extraEditLines}
        severityFilter={severityFilter}
        onSeverityFilterChange={setSeverityFilter}
        onJumpToExtraEdit={() => {
          if (conflictViewMode === 'remerge') setConflictViewMode('3way')
          jumpToExtraEdit()
        }}
        filteredCount={filteredCount}
        conflictNavigationIndex={conflictNavigation.index}
        conflictLoading={conflictLoading}
        activeChangeBlocksCount={activeChangeBlocks.length}
        changeNavigationIndex={changeNavigation.index}
        loading={loading}
        onStepConflict={stepConflict}
        onStepChange={stepChange}
        showFind={showFind}
        findShortcut={findShortcut}
        findInputRef={findInputRef}
        onToggleFind={() => setShowFind((prev) => !prev)}
        showConflictToggle={!diffRequest && (fileConflictKnown || Boolean(commit && commit.parents.length > 1) || hasMergePerspectives)}
        fileConflictKnown={fileConflictKnown}
        onToggleConflict={() => {
          if (fileConflictKnown || conflictActive) {
            setMrTabSelected(false)
            setConflictActive(!conflictActive)
          }
        }}
        hasMrDetail={Boolean(mrDetail)}
        bothTouched={isBothTouched}
        onOpenMrView={onOpenMrView ?? handleOpenMrView}
        onClose={onClose}
      />
      {!conflictActive && currentView === 'diff' ? <WorktreeScopeBanner enabled={partial.enabled} scope={partial.scope} hasChanges={activeHunks.length > 0} /> : null}
      {!conflictActive && currentView === 'diff' && viewport !== 'split' && fileMrReview && fileMrReview.outdatedThreads.length > 0 ? (
        <OutdatedThreadsBanner
          threads={fileMrReview.outdatedThreads}
          currentUsername={fileMrReview.currentUsername}
          onReplyThread={fileMrReview.onReplyThread}
          onToggleResolve={fileMrReview.onToggleResolve}
          onEditNote={fileMrReview.onEditNote}
          onDeleteNote={fileMrReview.onDeleteNote}
        />
      ) : null}

      {/* Floating Find Box in Detail View */}
      {showFind && !conflictActive && !(mode === 'diff' && viewport === 'split') ? (
        <div className="absolute top-12 right-4 z-30">
          <GitFindBox
            inputRef={findInputRef}
            value={findQuery}
            onChange={setFindQuery}
            onClose={() => setShowFind(false)}
            onPrev={() => stepMatch(-1)}
            onNext={() => stepMatch(1)}
            current={matchIndex}
            total={matches.length}
            placeholder={t('git.diff.searchPlaceholder') || 'Search code or diff…'}
            ariaLabel={t('git.diff.searchContent') || 'Search code or diff'}
          />
        </div>
      ) : null}

      {currentView === 'mr' && mrDetail ? (
        <MrDetailView
          detail={mrDetail}
          threads={mrReviewState?.threads}
          threadsLoading={mrReviewState?.loading}
          currentUsername={mrReviewState?.currentUsername}
          onJumpToInlineThread={(thread) => {
            const targetPath = thread.position?.filePath
            setMrTabSelected(false)
            if (targetPath && targetPath !== path && onSelectConflictFile) {
              onSelectConflictFile(targetPath)
            }
          }}
          onReplyThread={mrReviewState ? (threadId, body) => mrReviewState.postComment({ body, replyToThreadId: threadId }) : undefined}
          onToggleResolveThread={mrReviewState?.toggleResolveThread}
          onEditNote={mrReviewState?.editNote}
          onDeleteNote={mrReviewState?.deleteNote}
          onPostGeneralComment={mrReviewState ? (body) => mrReviewState.postComment({ body }) : undefined}
          onApprove={mrReviewState?.approveMr}
          approving={mrReviewState?.approving}
          showConflictFiles={false}
          showTopBar={false}
          onOpenConflictFile={(conflictPath) => {
            setMrTabSelected(false)
            if (conflictPath !== path && onSelectConflictFile) {
              onSelectConflictFile(conflictPath)
              return
            }
            setConflictActive(true)
          }}
        />
      ) : activeTab === 'history' ? (
        <GitFileHistoryView
          repo={repo}
          path={path}
          currentHash={hash}
          viewport={viewport === 'full' ? 'full' : 'group'}
          wordWrap={wordWrap}
          searchQuery={findQuery}
          onLocateCommit={onLocateCommit}
        />
      ) : activeTab === 'blame' ? (
        <GitFileBlameView repo={repo} path={path} hash={hash} wordWrap={wordWrap} searchNeedle={needle} onLocateCommit={onLocateCommit} />
      ) : conflictActive ? (
        <GitMergeConflictBody
          repo={repo}
          hash={hash}
          path={path}
          commit={commit}
          conflictActive={conflictActive}
          conflictViewMode={conflictViewMode}
          topology={topology}
          p1Hash={p1Hash}
          p2Hash={p2Hash}
          p1Commit={p1Commit}
          p2Commit={p2Commit}
          activeRegion={activeRegion}
          conflictRows={conflictRows}
          patchRows={patchRows}
          conflictLoading={conflictLoading}
          remergeLoading={remergeLoading}
          activeResultTargetLine={activeResultTargetLine}
          activeResultSequence={activeResultSequence}
          activeRemergeTargetLine={activeRemergeTargetLine}
          conflictNavigationSequence={conflictNavigation.sequence}
          wordWrap={wordWrap}
          p1BlameMap={p1BlameMap}
          p2BlameMap={p2BlameMap}
          resultBlameMap={resultBlameMap}
          isVirtualPreview={isVirtualPreview}
          previewTargetLabel={mrDetail?.targetBranch}
          previewSourceLabel={mrDetail?.sourceBranch}
          mrReview={fileMrReview}
        />
      ) : error ? (
        <p className="m-0 px-3 py-2 text-xs text-fail">{error}</p>
      ) : loading ||
        (!conflictActive &&
          !suppressAutoConflict &&
          mode === 'diff' &&
          Boolean(p1Hash && p2Hash && path) &&
          remergeLoading &&
          (hunks.length === 0 || Boolean(changes?.firstParentEmpty))) ? (
        loadingBar
      ) : mode === 'file' ? (
        <div id="git-file-view" ref={diffContainerRef} role="tabpanel" aria-label={t('git.diff.fileView')} className="flex min-h-0 flex-1 flex-col">
          <GitFilePreview
            kind={resolvedKind}
            repo={repo}
            hash={hash}
            path={path}
            worktreeScope={effectiveWorktreeScope}
            content={displayContent}
            missing={displayContentMissing}
            binary={changes?.contentBinary === true}
            truncated={!useStagedContent && changes?.contentTruncated === true}
            loadingMore={loadingMore}
            onLoadMore={() => void loadMoreContent()}
            pane={pane}
            searchNeedle={needle}
            activeLineIndex={activeLineIndex}
            changeMarkers={fileChangeMarkers}
            mrReview={fileMrReview}
          />
        </div>
      ) : isMediaBinaryKind(resolvedKind) ? (
        <div id="git-diff-view" role="tabpanel" aria-label={t('git.diff.diffView')} className="flex min-h-0 flex-1 flex-col">
          {!displayContentMissing && <p className="m-0 border-b border-line px-3 py-2 text-xs text-ink-soft">{t('git.diff.imagePreviewNote')}</p>}
          <GitFilePreview kind={resolvedKind} repo={repo} hash={hash} path={path} worktreeScope={effectiveWorktreeScope} missing={displayContentMissing} binary />
        </div>
      ) : changes?.contentBinary && resolvedKind === 'binary' ? (
        <EmptyState density="panel" className="flex-1 h-full min-h-0" title={t('git.diff.cannotPreview')} message={t('git.diff.binary')} />
      ) : viewport === 'group' && activeHunks.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <p className="m-0 border-b border-line p-2 text-xs text-ink-soft">{t('git.diff.noTextDiff')}</p>
          <GitFilePreview
            kind={resolvedKind}
            repo={repo}
            hash={hash}
            path={path}
            worktreeScope={effectiveWorktreeScope}
            content={displayContent}
            missing={displayContentMissing}
            binary={changes?.contentBinary}
            truncated={!useStagedContent && changes?.contentTruncated}
            loadingMore={loadingMore}
            onLoadMore={() => void loadMoreContent()}
            pane={pane}
            searchNeedle={needle}
            activeLineIndex={activeLineIndex}
            mrReview={fileMrReview}
          />
        </div>
      ) : (viewport === 'full' || viewport === 'split') && aligned.length === 0 ? (
        <EmptyState density="panel" className="flex-1 h-full min-h-0" title={t('git.diff.noChanges')} message={t('git.diff.noTextDiff')} />
      ) : viewport === 'split' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <SplitRows
            rows={aligned}
            path={path}
            activeIndex={activeChangeLineIndex}
            targetSequence={changeNavigation.sequence}
            wordWrap={wordWrap}
            beforeBlameMap={beforeBlameMap}
            afterBlameMap={afterBlameMap}
            repoId={repo}
            mrReview={fileMrReview}
          />
          {changes?.contentTruncated ? <LoadMoreSegmentBar content={changes.content} loadingMore={loadingMore} onLoadMore={() => void loadMoreContent()} /> : null}
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1" indicator={wordWrap ? 'vertical' : 'both'} reserveGutter={false}>
          <div
            id="git-diff-view"
            ref={diffContainerRef}
            role="tabpanel"
            aria-label={t('git.diff.diffView')}
            className={cn('font-mono text-xs leading-5 pb-[calc(100vh-140px)]', wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max')}
          >
            {viewport === 'full' ? (
              <>
                <PlainRows
                  rows={aligned}
                  path={path}
                  hunks={activeHunks}
                  activeIndex={activeLineIndex}
                  searchNeedle={needle}
                  wordWrap={wordWrap}
                  blameMap={afterBlameMap}
                  partialActions={partial.actions}
                  repoId={repo}
                  mrReview={fileMrReview}
                />
                {!useStagedContent && changes?.contentTruncated ? (
                  <LoadMoreSegmentBar content={changes.content} loadingMore={loadingMore} onLoadMore={() => void loadMoreContent()} />
                ) : null}
              </>
            ) : (
              activeHunks.map((hunk, hunkIndex) => (
                <div key={`${hunk.header}:${hunkIndex}`} className={hunkIndex > 0 ? 'border-t border-line' : undefined}>
                  <HunkBlock
                    hunk={hunk}
                    path={path}
                    hunkIndex={hunkIndex}
                    lineOffset={hunkOffsets[hunkIndex]}
                    activeIndex={activeLineIndex}
                    searchNeedle={needle}
                    wordWrap={wordWrap}
                    blameMap={afterBlameMap}
                    partialActions={partial.actions}
                    repoId={repo}
                    mrReview={fileMrReview}
                  />
                </div>
              ))
            )}
            {changes?.truncated ? <p className="m-0 px-3 py-2 font-sans text-ink-soft">{t('git.diff.truncated')}</p> : null}
          </div>
        </ScrollArea>
      )}
    </section>
  )
}
