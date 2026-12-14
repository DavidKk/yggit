import type { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { clearBranchGovernanceClientCache } from '@/components/git/hooks/useBranchGovernance'
import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import type { useT } from '@/components/i18n/LocaleProvider'
import { requestDangerConfirm } from '@/lib/git/confirm-danger'
import { getGitDriver } from '@/lib/git/driver'
import { applyOptimisticRemoteRemove } from '@/lib/git/optimistic-updates'

export interface CleanableRemoteTarget {
  remote: string
  branchCount: number
}

interface CleanArchivedRemotesParams {
  repo: string
  cleanableRemotes: CleanableRemoteTarget[]
  confirmModal: ReturnType<typeof useOptionalConfirm>
  runWithGraphRollback?: RunWithGraphRollback
  onRefresh?: () => Promise<void> | void
  notify: { success: (msg: string) => void; error: (msg: string) => void }
  t: ReturnType<typeof useT>
}

/**
 * Confirm with user and remove archived or missing Git remotes along with their local tracking branches.
 */
export async function confirmAndCleanArchivedRemotes({
  repo,
  cleanableRemotes,
  confirmModal,
  runWithGraphRollback,
  onRefresh,
  notify,
  t,
}: CleanArchivedRemotesParams): Promise<void> {
  if (cleanableRemotes.length === 0) return
  const remoteList = cleanableRemotes.map((item) => item.remote).join(', ')
  const branchCount = cleanableRemotes.reduce((sum, item) => sum + item.branchCount, 0)

  const confirmed = await requestDangerConfirm(confirmModal, {
    title: t('git.operations.cleanArchivedRemotesConfirmTitle') || 'Clean Archived or Missing Remotes',
    description:
      t('git.operations.cleanArchivedRemotesConfirmDesc', { remotes: remoteList, branchCount }) ||
      `Remove ${remoteList} and its ${branchCount} local remote-tracking branch(es)? Local branches and working tree files remain untouched.`,
    confirmLabel: t('git.operations.cleanArchivedRemotesConfirmBtn') || 'Clean',
    confirmVariant: 'fail',
  })
  if (!confirmed) return

  const failedMessage = t('git.operations.cleanArchivedRemotesFailed') || 'Failed to clean archived or missing remotes'
  const successMessage = t('git.operations.cleanArchivedRemotesSuccess', { count: cleanableRemotes.length }) || `Cleaned ${cleanableRemotes.length} archived/missing remote(s)`

  const removeAllRemotes = async () => {
    const driver = getGitDriver()
    for (const item of cleanableRemotes) {
      const res = await driver.removeRemote?.(repo, item.remote)
      if (res && !res.ok) throw new Error(res.message || failedMessage)
    }
  }

  try {
    if (runWithGraphRollback && cleanableRemotes.length === 1) {
      const removed = await runWithGraphRollback((state) => applyOptimisticRemoteRemove(state, cleanableRemotes[0].remote), removeAllRemotes, failedMessage)
      if (removed) {
        clearBranchGovernanceClientCache()
        notify.success(successMessage)
        await onRefresh?.()
      }
      return
    }
    await removeAllRemotes()
    clearBranchGovernanceClientCache()
    notify.success(successMessage)
    await onRefresh?.()
  } catch (err) {
    notify.error(err instanceof Error ? err.message : failedMessage)
  }
}
