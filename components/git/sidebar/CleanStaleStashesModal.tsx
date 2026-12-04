'use client'

import React, { useMemo, useState } from 'react'
import { LuArchive } from 'react-icons/lu'

import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import { useT } from '@/components/i18n/LocaleProvider'
import type { CleanableStashItem } from '@/lib/git/branch-hygiene'
import { getGitDriver } from '@/lib/git/driver'
import { addIgnoredHygieneItems, clearIgnoredHygieneItems, getStashIgnoreKey } from '@/lib/git/hygiene-ignore'
import { applyOptimisticStashDrop } from '@/lib/git/optimistic-updates'

import { formatAbandonmentSignals, type TranslateFn } from './hygiene-reason-labels'
import { type CleanupGroupItem, type CleanupGroupSection, SidebarGroupedCleanupModal } from './SidebarGroupedCleanupModal'

interface CleanStaleStashesModalProps {
  open: boolean
  repo: string
  primaryBranch?: string
  cleanableStashes: CleanableStashItem[]
  ignoredCount?: number
  onClose: () => void
  onRefresh?: () => Promise<void> | void
  runWithGraphRollback?: RunWithGraphRollback
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
  }
}

export function CleanStaleStashesModal({
  open,
  repo,
  primaryBranch = 'master',
  cleanableStashes,
  ignoredCount = 0,
  onClose,
  onRefresh,
  runWithGraphRollback,
  notify,
}: CleanStaleStashesModalProps) {
  const t = useT()
  const [cleaning, setCleaning] = useState(false)

  const sections = useMemo<CleanupGroupSection<CleanableStashItem>[]>(() => {
    const buildItem = (item: CleanableStashItem): CleanupGroupItem<CleanableStashItem> => {
      const reasons: string[] = []
      if (item.sourceBranchMerged) {
        reasons.push(t('git.operations.cleanStaleStashesReasonMerged', { branch: primaryBranch }) || `Merged into ${primaryBranch}`)
      }
      if (item.isStaleAge && typeof item.ageDays === 'number') {
        const commits = item.commitsBehind ?? 0
        reasons.push(t('git.operations.cleanStaleStashesReasonStale', { days: item.ageDays, commits }) || `${item.ageDays}d old · ${commits} commits behind`)
      }
      const l2Signals = formatAbandonmentSignals({
        t: t as TranslateFn,
        reasons: item.abandonmentReasons,
        metrics: item.abandonment,
      })
      const meta = [item.sourceBranch, ...reasons, ...l2Signals, item.stash.date ? item.stash.date.slice(0, 10) : ''].filter(Boolean).join(' · ')
      return {
        key: `${item.stash.name}:${item.stash.hash}`,
        label: `${item.stash.name} · ${item.label}`,
        ignoreKey: getStashIgnoreKey(item.stash),
        defaultChecked: item.category === 'merged',
        meta,
        payload: item,
      }
    }

    return [
      {
        id: 'merged',
        title: t('git.operations.cleanupGroupMerged', { branch: primaryBranch }) || `Merged into ${primaryBranch}`,
        items: cleanableStashes.filter((item) => item.category === 'merged').map(buildItem),
      },
      {
        id: 'abandoned',
        title: t('git.operations.cleanupGroupAbandoned') || 'Abandoned or Missing',
        items: cleanableStashes.filter((item) => item.category === 'abandoned').map(buildItem),
      },
    ]
  }, [cleanableStashes, primaryBranch, t])

  const handleConfirmClean = async (selected: CleanupGroupItem<CleanableStashItem>[], unchecked: CleanupGroupItem<CleanableStashItem>[]) => {
    setCleaning(true)
    const executeDrops = async () => {
      const driver = getGitDriver()
      // Drop from highest index down so lower stash indices remain stable across calls
      const sorted = [...selected].sort((a, b) => b.payload.index - a.payload.index)
      let droppedCount = 0
      const failed: string[] = []
      for (const item of sorted) {
        const res = await driver.stash(repo, { action: 'drop', index: item.payload.index })
        if (res && res.ok === false) {
          failed.push(`${item.payload.stash.name}: ${res.message || 'failed'}`)
        } else {
          droppedCount += 1
        }
      }
      if (droppedCount > 0) {
        notify.success(t('git.operations.cleanStaleStashesSuccess', { count: droppedCount }) || `Cleaned ${droppedCount} stash entry(ies)`)
      }
      if (failed.length > 0) {
        throw new Error(failed[0])
      }
    }

    try {
      const selectedNames = selected.map((item) => item.payload.stash.name)
      if (runWithGraphRollback) {
        const dropped = await runWithGraphRollback(
          (state) => applyOptimisticStashDrop(state, selectedNames),
          executeDrops,
          t('git.operations.cleanStaleStashesFailed') || 'Failed to clean stashes'
        )
        if (dropped) await onRefresh?.()
      } else {
        await executeDrops()
        await onRefresh?.()
      }
      if (unchecked.length > 0) {
        addIgnoredHygieneItems(
          repo,
          'stashes',
          unchecked.map((item) => item.ignoreKey)
        )
      }
      onClose()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('git.operations.cleanStaleStashesFailed') || 'Failed to clean stashes')
    } finally {
      setCleaning(false)
    }
  }

  const handleIgnoreAll = (allItems: CleanupGroupItem<CleanableStashItem>[]) => {
    addIgnoredHygieneItems(
      repo,
      'stashes',
      allItems.map((item) => item.ignoreKey)
    )
    notify.success(t('git.operations.cleanupIgnoreSuccess', { count: allItems.length }) || `Ignored ${allItems.length} item(s) as exceptions`)
    onClose()
  }

  return (
    <SidebarGroupedCleanupModal
      open={open}
      busy={cleaning}
      title={t('git.operations.cleanStaleStashesConfirmTitle') || 'Clean Merged or Stale Stashes'}
      description={
        t('git.operations.cleanStaleStashesConfirmDesc', { branch: primaryBranch }) ||
        `Permanently drop selected stashes whose source branch is already merged into ${primaryBranch} or older than 3 months and 15+ commits behind?`
      }
      sections={sections}
      ignoredCount={ignoredCount}
      onClose={onClose}
      onConfirm={handleConfirmClean}
      onIgnoreAll={handleIgnoreAll}
      onRestoreIgnored={() => clearIgnoredHygieneItems(repo, 'stashes')}
      renderItemIcon={(sectionId) => <LuArchive className={sectionId === 'merged' ? 'size-3 shrink-0 text-ok' : 'size-3 shrink-0 text-warn'} aria-hidden />}
    />
  )
}
