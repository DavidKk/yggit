import type { OptionalConfirmFn } from '@/lib/git/confirm-danger'
import { requestDangerConfirm } from '@/lib/git/confirm-danger'
import { getGitDriver } from '@/lib/git/driver'

export interface CommitContextHandlerParams {
  repo: string
  currentBranch?: string
  confirmModal: OptionalConfirmFn
  t: (key: any, vars?: any) => string
  notify: { success: (msg: string) => void; error: (msg: string) => void }
  onRefresh?: () => Promise<void> | void
}

/**
 * Shared handlers for commit-level context actions across Sidebar and Commit Graph menus.
 */
export function createCommitContextHandlers({ repo, currentBranch, confirmModal, t, notify, onRefresh }: CommitContextHandlerParams) {
  const tr = (key: string, fallback: string, vars?: Record<string, string | number>) => {
    const res = t(key, vars)
    return res && res !== key ? res : fallback
  }

  return {
    onCherryPick: async (hash: string) => {
      if (!repo || !hash) return
      const short = hash.slice(0, 7)
      try {
        const driver = getGitDriver()
        const res = await driver.cherryPick(repo, hash)
        if (res?.conflict) {
          notify.error(res.message)
          await onRefresh?.()
          return
        }
        if (res && res.ok === false) {
          throw new Error(res.message || 'Cherry-pick failed')
        }
        notify.success(tr('git.operations.cherryPickSuccess', `Cherry-picked commit ${short}`, { hash: short }))
        await onRefresh?.()
      } catch (err) {
        notify.error(err instanceof Error ? err.message : 'Cherry-pick failed')
      }
    },
    onResetBranch: async (hash: string, mode: 'soft' | 'mixed') => {
      if (!repo || !hash) return
      const short = hash.slice(0, 7)
      const branch = currentBranch || 'HEAD'
      const summary =
        mode === 'soft' ? tr('git.operations.resetSoftDesc', 'Soft (keep index & worktree)') : tr('git.operations.resetMixedDesc', 'Mixed (keep worktree, clear index)')
      const confirmed = await requestDangerConfirm(confirmModal, {
        title: tr('git.operations.resetBranchToCommit', `Reset ${branch} to ${short}`, { branch }),
        description: tr('git.operations.confirmResetBranch', `Reset branch ${branch} to ${short} (${mode})?`, {
          repo,
          branch,
          mode,
          target: short,
          summary,
        }),
        confirmVariant: 'fail',
      })
      if (!confirmed) return
      try {
        const driver = getGitDriver()
        if (driver.reset) {
          await driver.reset(repo, hash, mode)
          notify.success(`${mode === 'soft' ? 'Soft ' : ''}Reset to ${short}`)
          await onRefresh?.()
        }
      } catch (err) {
        notify.error(err instanceof Error ? err.message : 'Reset failed')
      }
    },
    onRevertCommit: async (hash: string) => {
      if (!repo || !hash) return
      const short = hash.slice(0, 7)
      const branch = currentBranch || 'HEAD'
      const confirmed = await requestDangerConfirm(confirmModal, {
        title: tr('git.operations.revertCommitAction', 'Revert commit'),
        description: tr('git.operations.confirmRevertCommit', `Create a revert commit for ${short} on ${branch}?`, {
          repo,
          branch,
          target: short,
        }),
        confirmVariant: 'fail',
      })
      if (!confirmed) return
      try {
        const driver = getGitDriver()
        if (driver.revert) {
          await driver.revert(repo, hash)
          notify.success(`Reverted commit ${short}`)
          await onRefresh?.()
        }
      } catch (err) {
        notify.error(err instanceof Error ? err.message : 'Revert failed')
      }
    },
  }
}
