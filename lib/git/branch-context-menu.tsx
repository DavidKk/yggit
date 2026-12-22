'use client'

import React from 'react'
import { LuBot, LuCopy, LuEye, LuFolderGit2, LuGitBranch, LuGitCommitHorizontal, LuPanelTop, LuShieldCheck, LuSparkles } from 'react-icons/lu'

import { quoteBranchToAgent, quoteCommitToAgent } from '@/lib/agent/agent-quote'
import { copyToClipboard } from '@/lib/clipboard'
import { buildBranchContextActions } from '@/lib/git/branch-context-actions'
import { type ContextMenuUserConfig, resolveAgentMenuActionText } from '@/lib/git/context-menu-config'
import type { RollbackStrategyId } from '@/lib/git/rollback-types'
import type { GitCommit, GitWorktree } from '@/lib/git/types'

export type FloatingMenuItem = {
  key: string
  label: string
  icon?: React.ReactNode
  onSelect?: () => Promise<void> | void
  group?: string
  dividerBefore?: boolean
  children?: FloatingMenuItem[]
  danger?: boolean
  shortcut?: string
  checked?: boolean
  badge?: string
  disabled?: boolean
  /** Optional explanation of how this menu action operates (rendered on leaf-item hover). */
  howItWorks?: string
  /** Optional defect / code-loss risk warning (rendered on leaf-item hover). */
  defectWarning?: string
  defectTone?: 'info' | 'warn' | 'fail'
}

export interface BuildBranchMenuOptions {
  target?: 'branch' | 'commit' | 'graph'
  isEdge?: boolean
  branchName?: string
  rawBranchName?: string
  remoteNames?: string[]
  commit?: GitCommit
  repo?: string
  remoteUrl?: string
  worktree?: GitWorktree
  isReadOnly?: boolean
  isRemote?: boolean
  isCurrentBranch?: boolean
  /** Whether the targeted commit belongs to the current checked-out branch lineage (`HEAD`). */
  isCommitOnCurrentBranch?: boolean
  hasWorktrees?: boolean
  soloBranch?: import('@/lib/git/scope').GitHistoryBranch | null
  soloBranches?: readonly import('@/lib/git/scope').GitHistoryBranch[]
  config: ContextMenuUserConfig
  t?: (key: any, vars?: any) => string
  onNotify?: (type: 'success' | 'error', message: string) => void
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => void
  onCreateBranch?: (branchName: string, startPoint?: string) => void
  onDeleteBranch?: (branchName: string) => void
  onRenameBranch?: (oldName: string) => void
  onMergeBranch?: (branchName: string) => void
  onRebaseBranch?: (branchName: string) => void
  onPushBranch?: (branchName: string) => void
  onPullBranch?: (branchName: string) => void
  onCherryPick?: (hash: string) => void
  onUndoCommit?: () => void
  onStashAction?: (action: 'apply' | 'pop' | 'drop' | 'save', index?: number) => void
  onSoloBranch?: (branch: string | null, isRemote?: boolean) => void
  onToggleSoloBranch?: (branch: string, isRemote?: boolean) => void
  onSetUpstream?: (branchName: string) => void
  onPinBranch?: (branchName: string) => void
  isPinned?: boolean
  onHideBranch?: (branchName: string) => void
  isHidden?: boolean
  onCompareWorkdir?: (branchName: string) => void
  onViewBranchChanges?: (branchName: string, isRemote?: boolean) => void
  onResetBranch?: (hash: string, mode: 'soft' | 'mixed') => void
  onRevertCommit?: (hash: string) => void
  onOpenRollbackWizard?: (hash: string, strategy?: RollbackStrategyId) => void
  onCreateTag?: (target: string) => void
  onCreateAnnotatedTag?: (target: string) => void
  onCreateWorktree?: (branchName: string) => void
  onOpenWorktree?: (branchName: string) => void
  onAgentPrompt?: (prompt: string) => void
}

/**
 * Strips only the remote prefix (e.g. "origin/" or "upstream/") from a branch reference,
 * preserving category prefixes like "hotfix/", "feature/", or "release/".
 */
export function stripRemotePrefix(branch?: string, remoteNames?: string[]): string {
  if (!branch) return ''
  if (remoteNames && remoteNames.length > 0) {
    for (const remote of remoteNames) {
      if (!remote) continue
      if (branch.startsWith(`${remote}/`)) {
        return branch.slice(remote.length + 1)
      }
    }
  }
  const commonRemotes = ['origin', 'upstream']
  for (const remote of commonRemotes) {
    if (branch.startsWith(`${remote}/`)) {
      return branch.slice(remote.length + 1)
    }
  }
  return branch
}

/**
 * Normalizes remote repository URL into clean HTTPS web base URL and detects host provider
 */
export function getRemoteWebBase(remoteUrl?: string): { httpsUrl: string; isGitLab: boolean } | null {
  if (!remoteUrl) return null
  const trimmed = remoteUrl.trim()
  if (!trimmed) return null
  let url = trimmed
  if (url.startsWith('git@') && url.includes(':')) {
    url = url.replace(/^git@([^:]+):/, 'https://$1/')
  } else if (url.startsWith('ssh://git@')) {
    url = url.replace(/^ssh:\/\/git@([^/]+)\//, 'https://$1/')
  }
  url = url.replace(/\.git$/, '').replace(/\/$/, '')
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = `https://${url}`
  }
  const isGitLab = url.toLowerCase().includes('gitlab')
  return { httpsUrl: url, isGitLab }
}

/**
 * Builds structured branch / commit context menu adhering to user design specifications:
 * - 4-5 concise main entries: 'Copy ›', 'Branch ops ›', 'Worktree ›', 'Open in remote'
 * - Pinned quick actions area at the top
 * - Dynamic capability checking (read-only repos hide local mutating operations)
 * - Dangerous actions at bottom with confirmation
 * - Agent extension capabilities
 */
export function buildBranchContextMenu(options: BuildBranchMenuOptions): FloatingMenuItem[] {
  const {
    target,
    branchName,
    rawBranchName,
    remoteNames,
    commit,
    repo,
    remoteUrl,
    isReadOnly = false,
    isRemote = false,
    isCurrentBranch = false,
    isCommitOnCurrentBranch = true,
    hasWorktrees = false,
    config,
    t,
    onNotify,
    onAgentPrompt,
    onSoloBranch,
    onCompareWorkdir,
    onPinBranch,
    onHideBranch,
    onSetUpstream,
    onUndoCommit,
  } = options
  const shortHash = commit?.short || commit?.hash?.slice(0, 7) || ''
  const tr = (key: string, fallback: string, vars?: any) => {
    if (!t) return fallback
    const res = t(key, vars)
    return res && res !== key ? res : fallback
  }
  const resolvedTarget: 'branch' | 'commit' | 'graph' = target || (branchName ? 'branch' : 'commit')
  const copyVal = async (text: string) => {
    const ok = await copyToClipboard(text)
    if (ok) onNotify?.('success', tr('git.operations.copiedToClipboard', 'Copied to clipboard'))
    else onNotify?.('error', tr('git.operations.copyFailed', 'Copy failed'))
  }

  const cleanBranch = isRemote && branchName ? stripRemotePrefix(branchName, remoteNames) : branchName
  const fullBranch = rawBranchName || (isRemote && branchName ? branchName : '')

  // 1. Definition of all atomic actions
  const allActions = buildBranchContextActions({
    options,
    tr,
    shortHash,
    copyVal,
    cleanBranch,
    fullBranch,
  })

  const quoteBranchAction: FloatingMenuItem = {
    key: 'quote-branch-to-agent',
    label: tr('git.operations.quoteBranchSimple', 'Quote Branch to Agent'),
    icon: <LuBot className="size-4 shrink-0 text-accent" />,
    shortcut: '⌥A',
    onSelect: () => {
      if (branchName) quoteBranchToAgent(branchName, isRemote, repo)
    },
  }

  const quoteCommitAction: FloatingMenuItem = {
    key: 'quote-commit-to-agent',
    label: tr('git.operations.quoteCommitSimple', 'Quote Commit to Agent'),
    icon: <LuBot className="size-4 shrink-0 text-accent" />,
    shortcut: '⌥A',
    onSelect: () => {
      if (commit) quoteCommitToAgent({ hash: commit.hash, summary: commit.subject, author: commit.author }, repo)
    },
  }

  const items: FloatingMenuItem[] = []

  // Helper: map quick action id to a logical group
  const getQuickActionCategory = (id: string): 'branch' | 'merge' | 'sync' | 'workspace' | 'rollback' | 'copy' | 'other' => {
    if (['checkout-branch', 'new-branch', 'rename-branch', 'delete-branch'].includes(id)) return 'branch'
    if (['merge-branch', 'rebase-branch'].includes(id)) return 'merge'
    if (['pull-branch', 'push-branch', 'set-upstream'].includes(id)) return 'sync'
    if (['stash-changes', 'cherry-pick', 'compare-workdir', 'view-branch-changes'].includes(id)) return 'workspace'
    if (['rollback-wizard', 'revert-commit', 'reset-commit', 'rollback-isolated-mr', 'rollback-cherry-pick-rebuild', 'rollback-file-3way'].includes(id)) return 'rollback'
    if (['copy-branch', 'copy-hash', 'copy-subject', 'copy-author', 'copy-date', 'copy-share-link', 'copy-issue-card'].includes(id)) return 'copy'
    return 'other'
  }

  const isActionAllowed = (actionId: string): boolean => {
    if (!allActions[actionId]) return false
    if (config.hideUnavailableCapabilities && isReadOnly && ['checkout-branch', 'rename-branch', 'delete-branch', 'cherry-pick', 'new-branch'].includes(actionId)) {
      return false
    }
    if (resolvedTarget === 'branch' && !isRemote && actionId === 'new-branch') {
      return false
    }
    if (isCurrentBranch && !isRemote && ['checkout-branch', 'merge-branch', 'rebase-branch', 'delete-branch', 'compare-workdir', 'new-worktree'].includes(actionId)) {
      return false
    }
    if (isRemote && ['rename-branch', 'set-upstream', 'push-branch'].includes(actionId)) {
      return false
    }
    if (actionId === 'set-upstream' && !onSetUpstream) {
      return false
    }
    if (
      !branchName &&
      [
        'checkout-branch',
        'rename-branch',
        'delete-branch',
        'merge-branch',
        'rebase-branch',
        'pull-branch',
        'push-branch',
        'set-upstream',
        'pin-branch',
        'hide-branch',
        'solo-branch',
        'view-branch-changes',
        'copy-branch',
        'copy-full-branch',
      ].includes(actionId)
    ) {
      return false
    }
    if (
      !commit?.hash &&
      [
        'cherry-pick',
        'undo-commit',
        'create-annotated-tag',
        'reset-commit',
        'revert-commit',
        'rollback-wizard',
        'rollback-isolated-mr',
        'rollback-cherry-pick-rebuild',
        'rollback-file-3way',
        'copy-hash',
        'copy-share-link',
        'copy-issue-card',
      ].includes(actionId)
    ) {
      return false
    }
    if (resolvedTarget === 'commit' && ['rename-branch', 'delete-branch'].includes(actionId)) {
      return false
    }
    if (
      resolvedTarget === 'branch' &&
      [
        'cherry-pick',
        'undo-commit',
        'create-annotated-tag',
        'reset-commit',
        'revert-commit',
        'rollback-wizard',
        'rollback-isolated-mr',
        'rollback-cherry-pick-rebuild',
        'rollback-file-3way',
      ].includes(actionId)
    ) {
      return false
    }
    if (
      !isCommitOnCurrentBranch &&
      ['undo-commit', 'reset-commit', 'revert-commit', 'rollback-wizard', 'rollback-isolated-mr', 'rollback-cherry-pick-rebuild', 'rollback-file-3way'].includes(actionId)
    ) {
      return false
    }
    return true
  }

  // 2. Quick Actions Area: Pinned top-level items filtered by target focus and grouped by category
  const filteredQuickActionIds = (config.quickActions || []).filter(isActionAllowed)

  // Ensure Cherry-pick is surfaced directly when right-clicking a commit
  if (resolvedTarget !== 'branch' && commit?.hash && !isReadOnly && !filteredQuickActionIds.includes('cherry-pick')) {
    filteredQuickActionIds.push('cherry-pick')
  }

  // Group quick actions by logical categories with dividers between categories
  const categoryOrder: Record<string, number> = {
    branch: 1,
    merge: 2,
    sync: 3,
    workspace: 4,
    rollback: 5,
    copy: 6,
    other: 7,
  }

  const sortedQuickActionIds = [...filteredQuickActionIds].sort((a, b) => {
    const catA = categoryOrder[getQuickActionCategory(a)] || 99
    const catB = categoryOrder[getQuickActionCategory(b)] || 99
    return catA - catB
  })

  let prevQuickCategory: string | null = null
  for (const actionId of sortedQuickActionIds) {
    const action = allActions[actionId]
    const cat = getQuickActionCategory(actionId)
    const isNewCategory = prevQuickCategory !== null && prevQuickCategory !== cat
    items.push({
      ...action,
      dividerBefore: isNewCategory,
    })
    if (actionId === 'solo-branch' && allActions['exit-all-solo']) {
      items.push(allActions['exit-all-solo'])
    }
    prevQuickCategory = cat
  }

  // 3. Focused Quick Quote to Git Agent (Only ONE quote action in top-level matching target focus)
  // Belongs to its own Agent Quick group with a divider
  if (resolvedTarget === 'branch') {
    if (branchName) {
      items.push({
        ...quoteBranchAction,
        dividerBefore: items.length > 0,
      })
    }
  } else if (resolvedTarget === 'commit') {
    if (commit) {
      items.push({
        ...quoteCommitAction,
        dividerBefore: items.length > 0,
      })
    }
  } else {
    // graph node / author
    if (commit) {
      items.push({
        ...quoteCommitAction,
        dividerBefore: items.length > 0,
      })
    }
  }

  // 4. SOLO branch view & Branch Overall Changes entry (when branch is specified, focused on branch)
  if (branchName && resolvedTarget === 'branch') {
    let addedFocusSection = false
    if ((onSoloBranch || options.onToggleSoloBranch) && !items.some((item) => item.key === 'solo-branch')) {
      items.push({
        ...allActions['solo-branch'],
        dividerBefore: items.length > 0,
      })
      addedFocusSection = true
      if (allActions['exit-all-solo']) {
        items.push(allActions['exit-all-solo'])
      }
    }
    if (!items.some((item) => item.key === 'view-branch-changes')) {
      items.push({
        ...allActions['view-branch-changes'],
        dividerBefore: !addedFocusSection && items.length > 0,
      })
    }
  }

  // Helper: ensure the first item of a secondary group gets dividerBefore: true to separate from previous group
  let isFirstGitSecondaryGroup = true
  const markGitSecondaryDivider = () => {
    if (isFirstGitSecondaryGroup) {
      isFirstGitSecondaryGroup = false
      return items.length > 0
    }
    return false
  }

  // 5. "Branch operations" submenu (dynamically filtered by repository capabilities; read-only mode hides write operations)
  const showBranchGroup = config.enabledGroups.branch && (!isReadOnly || !config.hideUnavailableCapabilities)
  if (showBranchGroup && branchName) {
    const branchChildren: FloatingMenuItem[] = []

    // Sub-group 1: Checkout, new branch & rename
    const checkoutGroup: FloatingMenuItem[] = []
    if (resolvedTarget !== 'branch') {
      checkoutGroup.push({ ...quoteBranchAction, dividerBefore: false })
    }
    if (isActionAllowed('checkout-branch')) checkoutGroup.push(allActions['checkout-branch'])
    if (isActionAllowed('new-branch')) checkoutGroup.push(allActions['new-branch'])
    if (isActionAllowed('rename-branch')) checkoutGroup.push(allActions['rename-branch'])
    branchChildren.push(...checkoutGroup)

    // Sub-group 2: Merge & rebase
    const mergeGroup: FloatingMenuItem[] = ['merge-branch', 'rebase-branch'].filter(isActionAllowed).map((id) => allActions[id])
    mergeGroup.forEach((act, idx) => {
      branchChildren.push({
        ...act,
        dividerBefore: idx === 0 && branchChildren.length > 0,
      })
    })

    // Sub-group 3: Remote sync & upstream tracking
    const syncGroup: FloatingMenuItem[] = ['pull-branch', 'push-branch', 'set-upstream'].filter(isActionAllowed).map((id) => allActions[id])
    syncGroup.forEach((act, idx) => {
      branchChildren.push({
        ...act,
        dividerBefore: idx === 0 && branchChildren.length > 0,
      })
    })

    // Sub-group 4: Tag management
    if (isActionAllowed('create-tag')) {
      branchChildren.push({
        ...allActions['create-tag'],
        dividerBefore: branchChildren.length > 0,
      })
    }

    // Sub-group 5: Danger zone
    if (isActionAllowed('delete-branch')) {
      branchChildren.push({
        ...allActions['delete-branch'],
        dividerBefore: branchChildren.length > 0,
      })
    }

    if (branchChildren.length > 0) {
      const branchGroupLabel =
        resolvedTarget === 'commit' ? tr('git.operations.groupRelatedBranchOps', 'Related Branch Operations') : tr('git.operations.groupBranchOps', 'Branch Operations')

      items.push({
        key: 'menu-branch-group',
        label: branchGroupLabel,
        icon: <LuGitBranch className="size-4 shrink-0 text-ink-soft" />,
        dividerBefore: markGitSecondaryDivider(),
        children: branchChildren,
      })
    }
  }

  // 6. "Commit Operations" submenu (Log/Commit target only — requires a selected commit hash)
  const showCommitGroup = (config.enabledGroups as any).commit !== false && resolvedTarget !== 'branch' && Boolean(commit?.hash)
  if (showCommitGroup) {
    const commitChildren: FloatingMenuItem[] = []

    // Sub-group 1: Agent quote
    if (resolvedTarget !== 'commit' && commit) {
      commitChildren.push({ ...quoteCommitAction, dividerBefore: false })
    }

    // Sub-group 2: Apply commit
    if (commit?.hash) {
      commitChildren.push({
        ...allActions['cherry-pick'],
        dividerBefore: commitChildren.length > 0,
      })
    }

    // Sub-group 3: Tag & branch management from commit
    const tagGroup: FloatingMenuItem[] = [
      ...(commit?.hash && isActionAllowed('new-branch') ? [allActions['new-branch']] : []),
      allActions['create-tag'],
      allActions['create-annotated-tag'],
    ]
    tagGroup.forEach((act, idx) => {
      commitChildren.push({
        ...act,
        dividerBefore: idx === 0 && commitChildren.length > 0,
      })
    })

    if (commitChildren.length > 0) {
      items.push({
        key: 'menu-commit-group',
        label: tr('git.operations.groupCommitForwardOps', 'Commit Operations'),
        icon: <LuGitCommitHorizontal className="size-4 shrink-0 text-ink-soft" />,
        dividerBefore: markGitSecondaryDivider(),
        children: commitChildren,
      })
    }
  }

  // 6b. "Rollback & Recovery" submenu (Log/Commit target only & commit must belong to current checked-out branch)
  const disabledRollbackSet = new Set(config.disabledRollbackActions || [])
  const showRollbackGroup =
    config.enabledGroups.rollback !== false &&
    resolvedTarget !== 'branch' &&
    Boolean(commit?.hash) &&
    isCommitOnCurrentBranch &&
    (!isReadOnly || !config.hideUnavailableCapabilities)
  if (showRollbackGroup) {
    const rollbackChildren: FloatingMenuItem[] = []

    if (!disabledRollbackSet.has('rollback-wizard')) {
      rollbackChildren.push(allActions['rollback-wizard'])
    }

    const safeStrategies = ['revert-commit', 'rollback-isolated-mr', 'rollback-cherry-pick-rebuild', 'rollback-file-3way'].filter((id) => !disabledRollbackSet.has(id))
    safeStrategies.forEach((id, idx) => {
      const action = allActions[id]
      if (!action) return
      rollbackChildren.push({
        ...action,
        dividerBefore: idx === 0 && rollbackChildren.length > 0,
      })
    })

    if (!disabledRollbackSet.has('reset-commit')) {
      rollbackChildren.push(
        {
          ...allActions['reset-soft'],
          dividerBefore: rollbackChildren.length > 0,
        },
        allActions['reset-mixed']
      )
    }

    if (rollbackChildren.length > 0) {
      items.push({
        key: 'menu-rollback-group',
        label: tr('git.rollback.menuGroupTitle', 'Rollback & Recovery'),
        icon: <LuShieldCheck className="size-4 shrink-0 text-warn" />,
        dividerBefore: markGitSecondaryDivider(),
        children: rollbackChildren,
      })
    }
  }

  // 7. "View & Compare" submenu
  const showViewGroup = (config.enabledGroups as any).view !== false && Boolean(branchName || onCompareWorkdir || onPinBranch || onHideBranch)
  if (showViewGroup) {
    const viewChildren: FloatingMenuItem[] = []

    // Sub-group 1: Compare & diff
    if (isActionAllowed('view-branch-changes') && !items.some((item) => item.key === 'view-branch-changes')) {
      viewChildren.push(allActions['view-branch-changes'])
    }
    if (isActionAllowed('compare-workdir')) {
      viewChildren.push(allActions['compare-workdir'])
    }

    // Sub-group 2: Branch organization & filtering
    if (branchName) {
      viewChildren.push({
        ...allActions['pin-branch'],
        dividerBefore: viewChildren.length > 0,
      })
      viewChildren.push(allActions['hide-branch'])
    }

    if (viewChildren.length > 0) {
      items.push({
        key: 'menu-view-group',
        label: tr('git.operations.groupViewOps', 'View & Compare'),
        icon: <LuEye className="size-4 shrink-0 text-ink-soft" />,
        dividerBefore: markGitSecondaryDivider(),
        children: viewChildren,
      })
    }
  }

  // 8. Copy & Extensions Group (Copy, Worktree, Open in remote)
  let isFirstCopyExtensionGroup = true
  const markCopyExtensionDivider = () => {
    if (isFirstCopyExtensionGroup) {
      isFirstCopyExtensionGroup = false
      return items.length > 0
    }
    return false
  }

  // "Copy" submenu
  if (config.enabledGroups.copy) {
    const copyChildren: FloatingMenuItem[] = []

    // 1. Commit metadata items
    const commitMetaItems: FloatingMenuItem[] = []
    if (commit?.hash) commitMetaItems.push(allActions['copy-hash'])
    if (commit?.subject) commitMetaItems.push(allActions['copy-subject'])
    if (commit?.author) commitMetaItems.push(allActions['copy-author'])
    if (commit?.date) commitMetaItems.push(allActions['copy-date'])

    // 2. Branch name & path items
    const branchMetaItems: FloatingMenuItem[] = []
    if (cleanBranch || branchName) branchMetaItems.push(allActions['copy-branch'])
    if (fullBranch && cleanBranch && fullBranch !== cleanBranch) branchMetaItems.push(allActions['copy-full-branch'])

    // 3. Sharing & collaboration items
    const shareItems: FloatingMenuItem[] = []
    if (commit?.hash) shareItems.push(allActions['copy-share-link'])
    if (commit) shareItems.push(allActions['copy-issue-card'])

    // Order groups according to right-clicked target:
    // If clicking branch column, branch info is at the top; if clicking commit column, commit info is at the top
    const primarySection = resolvedTarget === 'branch' ? branchMetaItems : commitMetaItems
    const secondarySection = resolvedTarget === 'branch' ? commitMetaItems : branchMetaItems

    if (primarySection.length > 0) {
      copyChildren.push(...primarySection)
    }

    if (secondarySection.length > 0) {
      secondarySection.forEach((item, idx) => {
        copyChildren.push({
          ...item,
          dividerBefore: idx === 0 && copyChildren.length > 0,
        })
      })
    }

    if (shareItems.length > 0) {
      shareItems.forEach((item, idx) => {
        copyChildren.push({
          ...item,
          dividerBefore: idx === 0 && copyChildren.length > 0,
        })
      })
    }

    if (copyChildren.length > 0) {
      items.push({
        key: 'menu-copy-group',
        label: tr('git.operations.groupCopy', 'Copy'),
        icon: <LuCopy className="size-4 shrink-0 text-ink-soft" />,
        dividerBefore: markCopyExtensionDivider(),
        children: copyChildren,
      })
    }
  }

  // 9. "Worktree" submenu (displayed only when real worktree handlers are available and repository is not read-only)
  const worktreeChildren: FloatingMenuItem[] = []
  if (options.onCreateWorktree && isActionAllowed('new-worktree')) {
    worktreeChildren.push(allActions['new-worktree'])
  }
  if (options.onOpenWorktree && isActionAllowed('open-worktree')) {
    worktreeChildren.push(allActions['open-worktree'])
  }
  const showWorktree = config.enabledGroups.worktree && (hasWorktrees || !config.hideUnavailableCapabilities) && !isReadOnly && worktreeChildren.length > 0
  if (showWorktree) {
    items.push({
      key: 'menu-worktree-group',
      label: tr('git.operations.groupWorktree', 'Worktree'),
      icon: <LuFolderGit2 className="size-4 shrink-0 text-ink-soft" />,
      dividerBefore: markCopyExtensionDivider(),
      children: worktreeChildren,
    })
  }

  // 10. "Open in Remote" (Direct clean remote link for the targeted commit or branch)
  const remoteBase = getRemoteWebBase(remoteUrl)
  if (config.enabledGroups.remote && remoteBase) {
    const { httpsUrl } = remoteBase
    const targetBranch = cleanBranch || branchName

    if (resolvedTarget === 'branch' && targetBranch) {
      items.push({
        key: 'open-remote-branch',
        label: tr('git.operations.openRemoteBranchSimple', 'Open Branch in Remote'),
        icon: <LuPanelTop className="size-4 shrink-0 text-ink-soft" />,
        dividerBefore: markCopyExtensionDivider(),
        onSelect: () => {
          window.open(`${httpsUrl}/tree/${encodeURIComponent(targetBranch)}`, '_blank', 'noopener,noreferrer')
        },
      })
    } else if (commit?.hash) {
      items.push({
        key: 'open-remote-commit',
        label: tr('git.operations.openRemoteCommitSimple', 'Open Commit in Remote'),
        icon: <LuPanelTop className="size-4 shrink-0 text-ink-soft" />,
        dividerBefore: markCopyExtensionDivider(),
        onSelect: () => {
          window.open(`${httpsUrl}/commit/${commit.hash}`, '_blank', 'noopener,noreferrer')
        },
      })
    } else if (targetBranch) {
      items.push({
        key: 'open-remote-branch',
        label: tr('git.operations.openRemoteBranchSimple', 'Open Branch in Remote'),
        icon: <LuPanelTop className="size-4 shrink-0 text-ink-soft" />,
        dividerBefore: markCopyExtensionDivider(),
        onSelect: () => {
          window.open(`${httpsUrl}/tree/${encodeURIComponent(targetBranch)}`, '_blank', 'noopener,noreferrer')
        },
      })
    }
  }

  // 11. "Agent Intelligent Capabilities" (custom actions enabled in configuration)
  if (config.enabledGroups.agent && config.agentActions?.some((a) => a.enabled)) {
    const activeAgentActions = config.agentActions.filter((a) => a.enabled)
    items.push({
      key: 'menu-agent-group',
      label: tr('git.operations.groupAgent', 'Agent AI Diagnostics'),
      icon: <LuBot className="size-4 shrink-0 text-accent" />,
      dividerBefore: true,
      children: activeAgentActions.map((agentAct) => {
        const resolvedAct = resolveAgentMenuActionText(agentAct, (key) => tr(key, ''))
        return {
          key: agentAct.id,
          label: resolvedAct.label,
          icon: <LuSparkles className="size-3.5 shrink-0 text-accent" />,
          onSelect: () => {
            const prompt = `${resolvedAct.prompt}\n(Target repo: ${repo || 'Current project'}, Branch: ${branchName || 'HEAD'}, Commit: ${shortHash || 'Latest'})`
            onAgentPrompt?.(prompt)
          },
        }
      }),
    })
  }

  // 12. Undo commit (when right-clicking HEAD commit in Log view with undo support)
  if (onUndoCommit && resolvedTarget !== 'branch' && commit?.hash && isCommitOnCurrentBranch) {
    items.push({
      ...allActions['undo-commit'],
      dividerBefore: true,
    })
  }

  return items
}
