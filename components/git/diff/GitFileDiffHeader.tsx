'use client'

import { type ReactNode, type RefObject, useMemo } from 'react'
import { LuAlignLeft, LuChevronDown, LuChevronUp, LuColumns2, LuFileCode, LuGitMerge, LuRows3, LuSearch, LuUser, LuWrapText, LuX } from 'react-icons/lu'

import { MarkedLinesToolbarPill } from '@/components/git/diff/CodeSelectionMarkBar'
import { ConflictDiagnosticBanner } from '@/components/git/diff/ConflictDiagnosticBanner'
import { type ChangeCounts, CountMarks, type Viewport } from '@/components/git/diff/DiffViewHelpers'
import { WorktreeScopeControl } from '@/components/git/diff/WorktreeDiffActions'
import { type GitFileKind, isMediaBinaryKind } from '@/components/git/fileKind'
import { type GitFilePane } from '@/components/git/GitFilePreview'
import { MrViewTabs } from '@/components/git/mr/MrViewTabs'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, SegmentedNav, type SegmentedNavItem, Tooltip } from '@/components/sk'
import type { ConflictRegion } from '@/lib/git/conflict-regions'
import type { ConflictSeverity } from '@/lib/git/conflict-types'
import { GIT_WORKTREE_HASH, type GitCommit } from '@/lib/git/types'

export type DiffHeaderViewMode = 'file' | 'diff' | 'history' | 'blame' | 'mr'

interface Props {
  path: string
  statusIcon: ReactNode
  counts: ChangeCounts
  commit?: GitCommit
  conflictActive: boolean
  conflictViewMode: '3way' | 'remerge'
  onConflictViewModeChange: (mode: '3way' | 'remerge') => void
  currentView: DiffHeaderViewMode
  onViewChange: (view: string) => void
  modeItems: readonly SegmentedNavItem<DiffHeaderViewMode>[]
  wordWrap: boolean
  onWordWrapChange: (wrap: boolean) => void
  showDiffViewports: boolean
  viewport: Viewport
  onViewportChange: (viewport: Viewport) => void
  viewportItems: readonly SegmentedNavItem<Viewport>[]
  headerPerspectiveBar: ReactNode
  partialEnabled: boolean
  partialScope: 'unstaged' | 'staged'
  partialHasBothScopes: boolean
  partialHasChanges: boolean
  onPartialScopeChange: (scope: 'unstaged' | 'staged') => void
  showFilePane: boolean
  resolvedKind: string
  pane: GitFilePane
  onPaneChange: (pane: GitFilePane) => void
  paneItems: readonly SegmentedNavItem<GitFilePane>[]
  regions: ConflictRegion[]
  extraEditLines: number[]
  severityFilter: ConflictSeverity[]
  onSeverityFilterChange: (next: ConflictSeverity[]) => void
  onJumpToExtraEdit: () => void
  filteredCount: number
  conflictNavigationIndex: number
  conflictLoading: boolean
  activeChangeBlocksCount: number
  changeNavigationIndex: number
  loading: boolean
  onStepConflict: (delta: number) => void
  onStepChange: (delta: number) => void
  showFind: boolean
  findShortcut: string
  findInputRef: RefObject<HTMLInputElement | null>
  onToggleFind: () => void
  showConflictToggle: boolean
  fileConflictKnown: boolean
  onToggleConflict: () => void
  hasMrDetail?: boolean
  bothTouched?: boolean
  onOpenMrView?: () => void
  onClose: () => void
}

/** Top header bar for `GitFileDiff`, containing view tabs, perspective switcher, conflict diagnostics, and stepper tools. */
export function GitFileDiffHeader({
  path,
  statusIcon,
  counts,
  commit,
  conflictActive,
  conflictViewMode,
  onConflictViewModeChange,
  currentView,
  onViewChange,
  modeItems,
  wordWrap,
  onWordWrapChange,
  showDiffViewports,
  viewport,
  onViewportChange,
  viewportItems,
  headerPerspectiveBar,
  partialEnabled,
  partialScope,
  partialHasBothScopes,
  partialHasChanges,
  onPartialScopeChange,
  showFilePane,
  resolvedKind,
  pane,
  onPaneChange,
  paneItems,
  regions,
  extraEditLines,
  severityFilter,
  onSeverityFilterChange,
  onJumpToExtraEdit,
  filteredCount,
  conflictNavigationIndex,
  conflictLoading,
  activeChangeBlocksCount,
  changeNavigationIndex,
  loading,
  onStepConflict,
  onStepChange,
  showFind,
  findShortcut,
  findInputRef,
  onToggleFind,
  showConflictToggle,
  fileConflictKnown,
  onToggleConflict,
  hasMrDetail = false,
  bothTouched = false,
  onOpenMrView,
  onClose,
}: Props) {
  const t = useT()
  const lastSlash = path.lastIndexOf('/')
  const fileName = lastSlash >= 0 ? path.slice(lastSlash + 1) : path
  const conflictModeItems = useMemo(
    () => [
      { id: '3way' as const, label: t('git.diff.threeWay'), icon: <LuColumns2 /> },
      { id: 'remerge' as const, label: 'Remerge Diff', icon: <LuRows3 /> },
    ],
    [t]
  )
  const wrapModeItems = useMemo(
    () => [
      { id: 'nowrap' as const, label: t('git.diff.noWrap'), icon: <LuAlignLeft /> },
      { id: 'wrap' as const, label: t('git.diff.wrap'), icon: <LuWrapText /> },
    ],
    [t]
  )

  const showConflictHeader = conflictActive && currentView !== 'history' && currentView !== 'blame'

  return (
    <header className="grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line px-2">
      <div className="flex min-w-0 items-center gap-1.5">
        {showConflictHeader ? (
          <Tooltip content={t('git.diff.conflictComparison') || 'Conflict'} placement="bottom">
            <span className="inline-flex shrink-0 items-center" aria-label={t('git.diff.conflictComparison') || 'Conflict'}>
              <LuGitMerge className="size-4 text-warn" aria-hidden />
            </span>
          </Tooltip>
        ) : (
          statusIcon
        )}
        <Tooltip content={path} placement="bottom">
          <h2 className="m-0 min-w-0 truncate text-xs font-semibold text-ink">{fileName}</h2>
        </Tooltip>
        {!showConflictHeader ? <CountMarks counts={counts} /> : null}
        {commit && commit.hash !== GIT_WORKTREE_HASH && commit.author ? (
          <span
            className="hidden lg:inline-flex items-center gap-1 shrink-0 text-ink-soft text-[11px] font-normal border-l border-line pl-2"
            title={`${commit.author} (${commit.short || commit.hash.slice(0, 7)}) · ${commit.date}`}
          >
            <LuUser className="size-3 text-ink-soft" />
            <span className="truncate max-w-[100px]">{commit.author}</span>
          </span>
        ) : null}
        {bothTouched ? (
          <span className="hidden xl:inline-flex items-center shrink-0 text-ink-soft text-[11px] font-normal border-l border-line pl-2 whitespace-nowrap select-none">
            {t('git.mr.bothTouchedBadge')}
          </span>
        ) : null}
      </div>

      <div className="justify-self-center flex items-center justify-center min-w-0 gap-2">
        {hasMrDetail && onOpenMrView ? (
          <MrViewTabs
            activeTab={currentView === 'mr' ? 'mr' : 'content'}
            hasConflicts={conflictActive || fileConflictKnown}
            className="shrink-0"
            onSelectMr={onOpenMrView}
            onSelectContent={() => {
              if (currentView === 'mr') onViewChange(modeItems[0]?.id || 'diff')
            }}
          />
        ) : null}
        {showConflictHeader ? (
          <>
            <SegmentedNav
              aria-label={t('git.diff.conflictMode')}
              size="mini"
              value={currentView === 'mr' ? 'mr' : conflictViewMode}
              onChange={(val) => {
                if (val === 'mr') onOpenMrView?.()
                else onConflictViewModeChange(val as '3way' | 'remerge')
              }}
              items={conflictModeItems}
            />
            {currentView !== 'mr' ? headerPerspectiveBar : null}
          </>
        ) : (
          <>
            <SegmentedNav aria-label={t('git.diff.contentMode')} size="mini" value={currentView} onChange={onViewChange} items={modeItems} />

            {currentView !== 'mr' && !((currentView === 'file' || currentView === 'diff') && isMediaBinaryKind(resolvedKind as GitFileKind)) ? (
              <SegmentedNav
                aria-label={t('git.diff.wrapMode')}
                size="mini"
                value={wordWrap ? 'wrap' : 'nowrap'}
                onChange={(val) => onWordWrapChange(val === 'wrap')}
                items={wrapModeItems}
              />
            ) : null}

            {(currentView === 'diff' || currentView === 'history') && showDiffViewports ? (
              <SegmentedNav
                aria-label={t('git.diff.viewport')}
                size="mini"
                value={currentView === 'history' && viewport === 'split' ? 'group' : viewport}
                onChange={onViewportChange}
                items={currentView === 'history' ? viewportItems.filter((item) => item.id === 'group' || item.id === 'full') : viewportItems}
              />
            ) : null}
            {headerPerspectiveBar}
            {currentView === 'diff' || currentView === 'file' ? (
              <WorktreeScopeControl
                enabled={partialEnabled}
                scope={partialScope}
                hasBothScopes={partialHasBothScopes}
                hasChanges={partialHasChanges}
                onScopeChange={onPartialScopeChange}
              />
            ) : null}
            {showFilePane ? (
              <SegmentedNav
                aria-label={resolvedKind === 'svg' ? t('git.diff.svgView') : t('git.diff.markdownView')}
                size="mini"
                value={pane}
                onChange={onPaneChange}
                items={paneItems}
              />
            ) : null}
          </>
        )}
      </div>

      <div className="flex items-center justify-end gap-1">
        {!showConflictHeader && currentView !== 'mr' && currentView !== 'history' ? (
          <MarkedLinesToolbarPill singleFileView={currentView === 'file' || currentView === 'blame'} />
        ) : null}
        {showConflictHeader && currentView !== 'mr' ? (
          <ConflictDiagnosticBanner
            regions={regions}
            extraEditLines={extraEditLines}
            severityFilter={severityFilter}
            onSeverityFilterChange={onSeverityFilterChange}
            onJumpToExtraEdit={onJumpToExtraEdit}
          />
        ) : null}
        <span className="min-w-[36px] text-center text-xs text-ink-soft tabular-nums font-mono select-none">
          {showConflictHeader
            ? filteredCount > 0
              ? conflictNavigationIndex >= 0
                ? `${conflictNavigationIndex + 1}/${filteredCount}`
                : `${filteredCount}`
              : ''
            : activeChangeBlocksCount > 0
              ? `${(((changeNavigationIndex % activeChangeBlocksCount) + activeChangeBlocksCount) % activeChangeBlocksCount) + 1}/${activeChangeBlocksCount}`
              : ''}
        </span>

        <div className="flex items-center gap-0.5">
          <Button
            variant="plain"
            size="mini"
            disabled={showConflictHeader ? conflictLoading || !filteredCount : loading || activeChangeBlocksCount === 0}
            aria-label={showConflictHeader ? t('git.diff.previousConflict') : t('git.diff.prevChange')}
            title={showConflictHeader ? t('git.diff.previousConflict') : t('git.diff.prevChange')}
            onClick={() => (showConflictHeader ? onStepConflict(-1) : onStepChange(-1))}
          >
            <LuChevronUp className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="plain"
            size="mini"
            disabled={showConflictHeader ? conflictLoading || !filteredCount : loading || activeChangeBlocksCount === 0}
            aria-label={showConflictHeader ? t('git.diff.nextConflict') : t('git.diff.nextChange')}
            title={showConflictHeader ? t('git.diff.nextConflict') : t('git.diff.nextChange')}
            onClick={() => (showConflictHeader ? onStepConflict(1) : onStepChange(1))}
          >
            <LuChevronDown className="size-3.5" aria-hidden="true" />
          </Button>
        </div>

        {!showConflictHeader ? (
          <Button
            variant={showFind ? 'default' : 'plain'}
            size="mini"
            aria-label={t('git.diff.searchContent')}
            title={`${t('git.diff.searchContent')} (${findShortcut})`}
            onClick={() => {
              onToggleFind()
              if (!showFind) setTimeout(() => findInputRef.current?.focus(), 50)
            }}
          >
            <LuSearch className="size-3.5" aria-hidden />
          </Button>
        ) : null}

        {showConflictToggle ? (
          <Tooltip
            content={
              !fileConflictKnown && !conflictActive
                ? t('git.diff.noConflict') || 'No conflict in current file'
                : conflictActive
                  ? t('git.diff.diffView') || 'Diff'
                  : t('git.diff.conflictComparison') || 'Conflict'
            }
          >
            <Button
              variant="plain"
              size="mini"
              disabled={!fileConflictKnown && !conflictActive}
              className={!fileConflictKnown && !conflictActive ? 'opacity-40 cursor-not-allowed' : ''}
              onClick={onToggleConflict}
              aria-label={conflictActive ? t('git.diff.diffView') : t('git.diff.conflictComparison')}
            >
              {conflictActive ? <LuFileCode className="size-3.5 text-accent" /> : <LuGitMerge className="size-3.5 text-warn" />}
            </Button>
          </Tooltip>
        ) : null}

        <Button variant="plain" size="mini" aria-label={t('common.close')} onClick={onClose}>
          <LuX className="size-3.5" aria-hidden />
        </Button>
      </div>
    </header>
  )
}
