'use client'

import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import { useT } from '@/components/i18n/LocaleProvider'
import { maskUserHomePath } from '@/lib/format-home-path'
import { cleanLinkedWorktreesForBranch, extractErrorMessage, findLinkedWorktreesForBranch, isBranchNotFullyMergedError } from '@/lib/git/branch-hygiene'
import { removeWorktreeWithDirtyConfirm, requestDangerConfirm } from '@/lib/git/confirm-danger'
import { getGitDriver } from '@/lib/git/driver'
import { type GitErrorNotifier, notifyGitWriteError } from '@/lib/git/edge-permission-ui'
import { invalidateCachedRepoLog } from '@/lib/git/log-view-cache'
import { applyOptimisticBranchCreate, applyOptimisticBranchDelete } from '@/lib/git/optimistic-updates'
import type { GitLogView } from '@/lib/git/types'

/**
 * Extract conflicting file paths from isomorphic-git or native Git checkout conflict errors
 * (English, Simplified Chinese, and Traditional Chinese CLI locales, including untracked overwrites).
 */
export function parseCheckoutConflictFiles(error: unknown): string[] | null {
  const msg = error instanceof Error ? error.message : String(error || '')
  const match =
    /(?:Your local changes to the following files would be overwritten by checkout:|The following untracked working tree files would be overwritten by checkout:|您对下列文件的本地修改将被检出操作覆盖[：:]|工作区中下列未跟踪的文件将会因为检出操作而被覆盖[：:]|您對下列檔案的本機修改將被檢出操作覆蓋[：:]|工作區中下列未追蹤的檔案將會因為檢出操作而被覆蓋[：:])\s*([\s\S]+?)(?:\n\s*(?:Please commit|Please move or remove|Aborting|请在切换分支前|请移动或删除|正在终止|請在切換分支前|請移動或刪除|正在終止)|$)/i.exec(
      msg
    )
  if (!match?.[1]) return null
  const files = match[1]
    .split(/[,\n\r]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
  return files.length > 0 ? files : null
}

export function useGitBranchActions({
  view,
  loadRef,
  onRefresh,
  notification,
  setBusy,
  setProgressStage,
  setRenameModal,
  setCreateBranchModal,
  runWithGraphRollback,
  onConflictDetected,
}: {
  view: GitLogView | null
  loadRef: MutableRefObject<(repo: string) => Promise<void>>
  onRefresh?: () => Promise<void> | void
  notification: GitErrorNotifier & { success: (msg: string) => void }
  setBusy: Dispatch<SetStateAction<boolean>>
  setProgressStage: Dispatch<SetStateAction<string>>
  setRenameModal: Dispatch<SetStateAction<{ open: boolean; oldName: string }>>
  setCreateBranchModal: Dispatch<SetStateAction<{ open: boolean; startPoint?: string; currentBranch?: string }>>
  runWithGraphRollback?: RunWithGraphRollback
  onConflictDetected?: () => void
}) {
  const t = useT()
  const confirmModal = useOptionalConfirm()

  const refreshRepoAfterWrite = useCallback(
    async (repoId: string) => {
      invalidateCachedRepoLog(repoId)
      if (onRefresh) {
        await onRefresh()
        return
      }
      await loadRef.current(repoId)
    },
    [loadRef, onRefresh]
  )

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
            await refreshRepoAfterWrite(repoId)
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
    [notification, refreshRepoAfterWrite, reportBranchError, setBusy, setProgressStage]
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
      const currentBranchName = (view.head || view.branch || '').replace(/^refs\/heads\//, '').replace(/^HEAD -> /, '')
      const targetBranchName = branchName.replace(/^refs\/heads\//, '').replace(/^HEAD -> /, '')
      if (!isRemote && currentBranchName && targetBranchName === currentBranchName) {
        return
      }
      const repoId = view.repo
      const stageText = isRemote ? t('git.operations.checkingOutBranch') || 'Checking out branch...' : t('git.operations.switchingBranch') || 'Switching branch...'
      const fallbackMessage = t('git.errors.operationFailed') || 'Operation failed'
      const successText = isRemote
        ? t('git.operations.checkoutRemoteSuccess') || 'Checked out branch'
        : t('git.operations.checkoutSuccess', { branch: branchName }) || `Switched to branch ${branchName}`

      const executeCheckout = async (): Promise<void> => {
        let conflictFiles: string[] | null = null
        let originalErr: unknown = null

        setBusy(true)
        setProgressStage(stageText)
        try {
          const res = await getGitDriver().checkoutBranch(repoId, branchName, { track: isRemote })
          if (res.ok) {
            notification.success(successText)
            await refreshRepoAfterWrite(repoId)
            return
          }
          conflictFiles = parseCheckoutConflictFiles(res.message)
          originalErr = new Error(res.message || fallbackMessage)
        } catch (err) {
          conflictFiles = parseCheckoutConflictFiles(err)
          originalErr = err
        } finally {
          setBusy(false)
          setProgressStage('')
        }

        if (conflictFiles && confirmModal) {
          const previewList = conflictFiles.slice(0, 10).map((f) => `• ${f}`)
          if (conflictFiles.length > 10) previewList.push(`• ... (+${conflictFiles.length - 10})`)
          const confirmed = await confirmModal({
            title: t('git.operations.checkoutConflictTitle') || 'Uncommitted Changes Conflict',
            description:
              t('git.operations.checkoutConflictDesc', { branch: targetBranchName, files: previewList.join('\n') }) ||
              `Switching to "${targetBranchName}" would overwrite local changes in:\n${previewList.join('\n')}\n\nStash your current changes and switch now?`,
            confirmLabel: t('git.operations.checkoutConflictStashSwitchBtn') || 'Stash & Switch',
            confirmVariant: 'accent',
          })
          if (!confirmed) {
            return
          }
          const stashLabel = currentBranchName ? `auto-stash on ${currentBranchName}` : 'auto-stash before checkout'
          await runBranchWrite(
            repoId,
            stageText,
            fallbackMessage,
            async () => {
              const driver = getGitDriver()
              const stashRes = await driver.stash(repoId, { action: 'save', message: stashLabel })
              if (!stashRes.ok) return stashRes
              return await driver.checkoutBranch(repoId, branchName, { track: isRemote })
            },
            () => t('git.operations.checkoutConflictStashedSuccess', { branch: targetBranchName }) || `Stashed local changes and switched to ${targetBranchName}`
          )
          return
        }

        reportBranchError(repoId, originalErr, fallbackMessage, executeCheckout)
      }

      await executeCheckout()
    },
    [view, confirmModal, notification, refreshRepoAfterWrite, reportBranchError, runBranchWrite, setBusy, setProgressStage, t]
  )

  const handleMergeBranch = useCallback(
    async (branchName: string) => {
      if (!view?.repo || !branchName) return
      const repoId = view.repo
      const currentBranchName = (view.head || view.branch || '').replace(/^refs\/heads\//, '').replace(/^HEAD -> /, '')
      if (currentBranchName && branchName.replace(/^refs\/heads\//, '').replace(/^HEAD -> /, '') === currentBranchName) {
        return
      }
      const fallbackMsg = t('git.errors.operationFailed') || 'Operation failed'
      setBusy(true)
      setProgressStage(`${t('git.operations.mergeBranch') || 'Merge into current branch'}: ${branchName}...`)
      try {
        const res = await getGitDriver().mergeBranch(repoId, branchName)
        if (res.ok) {
          notification.success(res.message || `Merged ${branchName}`)
          await refreshRepoAfterWrite(repoId)
        } else if (res.conflict) {
          notification.error(res.message || `Merge conflict while merging ${branchName}`)
          await refreshRepoAfterWrite(repoId)
          onConflictDetected?.()
        } else {
          reportBranchError(repoId, new Error(res.message || fallbackMsg), fallbackMsg)
        }
      } catch (err) {
        reportBranchError(repoId, err, fallbackMsg)
      } finally {
        setBusy(false)
        setProgressStage('')
      }
    },
    [view, notification, onConflictDetected, refreshRepoAfterWrite, reportBranchError, setBusy, setProgressStage, t]
  )

  const handleRebaseBranch = useCallback(
    async (branchName: string) => {
      if (!view?.repo || !branchName) return
      const repoId = view.repo
      const currentBranchName = (view.head || view.branch || '').replace(/^refs\/heads\//, '').replace(/^HEAD -> /, '')
      if (currentBranchName && branchName.replace(/^refs\/heads\//, '').replace(/^HEAD -> /, '') === currentBranchName) {
        return
      }
      const fallbackMsg = t('git.errors.operationFailed') || 'Operation failed'
      setBusy(true)
      setProgressStage(`${t('git.operations.rebaseBranch') || 'Rebase onto selected branch'}: ${branchName}...`)
      try {
        const res = await getGitDriver().rebaseBranch(repoId, branchName)
        if (res.ok) {
          notification.success(res.message || `Rebased onto ${branchName}`)
          await refreshRepoAfterWrite(repoId)
        } else if (res.conflict) {
          notification.error(res.message || `Rebase conflict while rebasing onto ${branchName}`)
          await refreshRepoAfterWrite(repoId)
          onConflictDetected?.()
        } else {
          reportBranchError(repoId, new Error(res.message || fallbackMsg), fallbackMsg)
        }
      } catch (err) {
        reportBranchError(repoId, err, fallbackMsg)
      } finally {
        setBusy(false)
        setProgressStage('')
      }
    },
    [view, notification, onConflictDetected, refreshRepoAfterWrite, reportBranchError, setBusy, setProgressStage, t]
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
      const linkedWorktrees = findLinkedWorktreesForBranch(view.worktrees, branchName)
      const baseDesc = t('git.operations.deleteBranchConfirm', { branch: branchName }) || `Are you sure you want to delete branch ${branchName}?`
      const dirtyLinkedCount = linkedWorktrees.reduce((sum, wt) => sum + (wt.dirty ? Math.max(1, wt.dirtyCount ?? 1) : 0), 0)
      const description =
        linkedWorktrees.length > 0
          ? `${baseDesc}\n\n${
              t('git.operations.deleteBranchLinkedWorktreesWarning', {
                count: linkedWorktrees.length,
                paths: linkedWorktrees.map((wt) => wt.path).join(', '),
              }) || `Deleting this will also remove ${linkedWorktrees.length} linked worktree(s): ${linkedWorktrees.map((wt) => wt.path).join(', ')}`
            }${
              dirtyLinkedCount > 0
                ? `\n\n${
                    t('git.operations.worktreeDirtyWarning', { count: dirtyLinkedCount }) ||
                    `Warning: ${dirtyLinkedCount} uncommitted or untracked change(s) exist in this worktree.`
                  }`
                : ''
            }`
          : baseDesc

      const confirmed = await requestDangerConfirm(confirmModal, {
        title: t('git.operations.deleteBranch') || 'Delete branch',
        description,
        confirmLabel: t('git.operations.deleteBranch') || 'Delete branch',
        confirmVariant: 'fail',
      })
      if (!confirmed) return
      const dirtyLinkedWorktrees = linkedWorktrees.filter((wt) => !wt.prunable && Boolean(wt.dirty))
      let forceDirtyWorktrees = false
      if (dirtyLinkedWorktrees.length > 0) {
        const primaryDirty = dirtyLinkedWorktrees[0]
        const maskedWtPath = maskUserHomePath(primaryDirty.path)
        const confirmedDirty = await requestDangerConfirm(confirmModal, {
          title: t('git.operations.forceDeleteDirtyWorktreeTitle') || 'Force Delete Dirty Worktree',
          description:
            t('git.operations.forceDeleteDirtyWorktreeDesc', { branch: primaryDirty.branch || branchName, path: maskedWtPath }) ||
            `Worktree "${primaryDirty.branch || branchName}" (${maskedWtPath}) contains uncommitted or untracked files. Force removing it will permanently discard those local changes. Continue?`,
          confirmLabel: t('git.operations.forceDeleteWorktreeBtn') || 'Force Delete',
          confirmVariant: 'fail',
        })
        if (!confirmedDirty) return
        forceDirtyWorktrees = true
      }

      const fallbackMsg = t('git.errors.deleteBranchFailed') || 'Failed to delete branch'
      let didMutate = false
      const executeDelete = async () => {
        const driver = getGitDriver()
        if (linkedWorktrees.length > 0) {
          const prunableLinked = linkedWorktrees.filter((wt) => Boolean(wt.prunable))
          if (prunableLinked.length > 0) {
            await cleanLinkedWorktreesForBranch({ driver, repo, worktrees: prunableLinked })
            didMutate = true
          }
          for (const wt of linkedWorktrees.filter((entry) => !entry.prunable)) {
            if (forceDirtyWorktrees) {
              await cleanLinkedWorktreesForBranch({ driver, repo, worktrees: [wt], force: true })
            } else {
              const removedRes = await removeWorktreeWithDirtyConfirm({
                driver,
                repo,
                worktree: wt,
                confirmModal,
                t,
                fallbackError: fallbackMsg,
              })
              if (!removedRes.removed) {
                throw new Error(t('git.operations.deleteWorktreeFailed') || 'Failed to delete worktree')
              }
            }
            didMutate = true
          }
        }
        let unmergedErr: unknown = null
        try {
          const res = await driver.deleteBranch(repo, branchName)
          if (res.ok) {
            didMutate = true
            return res
          }
          if (!isBranchNotFullyMergedError(res.message)) {
            throw new Error(res.message || fallbackMsg)
          }
          unmergedErr = new Error(res.message || fallbackMsg)
        } catch (err) {
          if (!isBranchNotFullyMergedError(err)) throw err
          unmergedErr = err
        }

        const confirmedForce = await requestDangerConfirm(confirmModal, {
          title: t('git.operations.forceDeleteUnmergedBranchTitle') || 'Force Delete Local Branch',
          description:
            t('git.operations.forceDeleteUnmergedBranchDesc', { branch: branchName }) ||
            `git branch -d refused to delete "${branchName}" because it is not fully merged into HEAD or its upstream tracking branch. Force delete with git branch -D?`,
          confirmLabel: t('git.operations.forceDeleteBranchBtn') || 'Force Delete (-D)',
          confirmVariant: 'fail',
        })
        if (!confirmedForce) {
          throw unmergedErr instanceof Error ? unmergedErr : new Error(extractErrorMessage(unmergedErr) || fallbackMsg)
        }
        const forceRes = await driver.deleteBranch(repo, branchName, true)
        if (!forceRes.ok) throw new Error(forceRes.message || fallbackMsg)
        didMutate = true
        return forceRes
      }
      if (runWithGraphRollback) {
        const deleted = await runWithGraphRollback(
          (state) => applyOptimisticBranchDelete(state, branchName),
          async () => {
            await executeDelete()
          },
          fallbackMsg
        )
        if (deleted || didMutate) {
          await refreshRepoAfterWrite(repo)
        }
        return
      }
      await runBranchWrite(repo, t('git.operations.deletingBranch', { branch: branchName }) || `Deleting branch ${branchName}...`, fallbackMsg, executeDelete, () => '')
      if (didMutate) {
        await refreshRepoAfterWrite(repo)
      }
    },
    [confirmModal, view, runWithGraphRollback, refreshRepoAfterWrite, runBranchWrite, t]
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
    handleMergeBranch,
    handleRebaseBranch,
    handlePushBranch,
    handlePullBranch,
    handleDeleteBranch,
    handleRenameBranch,
    executeRenameBranch,
    handleCreateBranch,
    executeCreateBranch,
  }
}
