'use client'

import { type MutableRefObject, useEffect, useRef, useState } from 'react'

import type { ConfirmRequest } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { detectCaseIssuesInFileChanges, type GitCaseIssue } from '@/lib/git/case-sensitivity'
import { getGitDriver, type IGitDriver } from '@/lib/git/driver'
import { type GitErrorNotifier, notifyGitWriteError } from '@/lib/git/edge-permission-ui'
import type { GitFileChange } from '@/lib/git/types'
import {
  formatSensitiveFindingsSummary,
  isSensitiveCommitError,
  isSensitiveFilePath,
  scanCommitMessageForSecrets,
  type SensitiveMatchFinding,
} from '@/lib/workdesk/sensitive-commit-guard'

export interface UseCommitPanelActionsOptions {
  repo: string
  files: GitFileChange[]
  caseIssues?: GitCaseIssue[]
  stagedFiles: GitFileChange[]
  unstagedFiles: GitFileChange[]
  onOptimisticFilesChange: (files: GitFileChange[]) => void
  pendingStageCountRef: MutableRefObject<number>
  commitSummary: string
  setCommitSummary: (v: string) => void
  commitDesc: string
  setCommitDesc: (v: string) => void
  amendCommit: boolean
  setAmendCommit: (v: boolean) => void
  skipGitHooks: boolean
  pushAfterCommit: boolean
  setIsCommitting: (v: boolean) => void
  stashTitle: string
  setStashTitle: (v: string) => void
  stashDesc: string
  setStashDesc: (v: string) => void
  setIsStashing: (v: boolean) => void
  newFileDialog: { folderPath: string; fileName: string } | null
  setNewFileDialog: (v: { folderPath: string; fileName: string } | null) => void
  reloadDiff: () => Promise<void> | void
  onRefresh?: () => Promise<void> | void
  onCommitSuccess?: (params: { hash?: string; subject: string; remainingFilesCount?: number }) => void
  onSelect: (path: string, status: string) => void
  notify: GitErrorNotifier & {
    success: (msg: string) => void
    info: (msg: string) => void
  }
  confirm: (opts: ConfirmRequest) => Promise<boolean>
}

export function useCommitPanelActions({
  repo,
  files,
  caseIssues,
  stagedFiles: _stagedFiles,
  unstagedFiles: _unstagedFiles,
  onOptimisticFilesChange,
  pendingStageCountRef,
  commitSummary,
  setCommitSummary,
  commitDesc,
  setCommitDesc,
  amendCommit,
  setAmendCommit,
  skipGitHooks,
  pushAfterCommit,
  setIsCommitting,
  stashTitle,
  setStashTitle,
  stashDesc,
  setStashDesc,
  setIsStashing,
  newFileDialog,
  setNewFileDialog,
  reloadDiff,
  onRefresh,
  onCommitSuccess,
  onSelect,
  notify,
  confirm,
}: UseCommitPanelActionsOptions) {
  const t = useT()
  const activeRepoRef = useRef(repo)
  activeRepoRef.current = repo

  const latestFilesRef = useRef<GitFileChange[]>(files)
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve())
  const batchFailedRef = useRef(false)
  const suppressTailReloadRef = useRef(false)
  const [inProgressConflict, setInProgressConflict] = useState<'merge' | 'rebase' | 'cherry-pick' | 'revert' | null>(null)
  const [isAbortingConflict, setIsAbortingConflict] = useState(false)

  useEffect(() => {
    if (pendingStageCountRef.current === 0) {
      latestFilesRef.current = files
    }
  }, [files, pendingStageCountRef])

  useEffect(() => {
    pendingStageCountRef.current = 0
    latestFilesRef.current = files
    batchFailedRef.current = false
    suppressTailReloadRef.current = false
  }, [repo]) // eslint-disable-line react-hooks/exhaustive-deps

  const flushPendingStageOps = async (options?: { suppressReload?: boolean }): Promise<boolean> => {
    if (pendingStageCountRef.current === 0) return true
    if (options?.suppressReload) {
      suppressTailReloadRef.current = true
    }
    try {
      await mutationQueueRef.current
      return !batchFailedRef.current
    } finally {
      if (options?.suppressReload && pendingStageCountRef.current === 0) {
        suppressTailReloadRef.current = false
      }
    }
  }

  const enqueueStageMutation = async (transform: (prev: GitFileChange[]) => GitFileChange[], execute: (driver: IGitDriver) => Promise<unknown>, errorFallback: string) => {
    const opRepo = repo
    if (pendingStageCountRef.current === 0) {
      batchFailedRef.current = false
      suppressTailReloadRef.current = false
    }
    const snapshotBefore = latestFilesRef.current
    const nextFiles = transform(snapshotBefore)
    latestFilesRef.current = nextFiles
    onOptimisticFilesChange(nextFiles)

    pendingStageCountRef.current += 1
    let runError: unknown = null
    const task = mutationQueueRef.current.then(async () => {
      try {
        const driver = getGitDriver()
        await execute(driver)
      } catch (err) {
        runError = err
      }
    })
    mutationQueueRef.current = task

    await task

    let failed = false
    if (runError !== null) {
      failed = true
      batchFailedRef.current = true
      if (activeRepoRef.current === opRepo) {
        if (pendingStageCountRef.current <= 1) {
          latestFilesRef.current = snapshotBefore
          onOptimisticFilesChange(snapshotBefore)
        }
        notifyGitWriteError({
          err: runError,
          fallbackMessage: errorFallback,
          repoId: opRepo,
          notify,
          t,
          onRetry: async () => {
            await reloadDiff()
            await onRefresh?.()
          },
        })
      }
    }

    pendingStageCountRef.current = Math.max(0, pendingStageCountRef.current - 1)
    if (pendingStageCountRef.current === 0 && activeRepoRef.current === opRepo) {
      const hadBatchFailure = batchFailedRef.current || failed
      const skipReload = suppressTailReloadRef.current && !hadBatchFailure
      batchFailedRef.current = false
      suppressTailReloadRef.current = false
      if (!skipReload) {
        await reloadDiff()
      }
      if (hadBatchFailure) {
        await onRefresh?.()
      }
    }
  }

  const handleStage = async (filePath: string) => {
    await enqueueStageMutation(
      (prev) => prev.map((f) => (f.path === filePath ? { ...f, staged: true, unstaged: false } : f)),
      (driver) => driver.stage(repo, [filePath]),
      t('git.operations.stageSuccess') || 'Failed to stage'
    )
  }

  const handleUnstage = async (filePath: string) => {
    await enqueueStageMutation(
      (prev) => prev.map((f) => (f.path === filePath ? { ...f, staged: false, unstaged: true } : f)),
      (driver) => driver.unstage(repo, [filePath]),
      t('git.operations.unstageSuccess') || 'Failed to unstage'
    )
  }

  const handleDiscard = async (filePath: string) => {
    const ok = await confirm({
      title: t('git.operations.discardFile') || 'Discard changes',
      description: (t('git.operations.discardConfirm') || 'Are you sure you want to discard changes to {file}? This cannot be undone.').replace('{file}', filePath),
      confirmLabel: t('git.operations.discardFile') || 'Discard',
      confirmVariant: 'fail',
    })
    if (!ok) return
    try {
      await flushPendingStageOps({ suppressReload: true })
      const driver = getGitDriver()
      await driver.discard(repo, [filePath])
      notify.success((t('git.operations.discardSuccess') || 'Discarded changes to {file}').replace('{file}', filePath))
      await reloadDiff()
      await onRefresh?.()
    } catch (e) {
      notify.error(e instanceof Error ? e.message : t('git.operations.discardFile') || 'Failed to discard changes')
    }
  }

  const handleStageAll = async () => {
    await enqueueStageMutation(
      (prev) => prev.map((f) => ({ ...f, staged: true, unstaged: false })),
      (driver) => driver.stage(repo, [], true),
      t('git.operations.stageSuccess') || 'Failed to stage all changes'
    )
  }

  const handleUnstageAll = async () => {
    await enqueueStageMutation(
      (prev) => prev.map((f) => ({ ...f, staged: false, unstaged: true })),
      (driver) => driver.unstage(repo, [], true),
      t('git.operations.unstageSuccess') || 'Failed to unstage all changes'
    )
  }

  const handleDiscardAll = async () => {
    const currentUnstaged = latestFilesRef.current.filter((f) => f.unstaged ?? !f.staged)
    if (currentUnstaged.length === 0) return
    const ok = await confirm({
      title: t('git.operations.discardAll') || 'Discard all changes',
      description: `${t('git.operations.discardAllConfirm') || 'Discard all uncommitted changes? This cannot be undone.'} (${currentUnstaged.length})`,
      confirmLabel: t('git.operations.discardAll') || 'Discard all changes',
      confirmVariant: 'fail',
    })
    if (!ok) return
    try {
      await flushPendingStageOps({ suppressReload: true })
      const driver = getGitDriver()
      await driver.discard(repo, undefined, true)
      notify.success(t('git.operations.discardSuccess') || 'Discarded all unstaged changes')
      await reloadDiff()
      await onRefresh?.()
    } catch (err) {
      notifyGitWriteError({
        err,
        fallbackMessage: t('git.operations.discardAll') || 'Failed to discard changes',
        repoId: repo,
        notify,
        t,
      })
    }
  }

  const handleCommitSubmit = async () => {
    const trimmed = commitSummary.trim()
    const isContinuingSeqConflict = !amendCommit && (inProgressConflict === 'rebase' || inProgressConflict === 'cherry-pick')
    if (!trimmed && !isContinuingSeqConflict) {
      notify.error(t('git.operations.commitPlaceholder') || 'Please enter commit summary')
      return
    }
    const fullMessage = commitDesc.trim() ? `${trimmed}\n\n${commitDesc.trim()}` : trimmed
    const initialFiles = latestFilesRef.current.length > 0 ? latestFilesRef.current : files
    const stageAll = !initialFiles.some((f) => f.staged) && initialFiles.some((f) => f.unstaged || f.conflict)
    setIsCommitting(true)
    try {
      const stageOk = await flushPendingStageOps({ suppressReload: true })
      if (!stageOk) return
      const currentFiles = latestFilesRef.current.length > 0 ? latestFilesRef.current : initialFiles
      const resolvedStageAll = stageAll || (!currentFiles.some((f) => f.staged) && currentFiles.some((f) => f.unstaged || f.conflict))
      const activeIssues = caseIssues && caseIssues.length > 0 ? caseIssues : detectCaseIssuesInFileChanges(currentFiles)
      const collisions = activeIssues.filter((issue) => issue.kind === 'collision')
      const unstagedRenames = activeIssues.filter((issue) => issue.kind === 'rename' && !issue.staged)
      let fixCaseIssues = false

      if (collisions.length > 0) {
        const pathsPreview = collisions.map((c) => c.paths.join(' / ')).join(', ')
        const proceed = await confirm({
          title: t('git.operations.caseCommitCollisionConfirmTitle') || 'Case-Collision Detected in Index',
          description: (
            t('git.operations.caseCommitCollisionConfirmDesc') ||
            'Git index tracks multiple entries differing only by letter case ({paths}). Normalize case before committing to prevent Linux/CI duplicates?'
          ).replace('{paths}', pathsPreview),
          confirmLabel: t('git.operations.fixCaseBtn') || 'Fix & Stage',
        })
        if (!proceed) return
        fixCaseIssues = true
      } else if (!resolvedStageAll && unstagedRenames.length > 0) {
        const pathsPreview = unstagedRenames.map((r) => `${r.oldPath} -> ${r.newPath}`).join(', ')
        const proceed = await confirm({
          title: t('git.operations.caseCommitUnstagedRenameConfirmTitle') || 'Unstaged Case-Only Renames Present',
          description: (
            t('git.operations.caseCommitUnstagedRenameConfirmDesc') ||
            'Case-only renames ({paths}) are still unstaged and will keep their old casing in HEAD unless staged. Commit staged files anyway?'
          ).replace('{paths}', pathsPreview),
        })
        if (!proceed) return
      }

      const driver = getGitDriver()
      if (isContinuingSeqConflict && driver.mode === 'local') {
        const hasRemainingUnmerged = currentFiles.some((f) => f.status === 'U' || Boolean(f.conflict))
        if (resolvedStageAll && !hasRemainingUnmerged) {
          await driver.stage(repo, undefined, true)
        }
        const seqRes = inProgressConflict === 'rebase' ? await driver.rebaseBranch(repo, '', { continue: true }) : await driver.cherryPick(repo, '', { continue: true })
        if (!seqRes.ok) {
          notify.error(seqRes.message || t('git.errors.operationFailed') || 'Operation failed')
          await reloadDiff()
          await onRefresh?.()
          return
        }
        setInProgressConflict(null)
        setCommitSummary('')
        setCommitDesc('')
        setAmendCommit(false)
        notify.success(seqRes.message || (inProgressConflict === 'rebase' ? 'Rebase continued' : 'Cherry-pick continued'))
        await reloadDiff()
        await onRefresh?.()
        return
      }
      const commitPayloadOptions = {
        stageAll: resolvedStageAll,
        amend: amendCommit,
        noVerify: skipGitHooks,
        pushAfter: pushAfterCommit,
        ...(fixCaseIssues ? { fixCaseIssues: true } : {}),
      }
      if (driver.mode === 'edge') {
        const edgeFindings: SensitiveMatchFinding[] = [...scanCommitMessageForSecrets(fullMessage, 'Commit Message')]
        const targetFiles = resolvedStageAll ? currentFiles : currentFiles.filter((f) => f.staged)
        for (const f of targetFiles) {
          const hit = isSensitiveFilePath(f.path)
          if (hit) edgeFindings.push({ filePath: f.path, reason: hit.reason, severity: hit.severity })
        }
        if (edgeFindings.length > 0) {
          const proceed = await confirm({
            title: t('git.operations.sensitiveCommitConfirmTitle') || 'Sensitive Information Detected',
            description: (t('git.operations.sensitiveCommitConfirmDesc') || 'Potential secrets found in code changes or commit message:\n{details}\n\nCommit anyway?').replace(
              '{details}',
              formatSensitiveFindingsSummary(edgeFindings)
            ),
            confirmLabel: t('git.operations.commitAnywayBtn') || 'Commit Anyway',
            confirmVariant: 'fail',
          })
          if (!proceed) return
        }
      }

      let res: { ok: boolean; message: string; hash?: string }
      try {
        res = await driver.commit(repo, fullMessage, commitPayloadOptions)
      } catch (commitErr) {
        if (!isSensitiveCommitError(commitErr)) throw commitErr
        const proceed = await confirm({
          title: t('git.operations.sensitiveCommitConfirmTitle') || 'Sensitive Information Detected',
          description: (t('git.operations.sensitiveCommitConfirmDesc') || 'Potential secrets found in code changes or commit message:\n{details}\n\nCommit anyway?').replace(
            '{details}',
            formatSensitiveFindingsSummary(commitErr.findings)
          ),
          confirmLabel: t('git.operations.commitAnywayBtn') || 'Commit Anyway',
          confirmVariant: 'fail',
        })
        if (!proceed) return
        res = await driver.commit(repo, fullMessage, { ...commitPayloadOptions, allowSensitiveCommit: true })
      }
      setCommitSummary('')
      setCommitDesc('')
      setAmendCommit(false)
      if (!amendCommit && res.hash) {
        const remainingFilesCount = resolvedStageAll ? 0 : currentFiles.filter((f) => !f.staged && (f.unstaged || f.conflict)).length
        onCommitSuccess?.({ hash: res.hash, subject: trimmed, remainingFilesCount })
      }
      await reloadDiff()
      await onRefresh?.()
    } catch (e) {
      notifyGitWriteError({ err: e, fallbackMessage: 'Commit failed', repoId: repo, notify, t, onRetry: handleCommitSubmit })
    } finally {
      setIsCommitting(false)
    }
  }

  const handleStashSubmit = async () => {
    const trimmedTitle = stashTitle.trim()
    const fullMessage = stashDesc.trim() ? (trimmedTitle ? `${trimmedTitle}\n\n${stashDesc.trim()}` : stashDesc.trim()) : trimmedTitle
    if (fullMessage) {
      const msgFindings = scanCommitMessageForSecrets(fullMessage, 'Stash Message')
      if (msgFindings.length > 0) {
        const proceed = await confirm({
          title: t('git.operations.sensitiveStashConfirmTitle') || 'Sensitive Info in Stash Message',
          description: (t('git.operations.sensitiveStashConfirmDesc') || 'Potential secrets detected in stash message:\n{details}\n\nStash anyway?').replace(
            '{details}',
            formatSensitiveFindingsSummary(msgFindings)
          ),
          confirmLabel: t('git.operations.stashAnywayBtn') || 'Stash Anyway',
          confirmVariant: 'fail',
        })
        if (!proceed) return
      }
    }
    setIsStashing(true)
    try {
      await flushPendingStageOps({ suppressReload: true })
      const driver = getGitDriver()
      const res = await driver.stash(repo, { action: 'save', message: fullMessage || undefined })
      notify.success(t('git.operations.stashSuccess') || res.message || 'Stashed workspace changes')
      setStashTitle('')
      setStashDesc('')
      await reloadDiff()
      await onRefresh?.()
    } catch (e) {
      notify.error(e instanceof Error ? e.message : 'Stash failed')
    } finally {
      setIsStashing(false)
    }
  }

  const handleCreatePatch = async (pathTarget?: string) => {
    try {
      const driver = getGitDriver()
      const res = await driver.createPatch(repo, { path: pathTarget })
      if (!res.patch) {
        notify.info('No patch changes to export')
        return
      }
      await navigator.clipboard.writeText(res.patch)
      notify.success(`Copied patch (${res.patch.split('\n').length} lines) to clipboard`)
    } catch (e) {
      notify.error(e instanceof Error ? e.message : 'Failed to generate patch')
    }
  }

  const handleIgnore = async (pattern: string) => {
    try {
      const driver = getGitDriver()
      const res = await driver.ignorePattern(repo, pattern)
      notify.success(res.message || `Added ${pattern} to .gitignore`)
      await reloadDiff()
      await onRefresh?.()
    } catch (e) {
      notify.error(e instanceof Error ? e.message : 'Failed to add to .gitignore')
    }
  }

  const handleCreateFileSubmit = async () => {
    if (!newFileDialog?.fileName.trim()) return
    const relativePath =
      newFileDialog.folderPath === '.' || !newFileDialog.folderPath
        ? newFileDialog.fileName.trim()
        : `${newFileDialog.folderPath.replace(/\/+$/, '')}/${newFileDialog.fileName.trim()}`
    try {
      const driver = getGitDriver()
      const res = await driver.createFile(repo, relativePath)
      notify.success(res.message || `Created file ${relativePath}`)
      setNewFileDialog(null)
      await reloadDiff()
      onSelect(relativePath, 'A')
    } catch (e) {
      notify.error(e instanceof Error ? e.message : 'Failed to create file')
    }
  }

  const handleFixCaseIssues = async () => {
    try {
      await flushPendingStageOps({ suppressReload: true })
      const driver = getGitDriver()
      const activeIssues = caseIssues && caseIssues.length > 0 ? caseIssues : detectCaseIssuesInFileChanges(latestFilesRef.current)
      let fixedCount = activeIssues.length
      if (driver.fixCaseIssues) {
        const res = await driver.fixCaseIssues(repo)
        fixedCount = res.fixedCount ?? fixedCount
      } else {
        const targets = [...new Set(activeIssues.map((i) => i.newPath).filter(Boolean))]
        if (targets.length > 0) {
          await driver.stage(repo, targets)
        }
      }
      notify.success((t('git.operations.fixCaseSuccess') || 'Normalized {count} case-sensitive path(s)').replace('{count}', String(fixedCount)))
      await reloadDiff()
      await onRefresh?.()
    } catch (err) {
      notifyGitWriteError({
        err,
        fallbackMessage: 'Failed to fix case-sensitive paths',
        repoId: repo,
        notify,
        t,
      })
    }
  }

  const hasUnmergedFiles = files.some((f) => f.status === 'U' || Boolean(f.conflict))
  const isLocalMode = (() => {
    try {
      return getGitDriver()?.mode === 'local'
    } catch {
      return false
    }
  })()

  useEffect(() => {
    if (!repo || !isLocalMode || typeof fetch !== 'function') {
      setInProgressConflict(null)
      return
    }
    let cancelled = false
    void fetch(`/api/git/branch?action=in-progress&repo=${encodeURIComponent(repo)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { operation?: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null } | null) => {
        if (!cancelled) {
          setInProgressConflict(body?.operation ?? (hasUnmergedFiles ? 'merge' : null))
        }
      })
      .catch(() => {
        if (!cancelled) setInProgressConflict(hasUnmergedFiles ? 'merge' : null)
      })
    return () => {
      cancelled = true
    }
  }, [repo, isLocalMode, files.length, hasUnmergedFiles])

  const handleAbortConflict = async () => {
    if (isAbortingConflict) return
    const confirmed = await confirm({
      title: t('git.operations.abortConflictConfirmTitle') || 'Abort Conflict Resolution?',
      description: t('git.operations.abortConflictConfirmDesc') || 'Abort the current merge/rebase/cherry-pick/revert and discard uncommitted conflict resolution edits.',
      confirmLabel: t('git.operations.abortConflictBtn') || 'Abort Conflict Resolution',
      confirmVariant: 'fail',
    })
    if (!confirmed) return
    setIsAbortingConflict(true)
    try {
      const driver = getGitDriver()
      if (!driver.abortConflict) {
        throw new Error(t('git.operations.abortConflictFailed') || 'Failed to abort conflict resolution')
      }
      const res = await driver.abortConflict(repo)
      if (!res.ok) {
        throw new Error(res.message || t('git.operations.abortConflictFailed') || 'Failed to abort conflict resolution')
      }
      setInProgressConflict(null)
      notify.success(t('git.operations.abortConflictSuccess') || 'Aborted conflict resolution')
      await reloadDiff()
      await onRefresh?.()
    } catch (err) {
      notifyGitWriteError({
        err,
        fallbackMessage: t('git.operations.abortConflictFailed') || 'Failed to abort conflict resolution',
        repoId: repo,
        notify,
        t,
      })
    } finally {
      setIsAbortingConflict(false)
    }
  }

  return {
    handleStage,
    handleUnstage,
    handleDiscard,
    handleDiscardAll,
    handleStageAll,
    handleUnstageAll,
    handleFixCaseIssues,
    handleCommitSubmit,
    handleStashSubmit,
    handleCreatePatch,
    handleIgnore,
    handleCreateFileSubmit,
    flushPendingStageOps,
    inProgressConflict: inProgressConflict ?? (hasUnmergedFiles && isLocalMode ? 'merge' : null),
    isAbortingConflict,
    handleAbortConflict,
  }
}
