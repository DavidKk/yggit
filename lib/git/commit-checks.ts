import type { BadgeTone } from '@/components/sk/Badge'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { formatConflictBreakdown, pickHighestRiskConflictFile, resolveRecordSeverity } from '@/lib/git/conflict-severity-ui'
import type { BranchCiStatusSummary, PlatformPipelineStatus } from '@/lib/git/platform-mr-types'
import type { GitCommit } from '@/lib/git/types'
import type { MessageKey, MessageParams } from '@/lib/i18n'

type TranslateFn = (key: MessageKey, params?: MessageParams) => string

export type CommitCheckStatus = 'error' | 'warn' | 'pending' | 'pass'

export type CommitCheckCategory = 'action' | 'mr' | 'deploy' | string

export interface CommitCheckItem {
  id: string
  category: CommitCheckCategory
  label: string
  status: CommitCheckStatus
  /** Semantic severity or state badge label displayed beside the check title inside the popover. */
  badgeLabel?: string
  badgeTone?: BadgeTone
  /** Distinguishes true execution/blocking failures ('failure') from completed high-risk resolutions ('risk'). */
  severityKind?: 'failure' | 'risk'
  summary?: string
  url?: string
  onAction?: () => void
}

export interface CommitChecksSummary {
  status: CommitCheckStatus
  errorCount: number
  warnCount: number
  pendingCount: number
  passCount: number
  hasFailure: boolean
  items: CommitCheckItem[]
}

const CHECK_STATUS_WEIGHT: Record<CommitCheckStatus, number> = {
  error: 3,
  warn: 2,
  pending: 1,
  pass: 0,
}

export function isSafeHttpUrl(url?: string | null): url is string {
  return Boolean(url && /^https?:\/\//i.test(url.trim()))
}

export function openSafeExternalUrl(url?: string | null): void {
  if (!isSafeHttpUrl(url)) return
  window.open(url.trim(), '_blank', 'noopener,noreferrer')
}

export function mapPipelineStatusToCheckStatus(status: PlatformPipelineStatus): CommitCheckStatus | null {
  switch (status) {
    case 'failed':
      return 'error'
    case 'running':
    case 'pending':
      return 'pending'
    case 'success':
      return 'pass'
    case 'canceled':
      return null
  }
}

export function resolveCommitChecks({
  commit,
  isConflictedMerge,
  conflictRecord,
  ciSummary,
  extraChecks,
  onOpenConflictView,
  t,
}: {
  commit: GitCommit
  isConflictedMerge: boolean
  conflictRecord?: MergeConflictRecord
  ciSummary?: BranchCiStatusSummary
  extraChecks?: CommitCheckItem[]
  onOpenConflictView?: (hash: string, file?: string) => void
  t: TranslateFn
}): CommitCheckItem[] {
  const items: CommitCheckItem[] = []

  if (isConflictedMerge && conflictRecord) {
    const severity = resolveRecordSeverity(conflictRecord) ?? 'medium'
    const unresolved = severity === 'critical'
    const count = unresolved ? conflictRecord.unresolvedConflictFiles!.length : conflictRecord.conflictCount || conflictRecord.conflictFiles?.length || 1
    const headline =
      severity === 'critical'
        ? t('git.history.committedConflicts', { count })
        : severity === 'high'
          ? t('git.mr.checksHighRiskConflicts', { count })
          : t('git.history.historicalConflicts', { count })
    const breakdown = formatConflictBreakdown(conflictRecord.resolutionSummary, t)
      .map((item) => item.label)
      .join(' · ')
    const status: CommitCheckStatus = severity === 'critical' || severity === 'high' ? 'error' : severity === 'medium' ? 'warn' : 'pass'
    const badgeLabel =
      severity === 'critical'
        ? t('git.commit.severityCritical')
        : severity === 'high'
          ? t('git.commit.severityHigh')
          : severity === 'medium'
            ? t('git.commit.severityMedium')
            : t('git.commit.severityLow')
    const badgeTone: BadgeTone = severity === 'critical' || severity === 'high' ? 'fail' : severity === 'medium' ? 'warn' : 'ok'

    items.push({
      id: `mr-conflict:${commit.hash}`,
      category: 'mr',
      label: t('git.mr.checksCategoryMr'),
      status,
      badgeLabel,
      badgeTone,
      severityKind: severity === 'critical' ? 'failure' : severity === 'high' || severity === 'medium' ? 'risk' : undefined,
      summary: breakdown ? `${headline} · ${breakdown}` : headline,
      onAction: onOpenConflictView ? () => onOpenConflictView(commit.hash, pickHighestRiskConflictFile(conflictRecord)) : undefined,
    })
  }

  if (ciSummary) {
    const checkStatus = mapPipelineStatusToCheckStatus(ciSummary.status)
    if (checkStatus) {
      const provider = ciSummary.provider === 'github' ? 'GitHub' : 'GitLab'
      const statusText =
        ciSummary.status === 'failed'
          ? t('git.mr.ciFailed')
          : ciSummary.status === 'success'
            ? t('git.mr.ciPassed')
            : ciSummary.status === 'running'
              ? t('git.mr.ciRunning')
              : t('git.mr.ciPendingShort')
      const badgeTone: BadgeTone = ciSummary.status === 'failed' ? 'fail' : ciSummary.status === 'success' ? 'ok' : 'info'
      const target = ciSummary.workflowName || ciSummary.branch
      const secondaryBranch = ciSummary.workflowName && ciSummary.branch && ciSummary.workflowName !== ciSummary.branch ? ciSummary.branch : undefined
      items.push({
        id: `ci:${ciSummary.provider}:${commit.hash}`,
        category: 'action',
        label: target ? `${provider} · ${target}` : t('git.mr.checksCategoryAction'),
        status: checkStatus,
        badgeLabel: statusText,
        badgeTone,
        severityKind: ciSummary.status === 'failed' ? 'failure' : undefined,
        summary: secondaryBranch,
        url: ciSummary.webUrl,
      })
    }
  }

  if (extraChecks && extraChecks.length > 0) {
    items.push(...extraChecks)
  }

  return items.sort((a, b) => CHECK_STATUS_WEIGHT[b.status] - CHECK_STATUS_WEIGHT[a.status])
}

export function summarizeCommitChecks(items: CommitCheckItem[]): CommitChecksSummary | null {
  if (items.length === 0) return null

  const sorted = [...items].sort((a, b) => CHECK_STATUS_WEIGHT[b.status] - CHECK_STATUS_WEIGHT[a.status])
  let errorCount = 0
  let warnCount = 0
  let pendingCount = 0
  let passCount = 0
  let hasFailure = false

  for (const item of sorted) {
    if (item.status === 'error') {
      errorCount += 1
      if (item.severityKind !== 'risk') {
        hasFailure = true
      }
    } else if (item.status === 'warn') warnCount += 1
    else if (item.status === 'pending') pendingCount += 1
    else passCount += 1
  }

  const status: CommitCheckStatus = errorCount > 0 ? 'error' : warnCount > 0 ? 'warn' : pendingCount > 0 ? 'pending' : 'pass'

  return {
    status,
    errorCount,
    warnCount,
    pendingCount,
    passCount,
    hasFailure,
    items: sorted,
  }
}
