'use client'

import React from 'react'
import {
  LuArrowDownToLine,
  LuArrowRightLeft,
  LuBot,
  LuChevronDown,
  LuChevronRight,
  LuCopy,
  LuCornerDownRight,
  LuEraser,
  LuExternalLink,
  LuEye,
  LuEyeOff,
  LuFolder,
  LuGitBranch,
  LuGitCommitHorizontal,
  LuGitMerge,
  LuHash,
  LuLogOut,
  LuPencil,
  LuText,
  LuTrash2,
  LuTriangleAlert,
} from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import type { FloatingMenuItem } from '@/components/git/RefChipsCell'
import { useT } from '@/components/i18n/LocaleProvider'
import { quotePromptToAgent, quoteRemoteToAgent, quoteTagToAgent, quoteWorktreeToAgent } from '@/lib/agent/agent-quote'
import { copyToClipboard } from '@/lib/clipboard'
import { maskUserHomePath } from '@/lib/format-home-path'
import { requestDangerConfirm } from '@/lib/git/confirm-danger'
import { getGitDriver } from '@/lib/git/driver'
import { applyOptimisticRemoteRemove, applyOptimisticTagDelete } from '@/lib/git/optimistic-updates'
import type { GitLogView, GitSelection, GitWorktreeEntry } from '@/lib/git/types'

import { type BranchNode, collectAllBranchItems, openFolderInHost } from './sidebarUtils'
import { useStashContextMenu } from './useStashContextMenu'

export interface UseSidebarContextMenusOptions {
  view: GitLogView
  isEdge?: boolean
  onRefresh?: () => Promise<void> | void
  onOpenRepo?: (repo: string) => void
  onSwitchWorktree?: (worktreePath: string) => void
  onManagePrunableWorktree?: (entry: GitWorktreeEntry) => void
  onOpenPruneWorktrees?: () => void
  prunableWorktreeCount?: number
  onSelect?: (selection: GitSelection) => void
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => Promise<void> | void
  onSoloRemote?: (remote: string | null) => void
  onToggleHideRemote?: (remote: string) => void
  onStashAction?: (action: 'apply' | 'pop' | 'drop', index: number) => void | Promise<void>
  selectedStashes?: GitLogView['stashes']
  onClearStashSelection?: () => void
  selectedWorktrees?: GitWorktreeEntry[]
  onClearWorktreeSelection?: () => void
  soloRemote?: string | null
  hiddenRemotes?: string[]
  openRemotes: Record<string, boolean>
  setOpenRemotes: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  remoteDefault: boolean
  toggleFolder: (id: string) => void
  setContextMenu: (m: { anchor: { x: number; y: number }; ariaLabel: string; items: FloatingMenuItem[] } | null) => void
  setHiddenStashes: React.Dispatch<React.SetStateAction<string[]>>
  copyValue: (v: string) => Promise<void> | void
  setDeleteFolderModal: (v: { open: boolean; folderLabel: string; branchesToDelete: string[]; skippedCurrentBranch: string | null } | null) => void
  setEditRemoteState: React.Dispatch<React.SetStateAction<{ open: boolean; remote: string; url: string }>>
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
  runWithGraphRollback?: RunWithGraphRollback
}

export function useSidebarContextMenus({
  view,
  isEdge,
  onRefresh,
  onOpenRepo,
  onSwitchWorktree,
  onManagePrunableWorktree,
  onOpenPruneWorktrees,
  prunableWorktreeCount = 0,
  onSelect,
  onCheckoutBranch,
  onSoloRemote,
  onToggleHideRemote,
  onStashAction,
  selectedStashes = [],
  onClearStashSelection,
  selectedWorktrees = [],
  onClearWorktreeSelection,
  soloRemote,
  hiddenRemotes,
  openRemotes,
  setOpenRemotes,
  remoteDefault,
  toggleFolder,
  setContextMenu,
  setHiddenStashes,
  copyValue,
  setDeleteFolderModal,
  setEditRemoteState,
  notify,
  runWithGraphRollback,
}: UseSidebarContextMenusOptions) {
  const t = useT()
  const confirmModal = useOptionalConfirm()

  const handleStashContextMenu = useStashContextMenu({
    view,
    onRefresh,
    onStashAction,
    selectedStashes,
    onClearStashSelection,
    setContextMenu,
    setHiddenStashes,
    notify,
    runWithGraphRollback,
  })

  const handleTagContextMenu = (e: React.MouseEvent, tag: { name: string; tip: string }) => {
    e.preventDefault()
    e.stopPropagation()
    const currentBranch = view.branch || 'HEAD'

    const items: FloatingMenuItem[] = [
      {
        key: 'fast-forward-tag',
        label: t('git.operations.fastForwardTagTo', { tag: tag.name, branch: currentBranch }) || `Fast-forward ${tag.name} to ${currentBranch}`,
        icon: <LuGitMerge className="size-3.5 shrink-0 text-accent" />,
        onSelect: async () => {
          try {
            const driver = getGitDriver()
            await driver.mergeBranch(view.repo, tag.name)
            notify.success(`Fast-forwarded ${tag.name} to ${currentBranch}`)
            await onRefresh?.()
          } catch (err) {
            notify.error(err instanceof Error ? err.message : 'Fast-forward failed')
          }
        },
      },
      {
        key: 'merge-into-tag',
        label: t('git.operations.mergeBranchIntoTag', { branch: currentBranch, tag: tag.name }) || `Merge ${currentBranch} into ${tag.name}`,
        icon: <LuGitMerge className="size-3.5 shrink-0 text-ink-soft" />,
        onSelect: async () => {
          try {
            const driver = getGitDriver()
            await driver.mergeBranch(view.repo, tag.tip)
            notify.success(`Merged ${currentBranch} into ${tag.name}`)
            await onRefresh?.()
          } catch (err) {
            notify.error(err instanceof Error ? err.message : 'Merge failed')
          }
        },
      },
      {
        key: 'rebase-onto-tag',
        label: t('git.operations.rebaseBranchOntoTag', { branch: currentBranch, tag: tag.name }) || `Rebase ${currentBranch} onto ${tag.name}`,
        icon: <LuGitCommitHorizontal className="size-3.5 shrink-0 text-accent" />,
        onSelect: async () => {
          try {
            const driver = getGitDriver()
            await driver.rebaseBranch(view.repo, tag.name)
            notify.success(`Rebased ${currentBranch} onto ${tag.name}`)
            await onRefresh?.()
          } catch (err) {
            notify.error(err instanceof Error ? err.message : 'Rebase failed')
          }
        },
      },
      {
        key: 'checkout-tag',
        label: t('git.operations.checkoutTagCommit', { tag: tag.name }) || `Checkout the commit at ${tag.name}`,
        icon: <LuCornerDownRight className="size-3.5 shrink-0 text-accent" />,
        onSelect: () => void onCheckoutBranch?.(tag.tip),
      },
      {
        key: 'quote-tag-to-agent',
        label: t('git.operations.quoteTagToAgent') || 'Quote Tag to Agent',
        icon: <LuBot className="size-3.5 shrink-0 text-accent" />,
        shortcut: '⌥A',
        dividerBefore: true,
        onSelect: () => {
          quoteTagToAgent(tag.name, tag.tip, view.repo)
        },
      },
      {
        key: 'delete-tag',
        label: t('git.operations.deleteTagLocally', { tag: tag.name }) || `Delete tag ${tag.name}`,
        icon: <LuTrash2 className="size-3.5 shrink-0 text-fail" />,
        danger: true,
        dividerBefore: true,
        onSelect: async () => {
          const confirmed = await requestDangerConfirm(confirmModal, {
            title: t('git.operations.deleteTagLocally', { tag: tag.name }) || `Delete ${tag.name} locally`,
            description: t('git.operations.deleteTagConfirm', { tag: tag.name }) || `Are you sure you want to delete tag "${tag.name}"?`,
            confirmLabel: t('git.project.delete') || 'Delete',
            confirmVariant: 'fail',
          })
          if (!confirmed) return
          if (runWithGraphRollback) {
            await runWithGraphRollback(
              (state) => applyOptimisticTagDelete(state, tag.name),
              async () => {
                const driver = getGitDriver()
                const res = await driver.deleteTag?.(view.repo, tag.name)
                if (res && !res.ok) throw new Error(res.message || 'Failed to delete tag')
              },
              'Failed to delete tag'
            )
            return
          }
          try {
            const driver = getGitDriver()
            await driver.deleteTag?.(view.repo, tag.name)
            await onRefresh?.()
          } catch (err) {
            notify.error(err instanceof Error ? err.message : 'Failed to delete tag')
          }
        },
      },
    ]

    setContextMenu({
      anchor: { x: e.clientX, y: e.clientY },
      ariaLabel: tag.name,
      items,
    })
  }

  const handleWorktreeContextMenu = (e: React.MouseEvent, entry: GitWorktreeEntry) => {
    e.preventDefault()
    e.stopPropagation()

    if (selectedWorktrees.length > 1 && selectedWorktrees.some((w) => w.path === entry.path)) {
      const prunableSelected = selectedWorktrees.filter((w) => Boolean(w.prunable) && !w.bare)
      const multiItems: FloatingMenuItem[] = []

      if (!isEdge && prunableSelected.length > 0) {
        multiItems.push({
          key: 'prune-selected-worktrees',
          label: t('git.operations.pruneSelectedWorktrees', { count: prunableSelected.length }) || `Clean ${prunableSelected.length} selected missing worktree(s)`,
          icon: <LuEraser className="size-3.5 shrink-0 text-fail" />,
          danger: true,
          onSelect: async () => {
            const confirmed = await requestDangerConfirm(confirmModal, {
              title: t('git.operations.pruneWorktreesConfirmTitle') || 'Clean Missing Worktrees',
              description: t('git.operations.pruneWorktreesConfirmDesc') || 'Remove the selected missing worktree registrations? Their branches will remain untouched.',
              confirmLabel: t('git.operations.pruneWorktreesConfirmBtn') || 'Confirm Clean',
              confirmVariant: 'fail',
            })
            if (!confirmed) return
            try {
              const driver = getGitDriver()
              if (!driver.pruneWorktrees) throw new Error(t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
              const res = await driver.pruneWorktrees(
                view.repo,
                prunableSelected.map((w) => w.path)
              )
              if (!res.ok) throw new Error(res.message || t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
              const count = typeof res.count === 'number' ? res.count : prunableSelected.length
              notify.success(t('git.operations.pruneWorktreesSuccess', { count }) || `Cleaned ${count} missing worktree(s)`)
              onClearWorktreeSelection?.()
              await onRefresh?.()
            } catch (err) {
              notify.error(err instanceof Error ? err.message : t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
            }
          },
        })
      }

      multiItems.push(
        {
          key: 'ask-agent-selected-worktrees',
          label: t('git.operations.askAgentSelectedWorktrees', { count: selectedWorktrees.length }) || `Ask Yggi about ${selectedWorktrees.length} selected worktrees`,
          icon: <LuBot className="size-3.5 shrink-0 text-accent" />,
          dividerBefore: multiItems.length > 0,
          onSelect: () => {
            const worktreeList = selectedWorktrees.map((w) => `- ${w.branch || t('git.sidebar.detached')} (${maskUserHomePath(w.path)})`).join('\n')
            quotePromptToAgent(`请帮我分析以下 ${selectedWorktrees.length} 个 Worktree 的状态与清理建议：\n${worktreeList}`)
          },
        },
        {
          key: 'copy-selected-worktree-paths',
          label: t('git.operations.copySelectedWorktreePaths', { count: selectedWorktrees.length }) || `Copy ${selectedWorktrees.length} selected paths`,
          icon: <LuCopy className="size-3.5 shrink-0 text-ink-soft" />,
          dividerBefore: true,
          onSelect: () => void copyValue(selectedWorktrees.map((w) => w.path).join('\n')),
        },
        {
          key: 'clear-worktree-selection',
          label: t('git.operations.clearStashSelection') || 'Clear selection',
          icon: <LuEraser className="size-3.5 shrink-0 text-ink-soft" />,
          dividerBefore: true,
          onSelect: () => onClearWorktreeSelection?.(),
        }
      )

      setContextMenu({
        anchor: { x: e.clientX, y: e.clientY },
        ariaLabel: `${selectedWorktrees.length} worktrees`,
        items: multiItems,
      })
      return
    }

    if (selectedWorktrees.length > 1) {
      onClearWorktreeSelection?.()
    }
    const switchTarget = onSwitchWorktree ?? onOpenRepo
    const mainWorktree = view.worktrees[0] && !view.worktrees[0].bare && !view.worktrees[0].prunable ? view.worktrees[0] : undefined
    const exitable = !isEdge && Boolean(entry.current && mainWorktree && entry.path !== mainWorktree.path && !entry.prunable && !entry.bare && switchTarget)
    const switchable = !isEdge && !entry.current && !entry.prunable && !entry.bare && Boolean(switchTarget)
    const groupWorktree = t('git.operations.groupWorktree') || 'Worktree'
    const groupView = t('git.operations.groupView') || 'View'
    const groupCopy = t('git.operations.groupCopy') || 'Copy'
    const maskedPath = maskUserHomePath(entry.path)
    const items: FloatingMenuItem[] = []

    if (exitable && mainWorktree && switchTarget) {
      items.push({
        key: 'exit-worktree',
        label: t('git.operations.exitWorktree') || 'Exit linked worktree workspace',
        icon: <LuLogOut className="size-3.5 shrink-0 text-accent" />,
        group: groupWorktree,
        onSelect: () => switchTarget(mainWorktree.path),
      })
    }
    if (switchable && switchTarget) {
      items.push({
        key: 'switch-worktree',
        label: t('git.operations.openWorktree') || 'Open linked worktree workspace',
        icon: <LuArrowRightLeft className="size-3.5 shrink-0 text-accent" />,
        group: groupWorktree,
        onSelect: () => switchTarget(entry.path),
      })
    }
    if (!isEdge && !entry.prunable && !entry.bare) {
      items.push({
        key: 'open-folder',
        label: t('git.operations.openFolder') || 'Open folder',
        icon: <LuFolder className="size-3.5 shrink-0 text-ink-soft" />,
        group: groupWorktree,
        onSelect: () => void openFolderInHost(entry.path, () => notify.error(t('git.errors.openFolder') || 'Could not open folder')),
      })
    }
    if (!isEdge && entry.prunable && !entry.bare && onManagePrunableWorktree) {
      items.push({
        key: 'manage-missing-worktree',
        label: t('git.operations.missingWorktreeAction') || 'Repair or Remove Worktree…',
        icon: <LuTriangleAlert className="size-3.5 shrink-0 text-warn" />,
        group: groupWorktree,
        onSelect: () => onManagePrunableWorktree(entry),
      })
    }
    if (!isEdge && prunableWorktreeCount > 0 && onOpenPruneWorktrees && entry.prunable && !entry.bare) {
      items.push({
        key: 'prune-missing-worktrees',
        label: t('git.operations.pruneWorktreesAction', { count: prunableWorktreeCount }) || `Clean missing worktrees (${prunableWorktreeCount})`,
        icon: <LuEraser className="size-3.5 shrink-0 text-warn" />,
        group: groupWorktree,
        onSelect: () => onOpenPruneWorktrees(),
      })
    }
    if (onSelect) {
      items.push({
        key: 'locate-worktree-commit',
        label: t('git.diff.locateInGraph') || 'Locate in commit graph',
        icon: <LuGitCommitHorizontal className="size-3.5 shrink-0 text-ink-soft" />,
        group: groupView,
        dividerBefore: items.length > 0,
        onSelect: () => onSelect({ kind: 'worktree', path: entry.path }),
      })
    }

    items.push({
      key: 'quote-worktree-to-agent',
      label: t('git.operations.quoteWorktreeToAgent') || 'Quote Worktree to Agent',
      icon: <LuBot className="size-3.5 shrink-0 text-accent" />,
      shortcut: '⌥A',
      group: 'agent',
      dividerBefore: items.length > 0,
      onSelect: () => {
        quoteWorktreeToAgent(entry.path, entry.branch, view.repo)
      },
    })

    const copyChildren: FloatingMenuItem[] = [
      {
        key: 'copy-path',
        label: t('git.operations.copyLocalPathAction', { path: maskedPath }),
        icon: <LuFolder className="size-3.5 shrink-0 text-accent" />,
        onSelect: () => void copyValue(entry.path),
      },
    ]
    if (entry.branch) {
      const br = entry.branch
      copyChildren.push({
        key: 'copy-branch',
        label: `${t('git.graph.copyBranchName')} (${br})`,
        icon: <LuGitBranch className="size-3.5 shrink-0 text-accent" />,
        onSelect: () => void copyValue(br),
      })
    }
    copyChildren.push({
      key: 'copy-head',
      label: `${t('git.graph.copyCommitHash')} (${entry.head.slice(0, 7)})`,
      icon: <LuHash className="size-3.5 shrink-0 text-ink-soft" />,
      onSelect: () => void copyValue(entry.head),
    })

    items.push({
      key: 'menu-copy-group',
      label: groupCopy,
      icon: <LuCopy className="size-3.5 shrink-0 text-ink-soft" />,
      group: groupCopy,
      dividerBefore: items.length > 0,
      children: copyChildren,
    })

    setContextMenu({
      anchor: { x: e.clientX, y: e.clientY },
      ariaLabel: entry.branch || maskedPath,
      items,
    })
  }

  const handleFolderContextMenu = (e: React.MouseEvent, node: BranchNode, kind: 'local' | 'remote', folderId: string, expanded: boolean) => {
    e.preventDefault()
    e.stopPropagation()

    const branchItems = collectAllBranchItems(node)
    const items: FloatingMenuItem[] = []

    if (node.children.length > 0) {
      items.push({
        key: 'toggle-folder',
        label: expanded ? t('git.operations.collapseGroup') || 'Collapse group' : t('git.operations.expandGroup') || 'Expand group',
        icon: expanded ? <LuChevronDown className="size-3.5 shrink-0" /> : <LuChevronRight className="size-3.5 shrink-0" />,
        onSelect: () => toggleFolder(folderId),
      })
    }

    const copyChildren: FloatingMenuItem[] = [
      {
        key: 'copy-folder-name',
        label: (t('git.operations.copyGroupName') || 'Copy group name ({name})').replace('{name}', node.label),
        icon: <LuFolder className="size-3.5 shrink-0 text-accent" />,
        onSelect: () => void copyValue(node.label),
      },
    ]

    if (node.id && node.id !== node.label) {
      copyChildren.push({
        key: 'copy-folder-path',
        label: (t('git.operations.copyGroupPath') || 'Copy full group path ({path})').replace('{path}', node.id),
        icon: <LuCopy className="size-3.5 shrink-0" />,
        onSelect: () => void copyValue(node.id),
      })
    }

    if (branchItems.length > 0) {
      copyChildren.push({
        key: 'copy-branches-list',
        label: (t('git.operations.copyGroupBranches') || 'Copy branch names in group ({count})').replace('{count}', String(branchItems.length)),
        icon: <LuGitBranch className="size-3.5 shrink-0 text-accent" />,
        onSelect: () => void copyValue(branchItems.map((b) => b.name).join('\n')),
      })
    }

    if (node.item) {
      const tipCommit = view.commits.find((c) => c.hash === node.item?.tip)
      if (tipCommit) {
        copyChildren.push(
          {
            key: 'copy-commit-subject',
            label: `${t('git.graph.copyCommitSubject') || 'Copy commit message'} (${tipCommit.subject})`,
            icon: <LuText className="size-3.5 shrink-0 text-ink-soft" />,
            onSelect: () => void copyValue(tipCommit.subject),
          },
          {
            key: 'copy-commit-hash',
            label: `${t('git.graph.copyCommitHash') || 'Copy Commit SHA'} (${tipCommit.short || tipCommit.hash.slice(0, 7)})`,
            icon: <LuHash className="size-3.5 shrink-0 text-ink-soft" />,
            onSelect: () => void copyValue(tipCommit.hash),
          }
        )
      } else if (node.item.tip) {
        const hash = node.item.tip
        copyChildren.push({
          key: 'copy-commit-hash',
          label: `${t('git.graph.copyCommitHash') || 'Copy Commit SHA'} (${hash.slice(0, 7)})`,
          icon: <LuHash className="size-3.5 shrink-0 text-ink-soft" />,
          onSelect: () => void copyValue(hash),
        })
      }
    }

    if (copyChildren.length > 0) {
      items.push({
        key: 'copy-folder-group',
        label: t('git.operations.groupCopy') || 'Copy',
        icon: <LuCopy className="size-3.5 shrink-0 text-ink-soft" />,
        dividerBefore: items.length > 0,
        children: copyChildren,
      })
    }

    if (kind === 'local' && branchItems.length > 0) {
      const currentBranch = view.head || view.branch
      const skipped = branchItems.find((b) => b.current || (Boolean(currentBranch) && b.name === currentBranch))
      const branchesToDelete = branchItems.filter((b) => !b.current && (!currentBranch || b.name !== currentBranch)).map((b) => b.name)

      if (branchesToDelete.length > 0) {
        items.push({
          key: 'delete-folder-branches',
          label: t('git.operations.deleteFolderBranches', { count: branchesToDelete.length }) || `Delete all branches in folder (${branchesToDelete.length})`,
          icon: <LuTrash2 className="size-3.5 shrink-0 text-fail" />,
          danger: true,
          dividerBefore: true,
          onSelect: () => {
            setDeleteFolderModal({
              open: true,
              folderLabel: node.label,
              branchesToDelete,
              skippedCurrentBranch: skipped ? skipped.name : null,
            })
          },
        })
      }
    }

    setContextMenu({
      anchor: { x: e.clientX, y: e.clientY },
      ariaLabel: node.label,
      items,
    })
  }

  const handleRemoteGroupContextMenu = (e: React.MouseEvent, group: { source: string; count: number; tree: BranchNode[] }) => {
    e.preventDefault()
    e.stopPropagation()

    const allRemoteBranches = group.tree.flatMap(collectAllBranchItems)
    const expanded = openRemotes[group.source] ?? remoteDefault
    const isSolo = soloRemote === group.source
    const isHidden = hiddenRemotes?.includes(group.source)

    const remoteSource = view.remoteSources?.find((r) => r.name === group.source)
    const remoteUrl = remoteSource?.url || (group.source === 'origin' ? view.remoteUrl : '') || ''

    const items: FloatingMenuItem[] = [
      {
        key: 'quote-remote-to-agent',
        label: t('git.operations.quoteRemoteToAgent') || 'Quote Remote to Agent',
        icon: <LuBot className="size-3.5 shrink-0 text-accent" />,
        shortcut: '⌥A',
        onSelect: () => {
          quoteRemoteToAgent(group.source, remoteUrl, view.repo)
        },
      },
      {
        key: 'fetch-remote',
        label: (t('git.operations.fetchRemoteActionSimple') || `Fetch ${group.source}`).replace('{remote}', group.source),
        icon: <LuArrowDownToLine className="size-3.5 shrink-0 text-accent" />,
        onSelect: async () => {
          try {
            notify.info((t('git.operations.fetchingRemote') || `Fetching ${group.source}...`).replace('{remote}', group.source))
            const driver = getGitDriver()
            await driver.fetch(view.repo, { remote: group.source, prune: true })
            notify.success((t('git.operations.fetchRemoteSuccess') || `Fetched ${group.source}`).replace('{remote}', group.source))
            await onRefresh?.()
          } catch (err) {
            notify.error(err instanceof Error ? err.message : 'Fetch failed')
          }
        },
      },
      {
        key: 'edit-remote',
        label: (t('git.operations.editRemoteActionSimple') || `Edit ${group.source}`).replace('{remote}', group.source),
        icon: <LuPencil className="size-3.5 shrink-0 text-ink-soft" />,
        onSelect: async () => {
          let url = remoteUrl
          if (!url) {
            const driver = getGitDriver()
            url = (await driver.getRemoteUrl?.(view.repo, group.source).catch(() => '')) || ''
          }
          setEditRemoteState({ open: true, remote: group.source, url })
        },
      },
      {
        key: 'remove-remote',
        label: (t('git.operations.removeRemoteActionSimple') || `Remove ${group.source}`).replace('{remote}', group.source),
        icon: <LuTrash2 className="size-3.5 shrink-0 text-fail" />,
        danger: true,
        onSelect: async () => {
          const confirmed = await requestDangerConfirm(confirmModal, {
            title: (t('git.operations.removeRemoteActionSimple') || `Remove ${group.source}`).replace('{remote}', group.source),
            description: (
              t('git.operations.removeRemoteConfirm') || `Are you sure you want to remove remote "${group.source}"? This will remove the remote and its tracking branches.`
            ).replace('{remote}', group.source),
            confirmLabel: t('git.project.delete') || 'Delete',
            confirmVariant: 'fail',
          })
          if (!confirmed) return
          if (runWithGraphRollback) {
            await runWithGraphRollback(
              (state) => applyOptimisticRemoteRemove(state, group.source),
              async () => {
                const driver = getGitDriver()
                const res = await driver.removeRemote?.(view.repo, group.source)
                if (res && !res.ok) throw new Error(res.message || 'Failed to remove remote')
              },
              'Failed to remove remote'
            )
            return
          }
          try {
            const driver = getGitDriver()
            await driver.removeRemote?.(view.repo, group.source)
            await onRefresh?.()
          } catch (err) {
            notify.error(err instanceof Error ? err.message : 'Failed to remove remote')
          }
        },
      },
      {
        key: 'hide-remote',
        label: isHidden ? t('git.operations.unhide') || 'Unhide' : t('git.operations.hide') || 'Hide',
        icon: isHidden ? <LuEye className="size-3.5 shrink-0 text-accent" /> : <LuEyeOff className="size-3.5 shrink-0 text-ink-soft" />,
        dividerBefore: true,
        onSelect: () => onToggleHideRemote?.(group.source),
      },
      {
        key: 'solo-remote',
        label: isSolo ? t('git.operations.unsolo') || 'Unsolo' : t('git.operations.solo') || 'Solo',
        icon: isSolo ? <LuEyeOff className="size-3.5 shrink-0 text-accent" /> : <LuEye className="size-3.5 shrink-0 text-accent" />,
        onSelect: () => onSoloRemote?.(isSolo ? null : group.source),
      },
      {
        key: 'copy-remote-link',
        label: (t('git.operations.copyLinkToRemoteSimple') || `Copy link to remote: ${group.source}`).replace('{remote}', group.source),
        icon: <LuCopy className="size-3.5 shrink-0 text-accent" />,
        dividerBefore: true,
        onSelect: async () => {
          let url = remoteUrl
          if (!url) {
            const driver = getGitDriver()
            url = (await driver.getRemoteUrl?.(view.repo, group.source).catch(() => '')) || ''
          }
          if (!url) {
            notify.error('Remote URL not found')
            return
          }
          const ok = await copyToClipboard(url)
          if (ok) {
            notify.success((t('git.operations.copyRemoteUrlSuccess') || 'Copied remote URL: {url}').replace('{url}', url))
          } else {
            notify.error('Copy failed')
          }
        },
      },
    ]

    const webUrl = remoteUrl ? remoteUrl.replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git$/, '') : ''
    if (webUrl && (webUrl.startsWith('http://') || webUrl.startsWith('https://'))) {
      items.push({
        key: 'open-remote-browser',
        label: t('git.operations.openRemoteInBrowser') || 'Open remote repository in browser',
        icon: <LuExternalLink className="size-3.5 shrink-0 text-ink-soft" />,
        onSelect: () => {
          window.open(webUrl, '_blank', 'noopener,noreferrer')
        },
      })
    }

    if (allRemoteBranches.length > 0) {
      items.push({
        key: 'copy-remote-branches',
        label: (t('git.operations.copyAllRemoteBranches') || 'Copy all branch names in remote ({count})').replace('{count}', String(allRemoteBranches.length)),
        icon: <LuGitBranch className="size-3.5 shrink-0 text-accent" />,
        dividerBefore: true,
        onSelect: () => void copyValue(allRemoteBranches.map((b) => b.name).join('\n')),
      })
    }

    items.push({
      key: 'toggle-remote-group',
      label: expanded ? t('git.operations.collapseRemote') || 'Collapse remote' : t('git.operations.expandRemote') || 'Expand remote',
      icon: expanded ? <LuChevronDown className="size-3.5 shrink-0" /> : <LuChevronRight className="size-3.5 shrink-0" />,
      onSelect: () => setOpenRemotes((prev) => ({ ...prev, [group.source]: !expanded })),
    })

    setContextMenu({
      anchor: { x: e.clientX, y: e.clientY },
      ariaLabel: group.source,
      items,
    })
  }

  return {
    handleTagContextMenu,
    handleStashContextMenu,
    handleWorktreeContextMenu,
    handleFolderContextMenu,
    handleRemoteGroupContextMenu,
  }
}
