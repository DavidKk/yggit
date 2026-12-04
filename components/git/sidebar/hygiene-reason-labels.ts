import type { AbandonmentReason } from '@/lib/git/branch-hygiene'
import type { GitAbandonmentMetrics } from '@/lib/git/types'

export type TranslateFn = (key: never, params?: Record<string, string | number>) => string

/**
 * Formats localized abandonment signal tags (remote gone, cherry-picked equivalence,
 * scoped file changes, deleted touched files, and merge-tree conflicts) for modals.
 */
export function formatAbandonmentSignals(params: { t: TranslateFn; reasons: AbandonmentReason[]; metrics?: GitAbandonmentMetrics; prunable?: boolean }): string[] {
  const { t, reasons, metrics, prunable } = params
  const tags: string[] = []
  if (prunable) {
    tags.push(t('git.operations.cleanupReasonMissingWorktree' as never) || 'Directory missing on disk')
  }
  if (reasons.includes('remote_gone')) {
    tags.push(t('git.operations.cleanupReasonRemoteGone' as never) || 'Remote deleted')
  }
  if (reasons.includes('cherry_equivalent')) {
    tags.push(t('git.operations.cleanupReasonCherryMerged' as never) || 'Equivalent on primary')
  }
  if (typeof metrics?.scopedCommitsBehind === 'number' && metrics.scopedCommitsBehind > 0) {
    tags.push(t('git.operations.cleanupReasonScopedBehind' as never, { commits: metrics.scopedCommitsBehind }) || `Touched paths updated ${metrics.scopedCommitsBehind}x`)
  }
  if (typeof metrics?.deletedTouchedFiles === 'number' && metrics.deletedTouchedFiles > 0) {
    tags.push(t('git.operations.cleanupReasonFilesDeleted' as never, { count: metrics.deletedTouchedFiles }) || `${metrics.deletedTouchedFiles} touched file(s) deleted`)
  }
  if (typeof metrics?.mergeConflicts === 'number' && metrics.mergeConflicts > 0) {
    tags.push(t('git.operations.cleanupReasonMergeConflicts' as never, { count: metrics.mergeConflicts }) || `${metrics.mergeConflicts} merge conflict(s)`)
  }
  return tags
}
