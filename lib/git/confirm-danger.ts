import type { ConfirmRequest } from '@/components/confirm/ConfirmProvider'
import { maskUserHomePath } from '@/lib/format-home-path'
import { extractErrorMessage, isDirtyWorktreeError } from '@/lib/git/branch-hygiene'
import type { GitWorktreeEntry } from '@/lib/git/types'
import type { MessageKey } from '@/lib/i18n/t'

export type OptionalConfirmFn = ((request: ConfirmRequest) => Promise<boolean>) | null

export interface DangerConfirmInput {
  title: string
  description: string
  confirmLabel?: string
  confirmVariant?: ConfirmRequest['confirmVariant']
  checkbox?: ConfirmRequest['checkbox']
}

/**
 * Prompts with the themed Confirm modal when ConfirmProvider is mounted,
 * falling back to window.confirm for isolated test environments.
 */
export async function requestDangerConfirm(confirmModal: OptionalConfirmFn, input: DangerConfirmInput): Promise<boolean> {
  if (confirmModal) {
    return confirmModal({
      title: input.title,
      description: input.description,
      confirmLabel: input.confirmLabel,
      confirmVariant: input.confirmVariant ?? 'fail',
      ...(input.checkbox ? { checkbox: input.checkbox } : {}),
    })
  }
  input.checkbox?.onChange?.(Boolean(input.checkbox.defaultChecked))
  return typeof window !== 'undefined' ? window.confirm(input.description || input.title) : true
}

/**
 * Removes an active linked worktree safely (`force: false` first).
 * When Git rejects due to modified or untracked files, prompts for explicit secondary confirmation
 * before retrying with `force: true`.
 */
export async function removeWorktreeWithDirtyConfirm(params: {
  driver: {
    removeWorktree?: (repo: string, worktreePath: string, options?: { allowActive?: boolean; force?: boolean }) => Promise<{ ok: boolean; message: string }>
  }
  repo: string
  worktree: Pick<GitWorktreeEntry, 'path' | 'branch'>
  confirmModal: OptionalConfirmFn
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  fallbackError: string
}): Promise<{ removed: boolean }> {
  const { driver, repo, worktree, confirmModal, t, fallbackError } = params
  if (!driver.removeWorktree) {
    throw new Error(fallbackError)
  }

  let dirtyErrorMessage = ''
  try {
    const res = await driver.removeWorktree(repo, worktree.path, { allowActive: true, force: false })
    if (res.ok !== false) {
      return { removed: true }
    }
    if (!isDirtyWorktreeError(res.message)) {
      throw new Error(res.message || fallbackError)
    }
    dirtyErrorMessage = res.message
  } catch (err) {
    if (!isDirtyWorktreeError(err)) {
      throw err
    }
    dirtyErrorMessage = extractErrorMessage(err)
  }

  const maskedPath = maskUserHomePath(worktree.path)
  const branchLabel = worktree.branch || maskedPath
  const confirmedForce = await requestDangerConfirm(confirmModal, {
    title: t('git.operations.forceDeleteDirtyWorktreeTitle') || 'Force Delete Dirty Worktree',
    description:
      t('git.operations.forceDeleteDirtyWorktreeDesc', { branch: branchLabel, path: maskedPath }) ||
      `Worktree "${branchLabel}" (${maskedPath}) contains uncommitted or untracked files. Force removing it will permanently discard those local changes. Continue?`,
    confirmLabel: t('git.operations.forceDeleteWorktreeBtn') || 'Force Delete',
    confirmVariant: 'fail',
  })
  if (!confirmedForce) {
    return { removed: false }
  }

  const forceRes = await driver.removeWorktree(repo, worktree.path, { allowActive: true, force: true })
  if (forceRes.ok === false) {
    throw new Error(forceRes.message || dirtyErrorMessage || fallbackError)
  }
  return { removed: true }
}
