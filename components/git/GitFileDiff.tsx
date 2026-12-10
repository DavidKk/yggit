'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LuAlignLeft,
  LuChevronDown,
  LuChevronUp,
  LuCodeXml,
  LuColumns2,
  LuEye,
  LuFileClock,
  LuFileCode,
  LuFileText,
  LuFingerprint,
  LuGitCompareArrows,
  LuGitMerge,
  LuListTree,
  LuRows3,
  LuSearch,
  LuUser,
  LuWrapText,
  LuX,
} from 'react-icons/lu'

import { ConflictDiagnosticBanner } from '@/components/git/diff/ConflictDiagnosticBanner'
import { ConflictTrunkContextBanner } from '@/components/git/diff/ConflictTrunkContextBanner'
import {
  alignFile,
  buildFileChangeMarkers,
  collectDiffChangeBlocks,
  countChanges,
  CountMarks,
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
import { useGitConflictComparison } from '@/components/git/diff/useGitConflictComparison'
import { useGitDiffFind } from '@/components/git/diff/useGitDiffFind'
import { useGitFileChanges } from '@/components/git/diff/useGitFileChanges'
import { useWorktreePartialActions } from '@/components/git/diff/useWorktreePartialActions'
import { WorktreeScopeBanner, WorktreeScopeControl } from '@/components/git/diff/WorktreeDiffActions'
import { gitFileKind } from '@/components/git/fileKind'
import { GitCodePane } from '@/components/git/GitCodePane'
import { GitFileBlameView } from '@/components/git/GitFileBlameView'
import { GitFileHistoryView } from '@/components/git/GitFileHistoryView'
import { type GitFilePane, GitFilePreview } from '@/components/git/GitFilePreview'
import { useGitFindShortcutLabel } from '@/components/git/gitFind'
import { GitFindBox } from '@/components/git/GitFindBox'
import { useGitBlame } from '@/components/git/useGitBlame'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, EmptyState, ScrollArea, SegmentedNav, Tooltip } from '@/components/sk'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { GIT_WORKTREE_HASH, type GitCommit } from '@/lib/git/types'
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
}: Props) {
  const t = useT()
  const [tabInternal, setTabInternal] = useState<'diff' | 'history' | 'blame'>(initialTab || 'diff')
  const activeTab = initialTab ?? tabInternal
  const { changes, hunks, error, loading, loadingMore, loadMoreContent } = useGitFileChanges(repo, hash, path)

  useEffect(() => {
    if (initialTab) setTabInternal(initialTab)
  }, [initialTab])

  const kind = gitFileKind(path)
  const previewable = kind === 'image' || kind === 'svg' || kind === 'markdown'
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
    preferConflict: !suppressAutoConflict && activeTab === 'diff' && mode === 'diff' && Boolean(changes) && (hunks.length === 0 || Boolean(changes?.firstParentEmpty)),
    stickyConflictCheck,
    onStickyConflictResolved,
  })

  const p1BlameMap = useGitBlame(repo, path, p1Hash)
  const p2BlameMap = useGitBlame(repo, path, p2Hash)
  const resultBlameMap = useGitBlame(repo, path, hash)

  const parentHash = hash === 'WORKTREE' ? 'HEAD' : `${hash}~1`
  const beforeBlameMap = useGitBlame(repo, path, parentHash)
  const afterBlameMap = useGitBlame(repo, path, hash)
  const [wordWrap, setWordWrap] = useGitUiPref('diff.wordWrap', false, isBoolean)
  const [viewport, setViewport] = useGitUiPref('diff.viewport', 'group' as Viewport, isViewport)
  const paneKey = kind === 'svg' ? 'preview.svgPane' : 'preview.markdownPane'
  const [pane, setPane] = useGitUiPref(paneKey, 'preview' as GitFilePane, isPane)
  const mark = fileStatus(status, t)
  const StatusIcon = mark.Icon

  type ViewMode = 'file' | 'diff' | 'history' | 'blame'

  const currentView: ViewMode = useMemo(() => {
    if (activeTab === 'history') return 'history'
    if (activeTab === 'blame') return 'blame'
    return mode === 'file' ? 'file' : 'diff'
  }, [activeTab, mode])

  const handleViewChange = useCallback(
    (nextView: string) => {
      const v = nextView as ViewMode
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
  const showDiffViewports = resolvedKind === 'text' || resolvedKind === 'markdown' || resolvedKind === 'svg'
  const showFilePane = currentView === 'file' && (resolvedKind === 'svg' || resolvedKind === 'markdown')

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
      <header className="grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line px-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {conflictActive ? (
            <Tooltip content={t('git.diff.conflictComparison') || 'Conflict'} placement="bottom">
              <span className="inline-flex shrink-0 items-center" aria-label={t('git.diff.conflictComparison') || 'Conflict'}>
                <LuGitMerge className="size-4 text-warn" aria-hidden />
              </span>
            </Tooltip>
          ) : (
            <StatusIcon className={cn('size-4 shrink-0', mark.className)} aria-label={mark.label} />
          )}
          {(() => {
            const lastSlash = path.lastIndexOf('/')
            const fileName = lastSlash >= 0 ? path.slice(lastSlash + 1) : path
            return (
              <Tooltip content={path} placement="bottom">
                <h2 className="m-0 min-w-0 truncate text-xs font-semibold text-ink">{fileName}</h2>
              </Tooltip>
            )
          })()}
          {!conflictActive ? <CountMarks counts={counts} /> : null}
          {commit && commit.hash !== GIT_WORKTREE_HASH && commit.author ? (
            <span
              className="hidden lg:inline-flex items-center gap-1 shrink-0 text-ink-soft text-[11px] font-normal border-l border-line pl-2"
              title={`${commit.author} (${commit.short || commit.hash.slice(0, 7)}) · ${commit.date}`}
            >
              <LuUser className="size-3 text-ink-soft" />
              <span className="truncate max-w-[100px]">{commit.author}</span>
            </span>
          ) : null}
        </div>
        <div className={cn('justify-self-center flex items-center min-w-0', conflictActive ? 'justify-center' : 'justify-start gap-2 sm:min-w-[310px]')}>
          {conflictActive ? (
            <SegmentedNav
              aria-label={t('git.diff.conflictMode')}
              size="mini"
              value={conflictViewMode}
              onChange={(val) => setConflictViewMode(val as '3way' | 'remerge')}
              items={[
                { id: '3way', label: t('git.diff.threeWay'), icon: <LuColumns2 /> },
                { id: 'remerge', label: 'Remerge Diff', icon: <LuRows3 /> },
              ]}
            />
          ) : (
            <>
              {/* Group 1: Content Mode (always present) */}
              <SegmentedNav aria-label={t('git.diff.contentMode')} size="mini" value={currentView} onChange={handleViewChange} items={modeItems} />

              {/* Group 2: Word Wrap Mode (always present, placed before contextual items to keep Group 1 & 2 position rock-solid) */}
              <SegmentedNav
                aria-label={t('git.diff.wrapMode')}
                size="mini"
                value={wordWrap ? 'wrap' : 'nowrap'}
                onChange={(val) => setWordWrap(val === 'wrap')}
                items={[
                  { id: 'nowrap', label: t('git.diff.noWrap'), icon: <LuAlignLeft /> },
                  { id: 'wrap', label: t('git.diff.wrap'), icon: <LuWrapText /> },
                ]}
              />

              {/* Group 3: Contextual Diff Viewport or File Pane (Markdown/SVG preview) */}
              {currentView === 'diff' && showDiffViewports ? (
                <SegmentedNav aria-label={t('git.diff.viewport')} size="mini" value={viewport} onChange={setViewport} items={viewportItems} />
              ) : null}
              {currentView === 'diff' ? (
                <WorktreeScopeControl
                  enabled={partial.enabled}
                  scope={partial.scope}
                  hasBothScopes={partial.hasBothScopes}
                  hasChanges={activeHunks.length > 0}
                  onScopeChange={partial.setScope}
                />
              ) : null}
              {showFilePane ? (
                <SegmentedNav
                  aria-label={resolvedKind === 'svg' ? t('git.diff.svgView') : t('git.diff.markdownView')}
                  size="mini"
                  value={pane}
                  onChange={setPane}
                  items={paneItems}
                />
              ) : null}
            </>
          )}
        </div>
        <div className="flex items-center justify-end gap-1">
          {conflictActive ? (
            <ConflictDiagnosticBanner
              regions={regions}
              extraEditLines={extraEditLines}
              severityFilter={severityFilter}
              onSeverityFilterChange={setSeverityFilter}
              onJumpToExtraEdit={() => {
                if (conflictViewMode === 'remerge') setConflictViewMode('3way')
                jumpToExtraEdit()
              }}
            />
          ) : null}
          {/* Stepper count */}
          <span className="min-w-[36px] text-center text-xs text-ink-soft tabular-nums font-mono select-none">
            {conflictActive
              ? filteredCount > 0
                ? conflictNavigation.index >= 0
                  ? `${conflictNavigation.index + 1}/${filteredCount}`
                  : `${filteredCount}`
                : ''
              : activeChangeBlocks.length > 0
                ? `${(((changeNavigation.index % activeChangeBlocks.length) + activeChangeBlocks.length) % activeChangeBlocks.length) + 1}/${activeChangeBlocks.length}`
                : ''}
          </span>

          {/* Stepper navigation buttons (up/down) */}
          <div className="flex items-center gap-0.5">
            <Button
              variant="plain"
              size="mini"
              disabled={conflictActive ? conflictLoading || !filteredCount : loading || activeChangeBlocks.length === 0}
              aria-label={conflictActive ? t('git.diff.previousConflict') : t('git.diff.prevChange')}
              title={conflictActive ? t('git.diff.previousConflict') : t('git.diff.prevChange')}
              onClick={() => (conflictActive ? stepConflict(-1) : stepChange(-1))}
            >
              <LuChevronUp className="size-3.5" aria-hidden="true" />
            </Button>
            <Button
              variant="plain"
              size="mini"
              disabled={conflictActive ? conflictLoading || !filteredCount : loading || activeChangeBlocks.length === 0}
              aria-label={conflictActive ? t('git.diff.nextConflict') : t('git.diff.nextChange')}
              title={conflictActive ? t('git.diff.nextConflict') : t('git.diff.nextChange')}
              onClick={() => (conflictActive ? stepConflict(1) : stepChange(1))}
            >
              <LuChevronDown className="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          {/* Search Button (Diff Mode) */}
          {!conflictActive ? (
            <Button
              variant={showFind ? 'default' : 'plain'}
              size="mini"
              aria-label={t('git.diff.searchContent')}
              title={`${t('git.diff.searchContent')} (${findShortcut})`}
              onClick={() => {
                setShowFind((prev) => {
                  const next = !prev
                  if (next) setTimeout(() => findInputRef.current?.focus(), 50)
                  return next
                })
              }}
            >
              <LuSearch className="size-3.5" aria-hidden />
            </Button>
          ) : null}

          {/* Conflict / Changes toggle button */}
          {hasConflict ||
          Boolean(conflict?.hasConflict) ||
          Boolean(remergeRecord?.hasConflict) ||
          remergeFiles.includes(path) ||
          regions.length > 0 ||
          Boolean(commit && commit.parents.length > 1) ? (
            <Tooltip
              content={
                !hasConflict && !conflict?.hasConflict && !remergeRecord?.hasConflict && !remergeFiles.includes(path) && regions.length === 0 && !conflictActive
                  ? t('git.diff.noConflict') || 'No conflict in current file'
                  : conflictActive
                    ? t('git.diff.diffView') || 'Diff'
                    : t('git.diff.conflictComparison') || 'Conflict'
              }
            >
              <Button
                variant="plain"
                size="mini"
                disabled={!hasConflict && !conflict?.hasConflict && !remergeRecord?.hasConflict && !remergeFiles.includes(path) && regions.length === 0 && !conflictActive}
                className={
                  !hasConflict && !conflict?.hasConflict && !remergeRecord?.hasConflict && !remergeFiles.includes(path) && regions.length === 0 && !conflictActive
                    ? 'opacity-40 cursor-not-allowed'
                    : ''
                }
                onClick={() => {
                  if (hasConflict || conflict?.hasConflict || remergeRecord?.hasConflict || remergeFiles.includes(path) || regions.length > 0 || conflictActive) {
                    setConflictActive(!conflictActive)
                  }
                }}
                aria-label={conflictActive ? t('git.diff.diffView') : t('git.diff.conflictComparison')}
              >
                {conflictActive ? <LuFileCode className="size-3.5 text-accent" /> : <LuGitMerge className="size-3.5 text-warn" />}
              </Button>
            </Tooltip>
          ) : null}

          {/* Close button */}
          <Button variant="plain" size="mini" aria-label={t('common.close')} onClick={onClose}>
            <LuX className="size-3.5" aria-hidden />
          </Button>
        </div>
      </header>
      {!conflictActive && currentView === 'diff' ? <WorktreeScopeBanner enabled={partial.enabled} scope={partial.scope} hasChanges={activeHunks.length > 0} /> : null}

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

      {activeTab === 'history' ? (
        <GitFileHistoryView repo={repo} path={path} currentHash={hash} wordWrap={wordWrap} searchQuery={findQuery} onLocateCommit={onLocateCommit} />
      ) : activeTab === 'blame' ? (
        <GitFileBlameView repo={repo} path={path} hash={hash} wordWrap={wordWrap} searchNeedle={needle} onLocateCommit={onLocateCommit} />
      ) : conflictActive ? (
        <>
          <ConflictTrunkContextBanner repo={repo} filePath={path} conflictActive={conflictActive} />
          {conflictViewMode === '3way' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2 bg-paper p-2">
              <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
                <GitCodePane
                  label={`${t('git.diff.parentOne')} · ${topology?.targetBranchHint || p1Hash.slice(0, 7)}${p1Commit?.author ? ` (${p1Commit.author})` : ''}${
                    activeRegion?.droppedSide === 'ours'
                      ? ` · ${t('git.diff.conflictDropped')}`
                      : activeRegion?.droppedSide === 'theirs'
                        ? ` · ${t('git.diff.conflictAdopted')}`
                        : ''
                  }`}
                  path={path}
                  rows={conflictRows[0]}
                  loading={conflictLoading}
                  targetLine={activeRegion?.parents[0]}
                  targetSequence={conflictNavigation.sequence}
                  wordWrap={wordWrap}
                  blameMap={p1BlameMap}
                />
                <GitCodePane
                  label={`${t('git.diff.parentTwo')} · ${topology?.sourceBranchHint || p2Hash.slice(0, 7)}${p2Commit?.author ? ` (${p2Commit.author})` : ''}${
                    activeRegion?.droppedSide === 'theirs'
                      ? ` · ${t('git.diff.conflictDropped')}`
                      : activeRegion?.droppedSide === 'ours'
                        ? ` · ${t('git.diff.conflictAdopted')}`
                        : ''
                  }`}
                  path={path}
                  rows={conflictRows[1]}
                  loading={conflictLoading}
                  targetLine={activeRegion?.parents[1]}
                  targetSequence={conflictNavigation.sequence}
                  wordWrap={wordWrap}
                  blameMap={p2BlameMap}
                />
              </div>
              <GitCodePane
                label={`${t('git.diff.mergeResult')} · ${hash.slice(0, 7)}${commit?.author ? ` (${commit.author})` : ''}`}
                path={path}
                rows={conflictRows[2]}
                loading={conflictLoading}
                targetLine={activeResultTargetLine}
                targetSequence={activeResultSequence}
                wordWrap={wordWrap}
                blameMap={resultBlameMap}
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col p-2 bg-paper">
              <GitCodePane
                label={`Remerge Diff · ${hash.slice(0, 7)}${commit?.author ? ` (${commit.author})` : ''}`}
                path={path}
                rows={patchRows}
                loading={remergeLoading}
                targetLine={activeRemergeTargetLine ?? activeRegion?.patch}
                targetSequence={conflictNavigation.sequence}
                wordWrap={wordWrap}
                blameMap={resultBlameMap}
              />
            </div>
          )}
        </>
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
          />
        </div>
      ) : resolvedKind === 'image' ? (
        <div id="git-diff-view" role="tabpanel" aria-label={t('git.diff.diffView')} className="flex min-h-0 flex-1 flex-col">
          {!changes?.contentMissing && <p className="m-0 border-b border-line px-3 py-2 text-xs text-ink-soft">{t('git.diff.imagePreviewNote')}</p>}
          <GitFilePreview kind="image" repo={repo} hash={hash} path={path} missing={changes?.contentMissing === true} binary />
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
            content={displayContent}
            missing={displayContentMissing}
            binary={changes?.contentBinary}
            truncated={!useStagedContent && changes?.contentTruncated}
            loadingMore={loadingMore}
            onLoadMore={() => void loadMoreContent()}
            searchNeedle={needle}
            activeLineIndex={activeLineIndex}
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
