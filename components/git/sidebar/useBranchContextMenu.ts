'use client'

import React from 'react'
import { LuBot, LuEraser, LuEye, LuEyeOff, LuGitCompare, LuTrash2 } from 'react-icons/lu'

import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import type { FloatingMenuItem } from '@/components/git/RefChipsCell'
import { useT } from '@/components/i18n/LocaleProvider'
import { quotePromptToAgent } from '@/lib/agent/agent-quote'
import { dispatchOpenBranchComparison } from '@/lib/git/branch-compare'
import { buildBranchContextMenu } from '@/lib/git/branch-context-menu'
import type { ContextMenuUserConfig } from '@/lib/git/context-menu-config'
import { getGitDriver } from '@/lib/git/driver'
import { applyOptimisticTagCreate } from '@/lib/git/optimistic-updates'
import type { GitCommit, GitLogView, GitSelection } from '@/lib/git/types'

import type { BatchDeleteBranchesModalState } from './SidebarModals'
import type { BranchItem } from './sidebarUtils'

export interface UseBranchContextMenuOptions {
  view: GitLogView
  isEdge: boolean
  soloBranch?: import('@/lib/git/scope').GitHistoryBranch | null
  soloBranches?: readonly import('@/lib/git/scope').GitHistoryBranch[]
  contextConfig: ContextMenuUserConfig
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
  runWithGraphRollback?: RunWithGraphRollback
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => Promise<void> | void
  onCreateBranch?: (branch: string, startPoint?: string) => void
  onDeleteBranch?: (branch: string) => void
  onRenameBranch?: (oldName: string) => void
  onMergeBranch?: (branch: string) => void
  onRebaseBranch?: (branch: string) => void
  onPushBranch?: (branch: string) => void
  onPullBranch?: (branch: string) => void
  onSoloBranch?: (branch: string | null, isRemote?: boolean) => void
  onSetSoloBranches?: (branches: import('@/lib/git/scope').GitHistoryBranch[]) => void
  onViewBranchChanges?: (branchName: string, isRemote?: boolean) => void
  onCompareBranches?: (first: import('@/lib/git/scope').GitHistoryBranch, second: import('@/lib/git/scope').GitHistoryBranch) => void
  onRefresh?: () => Promise<void> | void
  setSetUpstreamBranch: (b: string | null) => void
  setPinnedBranches: React.Dispatch<React.SetStateAction<string[]>>
  pinnedBranches: string[]
  setHiddenBranches: React.Dispatch<React.SetStateAction<string[]>>
  hiddenBranches: string[]
  selectedLocalBranches?: BranchItem[]
  selectedRemoteBranches?: BranchItem[]
  onClearLocalBranchSelection?: () => void
  onClearRemoteBranchSelection?: () => void
  setDeleteFolderModal?: (v: BatchDeleteBranchesModalState | null) => void
  onSelect: (selection: GitSelection) => void
  onOpenCleanMergedBranches?: () => void
  cleanMergedBranchCount?: number
  onOpenReviewStaleBranches?: () => void
  staleBranchCount?: number
  staleBranchNames?: Set<string>
  onSwitchWorktree?: (worktreePath: string) => void
  onOpenRepo?: (repo: string) => void
  setContextMenu: (m: { anchor: { x: number; y: number }; ariaLabel: string; items: FloatingMenuItem[] } | null) => void
}

export function useBranchContextMenu({
  view,
  isEdge: _isEdge,
  soloBranch,
  soloBranches,
  contextConfig,
  notify,
  onCheckoutBranch,
  onCreateBranch,
  onDeleteBranch,
  onRenameBranch,
  onMergeBranch,
  onRebaseBranch,
  onPushBranch,
  onPullBranch,
  onSoloBranch,
  onSetSoloBranches,
  onViewBranchChanges,
  onCompareBranches,
  onRefresh,
  runWithGraphRollback,
  setSetUpstreamBranch,
  setPinnedBranches,
  pinnedBranches,
  setHiddenBranches,
  hiddenBranches,
  selectedLocalBranches = [],
  selectedRemoteBranches = [],
  onClearLocalBranchSelection,
  onClearRemoteBranchSelection,
  setDeleteFolderModal,
  onOpenCleanMergedBranches,
  cleanMergedBranchCount = 0,
  onOpenReviewStaleBranches,
  staleBranchCount = 0,
  staleBranchNames,
  onSwitchWorktree,
  onOpenRepo,
  onSelect,
  setContextMenu,
}: UseBranchContextMenuOptions) {
  const t = useT()

  return (e: React.MouseEvent, item: BranchItem, kind: 'local' | 'remote') => {
    e.preventDefault()
    e.stopPropagation()

    const activeSelected = kind === 'local' ? selectedLocalBranches : selectedRemoteBranches
    const clearActiveSelection = kind === 'local' ? onClearLocalBranchSelection : onClearRemoteBranchSelection

    if (activeSelected.length > 1 && activeSelected.some((b) => b.name === item.name)) {
      const currentBranchName = view.head || view.branch
      const skipped = kind === 'local' ? activeSelected.find((b) => b.current || (Boolean(currentBranchName) && b.name === currentBranchName)) : undefined
      const branchesToDelete =
        kind === 'local' ? activeSelected.filter((b) => !b.current && (!currentBranchName || b.name !== currentBranchName)).map((b) => b.name) : activeSelected.map((b) => b.name)

      const multiItems: FloatingMenuItem[] = []
      const selectedTargets = activeSelected.map((b) => ({ kind, name: b.name }))
      if (selectedTargets.length === 2) {
        multiItems.push({
          key: 'compare-selected-branches',
          label: t('git.operations.compareSelectedBranches') || 'Compare Selected Branches',
          icon: React.createElement(LuGitCompare, { className: 'size-3.5 shrink-0 text-accent' }),
          onSelect: () => {
            if (onCompareBranches) {
              onCompareBranches(selectedTargets[0]!, selectedTargets[1]!)
            } else {
              dispatchOpenBranchComparison({ mode: 'pair', first: selectedTargets[0]!, second: selectedTargets[1]! })
            }
            clearActiveSelection?.()
          },
        })
      }
      const activeSoloList = soloBranches ?? (soloBranch ? [soloBranch] : [])
      if (onSetSoloBranches) {
        const isExactSoloMatch =
          activeSoloList.length === selectedTargets.length && selectedTargets.every((sel) => activeSoloList.some((s) => s.kind === sel.kind && s.name === sel.name))
        multiItems.push({
          key: 'solo-selected-branches',
          label: isExactSoloMatch
            ? t('git.operations.unsoloBranch') || 'Unsolo branches'
            : t('git.operations.soloSelectedBranches', { count: selectedTargets.length }) || `Focus on ${selectedTargets.length} selected branches`,
          icon: React.createElement(isExactSoloMatch ? LuEyeOff : LuEye, { className: 'size-3.5 shrink-0 text-accent' }),
          checked: isExactSoloMatch,
          onSelect: () => {
            onSetSoloBranches(isExactSoloMatch ? [] : selectedTargets)
            clearActiveSelection?.()
          },
        })
      }
      if (branchesToDelete.length > 0 && (!_isEdge || kind === 'local')) {
        multiItems.push({
          key: 'delete-selected-branches',
          dividerBefore: multiItems.length > 0,
          label:
            t('git.operations.deleteSelectedBranches', { count: branchesToDelete.length }) ||
            `Delete ${branchesToDelete.length} selected ${kind === 'remote' ? 'remote ' : ''}branches`,
          icon: React.createElement(LuTrash2, { className: 'size-3.5 shrink-0 text-fail' }),
          danger: true,
          onSelect: async () => {
            if (setDeleteFolderModal) {
              setDeleteFolderModal({
                open: true,
                folderLabel: `${activeSelected.length}`,
                branchesToDelete,
                skippedCurrentBranch: skipped ? skipped.name : null,
                ...(kind === 'remote' ? { isRemote: true } : {}),
                onCompleted: () => clearActiveSelection?.(),
              })
            } else {
              for (const b of branchesToDelete) {
                await onDeleteBranch?.(b)
              }
              clearActiveSelection?.()
            }
          },
        })
      }

      multiItems.push(
        {
          key: 'ask-agent-selected-branches',
          label: t('git.operations.askAgentSelectedBranches', { count: activeSelected.length }) || `Ask Yggi about ${activeSelected.length} branches`,
          icon: React.createElement(LuBot, { className: 'size-3.5 shrink-0 text-ink-soft' }),
          dividerBefore: multiItems.length > 0,
          onSelect: () => {
            const branchList = activeSelected.map((b) => `- ${b.name}`).join('\n')
            const scopeLabel = kind === 'remote' ? '远程' : '本地'
            quotePromptToAgent(`请帮我分析以下 ${activeSelected.length} 个${scopeLabel}分支（是否已合并、提交状态与清理建议）：\n${branchList}`)
          },
        },
        {
          key: 'clear-branch-selection',
          label: t('git.operations.clearStashSelection') || 'Clear selection',
          icon: React.createElement(LuEraser, { className: 'size-3.5 shrink-0 text-ink-soft' }),
          dividerBefore: true,
          onSelect: () => clearActiveSelection?.(),
        }
      )

      setContextMenu({
        anchor: { x: e.clientX, y: e.clientY },
        ariaLabel: `${activeSelected.length} branches`,
        items: multiItems,
      })
      return
    }

    if (activeSelected.length > 1) {
      clearActiveSelection?.()
    }

    const foundCommit = item.tip ? view.commits.find((c) => c.hash === item.tip) : undefined
    const commit: GitCommit | undefined =
      foundCommit ||
      (item.tip
        ? {
            hash: item.tip,
            short: item.tip.slice(0, 7),
            subject: '',
            author: '',
            date: '',
            parents: [],
            refs: [item.name],
          }
        : undefined)

    const remoteNames = Array.from(new Set(view.remotes.map((r) => r.remote)))
    const remoteUrl = view.remoteUrl
    const currentBranchName = view.head || view.branch
    const isCurrentBranch = kind === 'local' && Boolean(item.current || (currentBranchName && item.name === currentBranchName))
    const switchTarget = onSwitchWorktree ?? onOpenRepo
    const linkedWorktree =
      kind === 'local' && !isCurrentBranch && switchTarget
        ? view.worktrees.find((wt) => !wt.bare && !wt.prunable && !wt.current && wt.branch === item.name && wt.path !== view.repo)
        : undefined

    const actionItems = buildBranchContextMenu({
      target: 'branch',
      branchName: item.name,
      rawBranchName: item.name,
      remoteNames,
      commit,
      repo: view.repo,
      remoteUrl,
      isReadOnly: false,
      isRemote: kind === 'remote',
      isCurrentBranch,
      hasWorktrees: view.worktrees.length > 0,
      soloBranch,
      soloBranches,
      config: contextConfig,
      ...(linkedWorktree && switchTarget
        ? {
            onOpenWorktree: () => switchTarget(linkedWorktree.path),
          }
        : {}),
      t,
      onNotify: (type, msg) => {
        if (type === 'success') notify.success(msg)
        else notify.error(msg)
      },
      isEdge: _isEdge,
      onCheckoutBranch: (name, isRem) => void onCheckoutBranch?.(name, isRem ?? kind === 'remote'),
      onCreateBranch: (name, tip) => void onCreateBranch?.(name, tip),
      onDeleteBranch: (name) => void onDeleteBranch?.(name),
      onRenameBranch: (name) => void onRenameBranch?.(name),
      onMergeBranch: onMergeBranch ? (name) => void onMergeBranch(name) : undefined,
      onRebaseBranch: onRebaseBranch ? (name) => void onRebaseBranch(name) : undefined,
      onPushBranch: (name) => void onPushBranch?.(name),
      onPullBranch: (name) => void onPullBranch?.(name),
      onSetUpstream: (b) => setSetUpstreamBranch(b),
      onSoloBranch,
      onToggleSoloBranch: onSoloBranch ? (name, rem) => onSoloBranch(name, rem) : undefined,
      onViewBranchChanges,
      onPinBranch: (b) => {
        setPinnedBranches((prev) => (prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]))
        notify.success(`Toggled pin for branch ${b}`)
      },
      isPinned: pinnedBranches.includes(item.name),
      onHideBranch: (b) => {
        setHiddenBranches((prev) => (prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]))
      },
      isHidden: hiddenBranches.includes(item.name),
      onCompareWorkdir: () => {
        onSelect({ kind, name: item.name })
      },
      onCreateTag: async (target) => {
        const tagName = window.prompt('Enter tag name:')
        if (!tagName?.trim() || !target) return
        const cleanName = tagName.trim()
        if (runWithGraphRollback) {
          await runWithGraphRollback(
            (state) => applyOptimisticTagCreate(state, cleanName, target),
            async () => {
              const driver = getGitDriver()
              const res = await driver.createTag?.(view.repo, cleanName, { target })
              if (res && !res.ok) throw new Error(res.message || 'Failed to create tag')
            },
            'Failed to create tag'
          )
          return
        }
        try {
          const driver = getGitDriver()
          await driver.createTag?.(view.repo, cleanName, { target })
          await onRefresh?.()
        } catch (err) {
          notify.error(err instanceof Error ? err.message : 'Failed to create tag')
        }
      },
      onCreateAnnotatedTag: async (target) => {
        const tagName = window.prompt('Enter annotated tag name:')
        if (!tagName?.trim() || !target) return
        const msg = window.prompt('Enter annotation message:')
        if (!msg?.trim()) return
        const cleanName = tagName.trim()
        const cleanMsg = msg.trim()
        if (runWithGraphRollback) {
          await runWithGraphRollback(
            (state) => applyOptimisticTagCreate(state, cleanName, target),
            async () => {
              const driver = getGitDriver()
              const res = await driver.createTag?.(view.repo, cleanName, { target, message: cleanMsg })
              if (res && !res.ok) throw new Error(res.message || 'Failed to create annotated tag')
            },
            'Failed to create annotated tag'
          )
          return
        }
        try {
          const driver = getGitDriver()
          await driver.createTag?.(view.repo, cleanName, { target, message: cleanMsg })
          await onRefresh?.()
        } catch (err) {
          notify.error(err instanceof Error ? err.message : 'Failed to create annotated tag')
        }
      },
      onAgentPrompt: (prompt) => {
        quotePromptToAgent(prompt)
      },
    })

    const branchRecord = kind === 'local' ? view.branches.find((b) => b.name === item.name) : undefined
    const items = [...actionItems]
    if (!isCurrentBranch && (branchRecord?.mergedIntoPrimary || staleBranchNames?.has(item.name)) && cleanMergedBranchCount + staleBranchCount > 0 && onOpenCleanMergedBranches) {
      const insertAt = items.findIndex((i) => i.key === 'delete-branch')
      const totalClean = cleanMergedBranchCount + staleBranchCount
      const cleanItem: FloatingMenuItem = {
        key: 'clean-merged-branches',
        label: t('git.operations.cleanMergedBranchesAction', { count: totalClean }) || `Clean merged or abandoned branches (${totalClean})`,
        icon: React.createElement(LuEraser, { className: 'size-3.5 shrink-0 text-warn' }),
        onSelect: () => onOpenCleanMergedBranches(),
      }
      if (insertAt >= 0) {
        items.splice(insertAt, 0, cleanItem)
      } else {
        items.push(cleanItem)
      }
    }
    void onOpenReviewStaleBranches

    setContextMenu({
      anchor: { x: e.clientX, y: e.clientY },
      ariaLabel: item.name,
      items,
    })
  }
}
