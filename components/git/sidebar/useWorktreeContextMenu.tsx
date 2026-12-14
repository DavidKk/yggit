'use client'

import React from 'react'
import { LuArrowRightLeft, LuBot, LuCopy, LuEraser, LuFolder, LuGitBranch, LuGitCommitHorizontal, LuHash, LuLogOut, LuTrash2, LuTriangleAlert } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import type { FloatingMenuItem } from '@/components/git/RefChipsCell'
import { useT } from '@/components/i18n/LocaleProvider'
import { quotePromptToAgent, quoteWorktreeToAgent } from '@/lib/agent/agent-quote'
import { maskUserHomePath } from '@/lib/format-home-path'
import { deleteLocalBranchWithMergedFallback, findLinkedLocalBranchForWorktree } from '@/lib/git/branch-hygiene'
import { removeWorktreeWithDirtyConfirm, requestDangerConfirm } from '@/lib/git/confirm-danger'
import { getGitDriver } from '@/lib/git/driver'
import type { GitLogView, GitSelection, GitWorktreeEntry } from '@/lib/git/types'

import { openFolderInHost } from './sidebarUtils'

export interface UseWorktreeContextMenuOptions {
  view: GitLogView
  isEdge?: boolean
  onRefresh?: () => Promise<void> | void
  onOpenRepo?: (repo: string) => void
  onSwitchWorktree?: (worktreePath: string) => void
  onManagePrunableWorktree?: (entry: GitWorktreeEntry) => void
  onOpenPruneWorktrees?: () => void
  prunableWorktreeCount?: number
  onSelect?: (selection: GitSelection) => void
  selectedWorktrees?: GitWorktreeEntry[]
  onClearWorktreeSelection?: () => void
  setContextMenu: (m: { anchor: { x: number; y: number }; ariaLabel: string; items: FloatingMenuItem[] } | null) => void
  copyValue: (v: string) => Promise<void> | void
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
  }
}

/** Provides right-click context menu items for worktree entries (single and multi-select). */
export function useWorktreeContextMenu({
  view,
  isEdge,
  onRefresh,
  onOpenRepo,
  onSwitchWorktree,
  onManagePrunableWorktree,
  onOpenPruneWorktrees,
  prunableWorktreeCount = 0,
  onSelect,
  selectedWorktrees = [],
  onClearWorktreeSelection,
  setContextMenu,
  copyValue,
  notify,
}: UseWorktreeContextMenuOptions) {
  const t = useT()
  const confirmModal = useOptionalConfirm()

  const handleWorktreeContextMenu = (e: React.MouseEvent, entry: GitWorktreeEntry) => {
    e.preventDefault()
    e.stopPropagation()

    if (selectedWorktrees.length > 1 && selectedWorktrees.some((w) => w.path === entry.path)) {
      const mainWtPath = view.worktrees[0] && !view.worktrees[0].bare ? view.worktrees[0].path : undefined
      const removableSelected = selectedWorktrees.filter((w) => !w.current && !w.bare && w.path !== mainWtPath)
      const prunableSelected = removableSelected.filter((w) => Boolean(w.prunable))
      const activeSelected = removableSelected.filter((w) => !w.prunable)
      const multiItems: FloatingMenuItem[] = []

      if (!isEdge && removableSelected.length > 0) {
        const onlyPrunable = activeSelected.length === 0
        multiItems.push({
          key: 'prune-selected-worktrees',
          label: onlyPrunable
            ? t('git.operations.pruneSelectedWorktrees', { count: prunableSelected.length }) || `Clean ${prunableSelected.length} selected missing worktree(s)`
            : t('git.operations.deleteSelectedWorktrees', { count: removableSelected.length }) || `Delete ${removableSelected.length} selected worktree(s)`,
          icon: <LuTrash2 className="size-3.5 shrink-0 text-fail" />,
          danger: true,
          onSelect: async () => {
            const linkedBranches = removableSelected
              .map((w) => findLinkedLocalBranchForWorktree({ branches: view.branches, branchName: w.branch, primaryBranch: view.primaryBranch }))
              .filter((b): b is NonNullable<typeof b> => Boolean(b))
            const uniqueBranches = [...new Map(linkedBranches.map((b) => [b.name, b])).values()]
            const allMerged = uniqueBranches.length > 0 && uniqueBranches.every((b) => Boolean(b.mergedIntoPrimary))
            let deleteLinkedBranches = allMerged
            const dirtyTotal = activeSelected.reduce((sum, w) => sum + (w.dirty ? Math.max(1, w.dirtyCount ?? 1) : 0), 0)
            const baseBatchDesc = onlyPrunable
              ? t('git.operations.pruneWorktreesConfirmDesc') || 'Remove the selected missing worktree registrations? Their branches will remain untouched.'
              : t('git.operations.deleteSelectedWorktrees', { count: removableSelected.length }) || `Delete ${removableSelected.length} selected worktree(s)?`
            const batchDescription =
              dirtyTotal > 0
                ? `${baseBatchDesc}\n\n${t('git.operations.worktreeDirtyWarning', { count: dirtyTotal }) || `Warning: ${dirtyTotal} uncommitted or untracked change(s) exist in this worktree.`}`
                : baseBatchDesc
            const confirmed = await requestDangerConfirm(confirmModal, {
              title: onlyPrunable ? t('git.operations.pruneWorktreesConfirmTitle') || 'Clean Missing Worktrees' : t('git.operations.deleteWorktree') || 'Delete Worktree',
              description: batchDescription,
              confirmLabel: t('git.operations.pruneWorktreesConfirmBtn') || 'Clean',
              confirmVariant: 'fail',
              ...(uniqueBranches.length > 0
                ? {
                    checkbox: {
                      label:
                        t('git.operations.worktreeAlsoDeleteBranchesGeneric', { count: uniqueBranches.length }) || `Also delete linked local branch(es) (${uniqueBranches.length})`,
                      defaultChecked: allMerged,
                      onChange: (checked: boolean) => {
                        deleteLinkedBranches = checked
                      },
                    },
                  }
                : {}),
            })
            if (!confirmed) return
            let count = 0
            try {
              const driver = getGitDriver()
              if (prunableSelected.length > 0) {
                if (!driver.pruneWorktrees) throw new Error(t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
                const res = await driver.pruneWorktrees(
                  view.repo,
                  prunableSelected.map((w) => w.path)
                )
                if (!res.ok) throw new Error(res.message || t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
                count += typeof res.count === 'number' ? res.count : prunableSelected.length
              }
              if (activeSelected.length > 0) {
                if (!driver.removeWorktree) throw new Error(t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
                for (const wt of activeSelected) {
                  if (wt.dirty) {
                    const removedRes = await removeWorktreeWithDirtyConfirm({
                      driver,
                      repo: view.repo,
                      worktree: wt,
                      confirmModal,
                      t,
                      fallbackError: t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree',
                    })
                    if (!removedRes.removed) return
                  } else {
                    const res = await driver.removeWorktree(view.repo, wt.path, { allowActive: true, force: true })
                    if (!res.ok) throw new Error(res.message || t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
                  }
                  count += 1
                }
              }
              if (deleteLinkedBranches && typeof driver.deleteBranch === 'function') {
                for (const b of uniqueBranches) {
                  const isMerged = Boolean(b.mergedIntoPrimary)
                  await deleteLocalBranchWithMergedFallback({
                    driver,
                    repo: view.repo,
                    branch: b.name,
                    force: !isMerged,
                    fallbackOnNotFullyMerged: isMerged,
                  })
                }
              }
              notify.success(
                onlyPrunable
                  ? t('git.operations.pruneWorktreesSuccess', { count }) || `Cleaned ${count} missing worktree(s)`
                  : t('git.operations.cleanWorktreesSuccess', { count }) || `Cleaned ${count} worktree(s)`
              )
              onClearWorktreeSelection?.()
            } catch (err) {
              notify.error(err instanceof Error ? err.message : t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
            } finally {
              if (count > 0) await onRefresh?.()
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
            quotePromptToAgent(`请帮我分析以下 ${selectedWorktrees.length} 个工作区的状态与清理建议：\n${worktreeList}`)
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
    const isLinkedWorktree = !isEdge && !entry.bare && Boolean(mainWorktree ? entry.path !== mainWorktree.path : !entry.current)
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
    if (isLinkedWorktree && !entry.prunable) {
      items.push({
        key: 'delete-worktree',
        label: t('git.operations.deleteWorktree') || 'Delete Worktree',
        icon: <LuTrash2 className="size-3.5 shrink-0 text-fail" />,
        group: groupWorktree,
        danger: true,
        onSelect: async () => {
          const linkedBranch = findLinkedLocalBranchForWorktree({ branches: view.branches, branchName: entry.branch, primaryBranch: view.primaryBranch })
          let deleteLinkedBranch = Boolean(linkedBranch?.mergedIntoPrimary)
          const targetLabel = entry.branch || maskedPath
          const baseSingleDesc = t('git.operations.deleteWorktreeConfirm', { branch: targetLabel, path: maskedPath }) || `Remove linked worktree "${targetLabel}" at ${maskedPath}?`
          const singleDescription = entry.dirty
            ? `${baseSingleDesc}\n\n${
                t('git.operations.worktreeDirtyWarning', { count: Math.max(1, entry.dirtyCount ?? 1) }) ||
                `Warning: ${Math.max(1, entry.dirtyCount ?? 1)} uncommitted or untracked change(s) exist in this worktree.`
              }`
            : baseSingleDesc
          const confirmed = await requestDangerConfirm(confirmModal, {
            title: t('git.operations.deleteWorktree') || 'Delete Worktree',
            description: singleDescription,
            confirmLabel: t('git.operations.deleteWorktree') || 'Delete Worktree',
            confirmVariant: 'fail',
            ...(linkedBranch
              ? {
                  checkbox: {
                    label: t('git.operations.worktreeAlsoDeleteBranch', { branch: linkedBranch.name }) || `Also delete linked local branch "${linkedBranch.name}"`,
                    defaultChecked: Boolean(linkedBranch.mergedIntoPrimary),
                    onChange: (checked: boolean) => {
                      deleteLinkedBranch = checked
                    },
                  },
                }
              : {}),
          })
          if (!confirmed) return
          let worktreeRemoved = false
          try {
            const driver = getGitDriver()
            if (!driver.removeWorktree) throw new Error(t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
            const targetRepo = entry.current && mainWorktree ? mainWorktree.path : view.repo
            if (entry.prunable) {
              const res = await driver.removeWorktree(targetRepo, entry.path)
              if (!res.ok) throw new Error(res.message || t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
            } else if (entry.dirty) {
              const removedRes = await removeWorktreeWithDirtyConfirm({
                driver,
                repo: targetRepo,
                worktree: entry,
                confirmModal,
                t,
                fallbackError: t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree',
              })
              if (!removedRes.removed) return
            } else {
              const res = await driver.removeWorktree(targetRepo, entry.path, { allowActive: true, force: true })
              if (!res.ok) throw new Error(res.message || t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
            }
            worktreeRemoved = true
            if (deleteLinkedBranch && linkedBranch && typeof driver.deleteBranch === 'function') {
              const isMerged = Boolean(linkedBranch.mergedIntoPrimary)
              const delRes = await deleteLocalBranchWithMergedFallback({
                driver,
                repo: targetRepo,
                branch: linkedBranch.name,
                force: !isMerged,
                fallbackOnNotFullyMerged: isMerged,
              })
              if (delRes && delRes.ok === false) {
                throw new Error(delRes.message || t('git.errors.deleteBranchFailed') || 'Failed to delete branch')
              }
            }
            notify.success(t('git.operations.deleteWorktreeSuccess', { target: targetLabel }) || `Deleted worktree ${targetLabel}`)
            if (entry.current && mainWorktree && switchTarget) {
              switchTarget(mainWorktree.path)
            } else {
              await onRefresh?.()
            }
          } catch (err) {
            if (worktreeRemoved && !(entry.current && mainWorktree && switchTarget)) {
              await onRefresh?.()
            }
            notify.error(err instanceof Error ? err.message : t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
          }
        },
      })
    }
    if (!isEdge && prunableWorktreeCount > 0 && onOpenPruneWorktrees && !entry.bare && !entry.current) {
      items.push({
        key: 'prune-missing-worktrees',
        label: t('git.operations.pruneWorktreesAction', { count: prunableWorktreeCount }) || `Clean worktrees (${prunableWorktreeCount})`,
        icon: <LuEraser className="size-3.5 shrink-0 text-warn" />,
        group: groupWorktree,
        onSelect: () => onOpenPruneWorktrees(),
      })
    }
    if (onSelect && !entry.prunable && !entry.bare) {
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

  return { handleWorktreeContextMenu }
}
