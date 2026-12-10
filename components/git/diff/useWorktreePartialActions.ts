'use client'

import { useCallback, useMemo, useState } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { type Hunk, parseHunks } from '@/components/git/diff/DiffViewHelpers'
import type { DiffPartialActions, WorktreeDiffScope } from '@/components/git/diff/WorktreeDiffActions'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { buildPartialPatch } from '@/lib/git/partial-patch'
import { GIT_WORKTREE_HASH, type GitCommitChanges } from '@/lib/git/types'

export type { WorktreeDiffScope }

export interface WorktreePartialActions {
  enabled: boolean
  scope: WorktreeDiffScope
  setScope: (scope: WorktreeDiffScope) => void
  hasBothScopes: boolean
  unstagedCount: number
  stagedCount: number
  displayHunks: Hunk[]
  busyKey: string | null
  canMutate: boolean
  actions: DiffPartialActions | undefined
}

interface Options {
  repo: string
  hash: string
  path: string
  status?: string
  conflictActive?: boolean
  changes?: GitCommitChanges
  baseHunks: Hunk[]
  externalScope?: WorktreeDiffScope
  onExternalScopeChange?: (scope: WorktreeDiffScope) => void
}

function countDiffLines(hunks: Hunk[]): number {
  return hunks.reduce((total, hunk) => total + hunk.lines.filter((line) => line.kind === 'add' || line.kind === 'del').length, 0)
}

export function useWorktreePartialActions({ repo, hash, path, status, conflictActive, changes, baseHunks, externalScope, onExternalScopeChange }: Options): WorktreePartialActions {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const [preferredScope, setPreferredScope] = useState<{ key: string; value: WorktreeDiffScope }>()
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const enabled = hash === GIT_WORKTREE_HASH && status !== 'U' && !conflictActive && !changes?.contentBinary

  const rawStagedPatch = changes?.stagedPatch
  const rawUnstagedPatch = changes?.unstagedPatch

  const stagedHunks = useMemo(() => (rawStagedPatch ? parseHunks(rawStagedPatch) : []), [rawStagedPatch])
  const unstagedHunks = useMemo(() => {
    if (typeof rawUnstagedPatch === 'string') return parseHunks(rawUnstagedPatch)
    return stagedHunks.length === 0 ? baseHunks : []
  }, [baseHunks, rawUnstagedPatch, stagedHunks.length])

  const scopeKey = `${repo}:${path}`
  const explicit = externalScope ?? (preferredScope?.key === scopeKey ? preferredScope.value : undefined)
  const scope: WorktreeDiffScope =
    explicit === 'staged' && stagedHunks.length > 0
      ? 'staged'
      : explicit === 'unstaged' && unstagedHunks.length > 0
        ? 'unstaged'
        : unstagedHunks.length > 0
          ? 'unstaged'
          : stagedHunks.length > 0
            ? 'staged'
            : 'unstaged'

  const setScope = useCallback(
    (next: WorktreeDiffScope) => {
      setPreferredScope({ key: scopeKey, value: next })
      onExternalScopeChange?.(next)
    },
    [onExternalScopeChange, scopeKey]
  )

  const displayHunks = useMemo(() => {
    if (!enabled) return baseHunks
    if (typeof rawUnstagedPatch !== 'string' && typeof rawStagedPatch !== 'string') {
      return baseHunks
    }
    return scope === 'staged' ? stagedHunks : unstagedHunks
  }, [baseHunks, enabled, rawStagedPatch, rawUnstagedPatch, scope, stagedHunks, unstagedHunks])

  const driverMode = getDriverMode()
  const canMutate = enabled && driverMode === 'local'

  const runPatchAction = useCallback(
    async (actionKey: string, mode: 'stage' | 'unstage' | 'discard', hunkIndex: number, lineIndex?: number) => {
      if (!canMutate) return
      const hunk = displayHunks[hunkIndex]
      if (!hunk) return
      const direction = mode === 'stage' ? 'forward' : 'reverse'
      const selectedLineIndices = typeof lineIndex === 'number' ? new Set([lineIndex]) : ('all' as const)
      const patch = buildPartialPatch({ filePath: path, hunk, direction, selectedLineIndices })
      if (!patch) return

      if (mode === 'discard' && confirm) {
        const isLine = typeof lineIndex === 'number'
        const ok = await confirm({
          title: (isLine ? t('git.operations.discardLine') : t('git.operations.discardHunk')) || (isLine ? 'Discard Line' : 'Discard Hunk'),
          description: (
            (isLine ? t('git.operations.discardLineConfirm') : t('git.operations.discardHunkConfirm')) || 'Discard selected changes in {file}? This cannot be undone.'
          ).replace('{file}', path),
          confirmLabel: t('git.operations.discardFile') || 'Discard',
          confirmVariant: 'fail',
        })
        if (!ok) return
      }

      const driver = getGitDriver(driverMode)
      if (!driver.applyPatch) return

      setBusyKey(actionKey)
      try {
        await driver.applyPatch(repo, { patch, mode, scope, filePath: path })
        const successMsg =
          mode === 'stage'
            ? t('git.operations.partialStageSuccess') || 'Staged selection'
            : mode === 'unstage'
              ? t('git.operations.partialUnstageSuccess') || 'Unstaged selection'
              : t('git.operations.partialDiscardSuccess') || 'Discarded selection'
        notify.success(successMsg)
      } catch (err) {
        notify.error(err instanceof Error ? err.message : t('git.errors.operationFailed') || 'Operation failed')
      } finally {
        setBusyKey(null)
      }
    },
    [canMutate, confirm, displayHunks, driverMode, notify, path, repo, scope, t]
  )

  const actions = useMemo<DiffPartialActions | undefined>(() => {
    if (!canMutate) return undefined
    return {
      scope,
      busyKey,
      onStageHunk: (hunkIndex) => void runPatchAction(`hunk:${hunkIndex}:stage`, 'stage', hunkIndex),
      onUnstageHunk: (hunkIndex) => void runPatchAction(`hunk:${hunkIndex}:unstage`, 'unstage', hunkIndex),
      onDiscardHunk: (hunkIndex) => void runPatchAction(`hunk:${hunkIndex}:discard`, 'discard', hunkIndex),
      onStageLine: (hunkIndex, lineIndex) => void runPatchAction(`line:${hunkIndex}:${lineIndex}:stage`, 'stage', hunkIndex, lineIndex),
      onUnstageLine: (hunkIndex, lineIndex) => void runPatchAction(`line:${hunkIndex}:${lineIndex}:unstage`, 'unstage', hunkIndex, lineIndex),
      onDiscardLine: (hunkIndex, lineIndex) => void runPatchAction(`line:${hunkIndex}:${lineIndex}:discard`, 'discard', hunkIndex, lineIndex),
    }
  }, [busyKey, canMutate, runPatchAction, scope])

  return {
    enabled,
    scope,
    setScope,
    hasBothScopes: unstagedHunks.length > 0 && stagedHunks.length > 0,
    unstagedCount: countDiffLines(unstagedHunks),
    stagedCount: countDiffLines(stagedHunks),
    displayHunks,
    busyKey,
    canMutate,
    actions,
  }
}
