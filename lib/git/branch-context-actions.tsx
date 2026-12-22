'use client'

import React from 'react'
import {
  LuArchive,
  LuArrowDownToLine,
  LuArrowUpFromLine,
  LuClock,
  LuCloud,
  LuCopy,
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
  LuPanelTop,
  LuPencil,
  LuPin,
  LuShare2,
  LuTag,
  LuText,
  LuTrash2,
  LuUndo2,
  LuUser,
} from 'react-icons/lu'

import { dispatchOpenBranchComparison } from '@/lib/git/branch-compare'
import { makeShareUrl } from '@/lib/git/resolver'
import { buildRollbackMenuActions } from '@/lib/git/rollback-menu-actions'
import { formatIssueShareCard, makeIssueShareUrl } from '@/lib/git/share-card'

import { type BuildBranchMenuOptions, type FloatingMenuItem, getRemoteWebBase } from './branch-context-menu'

export interface BuildBranchActionsParams {
  options: BuildBranchMenuOptions
  tr: (key: string, fallback: string, vars?: any) => string
  shortHash: string
  copyVal: (text: string) => Promise<void>
  cleanBranch?: string
  fullBranch: string
}

export function buildBranchContextActions({ options, tr, shortHash, copyVal, cleanBranch, fullBranch }: BuildBranchActionsParams): Record<string, FloatingMenuItem> {
  const {
    branchName,
    commit,
    repo,
    remoteUrl,
    isRemote,
    soloBranch,
    soloBranches,
    config: _config,
    onCheckoutBranch,
    onCreateBranch,
    onDeleteBranch,
    onRenameBranch,
    onMergeBranch,
    onRebaseBranch,
    onPushBranch,
    onPullBranch,
    onCherryPick,
    onUndoCommit,
    onStashAction,
    onSoloBranch,
    onToggleSoloBranch,
    onSetUpstream,
    onPinBranch,
    isPinned,
    onHideBranch,
    isHidden,
    onCompareWorkdir,
    onViewBranchChanges,
    onResetBranch,
    onRevertCommit,
    onOpenRollbackWizard,
    onCreateTag,
    onCreateAnnotatedTag,
    onCreateWorktree,
    onOpenWorktree,
    onNotify,
  } = options

  const soloName = fullBranch || branchName
  const activeSoloBranches = soloBranches ?? (soloBranch ? [soloBranch] : [])
  const targetKind = isRemote ? 'remote' : 'local'
  const isSolo = activeSoloBranches.some((b) => b.kind === targetKind && b.name === soloName)
  const showExitAllSolo = Boolean(onSoloBranch && activeSoloBranches.length > 0 && (activeSoloBranches.length > 1 || !isSolo))

  const actions: Record<string, FloatingMenuItem> = {
    'solo-branch': {
      key: 'solo-branch',
      label: isSolo ? tr('git.operations.unsoloBranch', 'Unsolo branch') : tr('git.operations.soloBranch', 'Solo branch'),
      icon: isSolo ? <LuEyeOff className="size-4 shrink-0 text-accent" /> : <LuEye className="size-4 shrink-0 text-accent" />,
      checked: isSolo,
      onSelect: () => {
        if (onToggleSoloBranch && soloName) {
          onToggleSoloBranch(soloName, Boolean(isRemote))
          return
        }
        if (onSoloBranch) {
          onSoloBranch(isSolo ? null : soloName || null, Boolean(isRemote))
        }
      },
    },
    'view-branch-changes': {
      key: 'view-branch-changes',
      label: tr('git.operations.viewBranchChanges', 'View Branch Overall Changes'),
      icon: <LuFileDiff className="size-4 shrink-0 text-accent" />,
      onSelect: () => {
        const targetBranchName = fullBranch || branchName || ''
        if (!targetBranchName) return
        if (onViewBranchChanges) {
          onViewBranchChanges(targetBranchName, Boolean(isRemote))
          return
        }
        dispatchOpenBranchComparison({ mode: 'single', branchName: targetBranchName, isRemote: Boolean(isRemote) })
      },
    },
    'copy-branch': {
      key: 'copy-branch',
      label: tr('git.operations.copyBranchName', 'Copy branch name'),
      icon: <LuGitBranch className="size-4 shrink-0 text-accent" />,
      shortcut: '⌘C',
      onSelect: () => {
        if (cleanBranch || branchName) void copyVal(cleanBranch || branchName || '')
      },
    },
    'copy-full-branch': {
      key: 'copy-full-branch',
      label: tr('git.operations.copyFullPath', 'Copy full branch'),
      icon: <LuCopy className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (fullBranch) void copyVal(fullBranch)
      },
    },
    'copy-hash': {
      key: 'copy-hash',
      label: tr('git.operations.copyHash', 'Copy commit hash'),
      icon: <LuHash className="size-4 shrink-0 text-ink-soft" />,
      badge: shortHash,
      shortcut: '⌘⇧C',
      onSelect: () => {
        if (commit?.hash) void copyVal(commit.hash)
      },
    },
    'copy-subject': {
      key: 'copy-subject',
      label: tr('git.operations.copySubject', 'Copy commit message'),
      icon: <LuText className="size-4 shrink-0 text-ink-soft" />,
      shortcut: '⌥⌘C',
      onSelect: () => {
        if (commit?.subject) void copyVal(commit.subject)
      },
    },
    'copy-author': {
      key: 'copy-author',
      label: tr('git.operations.copyAuthor', 'Copy author'),
      icon: <LuUser className="size-4 shrink-0 text-ink-soft" />,
      shortcut: '⌘⌥C',
      onSelect: () => {
        if (commit?.author) void copyVal(commit.author)
      },
    },
    'copy-date': {
      key: 'copy-date',
      label: tr('git.operations.copyDate', 'Copy commit date'),
      icon: <LuClock className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (commit?.date) void copyVal(commit.date)
      },
    },
    'copy-share-link': {
      key: 'copy-share-link',
      label: tr('git.operations.copyShareLink', 'Copy share link'),
      icon: <LuShare2 className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (!commit?.hash) return
        const shareUrl = makeShareUrl(repo || '', commit.hash, remoteUrl)
        const full = typeof window !== 'undefined' ? `${window.location.origin}${shareUrl}` : shareUrl
        void copyVal(full)
      },
    },
    'copy-issue-card': {
      key: 'copy-issue-card',
      label: tr('git.operations.copyIssueCard', 'Copy issue share card'),
      icon: <LuShare2 className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (!commit) return
        const fullShareUrl =
          typeof window !== 'undefined'
            ? `${window.location.origin}${makeIssueShareUrl({
                repoName: (repo || '').split('/').pop() || repo || '',
                repoPathOrUrl: repo || '',
                remoteUrl,
                commit,
              })}`
            : makeIssueShareUrl({
                repoName: (repo || '').split('/').pop() || repo || '',
                repoPathOrUrl: repo || '',
                remoteUrl,
                commit,
              })
        const card = formatIssueShareCard(
          {
            repoName: (repo || '').split('/').pop() || repo || '',
            repoPathOrUrl: repo || '',
            remoteUrl,
            commit,
          },
          fullShareUrl
        )
        void copyVal(card.markdown)
      },
    },
    'checkout-branch': {
      key: 'checkout-branch',
      label: isRemote ? tr('git.operations.checkoutRemote', 'Checkout as local branch') : tr('git.operations.checkoutBranch', 'Switch to branch'),
      icon: <LuGitPullRequest className="size-4 shrink-0 text-accent" />,
      onSelect: () => {
        if (branchName) onCheckoutBranch?.(branchName, isRemote)
      },
    },
    'new-branch': {
      key: 'new-branch',
      label: tr('git.operations.newBranch', 'New branch...'),
      icon: <LuGitBranchPlus className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onCreateBranch) {
          onCreateBranch(branchName || '', commit?.hash)
        } else {
          onNotify?.('success', `Ready to create branch based on ${branchName || shortHash}`)
        }
      },
    },
    'rename-branch': {
      key: 'rename-branch',
      label: tr('git.operations.renameBranchAction', 'Rename branch...'),
      icon: <LuPencil className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (branchName && onRenameBranch) {
          onRenameBranch(branchName)
        } else {
          onNotify?.('success', `Rename branch: ${branchName}`)
        }
      },
    },
    'merge-branch': {
      key: 'merge-branch',
      label: tr('git.operations.mergeBranch', 'Merge into current branch'),
      icon: <LuGitMerge className="size-4 shrink-0 text-ink-soft" />,
      disabled: Boolean(options.isEdge),
      ...(options.isEdge
        ? {
            defectWarning: tr('git.errors.edgeMergeRebaseUnsupported', 'Not supported in Edge mode; switch to Local mode.'),
            defectTone: 'warn' as const,
          }
        : {}),
      onSelect: () => {
        if (options.isEdge) return
        if (branchName && onMergeBranch) {
          onMergeBranch(branchName)
        } else {
          onNotify?.('success', `Merge branch: ${branchName}`)
        }
      },
    },
    'rebase-branch': {
      key: 'rebase-branch',
      label: tr('git.operations.rebaseBranch', 'Rebase onto this branch'),
      icon: <LuGitCommitHorizontal className="size-4 shrink-0 text-accent" />,
      disabled: Boolean(options.isEdge),
      ...(options.isEdge
        ? {
            defectWarning: tr('git.errors.edgeMergeRebaseUnsupported', 'Not supported in Edge mode; switch to Local mode.'),
            defectTone: 'warn' as const,
          }
        : {}),
      onSelect: () => {
        if (options.isEdge) return
        if (branchName && onRebaseBranch) {
          onRebaseBranch(branchName)
        } else {
          onNotify?.('success', `Rebase branch: ${branchName}`)
        }
      },
    },
    'push-branch': {
      key: 'push-branch',
      label: tr('git.operations.pushBranchSimple', 'Push branch'),
      icon: <LuArrowUpFromLine className="size-4 shrink-0 text-accent" />,
      onSelect: () => {
        const b = cleanBranch || branchName
        if (b && onPushBranch) {
          onPushBranch(b)
        } else if (b) {
          onNotify?.('error', tr('git.operations.pushFailed', 'Push handler not configured'))
        }
      },
    },
    'pull-branch': {
      key: 'pull-branch',
      label: tr('git.operations.pullBranchSimple', 'Pull branch'),
      icon: <LuArrowDownToLine className="size-4 shrink-0 text-ok" />,
      onSelect: () => {
        const b = cleanBranch || branchName
        if (b && onPullBranch) {
          onPullBranch(b)
        } else if (b) {
          onNotify?.('error', tr('git.operations.pullFailed', 'Pull handler not configured'))
        }
      },
    },
    'stash-changes': {
      key: 'stash-changes',
      label: tr('git.operations.stashChangesSimple', 'Stash changes'),
      icon: <LuArchive className="size-4 shrink-0 text-accent" />,
      onSelect: () => {
        if (onStashAction) {
          onStashAction('save')
        }
      },
    },
    'cherry-pick': {
      key: 'cherry-pick',
      label: tr('git.operations.cherryPickSimple', 'Cherry-pick commit'),
      icon: <LuGitCommitHorizontal className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (commit?.hash && onCherryPick) {
          onCherryPick(commit.hash)
        } else {
          onNotify?.('success', `Ready to cherry-pick: ${shortHash}`)
        }
      },
    },
    'undo-commit': {
      key: 'undo-commit',
      label: tr('git.operations.undoCommitSimple', 'Undo commit'),
      icon: <LuUndo2 className="size-4 shrink-0 text-fail" />,
      danger: true,
      onSelect: () => {
        onUndoCommit?.()
      },
    },
    'create-tag': {
      key: 'create-tag',
      label: tr('git.operations.createTag', 'Create tag...'),
      icon: <LuTag className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onCreateTag && (commit?.hash || branchName)) {
          onCreateTag(commit?.hash || branchName || '')
        } else {
          onNotify?.('success', `Create tag at commit: ${shortHash}`)
        }
      },
    },
    'delete-branch': {
      key: 'delete-branch',
      label: branchName ? tr('git.operations.deleteBranchAction', `Delete branch ${branchName}`, { branch: branchName }) : tr('git.operations.deleteBranch', 'Delete branch'),
      icon: <LuTrash2 className="size-4 shrink-0 text-fail" />,
      danger: true,
      onSelect: () => {
        if (branchName && onDeleteBranch) {
          onDeleteBranch(branchName)
        } else {
          onNotify?.('success', `Deleted branch: ${branchName}`)
        }
      },
    },
    'new-worktree': {
      key: 'new-worktree',
      label: tr('git.operations.checkoutWorktree', 'Checkout in new worktree...'),
      icon: <LuFolderPlus className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onCreateWorktree) onCreateWorktree(cleanBranch || branchName || '')
      },
    },
    'open-worktree': {
      key: 'open-worktree',
      label: tr('git.operations.openWorktree', 'Open worktree'),
      icon: <LuFolderGit2 className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onOpenWorktree) onOpenWorktree(cleanBranch || branchName || '')
      },
    },
    'open-remote': {
      key: 'open-remote',
      label: tr('git.operations.openRemote', 'Open in remote repository'),
      icon: <LuPanelTop className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        const parsed = getRemoteWebBase(remoteUrl)
        if (!parsed) return
        let url = parsed.httpsUrl
        if (cleanBranch || branchName) url = `${url}/tree/${encodeURIComponent(cleanBranch || branchName || '')}`
        else if (commit?.hash) url = `${url}/commit/${commit.hash}`
        window.open(url, '_blank', 'noopener,noreferrer')
      },
    },
    'set-upstream': {
      key: 'set-upstream',
      label: branchName ? tr('git.operations.setUpstreamAction', `Set upstream (${branchName})`, { branch: branchName }) : tr('git.operations.setUpstream', 'Set upstream...'),
      icon: <LuCloud className="size-4 shrink-0 text-accent" />,
      onSelect: () => {
        if (branchName && onSetUpstream) {
          onSetUpstream(branchName)
        } else {
          onNotify?.('success', `Set upstream: ${branchName || ''}`)
        }
      },
    },
    ...buildRollbackMenuActions({
      repo,
      shortHash,
      commitHash: commit?.hash || '',
      tr,
      onOpenRollbackWizard,
      onRevertCommit,
      onResetBranch,
      onNotify,
    }),
    'create-annotated-tag': {
      key: 'create-annotated-tag',
      label: tr('git.operations.createAnnotatedTag', 'Create annotated tag...'),
      icon: <LuTag className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onCreateAnnotatedTag && (commit?.hash || branchName)) {
          onCreateAnnotatedTag(commit?.hash || branchName || '')
        } else {
          onNotify?.('success', `Create annotated tag: ${shortHash}`)
        }
      },
    },
    'compare-workdir': {
      key: 'compare-workdir',
      label: tr('git.operations.compareWorkdir', 'Compare with working tree'),
      icon: <LuGitCompare className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onCompareWorkdir && branchName) {
          onCompareWorkdir(branchName)
        } else {
          onNotify?.('success', `Compare with working tree: ${branchName || shortHash}`)
        }
      },
    },
    'pin-branch': {
      key: 'pin-branch',
      label: isPinned ? tr('git.operations.unpinBranchSimple', 'Unpin branch') : tr('git.operations.pinBranchSimple', 'Pin branch'),
      icon: <LuPin className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onPinBranch && branchName) {
          onPinBranch(branchName)
        } else {
          onNotify?.('success', `Toggled pin state: ${branchName || ''}`)
        }
      },
    },
    'hide-branch': {
      key: 'hide-branch',
      label: isHidden ? tr('git.operations.unhideBranchSimple', 'Unhide branch') : tr('git.operations.hideBranchSimple', 'Hide branch'),
      icon: isHidden ? <LuEye className="size-4 shrink-0 text-accent" /> : <LuEyeOff className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        if (onHideBranch && branchName) {
          onHideBranch(branchName)
        } else {
          onNotify?.('success', `Toggled hidden state: ${branchName || ''}`)
        }
      },
    },
  }

  if (showExitAllSolo) {
    actions['exit-all-solo'] = {
      key: 'exit-all-solo',
      label: `${tr('git.operations.exitSolo', 'Show All Branches')} (${activeSoloBranches.length})`,
      icon: <LuEyeOff className="size-4 shrink-0 text-ink-soft" />,
      onSelect: () => {
        onSoloBranch?.(null)
      },
    }
  }

  return actions
}
