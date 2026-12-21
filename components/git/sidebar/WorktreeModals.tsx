'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { LuFolderSearch, LuGitBranch, LuTrash2, LuTriangleAlert } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal } from '@/components/sk'
import { maskUserHomePath } from '@/lib/format-home-path'
import { type CleanableWorktreeItem, deleteLocalBranchWithMergedFallback, findLinkedLocalBranchForWorktree } from '@/lib/git/branch-hygiene'
import { removeWorktreeWithDirtyConfirm } from '@/lib/git/confirm-danger'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { addIgnoredHygieneItems, clearIgnoredHygieneItems } from '@/lib/git/hygiene-ignore'
import type { GitBranch, GitWorktreeEntry } from '@/lib/git/types'

import { formatAbandonmentSignals, type TranslateFn } from './hygiene-reason-labels'
import { type CleanupGroupItem, type CleanupGroupSection, SidebarGroupedCleanupModal } from './SidebarGroupedCleanupModal'

export interface WorktreeModalsProps {
  repo: string
  primaryBranch?: string
  branches?: GitBranch[]
  missingEntry: GitWorktreeEntry | null
  onCloseMissing: () => void
  pruneOpen: boolean
  prunableWorktrees: GitWorktreeEntry[]
  cleanableWorktrees?: CleanableWorktreeItem[]
  ignoredCount?: number
  onClosePrune: () => void
  onRefresh?: () => Promise<void> | void
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
}

export function WorktreeModals({
  repo,
  primaryBranch = 'master',
  branches = [],
  missingEntry,
  onCloseMissing,
  pruneOpen,
  prunableWorktrees,
  cleanableWorktrees,
  ignoredCount = 0,
  onClosePrune,
  onRefresh,
  notify,
}: WorktreeModalsProps) {
  const t = useT()
  const confirmModal = useOptionalConfirm()
  const [busyMode, setBusyMode] = useState<'repair' | 'remove' | null>(null)
  const [pruning, setPruning] = useState(false)
  const [error, setError] = useState('')
  const actionLockRef = useRef(false)
  const linkedMissingBranch = useMemo(
    () => findLinkedLocalBranchForWorktree({ branches, branchName: missingEntry?.branch, primaryBranch }),
    [branches, missingEntry?.branch, primaryBranch]
  )
  const [deleteMissingLinkedBranch, setDeleteMissingLinkedBranch] = useState(false)
  const [deleteMergedBranches, setDeleteMergedBranches] = useState(true)
  const [deleteUnmergedBranches, setDeleteUnmergedBranches] = useState(false)

  useEffect(() => {
    setError('')
    setBusyMode(null)
    actionLockRef.current = false
    setDeleteMissingLinkedBranch(Boolean(linkedMissingBranch?.mergedIntoPrimary))
  }, [missingEntry, linkedMissingBranch])

  useEffect(() => {
    if (!pruneOpen) {
      actionLockRef.current = false
    } else {
      setDeleteMergedBranches(true)
      setDeleteUnmergedBranches(false)
    }
  }, [pruneOpen])

  const effectiveWorktrees = useMemo<CleanableWorktreeItem[]>(() => {
    if (cleanableWorktrees && cleanableWorktrees.length > 0) return cleanableWorktrees
    return prunableWorktrees.map((worktree) => ({
      worktree,
      category: 'abandoned',
      prunable: Boolean(worktree.prunable),
      ageDays: null,
      aheadPrimary: 0,
      behindPrimary: 0,
      abandonmentReasons: [],
    }))
  }, [cleanableWorktrees, prunableWorktrees])

  const sections = useMemo<CleanupGroupSection<CleanableWorktreeItem>[]>(() => {
    const buildItem = (item: CleanableWorktreeItem): CleanupGroupItem<CleanableWorktreeItem> => {
      const label = item.worktree.branch || maskUserHomePath(item.worktree.path)
      const signals = formatAbandonmentSignals({
        t: t as TranslateFn,
        reasons: item.abandonmentReasons,
        metrics: item.branch?.abandonment,
        prunable: item.prunable,
      })
      const meta = [maskUserHomePath(item.worktree.path), ...signals].filter(Boolean).join(' · ')
      return {
        key: item.worktree.path,
        label,
        ignoreKey: item.worktree.path,
        defaultChecked: item.category === 'merged' || item.prunable,
        meta,
        payload: item,
      }
    }

    return [
      {
        id: 'merged',
        title: t('git.operations.cleanupGroupMerged', { branch: primaryBranch }) || `Merged into ${primaryBranch}`,
        items: effectiveWorktrees.filter((item) => item.category === 'merged').map(buildItem),
      },
      {
        id: 'abandoned',
        title: t('git.operations.cleanupGroupAbandoned') || 'Abandoned or Missing',
        items: effectiveWorktrees.filter((item) => item.category === 'abandoned').map(buildItem),
      },
    ]
  }, [effectiveWorktrees, primaryBranch, t])

  const handleRelink = async () => {
    if (!missingEntry || actionLockRef.current) return
    setError('')
    const driver = getGitDriver()
    if (!driver.repairWorktree) {
      setError(t('git.operations.repairWorktreeFailed') || 'Re-link is unavailable in this mode')
      return
    }
    actionLockRef.current = true
    setBusyMode('repair')
    try {
      let pickedPath = ''
      if (getDriverMode() === 'local') {
        const res = await fetch('/api/pick', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: t('git.operations.missingWorktreeRelink') || 'Re-link moved worktree folder', mode: 'repo' }),
        })
        const json = (await res.json().catch(() => null)) as { ok?: boolean; cancelled?: boolean; path?: string; message?: string } | null
        if (!res.ok || !json?.ok || json.cancelled || !json.path) {
          if (json && !json.cancelled && json.message) {
            setError(json.message)
          }
          return
        }
        pickedPath = json.path
      }
      if (!pickedPath) return

      const repairRes = await driver.repairWorktree(repo, missingEntry.path, pickedPath)
      if (!repairRes.ok) {
        setError(repairRes.message || t('git.operations.repairWorktreeFailed') || 'Failed to re-link moved worktree')
        return
      }
      onCloseMissing()
      notify.success(t('git.operations.repairWorktreeSuccess', { path: maskUserHomePath(repairRes.path || pickedPath) }) || `Re-linked worktree to ${pickedPath}`)
      await onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('git.operations.repairWorktreeFailed') || 'Failed to re-link moved worktree')
    } finally {
      actionLockRef.current = false
      setBusyMode(null)
    }
  }

  const handleRemoveMissing = async () => {
    if (!missingEntry || actionLockRef.current) return
    setError('')
    const driver = getGitDriver()
    if (!driver.removeWorktree) {
      setError(t('git.operations.removeWorktreeFailed') || 'Failed to remove missing worktree')
      return
    }
    actionLockRef.current = true
    setBusyMode('remove')
    let didMutate = false
    try {
      const res = await driver.removeWorktree(repo, missingEntry.path)
      if (!res.ok) {
        setError(res.message || t('git.operations.removeWorktreeFailed') || 'Failed to remove missing worktree')
        return
      }
      didMutate = true
      if (deleteMissingLinkedBranch && linkedMissingBranch && typeof driver.deleteBranch === 'function') {
        const isMerged = Boolean(linkedMissingBranch.mergedIntoPrimary)
        const delRes = await deleteLocalBranchWithMergedFallback({
          driver,
          repo,
          branch: linkedMissingBranch.name,
          force: !isMerged,
          fallbackOnNotFullyMerged: isMerged,
        })
        if (delRes && delRes.ok === false) {
          setError(delRes.message || t('git.errors.deleteBranchFailed') || 'Failed to delete branch')
          return
        }
      }
      onCloseMissing()
      notify.success(t('git.operations.removeWorktreeSuccess') || 'Removed missing worktree record')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('git.operations.removeWorktreeFailed') || 'Failed to remove missing worktree')
    } finally {
      if (didMutate) await onRefresh?.()
      actionLockRef.current = false
      setBusyMode(null)
    }
  }

  const handleBatchClean = async (selected: CleanupGroupItem<CleanableWorktreeItem>[], unchecked: CleanupGroupItem<CleanableWorktreeItem>[]) => {
    if (selected.length === 0 || actionLockRef.current) return
    actionLockRef.current = true
    setPruning(true)
    const driver = getGitDriver()
    let cleanedCount = 0
    try {
      const selectedPrunable = selected.filter((item) => item.payload.prunable).map((item) => item.payload.worktree.path)
      const selectedActive = selected.filter((item) => !item.payload.prunable)

      if (selectedPrunable.length > 0) {
        if (!driver.pruneWorktrees) throw new Error(t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
        const res = await driver.pruneWorktrees(repo, selectedPrunable)
        if (!res.ok) throw new Error(res.message || t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
        cleanedCount += res.count ?? selectedPrunable.length
      }

      if (selectedActive.length > 0) {
        if (!driver.removeWorktree) throw new Error(t('git.operations.cleanWorktreesFailed') || 'Failed to clean worktrees')
        for (const item of selectedActive) {
          const removedRes = await removeWorktreeWithDirtyConfirm({
            driver,
            repo,
            worktree: item.payload.worktree,
            confirmModal,
            t,
            fallbackError: t('git.operations.cleanWorktreesFailed') || 'Failed to clean worktrees',
          })
          if (!removedRes.removed) {
            return
          }
          cleanedCount += 1
        }
      }

      if (typeof driver.deleteBranch === 'function') {
        const deletedBranches = new Set<string>()
        for (const item of selected) {
          const linked = findLinkedLocalBranchForWorktree({ branches, branchName: item.payload.worktree.branch, primaryBranch })
          if (!linked || deletedBranches.has(linked.name)) continue
          const isMerged = Boolean(linked.mergedIntoPrimary)
          if ((isMerged && deleteMergedBranches) || (!isMerged && deleteUnmergedBranches)) {
            const delRes = await deleteLocalBranchWithMergedFallback({
              driver,
              repo,
              branch: linked.name,
              force: !isMerged,
              fallbackOnNotFullyMerged: isMerged,
            })
            if (delRes && delRes.ok === false) {
              throw new Error(delRes.message || t('git.errors.deleteBranchFailed') || 'Failed to delete branch')
            }
            deletedBranches.add(linked.name)
          }
        }
      }

      if (unchecked.length > 0) {
        addIgnoredHygieneItems(
          repo,
          'worktrees',
          unchecked.map((item) => item.ignoreKey)
        )
      }

      onClosePrune()
      if (selectedActive.length === 0) {
        notify.success(t('git.operations.pruneWorktreesSuccess', { count: cleanedCount }) || `Cleaned ${cleanedCount} missing worktree(s)`)
      } else {
        notify.success(t('git.operations.cleanWorktreesSuccess', { count: cleanedCount }) || `Cleaned ${cleanedCount} worktree(s)`)
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
    } finally {
      if (cleanedCount > 0) await onRefresh?.()
      actionLockRef.current = false
      setPruning(false)
    }
  }

  const handleIgnoreAll = (allItems: CleanupGroupItem<CleanableWorktreeItem>[]) => {
    addIgnoredHygieneItems(
      repo,
      'worktrees',
      allItems.map((item) => item.ignoreKey)
    )
    notify.success(t('git.operations.cleanupIgnoreSuccess', { count: allItems.length }) || `Ignored ${allItems.length} item(s) as exceptions`)
    onClosePrune()
  }

  const missingBranch = missingEntry?.branch || t('git.sidebar.detached')
  const maskedMissingPath = missingEntry ? maskUserHomePath(missingEntry.path) : ''
  const missingBusy = busyMode !== null

  const batchLinkedBranches = useMemo(() => {
    const merged = new Set<string>()
    const unmerged = new Set<string>()
    for (const item of effectiveWorktrees) {
      const linked = findLinkedLocalBranchForWorktree({ branches, branchName: item.worktree.branch, primaryBranch })
      if (!linked) continue
      if (linked.mergedIntoPrimary) merged.add(linked.name)
      else unmerged.add(linked.name)
    }
    return { mergedCount: merged.size, unmergedCount: unmerged.size }
  }, [effectiveWorktrees, branches, primaryBranch])

  const batchExtraOptions =
    batchLinkedBranches.mergedCount > 0 || batchLinkedBranches.unmergedCount > 0 ? (
      <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-panel-2/40 px-3 py-2 text-xs text-ink">
        {batchLinkedBranches.mergedCount > 0 ? (
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deleteMergedBranches}
              disabled={pruning}
              onChange={(e) => setDeleteMergedBranches(e.target.checked)}
              className="size-3.5 shrink-0 accent-[var(--accent)] cursor-pointer rounded"
            />
            <span>
              {t('git.operations.worktreeAlsoDeleteMergedBranches', { count: batchLinkedBranches.mergedCount }) ||
                `Also delete linked merged branch(es) (${batchLinkedBranches.mergedCount})`}
            </span>
          </label>
        ) : null}
        {batchLinkedBranches.unmergedCount > 0 ? (
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deleteUnmergedBranches}
              disabled={pruning}
              onChange={(e) => setDeleteUnmergedBranches(e.target.checked)}
              className="size-3.5 shrink-0 accent-[var(--accent)] cursor-pointer rounded"
            />
            <span>
              {t('git.operations.worktreeAlsoDeleteUnmergedBranches', { count: batchLinkedBranches.unmergedCount }) ||
                `Also delete linked unmerged branch(es) (${batchLinkedBranches.unmergedCount})`}
            </span>
          </label>
        ) : null}
      </div>
    ) : undefined

  return (
    <>
      {missingEntry ? (
        <Modal
          open={Boolean(missingEntry)}
          busy={missingBusy}
          title={t('git.operations.missingWorktreeTitle') || 'Missing Worktree Directory'}
          description={t('git.operations.missingWorktreeDesc') || 'This worktree folder no longer exists at its registered path.'}
          onClose={() => {
            if (!missingBusy) onCloseMissing()
          }}
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              <Button variant="plain" size="md" className="shrink-0 whitespace-nowrap" disabled={missingBusy} onClick={onCloseMissing}>
                {t('common.cancel') || 'Cancel'}
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  variant="fail"
                  size="md"
                  outline
                  className="shrink-0 whitespace-nowrap"
                  disabled={missingBusy}
                  loading={busyMode === 'remove'}
                  onClick={() => void handleRemoveMissing()}
                >
                  <LuTrash2 className="size-3.5 shrink-0" aria-hidden />
                  {t('git.operations.missingWorktreeRemove') || 'Remove'}
                </Button>
                <Button
                  variant="accent"
                  size="md"
                  className="shrink-0 whitespace-nowrap"
                  disabled={missingBusy}
                  loading={busyMode === 'repair'}
                  onClick={() => void handleRelink()}
                >
                  <LuFolderSearch className="size-3.5 shrink-0" aria-hidden />
                  {t('git.operations.missingWorktreeRelink') || 'Re-link Folder'}
                </Button>
              </div>
            </div>
          }
        >
          <div className="flex flex-col gap-2.5 py-1 text-xs">
            <div className="rounded-lg border border-warn/35 bg-warn/10 px-3 py-2.5 flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 font-medium text-ink">
                <LuTriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden />
                <LuGitBranch className="size-3.5 shrink-0 text-ink-soft" aria-hidden />
                <span className="truncate font-mono">{missingBranch}</span>
              </div>
              <div className="font-mono text-[11px] text-ink-soft break-all select-all">{maskedMissingPath}</div>
            </div>
            {linkedMissingBranch ? (
              <label className="flex items-center gap-2 rounded-lg border border-line bg-panel-2/40 px-3 py-2 text-xs text-ink cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteMissingLinkedBranch}
                  disabled={missingBusy}
                  onChange={(e) => setDeleteMissingLinkedBranch(e.target.checked)}
                  className="size-3.5 shrink-0 accent-[var(--accent)] cursor-pointer rounded"
                />
                <span>{t('git.operations.worktreeAlsoDeleteBranch', { branch: linkedMissingBranch.name }) || `Also delete linked local branch "${linkedMissingBranch.name}"`}</span>
              </label>
            ) : null}
            {error ? <p className="text-[11px] text-fail">{error}</p> : null}
          </div>
        </Modal>
      ) : null}

      <SidebarGroupedCleanupModal
        open={pruneOpen}
        busy={pruning}
        title={
          effectiveWorktrees.every((item) => item.prunable)
            ? t('git.operations.pruneWorktreesConfirmTitle') || 'Clean Missing Worktrees'
            : t('git.operations.cleanWorktreesConfirmTitle') || 'Clean Worktrees'
        }
        description={
          effectiveWorktrees.every((item) => item.prunable)
            ? t('git.operations.pruneWorktreesConfirmDesc') || 'Remove the selected missing worktree registrations? Their branches will remain untouched.'
            : t('git.operations.cleanWorktreesConfirmDesc') || 'Clean the selected worktrees? Use the options below to choose whether to also delete their linked local branches.'
        }
        sections={sections}
        ignoredCount={ignoredCount}
        extraOptions={batchExtraOptions}
        onClose={onClosePrune}
        onConfirm={handleBatchClean}
        onIgnoreAll={handleIgnoreAll}
        onRestoreIgnored={() => clearIgnoredHygieneItems(repo, 'worktrees')}
        renderItemIcon={(sectionId, item) => (
          <LuTriangleAlert
            className={sectionId === 'merged' ? 'size-3 shrink-0 text-ok' : item.payload.prunable ? 'size-3 shrink-0 text-warn' : 'size-3 shrink-0 text-fail'}
            aria-hidden
          />
        )}
      />
    </>
  )
}
