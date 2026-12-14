'use client'

import React from 'react'
import { LuEraser, LuPlus } from 'react-icons/lu'

import { GitLocateButton } from '@/components/git/GitLocateButton'
import { useBranchShortcutLabels } from '@/components/git/gitShortcuts'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'

import type { SectionId } from './sidebarUtils'

interface SidebarCleanupToolsProps {
  sectionId: SectionId
  isEdge: boolean
  cleanLocalCount: number
  cleanRemoteCount?: number
  cleanStashCount: number
  cleanWorktreeCount: number
  onOpenCleanLocal: () => void
  onOpenCleanRemotes?: () => void
  onOpenCleanStashes: () => void
  onOpenCleanWorktrees: () => void
}

/**
 * Renders a unified leftmost cleanup button per cleanable section (`local`, `remote`, `stash`, `worktree`),
 * shown on section hover.
 */
export function SidebarCleanupTools({
  sectionId,
  isEdge,
  cleanLocalCount,
  cleanRemoteCount = 0,
  cleanStashCount,
  cleanWorktreeCount,
  onOpenCleanLocal,
  onOpenCleanRemotes,
  onOpenCleanStashes,
  onOpenCleanWorktrees,
}: SidebarCleanupToolsProps) {
  const t = useT()

  if (sectionId === 'local' && cleanLocalCount > 0) {
    return (
      <Button
        variant="plain"
        size="icon"
        className="size-6 shrink-0 text-warn hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-fail"
        aria-label={t('git.operations.cleanMergedBranchesAction', { count: cleanLocalCount }) || `Clean merged or abandoned local branches (${cleanLocalCount})`}
        tooltip={t('git.operations.cleanMergedBranchesAction', { count: cleanLocalCount }) || `Clean merged or abandoned local branches (${cleanLocalCount})`}
        onClick={(e) => {
          e.stopPropagation()
          onOpenCleanLocal()
        }}
      >
        <LuEraser className="size-3.5" aria-hidden />
      </Button>
    )
  }

  if (sectionId === 'remote' && cleanRemoteCount > 0 && onOpenCleanRemotes) {
    return (
      <Button
        variant="plain"
        size="icon"
        className="size-6 shrink-0 text-warn hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-fail"
        aria-label={t('git.operations.cleanArchivedRemotesAction', { count: cleanRemoteCount }) || `Clean archived or missing remotes (${cleanRemoteCount})`}
        tooltip={t('git.operations.cleanArchivedRemotesAction', { count: cleanRemoteCount }) || `Clean archived or missing remotes (${cleanRemoteCount})`}
        onClick={(e) => {
          e.stopPropagation()
          onOpenCleanRemotes()
        }}
      >
        <LuEraser className="size-3.5" aria-hidden />
      </Button>
    )
  }

  if (sectionId === 'stash' && cleanStashCount > 0) {
    return (
      <Button
        variant="plain"
        size="icon"
        className="size-6 shrink-0 text-warn hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-fail"
        aria-label={t('git.operations.cleanStaleStashesAction', { count: cleanStashCount }) || `Clean merged or stale stashes (${cleanStashCount})`}
        tooltip={t('git.operations.cleanStaleStashesAction', { count: cleanStashCount }) || `Clean merged or stale stashes (${cleanStashCount})`}
        onClick={(e) => {
          e.stopPropagation()
          onOpenCleanStashes()
        }}
      >
        <LuEraser className="size-3.5" aria-hidden />
      </Button>
    )
  }

  if (sectionId === 'worktree' && !isEdge && cleanWorktreeCount > 0) {
    return (
      <Button
        variant="plain"
        size="icon"
        className="size-6 shrink-0 text-warn hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-fail"
        aria-label={t('git.operations.pruneWorktreesAction', { count: cleanWorktreeCount }) || `Clean missing or merged worktrees (${cleanWorktreeCount})`}
        tooltip={t('git.operations.pruneWorktreesAction', { count: cleanWorktreeCount }) || `Clean missing or merged worktrees (${cleanWorktreeCount})`}
        onClick={(e) => {
          e.stopPropagation()
          onOpenCleanWorktrees()
        }}
      >
        <LuEraser className="size-3.5" aria-hidden />
      </Button>
    )
  }

  return null
}

interface SidebarSectionToolsProps {
  sectionId: SectionId
  onLocateCurrentBranch: () => void
  onCreateBranch?: (branch: string, startPoint?: string) => void
  onAddRemote: () => void
  onAddWorktree?: () => void
}

export function SidebarSectionTools({ sectionId, onLocateCurrentBranch, onCreateBranch, onAddRemote, onAddWorktree }: SidebarSectionToolsProps) {
  const t = useT()
  const branchShortcuts = useBranchShortcutLabels()

  if (sectionId === 'local') {
    return (
      <>
        <GitLocateButton
          label={t('git.operations.locateCurrentBranch') || 'Locate current branch'}
          tooltip={`${t('git.operations.locateCurrentBranch') || 'Locate current branch'} (${branchShortcuts.locateCurrentBranch})`}
          shortcut={branchShortcuts.locateCurrentBranch}
          onLocate={(e) => {
            e.stopPropagation()
            onLocateCurrentBranch()
          }}
        />
        {onCreateBranch ? (
          <Button
            variant="plain"
            size="icon"
            className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            aria-label={t('git.operations.branchTooltipAction') || 'Create new branch from current state'}
            aria-keyshortcuts={branchShortcuts.createBranch}
            tooltip={`${t('git.operations.createBranchTitle') || 'Create branch'} (${branchShortcuts.createBranch})`}
            onClick={(e) => {
              e.stopPropagation()
              onCreateBranch('')
            }}
          >
            <LuPlus className="size-3.5" aria-hidden />
          </Button>
        ) : null}
      </>
    )
  }

  if (sectionId === 'remote') {
    return (
      <Button
        variant="plain"
        size="icon"
        className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
        aria-label={t('git.operations.addRemoteTitle') || 'Add remote'}
        aria-keyshortcuts={branchShortcuts.addRemote}
        tooltip={`${t('git.operations.addRemoteTitle') || 'Add remote'} (${branchShortcuts.addRemote})`}
        onClick={(e) => {
          e.stopPropagation()
          onAddRemote()
        }}
      >
        <LuPlus className="size-3.5" aria-hidden />
      </Button>
    )
  }

  if (sectionId === 'worktree' && onAddWorktree) {
    return (
      <Button
        variant="plain"
        size="icon"
        className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
        aria-label={t('git.sidebar.addWorktree') || 'Add Worktree'}
        aria-keyshortcuts={branchShortcuts.addWorktree}
        tooltip={`${t('git.sidebar.addWorktree') || 'Add Worktree'} (${branchShortcuts.addWorktree})`}
        onClick={(e) => {
          e.stopPropagation()
          onAddWorktree()
        }}
      >
        <LuPlus className="size-3.5" aria-hidden />
      </Button>
    )
  }

  return null
}
