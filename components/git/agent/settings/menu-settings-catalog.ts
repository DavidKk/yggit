import type React from 'react'
import {
  LuArchive,
  LuArchiveRestore,
  LuArrowDownToLine,
  LuArrowUpFromLine,
  LuBot,
  LuClock,
  LuCloud,
  LuCopy,
  LuEraser,
  LuEye,
  LuEyeOff,
  LuFileDiff,
  LuFolderGit2,
  LuFolderPlus,
  LuGitBranch,
  LuGitBranchPlus,
  LuGitCommitHorizontal,
  LuGitCompare,
  LuGitMerge,
  LuGitPullRequest,
  LuHash,
  LuLayers,
  LuPanelTop,
  LuPencil,
  LuPin,
  LuRotateCcw,
  LuShare2,
  LuShieldCheck,
  LuTag,
  LuText,
  LuTrash2,
  LuUndo2,
  LuUser,
} from 'react-icons/lu'

import type { useT } from '@/components/i18n/LocaleProvider'
import type { ContextMenuPresetId } from '@/lib/git/context-menu-config'

export type ActionCategory = 'all' | 'branch' | 'sync' | 'workspace' | 'copy'
export type MenuTranslator = ReturnType<typeof useT>

export interface QuickActionDef {
  id: string
  label: string
  category: 'branch' | 'sync' | 'workspace' | 'copy'
  description: string
  badge?: string
  badgeTone?: 'accent' | 'ok' | 'fail' | 'neutral' | 'warn'
  shortcut?: string
  icon: React.ComponentType<{ className?: string }>
}

export interface StashConfigActionDef {
  id: string
  scope: 'single' | 'multi'
  label: string
  description: string
  shortcut?: string
  danger?: boolean
  icon: React.ComponentType<{ className?: string }>
}

export interface RollbackConfigActionDef {
  id: string
  label: string
  howItWorks: string
  defectWarning: string
  defectTone: 'info' | 'warn' | 'fail'
  badge?: string
  badgeTone?: 'accent' | 'ok' | 'fail' | 'neutral' | 'warn'
  icon: React.ComponentType<{ className?: string }>
}

export interface GroupDef {
  key: 'copy' | 'branch' | 'commit' | 'rollback' | 'view' | 'worktree' | 'remote' | 'agent' | 'stash' | 'stashMulti'
  label: string
  summary: string
  includedItems: string[]
  icon: React.ComponentType<{ className?: string }>
}

function trOr(t: MenuTranslator, key: string, fallback: string, vars?: Record<string, string | number>): string {
  const value = t(key as Parameters<MenuTranslator>[0], vars)
  return value && value !== key ? value : fallback
}

export function getPresetMeta(t: MenuTranslator, id: ContextMenuPresetId): { name: string; desc: string; badge?: string } {
  switch (id) {
    case 'standard':
      return {
        name: t('gitAgent.menuPresetStandard'),
        desc: t('gitAgent.menuPresetStandardDesc'),
        badge: t('gitAgent.menuRecommendedBadge'),
      }
    case 'minimal':
      return {
        name: t('gitAgent.menuPresetMinimal'),
        desc: t('gitAgent.menuPresetMinimalDesc'),
      }
    case 'review':
      return {
        name: t('gitAgent.menuPresetReview'),
        desc: t('gitAgent.menuPresetReviewDesc'),
      }
    case 'expert':
      return {
        name: t('gitAgent.menuPresetExpert'),
        desc: t('gitAgent.menuPresetExpertDesc'),
      }
  }
}

export function buildQuickActionCatalog(t: MenuTranslator): QuickActionDef[] {
  return [
    {
      id: 'checkout-branch',
      label: trOr(t, 'git.operations.checkoutBranch', 'Checkout Branch'),
      category: 'branch',
      description: t('gitAgent.menuActCheckoutDesc'),
      badge: t('gitAgent.menuRecommendedBadge'),
      badgeTone: 'accent',
      shortcut: t('gitAgent.menuDoubleClickShortcut'),
      icon: LuGitPullRequest,
    },
    {
      id: 'merge-branch',
      label: trOr(t, 'git.operations.mergeBranch', 'Merge into Current'),
      category: 'branch',
      description: t('gitAgent.menuActMergeDesc'),
      badge: t('gitAgent.menuRecommendedBadge'),
      badgeTone: 'accent',
      icon: LuGitMerge,
    },
    {
      id: 'rebase-branch',
      label: trOr(t, 'git.operations.rebaseBranch', 'Rebase onto Selected'),
      category: 'branch',
      description: t('gitAgent.menuActRebaseDesc'),
      badge: t('gitAgent.menuRecommendedBadge'),
      badgeTone: 'accent',
      icon: LuGitCommitHorizontal,
    },
    {
      id: 'new-branch',
      label: trOr(t, 'git.operations.newBranch', 'New Branch from Here…'),
      category: 'branch',
      description: t('gitAgent.menuActNewBranchDesc'),
      badge: t('gitAgent.menuRecommendedBadge'),
      badgeTone: 'accent',
      icon: LuGitBranchPlus,
    },
    {
      id: 'rename-branch',
      label: trOr(t, 'git.operations.renameBranchAction', 'Rename Branch…'),
      category: 'branch',
      description: t('gitAgent.menuActRenameBranchDesc'),
      icon: LuPencil,
    },
    {
      id: 'delete-branch',
      label: trOr(t, 'git.operations.deleteBranch', 'Delete Branch'),
      category: 'branch',
      description: t('gitAgent.menuActDeleteBranchDesc'),
      icon: LuTrash2,
    },
    {
      id: 'pin-branch',
      label: trOr(t, 'git.operations.pinBranchSimple', 'Pin to Left'),
      category: 'branch',
      description: t('gitAgent.menuActPinBranchDesc'),
      icon: LuPin,
    },
    {
      id: 'hide-branch',
      label: trOr(t, 'git.operations.hideBranchSimple', 'Hide Branch'),
      category: 'branch',
      description: t('gitAgent.menuActHideBranchDesc'),
      icon: LuEyeOff,
    },
    {
      id: 'solo-branch',
      label: trOr(t, 'git.operations.soloBranch', 'Solo Branch'),
      category: 'branch',
      description: t('gitAgent.menuActSoloBranchDesc'),
      icon: LuEye,
    },
    {
      id: 'view-branch-changes',
      label: trOr(t, 'git.operations.viewBranchChanges', 'View Branch Overall Changes'),
      category: 'workspace',
      description: trOr(t, 'git.operations.viewBranchChanges', 'View all net code changes introduced since this branch diverged from its base branch'),
      icon: LuFileDiff,
    },
    {
      id: 'create-tag',
      label: trOr(t, 'git.operations.createTag', 'Create Tag…'),
      category: 'branch',
      description: t('gitAgent.menuActCreateTagDesc'),
      icon: LuTag,
    },
    {
      id: 'create-annotated-tag',
      label: trOr(t, 'git.operations.createAnnotatedTag', 'Create Annotated Tag…'),
      category: 'branch',
      description: t('gitAgent.menuActCreateAnnotatedTagDesc'),
      icon: LuTag,
    },
    {
      id: 'pull-branch',
      label: trOr(t, 'git.operations.pullBranchSimple', 'Pull from Remote'),
      category: 'sync',
      description: t('gitAgent.menuActPullDesc'),
      icon: LuArrowDownToLine,
    },
    {
      id: 'push-branch',
      label: trOr(t, 'git.operations.pushBranchSimple', 'Push to Remote'),
      category: 'sync',
      description: t('gitAgent.menuActPushDesc'),
      icon: LuArrowUpFromLine,
    },
    {
      id: 'set-upstream',
      label: trOr(t, 'git.operations.setUpstream', 'Set Upstream…'),
      category: 'sync',
      description: t('gitAgent.menuActSetUpstreamDesc'),
      icon: LuCloud,
    },
    {
      id: 'open-remote',
      label: trOr(t, 'git.operations.openRemote', 'Open in Remote (Web)'),
      category: 'sync',
      description: t('gitAgent.menuActOpenRemoteDesc'),
      icon: LuPanelTop,
    },
    {
      id: 'stash-changes',
      label: trOr(t, 'git.operations.stashChangesSimple', 'Stash Changes'),
      category: 'workspace',
      description: t('gitAgent.menuActStashChangesDesc'),
      icon: LuArchive,
    },
    {
      id: 'cherry-pick',
      label: trOr(t, 'git.operations.cherryPickSimple', 'Cherry-pick Commit'),
      category: 'workspace',
      description: t('gitAgent.menuActCherryPickDesc'),
      icon: LuGitCommitHorizontal,
    },
    {
      id: 'rollback-wizard',
      label: trOr(t, 'git.rollback.menuWizard', 'Safe Rollback Wizard…'),
      category: 'workspace',
      description: trOr(
        t,
        'git.rollback.howWizard',
        'Scans downstream colleague edits, dry-run conflicts, and merge-revert risks first, then recommends the safest strategy with secondary confirmation.'
      ),
      badge: t('gitAgent.menuRecommendedBadge'),
      badgeTone: 'accent',
      icon: LuShieldCheck,
    },
    {
      id: 'reset-commit',
      label: trOr(t, 'git.operations.resetToCommit', 'Reset Branch to Commit…', { hash: '…' }),
      category: 'workspace',
      description: t('gitAgent.menuActResetCommitDesc'),
      icon: LuRotateCcw,
    },
    {
      id: 'revert-commit',
      label: trOr(t, 'git.operations.revertCommitAction', 'Revert Commit'),
      category: 'workspace',
      description: t('gitAgent.menuActRevertCommitDesc'),
      icon: LuUndo2,
    },
    {
      id: 'undo-commit',
      label: trOr(t, 'git.operations.undoCommitSimple', 'Undo Commit'),
      category: 'workspace',
      description: t('gitAgent.menuActUndoCommitDesc'),
      icon: LuUndo2,
    },
    {
      id: 'compare-workdir',
      label: trOr(t, 'git.operations.compareWorkdir', 'Compare with Working Tree'),
      category: 'workspace',
      description: t('gitAgent.menuActCompareWorkdirDesc'),
      icon: LuGitCompare,
    },
    {
      id: 'new-worktree',
      label: trOr(t, 'git.operations.checkoutWorktree', 'Checkout in New Worktree…'),
      category: 'workspace',
      description: t('gitAgent.menuActNewWorktreeDesc'),
      icon: LuFolderPlus,
    },
    {
      id: 'open-worktree',
      label: trOr(t, 'git.operations.openWorktree', 'Open Worktree'),
      category: 'workspace',
      description: t('gitAgent.menuActOpenWorktreeDesc'),
      icon: LuFolderGit2,
    },
    {
      id: 'copy-branch',
      label: trOr(t, 'git.operations.copyBranchName', 'Copy Branch Name'),
      category: 'copy',
      description: t('gitAgent.menuActCopyBranchDesc'),
      shortcut: '⌘C',
      icon: LuGitBranch,
    },
    {
      id: 'copy-full-branch',
      label: trOr(t, 'git.operations.copyFullPath', 'Copy Full Branch Path'),
      category: 'copy',
      description: t('gitAgent.menuActCopyFullBranchDesc'),
      icon: LuCopy,
    },
    {
      id: 'copy-hash',
      label: trOr(t, 'git.operations.copyHash', 'Copy Commit Hash'),
      category: 'copy',
      description: t('gitAgent.menuActCopyHashDesc'),
      shortcut: '⌘⇧C',
      icon: LuHash,
    },
    {
      id: 'copy-subject',
      label: trOr(t, 'git.operations.copySubject', 'Copy Commit Subject'),
      category: 'copy',
      description: t('gitAgent.menuActCopySubjectDesc'),
      shortcut: '⌥⌘C',
      icon: LuText,
    },
    {
      id: 'copy-author',
      label: trOr(t, 'git.operations.copyAuthor', 'Copy Author Info'),
      category: 'copy',
      description: t('gitAgent.menuActCopyAuthorDesc'),
      shortcut: '⌘⌥C',
      icon: LuUser,
    },
    {
      id: 'copy-date',
      label: trOr(t, 'git.operations.copyDate', 'Copy Commit Date'),
      category: 'copy',
      description: t('gitAgent.menuActCopyDateDesc'),
      icon: LuClock,
    },
    {
      id: 'copy-share-link',
      label: trOr(t, 'git.operations.copyShareLink', 'Copy Share Link'),
      category: 'copy',
      description: t('gitAgent.menuActCopyShareLinkDesc'),
      icon: LuShare2,
    },
    {
      id: 'copy-issue-card',
      label: trOr(t, 'git.operations.copyIssueCard', 'Copy Issue Card (Markdown)'),
      category: 'copy',
      description: t('gitAgent.menuActCopyIssueCardDesc'),
      icon: LuShare2,
    },
  ]
}

export function buildStashConfigActionCatalog(t: MenuTranslator): StashConfigActionDef[] {
  return [
    {
      id: 'quote-stash-to-agent',
      scope: 'single',
      label: trOr(t, 'git.operations.quoteStashToAgent', 'Quote Stash to Yggi'),
      description: t('gitAgent.menuActStashQuoteDesc'),
      shortcut: '⌥A',
      icon: LuBot,
    },
    {
      id: 'apply-stash',
      scope: 'single',
      label: trOr(t, 'git.operations.applyStash', 'Apply Stash'),
      description: t('gitAgent.menuActStashApplyDesc'),
      icon: LuArchive,
    },
    {
      id: 'pop-stash',
      scope: 'single',
      label: trOr(t, 'git.operations.popStash', 'Pop Stash'),
      description: t('gitAgent.menuActStashPopDesc'),
      icon: LuArchiveRestore,
    },
    {
      id: 'edit-stash-message',
      scope: 'single',
      label: trOr(t, 'git.operations.editStashMessage', 'Edit Stash Message'),
      description: t('gitAgent.menuActStashEditDesc'),
      icon: LuPencil,
    },
    {
      id: 'hide-stash',
      scope: 'single',
      label: trOr(t, 'git.operations.hide', 'Hide'),
      description: t('gitAgent.menuActStashHideDesc'),
      icon: LuEyeOff,
    },
    {
      id: 'drop-stash',
      scope: 'single',
      label: trOr(t, 'git.operations.deleteStash', 'Delete Stash'),
      description: t('gitAgent.menuActStashDropDesc'),
      danger: true,
      icon: LuTrash2,
    },
    {
      id: 'drop-selected-stashes',
      scope: 'multi',
      label: trOr(t, 'git.operations.deleteSelectedStashes', 'Delete {count} selected stashes', { count: 'N' }),
      description: t('gitAgent.menuActStashMultiDropDesc'),
      danger: true,
      icon: LuTrash2,
    },
    {
      id: 'hide-selected-stashes',
      scope: 'multi',
      label: trOr(t, 'git.operations.hideSelectedStashes', 'Hide {count} selected stashes', { count: 'N' }),
      description: t('gitAgent.menuActStashMultiHideDesc'),
      icon: LuEyeOff,
    },
    {
      id: 'clear-stash-selection',
      scope: 'multi',
      label: trOr(t, 'git.operations.clearStashSelection', 'Clear selection'),
      description: t('gitAgent.menuActStashMultiClearDesc'),
      icon: LuEraser,
    },
  ]
}

export function buildRollbackConfigActionCatalog(t: MenuTranslator): RollbackConfigActionDef[] {
  return [
    {
      id: 'rollback-wizard',
      label: trOr(t, 'git.rollback.menuWizard', 'Safe Rollback Wizard…'),
      howItWorks: trOr(
        t,
        'git.rollback.howWizard',
        'Scans downstream colleague edits, dry-run conflicts, and merge-revert risks first, then recommends the safest strategy with secondary confirmation.'
      ),
      defectWarning: trOr(t, 'git.rollback.defectWizardNote', 'Never alters repository state until you review affected commits and confirm.'),
      defectTone: 'info',
      badge: t('gitAgent.menuRecommendedBadge'),
      badgeTone: 'accent',
      icon: LuShieldCheck,
    },
    {
      id: 'revert-commit',
      label: trOr(t, 'git.operations.revertCommitAction', 'Revert Commit'),
      howItWorks: trOr(t, 'git.rollback.howSafeRevert', 'Creates a new inverse commit on the current branch preserving full history; pauses on conflicts for 3-way resolution.'),
      defectWarning: trOr(
        t,
        'git.rollback.defectSafeRevertMenu',
        'Defect: downstream callers may fail at compile/runtime without text conflicts; reverting a merge commit causes future re-merges of that source branch to skip old commits.'
      ),
      defectTone: 'warn',
      icon: LuUndo2,
    },
    {
      id: 'rollback-isolated-mr',
      label: trOr(t, 'git.rollback.menuIsolatedMr', 'Isolated Revert Branch / MR…'),
      howItWorks: trOr(
        t,
        'git.rollback.howIsolatedMr',
        'Checks out a clean isolated worktree/branch from current HEAD, creates the revert commit there so you can inspect diff & CI before merging.'
      ),
      defectWarning: trOr(
        t,
        'git.rollback.defectIsolatedMrMenu',
        'Defect: keeps your workspace clean, but if reverting a merge commit, future re-merges of the original branch still skip old commits.'
      ),
      defectTone: 'info',
      icon: LuGitPullRequest,
    },
    {
      id: 'rollback-cherry-pick-rebuild',
      label: trOr(t, 'git.rollback.menuCherryPickRebuild', 'Rebuild Branch via Cherry-Pick…'),
      howItWorks: trOr(
        t,
        'git.rollback.howCherryPickRebuild',
        'Branches from a clean ancestor before the bad commit, then replays wanted subsequent commits one-by-one in an isolated worktree.'
      ),
      defectWarning: trOr(
        t,
        'git.rollback.defectCherryPickRebuildMenu',
        'Defect: cannot use a plain merge back into main (bad commit would survive); export as a new branch or a tree-sync rollback PR.'
      ),
      defectTone: 'warn',
      icon: LuGitBranchPlus,
    },
    {
      id: 'rollback-file-3way',
      label: trOr(t, 'git.rollback.menuFile3Way', 'Single-File 3-Way Revert…'),
      howItWorks: trOr(
        t,
        'git.rollback.howFile3Way',
        'Extracts the reverse patch only for selected files and applies it via 3-way merge, keeping colleagues edits on other lines.'
      ),
      defectWarning: trOr(
        t,
        'git.rollback.defectFile3WayMenu',
        'Defect: edits in unselected files from the same commit remain in place and may leave cross-file references inconsistent.'
      ),
      defectTone: 'warn',
      icon: LuFileDiff,
    },
    {
      id: 'reset-commit',
      label: trOr(t, 'git.operations.resetToCommit', 'Reset Branch to Commit…', { hash: '…' }),
      howItWorks: trOr(t, 'git.rollback.howResetMixed', 'Moves current branch pointer to the target commit and moves diff back into working tree.'),
      defectWarning: trOr(
        t,
        'git.rollback.defectResetMenu',
        'High risk: drops all commits after this point from branch history. Never force-push onto shared branches or others work will be lost.'
      ),
      defectTone: 'fail',
      badge: trOr(t, 'git.rollback.highRiskBadge', 'High Risk'),
      badgeTone: 'fail',
      icon: LuRotateCcw,
    },
  ]
}

export function buildMenuGroupCatalog(t: MenuTranslator): GroupDef[] {
  return [
    {
      key: 'copy',
      label: trOr(t, 'git.operations.groupCopy', 'Copy'),
      summary: t('gitAgent.menuGroupCopyDesc'),
      includedItems: [
        trOr(t, 'git.operations.copyBranchName', 'Copy Branch Name'),
        trOr(t, 'git.operations.copyFullPath', 'Copy Full Branch'),
        trOr(t, 'git.operations.copyHash', 'Commit Hash'),
        trOr(t, 'git.operations.copySubject', 'Commit Subject'),
        trOr(t, 'git.operations.copyAuthor', 'Author'),
        trOr(t, 'git.operations.copyDate', 'Commit Date'),
        trOr(t, 'git.operations.copyShareLink', 'Share Link'),
        trOr(t, 'git.operations.copyIssueCard', 'Issue Card'),
      ],
      icon: LuShare2,
    },
    {
      key: 'branch',
      label: trOr(t, 'git.operations.groupBranchOps', 'Branch Operations'),
      summary: t('gitAgent.menuGroupBranchDesc'),
      includedItems: [
        trOr(t, 'git.operations.checkoutBranch', 'Checkout'),
        trOr(t, 'git.operations.newBranch', 'New Branch…'),
        trOr(t, 'git.operations.renameBranchAction', 'Rename Branch…'),
        trOr(t, 'git.operations.mergeBranch', 'Merge into Current'),
        trOr(t, 'git.operations.rebaseBranch', 'Rebase onto Target'),
        trOr(t, 'git.operations.pullBranchSimple', 'Pull'),
        trOr(t, 'git.operations.pushBranchSimple', 'Push'),
        trOr(t, 'git.operations.createTag', 'Create Tag…'),
        trOr(t, 'git.operations.deleteBranch', 'Delete Branch'),
      ],
      icon: LuGitBranch,
    },
    {
      key: 'commit',
      label: trOr(t, 'git.operations.groupCommitForwardOps', 'Commit Operations'),
      summary: trOr(t, 'gitAgent.menuGroupCommitForwardDesc', 'Forward commit actions: Cherry-pick, branching from commit, and tag creation'),
      includedItems: [
        trOr(t, 'git.operations.cherryPickSimple', 'Cherry-pick Commit'),
        trOr(t, 'git.operations.newBranch', 'New Branch…'),
        trOr(t, 'git.operations.createTag', 'Create Tag…'),
        trOr(t, 'git.operations.createAnnotatedTag', 'Create Annotated Tag…'),
      ],
      icon: LuGitCommitHorizontal,
    },
    {
      key: 'rollback',
      label: trOr(t, 'git.rollback.menuGroupTitle', 'Rollback & Recovery'),
      summary: trOr(t, 'git.rollback.menuGroupDesc', 'Dedicated rollback strategies with hover defect warnings, downstream collision scan, and secondary confirmation'),
      includedItems: [
        trOr(t, 'git.rollback.menuWizard', 'Safe Rollback Wizard…'),
        trOr(t, 'git.operations.revertCommitAction', 'Revert Commit'),
        trOr(t, 'git.rollback.menuIsolatedMr', 'Isolated Revert Branch / MR…'),
        trOr(t, 'git.rollback.menuCherryPickRebuild', 'Rebuild Branch via Cherry-Pick…'),
        trOr(t, 'git.rollback.menuFile3Way', 'Single-File 3-Way Revert…'),
        trOr(t, 'git.operations.resetSoftDesc', 'Soft Reset'),
        trOr(t, 'git.operations.resetMixedDesc', 'Mixed Reset'),
      ],
      icon: LuShieldCheck,
    },
    {
      key: 'view',
      label: trOr(t, 'git.operations.groupViewOps', 'View & Compare'),
      summary: t('gitAgent.menuGroupViewDesc'),
      includedItems: [
        trOr(t, 'git.operations.compareWorkdir', 'Compare with Working Tree'),
        trOr(t, 'git.operations.soloBranch', 'Solo Branch'),
        trOr(t, 'git.operations.pinBranchSimple', 'Pin to Left'),
        trOr(t, 'git.operations.hideBranchSimple', 'Hide Branch'),
        trOr(t, 'git.operations.setUpstream', 'Set Upstream…'),
      ],
      icon: LuGitCompare,
    },
    {
      key: 'worktree',
      label: trOr(t, 'git.operations.groupWorktree', 'Worktree'),
      summary: t('gitAgent.menuGroupWorktreeDesc'),
      includedItems: [trOr(t, 'git.operations.checkoutWorktree', 'Checkout in New Worktree…'), trOr(t, 'git.operations.openWorktree', 'Open Worktree')],
      icon: LuFolderGit2,
    },
    {
      key: 'remote',
      label: trOr(t, 'git.operations.openRemote', 'Open in Remote'),
      summary: t('gitAgent.menuGroupRemoteDesc'),
      includedItems: [
        trOr(t, 'git.operations.openRemoteCommitSimple', 'Open Commit in Web'),
        trOr(t, 'git.operations.openRemoteBranchSimple', 'Open Branch in Web'),
        trOr(t, 'git.operations.openRemotePr', 'PR / MR'),
        trOr(t, 'git.operations.openRemoteRepo', 'Repository Home'),
      ],
      icon: LuPanelTop,
    },
    {
      key: 'agent',
      label: trOr(t, 'git.operations.groupAgent', 'Agent Diagnostics'),
      summary: t('gitAgent.menuGroupAgentDesc'),
      includedItems: [
        trOr(t, 'gitAgent.menuActionsTitle', 'Agent Actions'),
        trOr(t, 'git.operations.quoteBranchSimple', 'Quote Branch'),
        trOr(t, 'git.operations.quoteCommitSimple', 'Quote Commit'),
      ],
      icon: LuBot,
    },
    {
      key: 'stash',
      label: t('gitAgent.menuGroupStashTitle'),
      summary: t('gitAgent.menuGroupStashDesc'),
      includedItems: [
        trOr(t, 'git.operations.quoteStashToAgent', 'Quote Stash'),
        trOr(t, 'git.operations.applyStash', 'Apply Stash'),
        trOr(t, 'git.operations.popStash', 'Pop Stash'),
        trOr(t, 'git.operations.editStashMessage', 'Edit Stash Message'),
        trOr(t, 'git.operations.hide', 'Hide'),
        trOr(t, 'git.operations.deleteStash', 'Delete Stash'),
      ],
      icon: LuArchive,
    },
    {
      key: 'stashMulti',
      label: t('gitAgent.menuGroupStashMultiTitle'),
      summary: t('gitAgent.menuGroupStashMultiDesc'),
      includedItems: [
        trOr(t, 'git.operations.deleteSelectedStashes', 'Delete {count} selected stashes', { count: 'N' }),
        trOr(t, 'git.operations.hideSelectedStashes', 'Hide {count} selected stashes', { count: 'N' }),
        trOr(t, 'git.operations.clearStashSelection', 'Clear selection'),
      ],
      icon: LuLayers,
    },
  ]
}
