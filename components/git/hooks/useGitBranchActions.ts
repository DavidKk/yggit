'use client'

import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import { useT } from '@/components/i18n/LocaleProvider'
import { requestDangerConfirm } from '@/lib/git/confirm-danger'
import { getGitDriver } from '@/lib/git/driver'
import { type GitErrorNotifier, notifyGitWriteError } from '@/lib/git/edge-permission-ui'
import { applyOptimisticBranchCreate, applyOptimisticBranchDelete } from '@/lib/git/optimistic-updates'
import type { GitLogView } from '@/lib/git/types'

export function useGitBranchActions({
  view,
  loadRef,
  notification,
  setBusy,
  setProgressStage,
  setRenameModal,
  setCreateBranchModal,
  runWithGraphRollback,
}: {
  view: GitLogView | null
  loadRef: MutableRefObject<(repo: string) => Promise<void>>
  notification: GitErrorNotifier & { success: (msg: string) => void }
  setBusy: Dispatch<SetStateAction<boolean>>
  setProgressStage: Dispatch<SetStateAction<string>>
  setRenameModal: Dispatch<SetStateAction<{ open: boolean; oldName: string }>>
  setCreateBranchModal: Dispatch<SetStateAction<{ open: boolean; startPoint?: string; currentBranch?: string }>>
  runWithGraphRollback?: RunWithGraphRollback
}) {
  const t = useT()
  const confirmModal = useOptionalConfirm()

  const reportBranchError = useCallback(
    (repoId: string, err: unknown, fallbackMessage: string, onRetry?: () => Promise<void>) => {
      notifyGitWriteError({ err, fallbackMessage, repoId, notify: notification, t, onRetry: onRetry || (() => loadRef.current(repoId)) })
    },
    [loadRef, notification, t]
  )

  const runBranchWrite = useCallback(
    (
      repoId: string,
      stageText: string,
      fallbackMessage: string,
      task: () => Promise<{ ok: boolean; message?: string }>,
      formatSuccess: (message?: string) => string
    ): Promise<void> => {
      async function execute(): Promise<void> {
        setBusy(true)
        setProgressStage(stageText)
        try {
          const res = await task()
          if (res.ok) {
            const okMessage = formatSuccess(res.message)
            if (okMessage) notification.success(okMessage)
            await loadRef.current(repoId)
          } else {
            reportBranchError(repoId, new Error(res.message || fallbackMessage), fallbackMessage, execute)
          }
        } catch (err) {
          reportBranchError(repoId, err, fallbackMessage, execute)
        } finally {
          setBusy(false)
          setProgressStage('')
        }
      }
      return execute()
    },
    [loadRef, notification, reportBranchError, setBusy, setProgressStage]
  )

  const handleAddWorktree = useCallback(async () => {
    if (!view?.repo) return
    const defaultWt = `../${view.repo.split(/[/\\]/).filter(Boolean).pop()}_wt`
    const inputPath = window.prompt(t('git.operations.addWorktreePromptPath') || 'Enter new worktree directory path (relative to repo or absolute):', defaultWt)
    if (!inputPath || !inputPath.trim()) return
    const branch = window.prompt(t('git.operations.addWorktreePromptBranch') || 'Enter linked branch name (optional, defaults to current branch):') || undefined
    setBusy(true)
    setProgressStage(t('git.operations.creatingWorktree') || 'Creating worktree...')
    try {
      const driver = getGitDriver()
      if (driver.addWorktree) {
        const res = await driver.addWorktree(view.repo, inputPath.trim(), branch?.trim())
        if (res.ok) {
          notification.success(t('git.operations.addWorktreeSuccess') || res.message || 'Worktree created')
          await loadRef.current(view.repo)
        } else {
          notification.error(t('git.errors.addWorktreeFailed') || res.message || 'Failed to create worktree')
        }
      } else {
        notification.error(t('git.errors.addWorktreeUnsupported') || 'Creating a worktree is not supported in the current mode')
      }
    } catch (err) {
      notification.error(err instanceof Error ? err.message : t('git.errors.addWorktreeFailed') || 'Failed to create worktree')
    } finally {
      setBusy(false)
      setProgressStage('')
    }
  }, [view, notification, loadRef, setBusy, setProgressStage, t])

  const handleCheckoutBranch = useCallback(
    async (branchName: string, isRemote = false) => {
      if (!view?.repo) return
      const repoId = view.repo
      await runBranchWrite(
        repoId,
        isRemote ? t('git.operations.checkingOutBranch') || 'Checking out branch...' : t('git.operations.switchingBranch') || 'Switching branch...',
        t('git.errors.operationFailed') || 'Operation failed',
        () => getGitDriver().checkoutBranch(repoId, branchName, { track: isRemote }),
        () =>
          isRemote
            ? t('git.operations.checkoutRemoteSuccess') || 'Checked out branch'
            : t('git.operations.checkoutSuccess', { branch: branchName }) || `Switched to branch ${branchName}`
      )
    },
    [view, runBranchWrite, t]
  )

  const handlePushBranch = useCallback(
    async (branchName: string) => {
      if (!view?.repo) return
      const repoId = view.repo
      await runBranchWrite(
        repoId,
        t('git.operations.pushingBranch', { branch: branchName }) || `Pushing branch ${branchName}...`,
        t('git.errors.pushFailed') || 'Push failed',
        () => getGitDriver().push(repoId, { branch: branchName, setUpstream: true }),
        (message) => t('git.operations.pushSuccess') || message || 'Pushed successfully'
      )
    },
    [view, runBranchWrite, t]
  )

  const handlePullBranch = useCallback(
    async (branchName: string) => {
      if (!view?.repo) return
      const repoId = view.repo
      await runBranchWrite(
        repoId,
        t('git.operations.pullingBranch', { branch: branchName }) || `Pulling branch ${branchName}...`,
        t('git.errors.pullFailed') || 'Pull failed',
        async () => {
          return getGitDriver().pull(repoId, { branch: branchName, ffOnly: true })
        },
        (message) => t('git.operations.pullSuccess') || message || 'Pulled successfully'
      )
    },
    [view, runBranchWrite, t]
  )

  const handleDeleteBranch = useCallback(
    async (branchName: string) => {
      if (!view?.repo) return
      const repo = view.repo
      const confirmed = await requestDangerConfirm(confirmModal, {
        title: t('git.operations.deleteBranch') || 'Delete branch',
        description: t('git.operations.deleteBranchConfirm', { branch: branchName }) || `Are you sure you want to delete branch ${branchName}?`,
        confirmLabel: t('git.operations.deleteBranch') || 'Delete branch',
        confirmVariant: 'fail',
      })
      if (!confirmed) return
      const fallbackMsg = t('git.errors.deleteBranchFailed') || 'Failed to delete branch'
      if (runWithGraphRollback) {
        await runWithGraphRollback(
          (state) => applyOptimisticBranchDelete(state, branchName),
          async () => {
            const driver = getGitDriver()
            const res = await driver.deleteBranch(repo, branchName)
            if (!res.ok) throw new Error(res.message || fallbackMsg)
          },
          fallbackMsg
        )
        return
      }
      await runBranchWrite(
        repo,
        t('git.operations.deletingBranch', { branch: branchName }) || `Deleting branch ${branchName}...`,
        fallbackMsg,
        () => getGitDriver().deleteBranch(repo, branchName),
        () => ''
      )
    },
    [confirmModal, view, runWithGraphRollback, runBranchWrite, t]
  )

  const handleRenameBranch = useCallback(
    (oldName: string) => {
      if (!oldName) return
      setRenameModal({ open: true, oldName })
    },
    [setRenameModal]
  )

  const executeRenameBranch = useCallback(
    async (oldName: string, newName: string) => {
      if (!view?.repo) return
      const repoId = view.repo
      const trimmed = newName.trim()
      await runBranchWrite(
        repoId,
        t('git.operations.renamingBranchProgress') || 'Renaming branch...',
        t('git.errors.renameBranchFailed') || 'Failed to rename branch',
        () => getGitDriver().renameBranch(repoId, oldName, trimmed),
        (message) => t('git.operations.renameBranchSuccess', { branch: trimmed }) || message || `Renamed branch to ${trimmed}`
      )
    },
    [view, runBranchWrite, t]
  )

  const handleCreateBranch = useCallback(
    (branchNameOrStart?: string, startPoint?: string) => {
      const start = startPoint || (branchNameOrStart && !branchNameOrStart.includes(' ') ? branchNameOrStart : undefined)
      setCreateBranchModal({ open: true, startPoint: start, currentBranch: view?.branch })
    },
    [setCreateBranchModal, view?.branch]
  )

  const executeCreateBranch = useCallback(
    async (name: string, startPoint?: string, checkout = true) => {
      if (!view?.repo) return
      const repo = view.repo
      const cleanName = name.trim()
      const fallbackMsg = t('git.errors.createBranchFailed') || 'Failed to create branch'
      if (!checkout && runWithGraphRollback) {
        await runWithGraphRollback(
          (state) => applyOptimisticBranchCreate(state, cleanName, startPoint, false),
          async () => {
            const driver = getGitDriver()
            const res = await driver.createBranch(repo, cleanName, startPoint, false)
            if (!res.ok) throw new Error(res.message || fallbackMsg)
          },
          fallbackMsg
        )
        return
      }
      await runBranchWrite(
        repo,
        t('git.operations.creatingBranchProgress', { branch: cleanName }) || `Creating branch ${cleanName}...`,
        fallbackMsg,
        () => getGitDriver().createBranch(repo, cleanName, startPoint, checkout),
        (message) => t('git.operations.createBranchSuccess', { branch: cleanName }) || message || `Created branch ${cleanName}`
      )
    },
    [view, runWithGraphRollback, runBranchWrite, t]
  )

  return {
    handleAddWorktree,
    handleCheckoutBranch,
    handlePushBranch,
    handlePullBranch,
    handleDeleteBranch,
    handleRenameBranch,
    executeRenameBranch,
    handleCreateBranch,
    executeCreateBranch,
  }
}
