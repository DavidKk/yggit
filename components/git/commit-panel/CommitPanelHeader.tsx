'use client'

import React, { useState } from 'react'
import {
  LuChevronsDownUp,
  LuChevronsUpDown,
  LuColumns2,
  LuFolderGit2,
  LuFolderTree,
  LuGitCommitHorizontal,
  LuGitPullRequest,
  LuLink2,
  LuList,
  LuPanelsTopLeft,
  LuRows2,
  LuTriangleAlert,
  LuX,
} from 'react-icons/lu'
import { TbFileStack } from 'react-icons/tb'

import { ConflictSeverityFilterPopover } from '@/components/git/ConflictSeverityFilterPopover'
import { GitLocateButton } from '@/components/git/GitLocateButton'
import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { useWorktreeShortcutLabels } from '@/components/git/gitShortcuts'
import { FloatingMenu } from '@/components/git/RefChipsCell'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Tooltip } from '@/components/sk'
import type { BranchComparisonDiffRequest } from '@/lib/git/branch-compare'
import { formatConflictBreakdown } from '@/lib/git/conflict-severity-ui'
import { compareConflictSeverity, type ConflictSeverity, type ConflictSummaryCounts, mergeConflictSummaries } from '@/lib/git/conflict-types'
import { getGitDriver } from '@/lib/git/driver'
import type { GitCommitChanges } from '@/lib/git/types'
import { buildYggitWebDeepLink } from '@/lib/navigation/deep-link'

import type { FileView, WorktreeLayout } from './commitTreeUtils'

export interface CommitPanelHeaderProps {
  panelTitle: string
  badgeCount: number
  changes: GitCommitChanges | null
  selectedPath: string
  onLocateCurrentFile: () => void
  isWorktree: boolean
  worktreeLayout: WorktreeLayout
  onToggleLayout: (layout: WorktreeLayout) => void
  fileQuery: string
  setFileQuery: (q: string) => void
  view: FileView
  setView: (v: FileView) => void
  canExpand: boolean
  allOpen: boolean
  onToggleExpandAll: () => void
  onClose: () => void
  conflictFileCount: number
  conflictFileResolutions?: Record<string, ConflictSummaryCounts>
  filterConflicts: boolean
  setConflictsOnly: React.Dispatch<React.SetStateAction<boolean>>
  selectedSeverities: ConflictSeverity[]
  onSeverityChange: (next: ConflictSeverity[]) => void
  mrNumber?: number
  mrProvider?: 'github' | 'gitlab'
  onOpenMrView?: () => void
  hideAllFilesView?: boolean
  repo?: string
  commitHash?: string
  diffRequest?: BranchComparisonDiffRequest | null
}

export function CommitPanelHeader({
  panelTitle,
  badgeCount,
  changes,
  selectedPath,
  onLocateCurrentFile,
  isWorktree,
  worktreeLayout,
  onToggleLayout,
  fileQuery,
  setFileQuery,
  view,
  setView,
  canExpand,
  allOpen,
  onToggleExpandAll,
  onClose,
  conflictFileCount,
  conflictFileResolutions,
  filterConflicts,
  setConflictsOnly,
  selectedSeverities,
  onSeverityChange,
  mrNumber,
  mrProvider,
  onOpenMrView,
  hideAllFilesView = false,
  repo,
  commitHash,
  diffRequest,
}: CommitPanelHeaderProps) {
  const t = useT()
  const notify = useNotification()
  const deepLinkHref =
    !isWorktree && !diffRequest && repo && commitHash
      ? buildYggitWebDeepLink({ repo, commit: commitHash, file: selectedPath || undefined }, { mode: getGitDriver().mode === 'edge' ? 'edge' : 'local' })
      : undefined
  const worktreeShortcuts = useWorktreeShortcutLabels()
  const [moreMenuAnchor, setMoreMenuAnchor] = useState<{ x: number; y: number } | null>(null)
  let highestSeverity: ConflictSeverity | undefined
  const resolutionList = Object.values(conflictFileResolutions ?? {})
  const fileSeverityCounts: Record<ConflictSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 }
  for (const summary of resolutionList) {
    if (summary?.highestSeverity) {
      fileSeverityCounts[summary.highestSeverity] += 1
      if (!highestSeverity || compareConflictSeverity(summary.highestSeverity, highestSeverity) < 0) {
        highestSeverity = summary.highestSeverity
      }
    }
  }
  const mergedSummary = resolutionList.length > 0 ? mergeConflictSummaries(resolutionList) : null
  const breakdownLabel = formatConflictBreakdown(mergedSummary, t)
    .map((item) => item.label)
    .join(' · ')
  const conflictsOnlyBaseLabel = `${t('git.commit.conflictsOnly')} (${conflictFileCount})`
  const conflictsOnlyTooltip = breakdownLabel ? `${conflictsOnlyBaseLabel} · ${breakdownLabel}` : conflictsOnlyBaseLabel

  return (
    <>
      <header className="grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 border-b border-line px-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {isWorktree ? (
            <LuFolderGit2 className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
          ) : (
            <LuGitCommitHorizontal className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
          )}
          <h2 className="m-0 shrink-0 whitespace-nowrap text-xs font-semibold text-ink">{panelTitle}</h2>
          {changes ? (
            <Badge tone="neutral" size="mini" dot={false}>
              {badgeCount}
            </Badge>
          ) : null}
          {!isWorktree && mrNumber && onOpenMrView ? (
            <Tooltip content={t('git.mr.openDetailAction')}>
              <Button
                variant="outline-accent"
                size="mini"
                aria-label={t('git.mr.openDetailAction')}
                className="h-5 w-auto min-w-0 shrink-0 gap-1 px-1.5 font-mono text-[10px]"
                onClick={onOpenMrView}
              >
                <LuGitPullRequest className="size-3 shrink-0" aria-hidden="true" />
                <span>
                  {mrProvider === 'gitlab' ? '!' : '#'}
                  {mrNumber}
                </span>
              </Button>
            </Tooltip>
          ) : null}
        </div>
        <div className="flex h-8 items-center justify-end gap-1 [&_button:not([data-severity-popover-trigger])]:size-6">
          {selectedPath && <GitLocateButton label={t('git.operations.locateCurrentFile') || 'Locate current file'} onLocate={onLocateCurrentFile} />}

          {/* Main search dropdown for unified mode */}
          {(!isWorktree || worktreeLayout === 'unified') && (
            <GitSearchDropdown
              className="mr-0 size-6"
              label={t('git.project.searchProjects') || 'Search files'}
              description={t('git.commit.allFiles') || 'Filter by name or path'}
              placeholder={`${t('git.commit.allFiles') || 'Search files'}…`}
              value={fileQuery}
              onChange={setFileQuery}
            />
          )}

          {/* Conflict filter popover (conflicts-only + multi-select severity levels, without extra dropdown chevron) */}
          {!isWorktree && conflictFileCount > 0 && (
            <ConflictSeverityFilterPopover
              icon="alert"
              showChevron={false}
              showAllTiers
              highestSeverity={highestSeverity}
              counts={fileSeverityCounts}
              selected={selectedSeverities}
              onChange={(next) => {
                onSeverityChange(next)
                if (next.length > 0) setConflictsOnly(true)
              }}
              totalConflictCount={conflictFileCount}
              conflictsOnly={filterConflicts}
              onConflictsOnlyChange={setConflictsOnly}
              ariaLabel={t('git.commit.conflictsOnly')}
              tooltip={conflictsOnlyTooltip}
            />
          )}

          {/* Toggle between Split and Unified view mode */}
          {isWorktree && (
            <Tooltip
              content={`${worktreeLayout === 'split' ? t('git.operations.switchToUnifiedView') || 'Switch to unified list' : t('git.operations.switchToSplitView') || 'Switch to split panels'} (${worktreeShortcuts.toggleLayout})`}
            >
              <Button
                variant="plain"
                size="icon"
                className="size-6 text-ink-soft hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-ink"
                aria-label={
                  worktreeLayout === 'split'
                    ? t('git.operations.switchToUnifiedView') || 'Switch to unified list'
                    : t('git.operations.switchToSplitView') || 'Switch to split panels'
                }
                aria-keyshortcuts={worktreeShortcuts.toggleLayout}
                onClick={() => onToggleLayout(worktreeLayout === 'split' ? 'unified' : 'split')}
              >
                {worktreeLayout === 'split' ? <LuRows2 className="size-3.5 text-accent" /> : <LuColumns2 className="size-3.5" />}
              </Button>
            </Tooltip>
          )}

          {/* View switcher dropdown */}
          <Button
            variant="plain"
            size="icon"
            className="size-6 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            aria-label={t('git.commit.fileViewsAria') || 'View options'}
            tooltip={t('git.commit.fileViewsAria') || 'View options'}
            onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.stopPropagation()
              const rect = e.currentTarget.getBoundingClientRect()
              setMoreMenuAnchor((prev) => (prev ? null : { x: rect.right, y: rect.bottom + 4 }))
            }}
          >
            <LuPanelsTopLeft className="size-3.5" aria-hidden="true" />
          </Button>

          {canExpand ? (
            <Button
              variant="plain"
              size="icon"
              aria-label={allOpen ? t('git.commit.collapseAll') : t('git.commit.expandAll')}
              aria-pressed={allOpen}
              tooltip={allOpen ? t('git.commit.collapseAll') : t('git.commit.expandAll')}
              onClick={onToggleExpandAll}
            >
              {allOpen ? <LuChevronsDownUp className="size-3.5" aria-hidden /> : <LuChevronsUpDown className="size-3.5" aria-hidden />}
            </Button>
          ) : null}

          {!isWorktree && deepLinkHref ? (
            <Button
              variant="plain"
              size="icon"
              data-testid="commit-panel-copy-deeplink-btn"
              aria-label={t('gitAgent.deepLinkCopyBtnTooltip') || 'Copy Deep Link'}
              tooltip={t('gitAgent.deepLinkCopyBtnTooltip') || 'Copy Deep Link'}
              onClick={() => {
                const origin = typeof window !== 'undefined' ? window.location.origin : ''
                const fullUrl = origin && deepLinkHref.startsWith('/') ? `${origin}${deepLinkHref}` : deepLinkHref
                navigator.clipboard
                  ?.writeText(fullUrl)
                  .then(() => {
                    notify.success(t('gitAgent.deepLinkCopiedToast') || 'Copied deep link to clipboard')
                  })
                  .catch(() => null)
              }}
            >
              <LuLink2 className="size-3.5" aria-hidden="true" />
            </Button>
          ) : null}

          <Button variant="plain" size="icon" aria-label={t('git.commit.closeTree')} onClick={onClose}>
            <LuX className="size-3.5" aria-hidden />
          </Button>
        </div>
      </header>

      {/* View Options Menu */}
      {moreMenuAnchor ? (
        <FloatingMenu
          anchor={moreMenuAnchor}
          ariaLabel={t('git.commit.fileViewsAria') || 'View options'}
          color="var(--accent)"
          onClose={() => setMoreMenuAnchor(null)}
          items={[
            {
              key: 'view-tree',
              label: t('git.commit.treeView') || 'Tree hierarchy view',
              icon: <LuFolderTree className="size-3.5 text-accent" />,
              checked: view === 'tree',
              group: t('git.commit.fileViewsAria') || 'View',
              onSelect: () => setView('tree'),
            },
            {
              key: 'view-path',
              label: t('git.commit.pathView') || 'Flat path list',
              icon: <LuList className="size-3.5 text-accent" />,
              checked: view === 'path',
              group: t('git.commit.fileViewsAria') || 'View',
              onSelect: () => setView('path'),
            },
            ...(!isWorktree && !hideAllFilesView
              ? [
                  {
                    key: 'view-all',
                    label: t('git.commit.allFiles') || 'All repository files',
                    icon: <TbFileStack className="size-3.5 text-accent" />,
                    checked: view === 'all',
                    group: t('git.commit.fileViewsAria') || 'View',
                    onSelect: () => setView('all'),
                  },
                ]
              : []),
            ...(conflictFileCount > 0
              ? [
                  {
                    key: 'conflicts-only',
                    label: t('git.commit.conflictsOnly') || 'Show conflict files only',
                    icon: <LuTriangleAlert className="size-3.5 text-warn" />,
                    checked: filterConflicts,
                    group: t('git.commit.conflictsOnly') || 'Filter',
                    onSelect: () => setConflictsOnly((value) => !value),
                  },
                ]
              : []),
          ]}
        />
      ) : null}
    </>
  )
}
