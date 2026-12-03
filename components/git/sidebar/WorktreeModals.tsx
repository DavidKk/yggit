'use client'

import React, { useEffect, useRef, useState } from 'react'
import { LuEraser, LuFolderSearch, LuGitBranch, LuTrash2, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal } from '@/components/sk'
import { maskUserHomePath } from '@/lib/format-home-path'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import type { GitWorktreeEntry } from '@/lib/git/types'
import { cn } from '@/lib/utils'

export interface WorktreeModalsProps {
  repo: string
  missingEntry: GitWorktreeEntry | null
  onCloseMissing: () => void
  pruneOpen: boolean
  prunableWorktrees: GitWorktreeEntry[]
  onClosePrune: () => void
  onRefresh?: () => Promise<void> | void
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
}

export function WorktreeModals({ repo, missingEntry, onCloseMissing, pruneOpen, prunableWorktrees, onClosePrune, onRefresh, notify }: WorktreeModalsProps) {
  const t = useT()
  const [busyMode, setBusyMode] = useState<'repair' | 'remove' | null>(null)
  const [pruning, setPruning] = useState(false)
  const [error, setError] = useState('')
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const selectAllRef = useRef<HTMLInputElement | null>(null)
  const actionLockRef = useRef(false)

  useEffect(() => {
    setError('')
    setBusyMode(null)
    actionLockRef.current = false
  }, [missingEntry?.path, pruneOpen])

  useEffect(() => {
    if (pruneOpen) {
      setSelectedPaths(prunableWorktrees.map((entry) => entry.path))
    }
  }, [pruneOpen, prunableWorktrees])

  const selectedSet = new Set(selectedPaths)
  const selectedCount = prunableWorktrees.filter((entry) => selectedSet.has(entry.path)).length
  const allSelected = prunableWorktrees.length > 0 && selectedCount === prunableWorktrees.length
  const partiallySelected = selectedCount > 0 && selectedCount < prunableWorktrees.length

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = partiallySelected
    }
  }, [partiallySelected])

  const handleRelink = async () => {
    if (!missingEntry || actionLockRef.current) return
    const driver = getGitDriver()
    if ((driver.mode ?? getDriverMode()) !== 'local') {
      setError(t('git.errors.unsupportedFileSystemAccess') || 'Not available in Edge mode')
      return
    }
    actionLockRef.current = true
    setBusyMode('repair')
    setError('')
    try {
      const pickRes = await fetch('/api/pick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'folder',
          prompt: t('git.operations.missingWorktreeRelink') || 'Choose moved worktree folder',
        }),
      })
      const picked = (await pickRes.json().catch(() => ({}))) as { ok?: boolean; cancelled?: boolean; path?: string; paths?: string[]; error?: string }
      if (picked.cancelled) return
      const chosenPath = (picked.path || picked.paths?.[0] || '').trim()
      if (!chosenPath) {
        if (picked.error) setError(picked.error)
        return
      }

      if (!driver.repairWorktree) throw new Error(t('git.operations.repairWorktreeFailed') || 'Failed to re-link worktree')
      const res = await driver.repairWorktree(repo, missingEntry.path, chosenPath)
      if (!res.ok) throw new Error(res.message || t('git.operations.repairWorktreeFailed') || 'Failed to re-link worktree')

      onCloseMissing()
      notify.success(
        t('git.operations.repairWorktreeSuccess', { path: maskUserHomePath(res.path || chosenPath) }) || `Re-linked worktree to ${maskUserHomePath(res.path || chosenPath)}`
      )
      await onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('git.operations.repairWorktreeFailed') || 'Failed to re-link worktree')
    } finally {
      actionLockRef.current = false
      setBusyMode(null)
    }
  }

  const handleRemoveMissing = async () => {
    if (!missingEntry || actionLockRef.current) return
    actionLockRef.current = true
    setBusyMode('remove')
    setError('')
    try {
      const driver = getGitDriver()
      if (!driver.removeWorktree) throw new Error(t('git.operations.removeWorktreeFailed') || 'Failed to remove missing worktree')
      const res = await driver.removeWorktree(repo, missingEntry.path)
      if (!res.ok) throw new Error(res.message || t('git.operations.removeWorktreeFailed') || 'Failed to remove missing worktree')

      onCloseMissing()
      notify.success(t('git.operations.removeWorktreeSuccess') || 'Removed missing worktree record')
      await onRefresh?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('git.operations.removeWorktreeFailed') || 'Failed to remove missing worktree')
    } finally {
      actionLockRef.current = false
      setBusyMode(null)
    }
  }

  const handleConfirmPrune = async () => {
    const targets = prunableWorktrees.filter((entry) => selectedSet.has(entry.path)).map((entry) => entry.path)
    if (actionLockRef.current || targets.length === 0) return
    actionLockRef.current = true
    setPruning(true)
    try {
      const driver = getGitDriver()
      if (!driver.pruneWorktrees) throw new Error(t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
      const res = await driver.pruneWorktrees(repo, targets)
      if (!res.ok) throw new Error(res.message || t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')

      onClosePrune()
      const count = typeof res.count === 'number' ? res.count : targets.length
      notify.success(t('git.operations.pruneWorktreesSuccess', { count }) || `Cleaned ${count} missing worktree(s)`)
      await onRefresh?.()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('git.operations.pruneWorktreesFailed') || 'Failed to prune missing worktrees')
    } finally {
      actionLockRef.current = false
      setPruning(false)
    }
  }

  const missingBranch = missingEntry?.branch || t('git.sidebar.detached')
  const maskedMissingPath = missingEntry ? maskUserHomePath(missingEntry.path) : ''
  const missingBusy = busyMode !== null

  return (
    <>
      {missingEntry ? (
        <Modal
          open={Boolean(missingEntry)}
          busy={missingBusy}
          title={t('git.operations.missingWorktreeTitle') || 'Missing Worktree Directory'}
          description={t('git.operations.missingWorktreeDesc') || 'The local folder for this worktree no longer exists at its registered path.'}
          onClose={() => {
            if (!missingBusy) onCloseMissing()
          }}
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              <Button variant="plain" size="md" disabled={missingBusy} onClick={onCloseMissing}>
                {t('common.cancel') || 'Cancel'}
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="fail" size="md" outline disabled={missingBusy} loading={busyMode === 'remove'} onClick={() => void handleRemoveMissing()}>
                  <LuTrash2 className="size-3.5 shrink-0" aria-hidden />
                  {t('git.operations.missingWorktreeRemove') || 'Remove Record'}
                </Button>
                <Button variant="accent" size="md" disabled={missingBusy} loading={busyMode === 'repair'} onClick={() => void handleRelink()}>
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
                <span className="shrink-0 whitespace-nowrap text-ink-soft">{t('git.operations.missingWorktreeBranch') || 'Branch:'}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-ink">{missingBranch}</span>
              </div>
              <div className="flex items-start gap-1.5 text-ink-soft">
                <span className="shrink-0 whitespace-nowrap">{t('git.operations.missingWorktreePath') || 'Path:'}</span>
                <span className="font-mono break-all text-ink">{maskedMissingPath}</span>
              </div>
              {missingEntry.prunableReason ? (
                <div className="flex items-start gap-1.5 text-ink-soft">
                  <span className="shrink-0 whitespace-nowrap">{t('git.operations.missingWorktreeReason') || 'Status:'}</span>
                  <span className="text-warn">{missingEntry.prunableReason}</span>
                </div>
              ) : null}
            </div>
            <p className="m-0 text-ink-soft leading-relaxed">
              {t('git.operations.missingWorktreeHint') ||
                'If you moved or renamed this directory, pick the new folder to re-link it. If it has been deleted, remove this stale record.'}
            </p>
            {error ? (
              <div role="alert" className="rounded border border-fail/35 bg-fail/10 px-3 py-2 text-xs text-fail break-words">
                {error}
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {pruneOpen && prunableWorktrees.length > 0 ? (
        <Modal
          open={pruneOpen}
          busy={pruning}
          title={t('git.operations.pruneWorktreesConfirmTitle') || 'Clean Missing Worktrees'}
          description={t('git.operations.pruneWorktreesConfirmDesc') || 'Remove the selected missing worktree registrations? Their branches will remain untouched.'}
          onClose={() => {
            if (!pruning) onClosePrune()
          }}
          footer={
            <div className="flex w-full items-center justify-end gap-2">
              <Button variant="plain" size="md" disabled={pruning} onClick={onClosePrune}>
                {t('common.cancel') || 'Cancel'}
              </Button>
              <Button variant="fail" size="md" disabled={selectedCount === 0 || pruning} loading={pruning} onClick={() => void handleConfirmPrune()}>
                <LuEraser className="size-3.5 shrink-0" aria-hidden />
                {t('git.operations.pruneWorktreesConfirmBtn') || 'Confirm Clean'}
              </Button>
            </div>
          }
        >
          <div className="overflow-hidden rounded-lg border border-line bg-surface-panel">
            <div className="flex items-center justify-between border-b border-line bg-panel-2/60 px-3 py-2 text-xs text-ink-soft">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none font-medium text-ink">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  disabled={pruning}
                  aria-label={t('git.operations.pruneWorktreesSelectAll') || 'Select all'}
                  className="size-3.5 shrink-0 accent-[var(--accent)] cursor-pointer rounded"
                  onChange={() => {
                    setSelectedPaths(allSelected ? [] : prunableWorktrees.map((entry) => entry.path))
                  }}
                />
                <span>{t('git.operations.pruneWorktreesSelectAll') || 'Select all'}</span>
              </label>
              <span className="tabular-nums text-[11px]">
                {t('git.operations.pruneWorktreesSelectedCount', { selected: selectedCount, total: prunableWorktrees.length }) ||
                  `${selectedCount} / ${prunableWorktrees.length} selected`}
              </span>
            </div>
            <div className="max-h-52 overflow-y-auto divide-y divide-line/50">
              {prunableWorktrees.map((entry) => {
                const checked = selectedSet.has(entry.path)
                return (
                  <label
                    key={entry.path}
                    className={cn('flex items-start gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-[var(--overlay-06)] transition-opacity', !checked && 'opacity-55')}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={pruning}
                      aria-label={entry.branch || maskUserHomePath(entry.path)}
                      className="mt-0.5 size-3.5 shrink-0 accent-[var(--accent)] cursor-pointer rounded"
                      onChange={() => {
                        setSelectedPaths((prev) => (prev.includes(entry.path) ? prev.filter((item) => item !== entry.path) : [...prev, entry.path]))
                      }}
                    />
                    <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5 font-medium text-ink">
                        <LuGitBranch className="size-3 shrink-0 text-warn" aria-hidden />
                        <span className="truncate font-mono">{entry.branch || t('git.sidebar.detached')}</span>
                      </div>
                      <span className="font-mono text-[11px] text-ink-soft break-all">{maskUserHomePath(entry.path)}</span>
                    </div>
                  </label>
                )
              })}
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
