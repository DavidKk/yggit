'use client'

import React, { useMemo, useRef, useState } from 'react'
import { LuGitBranch } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { cleanLinkedWorktreesForBranch, deleteLocalBranchWithMergedFallback, findLinkedWorktreesForBranch, type StaleDivergedBranchItem } from '@/lib/git/branch-hygiene'
import { getGitDriver } from '@/lib/git/driver'
import { addIgnoredHygieneItems, clearIgnoredHygieneItems } from '@/lib/git/hygiene-ignore'
import type { GitBranch, GitWorktreeEntry } from '@/lib/git/types'

import { formatAbandonmentSignals, type TranslateFn } from './hygiene-reason-labels'
import { type CleanupGroupItem, type CleanupGroupSection, SidebarGroupedCleanupModal } from './SidebarGroupedCleanupModal'

interface BranchCleanupPayload {
  name: string
  force: boolean
}

export interface CleanMergedBranchesModalProps {
  open: boolean
  repo: string
  primaryBranch?: string
  mergedBranches: GitBranch[]
  abandonedBranches?: StaleDivergedBranchItem[]
  worktrees?: GitWorktreeEntry[]
  ignoredCount?: number
  onClose: () => void
  onRefresh?: () => Promise<void> | void
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
}

export function CleanMergedBranchesModal({
  open,
  repo,
  primaryBranch = 'master',
  mergedBranches,
  abandonedBranches = [],
  worktrees = [],
  ignoredCount = 0,
  onClose,
  onRefresh,
  notify,
}: CleanMergedBranchesModalProps) {
  const t = useT()
  const [cleaning, setCleaning] = useState(false)
  const lockRef = useRef(false)

  const sections = useMemo<CleanupGroupSection<BranchCleanupPayload>[]>(() => {
    const mergedItems: CleanupGroupItem<BranchCleanupPayload>[] = mergedBranches.map((entry) => {
      const linked = findLinkedWorktreesForBranch(worktrees, entry.name)
      const wtHint =
        linked.length > 0
          ? t('git.operations.cleanupLinkedWorktreeTag', { paths: linked.map((wt) => wt.path).join(', ') }) || `Also cleans worktree: ${linked.map((wt) => wt.path).join(', ')}`
          : ''
      return {
        key: `merged:${entry.name}`,
        label: entry.name,
        ignoreKey: entry.name,
        defaultChecked: true,
        meta: [wtHint, entry.author, entry.date ? entry.date.slice(0, 10) : '', entry.tip ? entry.tip.slice(0, 7) : ''].filter(Boolean).join(' · '),
        payload: { name: entry.name, force: false },
      }
    })

    const abandonedItems: CleanupGroupItem<BranchCleanupPayload>[] = abandonedBranches.map((item) => {
      const deltaLabel =
        t('git.operations.reviewStaleBranchesAgeAndDelta', {
          days: item.ageDays,
          ahead: item.aheadPrimary,
          behind: item.behindPrimary,
        }) || `${item.ageDays}d idle · +${item.aheadPrimary}/-${item.behindPrimary}`
      const signals = formatAbandonmentSignals({
        t: t as TranslateFn,
        reasons: item.abandonmentReasons,
        metrics: item.branch.abandonment,
      })
      const linked = findLinkedWorktreesForBranch(worktrees, item.branch.name)
      const wtHint =
        linked.length > 0
          ? t('git.operations.cleanupLinkedWorktreeTag', { paths: linked.map((wt) => wt.path).join(', ') }) || `Also cleans worktree: ${linked.map((wt) => wt.path).join(', ')}`
          : ''
      return {
        key: `abandoned:${item.branch.name}`,
        label: item.branch.name,
        ignoreKey: item.branch.name,
        defaultChecked: false,
        meta: [wtHint, deltaLabel, ...signals, item.branch.author].filter(Boolean).join(' · '),
        payload: { name: item.branch.name, force: true },
      }
    })

    return [
      {
        id: 'merged',
        title: t('git.operations.cleanupGroupMerged', { branch: primaryBranch }) || `Merged into ${primaryBranch}`,
        items: mergedItems,
      },
      {
        id: 'abandoned',
        title: t('git.operations.cleanupGroupAbandoned') || 'Abandoned or Missing',
        items: abandonedItems,
      },
    ]
  }, [mergedBranches, abandonedBranches, worktrees, primaryBranch, t])

  const handleConfirm = async (selected: CleanupGroupItem<BranchCleanupPayload>[], unchecked: CleanupGroupItem<BranchCleanupPayload>[]) => {
    if (lockRef.current || selected.length === 0) return
    lockRef.current = true
    setCleaning(true)
    try {
      const driver = getGitDriver()
      if (!driver.deleteBranch) {
        notify.error(t('git.operations.cleanMergedBranchesFailed') || 'Failed to clean merged local branches')
        return
      }

      let deletedCount = 0
      const failed: string[] = []
      const ignoredKeys: string[] = unchecked.map((item) => item.ignoreKey)

      for (const item of selected) {
        const linked = findLinkedWorktreesForBranch(worktrees, item.payload.name)
        if (linked.length > 0) {
          await cleanLinkedWorktreesForBranch({ driver, repo, worktrees: linked })
        }
        const res = await deleteLocalBranchWithMergedFallback({
          driver,
          repo,
          branch: item.payload.name,
          force: item.payload.force,
          fallbackOnNotFullyMerged: !item.payload.force,
        })
        if (res && res.ok === false) {
          failed.push(`${item.payload.name}: ${res.message || 'failed'}`)
        } else {
          deletedCount += 1
        }
      }

      if (ignoredKeys.length > 0 && failed.length === 0) {
        addIgnoredHygieneItems(repo, 'branches', ignoredKeys)
      }

      if (deletedCount > 0) {
        notify.success(t('git.operations.cleanMergedBranchesSuccess', { count: deletedCount }) || `Cleaned ${deletedCount} merged local branch(es)`)
      }
      if (deletedCount > 0 || failed.length > 0) {
        await onRefresh?.()
      }
      if (failed.length > 0) {
        notify.error(`${t('git.operations.cleanMergedBranchesFailed') || 'Failed to clean merged local branches'}: ${failed[0]}`)
      }
      if (failed.length === 0) {
        onClose()
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('git.operations.cleanMergedBranchesFailed') || 'Failed to clean merged local branches')
    } finally {
      lockRef.current = false
      setCleaning(false)
    }
  }

  const handleIgnoreAll = (allItems: CleanupGroupItem<BranchCleanupPayload>[]) => {
    addIgnoredHygieneItems(
      repo,
      'branches',
      allItems.map((item) => item.ignoreKey)
    )
    notify.success(t('git.operations.cleanupIgnoreSuccess', { count: allItems.length }) || `Ignored ${allItems.length} item(s) as exceptions`)
    onClose()
  }

  const handleRestoreIgnored = () => {
    clearIgnoredHygieneItems(repo, 'branches')
  }

  return (
    <SidebarGroupedCleanupModal
      open={open}
      busy={cleaning}
      title={t('git.operations.cleanMergedBranchesConfirmTitle') || 'Clean Merged Local Branches'}
      description={
        t('git.operations.cleanMergedBranchesConfirmDesc', { branch: primaryBranch }) ||
        `Delete selected local branches already merged into ${primaryBranch}? Remote branches will remain untouched.`
      }
      sections={sections}
      ignoredCount={ignoredCount}
      onClose={onClose}
      onConfirm={handleConfirm}
      onIgnoreAll={handleIgnoreAll}
      onRestoreIgnored={handleRestoreIgnored}
      renderItemIcon={(sectionId) => <LuGitBranch className={sectionId === 'merged' ? 'size-3 shrink-0 text-ok' : 'size-3 shrink-0 text-warn'} aria-hidden />}
    />
  )
}
