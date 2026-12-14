'use client'

import React from 'react'
import { LuFileDiff, LuGitBranchPlus, LuGitPullRequest, LuRotateCcw, LuShieldCheck, LuUndo2 } from 'react-icons/lu'

import type { FloatingMenuItem } from '@/lib/git/branch-context-menu'
import type { RollbackStrategyId } from '@/lib/git/rollback-types'

export interface BuildRollbackActionsParams {
  repo?: string
  shortHash: string
  commitHash: string
  tr: (key: string, fallback: string, vars?: Record<string, string | number>) => string
  onOpenRollbackWizard?: (hash: string, strategy?: RollbackStrategyId) => void
  onRevertCommit?: (hash: string) => void
  onResetBranch?: (hash: string, mode: 'soft' | 'mixed') => void
  onNotify?: (type: 'success' | 'error', message: string) => void
}

function triggerOpenRollback(params: { repo?: string; hash: string; strategy?: RollbackStrategyId; onOpenRollbackWizard?: (hash: string, strategy?: RollbackStrategyId) => void }) {
  if (params.onOpenRollbackWizard) {
    params.onOpenRollbackWizard(params.hash, params.strategy)
    return
  }
  if (typeof window !== 'undefined' && params.repo) {
    window.dispatchEvent(
      new CustomEvent('yggit:open_rollback_modal', {
        detail: { repo: params.repo, hash: params.hash, strategy: params.strategy },
      })
    )
  }
}

/** Build rollback strategy menu items with step-by-step explanations and code-loss defect notes for Hover & Settings. */
export function buildRollbackMenuActions(params: BuildRollbackActionsParams): Record<string, FloatingMenuItem> {
  const { repo, shortHash, commitHash, tr, onOpenRollbackWizard, onRevertCommit, onResetBranch, onNotify } = params
  const hasModalTrigger = Boolean(onOpenRollbackWizard || (typeof window !== 'undefined' && repo))

  const resetSoftItem: FloatingMenuItem = {
    key: 'reset-soft',
    label: tr('git.operations.resetSoftDesc', 'Soft (keep working tree and staged index)'),
    icon: <LuUndo2 className="size-3.5 shrink-0 text-fail" />,
    danger: true,
    howItWorks: tr('git.rollback.howResetSoft', 'Moves current branch pointer to the target commit while keeping all changes staged in index.'),
    defectWarning: tr(
      'git.rollback.defectResetMenu',
      'High risk: drops all commits after this point from branch history. Never force-push onto shared branches or others work will be lost.'
    ),
    defectTone: 'fail',
    onSelect: () => {
      if (onResetBranch && (commitHash || shortHash)) {
        onResetBranch(commitHash || shortHash, 'soft')
      } else {
        onNotify?.('success', `Soft reset to: ${shortHash}`)
      }
    },
  }

  const resetMixedItem: FloatingMenuItem = {
    key: 'reset-mixed',
    label: tr('git.operations.resetMixedDesc', 'Mixed (keep working tree, reset staged index)'),
    icon: <LuUndo2 className="size-3.5 shrink-0 text-fail" />,
    danger: true,
    howItWorks: tr('git.rollback.howResetMixed', 'Moves current branch pointer to the target commit and moves diff back into working tree.'),
    defectWarning: tr(
      'git.rollback.defectResetMenu',
      'High risk: drops all commits after this point from branch history. Never force-push onto shared branches or others work will be lost.'
    ),
    defectTone: 'fail',
    onSelect: () => {
      if (onResetBranch && (commitHash || shortHash)) {
        onResetBranch(commitHash || shortHash, 'mixed')
      } else {
        onNotify?.('success', `Reset to: ${shortHash}`)
      }
    },
  }

  return {
    'rollback-wizard': {
      key: 'rollback-wizard',
      label: tr('git.rollback.menuWizard', 'Safe Rollback Wizard…'),
      icon: <LuShieldCheck className="size-4 shrink-0 text-accent" />,
      howItWorks: tr(
        'git.rollback.howWizard',
        'Scans downstream colleague edits, dry-run conflicts, and merge-revert risks first, then recommends the safest strategy with secondary confirmation.'
      ),
      defectWarning: tr('git.rollback.defectWizardNote', 'Never alters repository state until you review affected commits and confirm.'),
      defectTone: 'info',
      onSelect: () => {
        if (commitHash) triggerOpenRollback({ repo, hash: commitHash, onOpenRollbackWizard })
      },
    },
    'revert-commit': {
      key: 'revert-commit',
      label: shortHash ? tr('git.operations.revertCommit', `Revert commit (${shortHash})`, { hash: shortHash }) : tr('git.operations.revertCommit', 'Revert commit'),
      icon: <LuUndo2 className="size-4 shrink-0 text-warn" />,
      danger: true,
      howItWorks: tr('git.rollback.howSafeRevert', 'Creates a new inverse commit on the current branch preserving full history; pauses on conflicts for 3-way resolution.'),
      defectWarning: tr(
        'git.rollback.defectSafeRevertMenu',
        'Defect: downstream callers may fail at compile/runtime without text conflicts; reverting a merge commit causes future re-merges of that source branch to skip old commits.'
      ),
      defectTone: 'warn',
      onSelect: () => {
        const targetHash = commitHash || shortHash
        if (!targetHash) {
          onNotify?.('success', `Ready to revert commit: ${shortHash}`)
          return
        }
        if (onRevertCommit && !onOpenRollbackWizard) {
          onRevertCommit(targetHash)
          return
        }
        if (hasModalTrigger) {
          triggerOpenRollback({ repo, hash: targetHash, strategy: 'safe_revert', onOpenRollbackWizard })
        }
      },
    },
    'rollback-isolated-mr': {
      key: 'rollback-isolated-mr',
      label: tr('git.rollback.menuIsolatedMr', 'Isolated Revert Branch / MR…'),
      icon: <LuGitPullRequest className="size-4 shrink-0 text-accent" />,
      howItWorks: tr(
        'git.rollback.howIsolatedMr',
        'Checks out a clean isolated worktree/branch from current HEAD, creates the revert commit there so you can inspect diff & CI before merging.'
      ),
      defectWarning: tr(
        'git.rollback.defectIsolatedMrMenu',
        'Defect: keeps your workspace clean, but if reverting a merge commit, future re-merges of the original branch still skip old commits.'
      ),
      defectTone: 'info',
      onSelect: () => {
        if (commitHash) triggerOpenRollback({ repo, hash: commitHash, strategy: 'isolated_revert_mr', onOpenRollbackWizard })
      },
    },
    'rollback-cherry-pick-rebuild': {
      key: 'rollback-cherry-pick-rebuild',
      label: tr('git.rollback.menuCherryPickRebuild', 'Rebuild Branch via Cherry-Pick…'),
      icon: <LuGitBranchPlus className="size-4 shrink-0 text-accent" />,
      howItWorks: tr(
        'git.rollback.howCherryPickRebuild',
        'Branches from a clean ancestor before the bad commit, then replays wanted subsequent commits one-by-one in an isolated worktree.'
      ),
      defectWarning: tr(
        'git.rollback.defectCherryPickRebuildMenu',
        'Defect: cannot use a plain merge back into main (bad commit would survive); export as a new branch or a tree-sync rollback PR.'
      ),
      defectTone: 'warn',
      onSelect: () => {
        if (commitHash) triggerOpenRollback({ repo, hash: commitHash, strategy: 'cherry_pick_rebuild', onOpenRollbackWizard })
      },
    },
    'rollback-file-3way': {
      key: 'rollback-file-3way',
      label: tr('git.rollback.menuFile3Way', 'Single-File 3-Way Revert…'),
      icon: <LuFileDiff className="size-4 shrink-0 text-ink-soft" />,
      howItWorks: tr('git.rollback.howFile3Way', 'Extracts the reverse patch only for selected files and applies it via 3-way merge, keeping colleagues edits on other lines.'),
      defectWarning: tr(
        'git.rollback.defectFile3WayMenu',
        'Defect: edits in unselected files from the same commit remain in place and may leave cross-file references inconsistent.'
      ),
      defectTone: 'warn',
      onSelect: () => {
        if (commitHash) triggerOpenRollback({ repo, hash: commitHash, strategy: 'file_3way_revert', onOpenRollbackWizard })
      },
    },
    'reset-soft': resetSoftItem,
    'reset-mixed': resetMixedItem,
    'reset-commit': {
      key: 'reset-commit',
      label: shortHash
        ? tr('git.operations.resetToCommit', `Reset current branch to commit (${shortHash})`, { hash: shortHash })
        : tr('git.operations.resetToCommit', 'Reset current branch to this commit...'),
      icon: <LuRotateCcw className="size-4 shrink-0 text-fail" />,
      danger: true,
      children: [resetSoftItem, resetMixedItem],
    },
  }
}
