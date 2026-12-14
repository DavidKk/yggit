'use client'

import React from 'react'
import { LuBan, LuCircleCheck, LuCircleX, LuLoaderCircle } from 'react-icons/lu'

import type { BranchItem, BranchNode } from '@/components/git/sidebar/sidebarUtils'
import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Tooltip } from '@/components/sk'
import { isSafeHttpUrl, openSafeExternalUrl } from '@/lib/git/commit-checks'
import type { BranchCiStatusSummary, PlatformPipelineStatus } from '@/lib/git/platform-mr-types'
import { cn } from '@/lib/utils'

function stripRemotePrefix(name: string, remoteSource?: string): string {
  const clean = name.trim()
  if (!clean) return ''
  if (remoteSource && clean.startsWith(`${remoteSource}/`)) {
    return clean.slice(remoteSource.length + 1)
  }
  const slashIdx = clean.indexOf('/')
  return slashIdx > 0 ? clean.slice(slashIdx + 1) : clean
}

/** Resolve the latest remote CI summary for either a remote branch or an upstream-tracked local branch. */
export function resolveBranchCiSummary({
  item,
  kind,
  ciByBranch,
  remoteSource,
}: {
  item: BranchItem
  kind: 'local' | 'remote'
  ciByBranch?: Map<string, BranchCiStatusSummary>
  remoteSource?: string
}): BranchCiStatusSummary | undefined {
  if (!ciByBranch || ciByBranch.size === 0) return undefined
  if (kind === 'remote') {
    const candidate = item.path || stripRemotePrefix(item.name, remoteSource)
    return candidate ? ciByBranch.get(candidate) : undefined
  }
  if (!item.upstream) return undefined
  const upstreamBranch = stripRemotePrefix(item.upstream, remoteSource)
  return upstreamBranch ? ciByBranch.get(upstreamBranch) : undefined
}

/** Count failed and active (running/pending) descendant branch builds inside a collapsed tree folder. */
export function summarizeFolderCiIssues(
  node: BranchNode,
  kind: 'local' | 'remote',
  ciByBranch?: Map<string, BranchCiStatusSummary>,
  remoteSource?: string
): { failedCount: number; runningCount: number } {
  let failedCount = 0
  let runningCount = 0
  if (!ciByBranch || ciByBranch.size === 0) return { failedCount, runningCount }

  const visit = (cur: BranchNode) => {
    if (cur.item) {
      const ci = resolveBranchCiSummary({ item: cur.item, kind, ciByBranch, remoteSource })
      if (ci?.status === 'failed') failedCount += 1
      else if (ci?.status === 'running' || ci?.status === 'pending') runningCount += 1
    }
    for (const child of cur.children) {
      visit(child)
    }
  }
  visit(node)
  return { failedCount, runningCount }
}

export function formatPipelineStatusLabel(status: PlatformPipelineStatus, t: ReturnType<typeof useT>): string {
  switch (status) {
    case 'failed':
      return t('git.mr.ciFailed')
    case 'success':
      return t('git.mr.ciPassed')
    case 'running':
      return t('git.mr.ciRunning')
    case 'pending':
      return t('git.mr.ciPendingShort')
    case 'canceled':
      return t('git.mr.ciCanceledShort')
  }
}

export function buildCiTooltip({ summary, ahead, t }: { summary: BranchCiStatusSummary; ahead?: number; t: ReturnType<typeof useT> }): string {
  const provider = summary.provider === 'github' ? 'GitHub' : 'GitLab'
  const target = summary.workflowName || summary.branch
  const base =
    summary.status === 'failed'
      ? t('git.mr.branchCiFailedTooltip', { provider, target })
      : summary.status === 'success'
        ? t('git.mr.branchCiPassedTooltip', { provider, target })
        : t('git.mr.branchCiRunningTooltip', { provider, target })
  if (ahead && ahead > 0) {
    return `${base} · ${t('git.mr.branchCiLocalAheadNote', { count: ahead })}`
  }
  return base
}

/**
 * Compact sidebar CI dot indicator placed in the left gutter of branch rows (`BranchTree`),
 * matching the MR list status dots and FolderCiDot visual language.
 * Displays only failed and running/pending states and opens the pipeline URL on click.
 */
export function BranchCiBadge({ summary, ahead, className, style }: { summary?: BranchCiStatusSummary; ahead?: number; className?: string; style?: React.CSSProperties }) {
  const t = useT()
  if (!summary) return null
  if (summary.status !== 'failed' && summary.status !== 'running' && summary.status !== 'pending') return null

  const isFailed = summary.status === 'failed'
  const tooltipText = buildCiTooltip({ summary, ahead, t })
  const dotNode = <span className={cn('size-1.5 rounded-full', isFailed ? 'bg-fail' : 'animate-pulse bg-warn')} />

  const safeWebUrl = isSafeHttpUrl(summary.webUrl) ? summary.webUrl : ''

  if (!safeWebUrl) {
    return (
      <Tooltip content={tooltipText} placement="top">
        <span
          data-branch-ci-status={summary.status}
          aria-label={tooltipText}
          style={style}
          className={cn('inline-flex size-3 shrink-0 items-center justify-center select-none', className)}
        >
          {dotNode}
        </span>
      </Tooltip>
    )
  }

  return (
    <Tooltip content={tooltipText} placement="top">
      <button
        type="button"
        data-branch-ci-status={summary.status}
        aria-label={tooltipText}
        style={style}
        onClick={(e) => {
          e.stopPropagation()
          openSafeExternalUrl(safeWebUrl)
        }}
        className={cn('inline-flex size-3 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--overlay-08)]', className)}
      >
        {dotNode}
      </button>
    </Tooltip>
  )
}

/** Aggregated dot shown in the left gutter of collapsed branch folders when one or more child branches have failed/running builds. */
export function FolderCiDot({ failedCount, runningCount, className, style }: { failedCount: number; runningCount: number; className?: string; style?: React.CSSProperties }) {
  const t = useT()
  const total = failedCount + runningCount
  if (total === 0) return null
  const label = t('git.mr.folderCiIssueTooltip', { count: total })
  return (
    <Tooltip content={label} placement="top">
      <span
        data-folder-ci-dot={failedCount > 0 ? 'failed' : 'running'}
        aria-label={label}
        style={style}
        className={cn('inline-flex size-3 shrink-0 items-center justify-center select-none', className)}
      >
        <span className={cn('size-1.5 rounded-full', failedCount > 0 ? 'bg-fail' : 'animate-pulse bg-warn')} />
      </span>
    </Tooltip>
  )
}

/**
 * Compact clickable CI indicator shown on commit graph rows and bottom commit/merge toolbars
 * when the commit SHA matched a recent repository pipeline or workflow run.
 */
export function CommitCiBadge({ summary, variant = 'icon', className }: { summary?: BranchCiStatusSummary; variant?: 'icon' | 'badge' | 'toolbar'; className?: string }) {
  const t = useT()
  if (!summary) return null
  if (summary.status === 'canceled' && variant === 'icon') return null

  const tooltipText = buildCiTooltip({ summary, t })
  const isFailed = summary.status === 'failed'
  const isSuccess = summary.status === 'success'
  const isActive = summary.status === 'running' || summary.status === 'pending'
  const isCanceled = summary.status === 'canceled'

  const iconNode = isFailed ? (
    <LuCircleX className="size-3.5 shrink-0" aria-hidden="true" />
  ) : isSuccess ? (
    <LuCircleCheck className="size-3.5 shrink-0" aria-hidden="true" />
  ) : isActive ? (
    <LuLoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
  ) : isCanceled ? (
    <LuBan className="size-3.5 shrink-0" aria-hidden="true" />
  ) : null

  const content =
    variant === 'badge' ? (
      <Badge tone={isFailed ? 'fail' : isSuccess ? 'ok' : 'neutral'} size="mini" dot={false} className={cn('inline-flex shrink-0 items-center gap-1', className)}>
        {isFailed ? (
          <LuCircleX className="size-2.5 shrink-0" aria-hidden="true" />
        ) : isSuccess ? (
          <LuCircleCheck className="size-2.5 shrink-0" aria-hidden="true" />
        ) : isActive ? (
          <LuLoaderCircle className="size-2.5 shrink-0 animate-spin" aria-hidden="true" />
        ) : null}
        <span>{formatPipelineStatusLabel(summary.status, t)}</span>
      </Badge>
    ) : (
      iconNode
    )

  if (!content) return null

  const toolbarClass =
    variant === 'toolbar'
      ? cn(
          'flex size-7 items-center justify-center rounded-md border shadow-xs transition-all',
          isFailed
            ? 'border-fail/40 bg-fail/15 text-fail hover:bg-fail/25'
            : isSuccess
              ? 'border-ok/40 bg-ok/15 text-ok hover:bg-ok/25'
              : isActive
                ? 'border-warn/40 bg-warn/15 text-warn hover:bg-warn/25'
                : 'border-line bg-panel-2 text-ink-soft hover:bg-[var(--overlay-08)]'
        )
      : ''

  const safeWebUrl = isSafeHttpUrl(summary.webUrl) ? summary.webUrl : ''

  if (!safeWebUrl) {
    return (
      <Tooltip content={tooltipText} placement="top">
        <span
          data-commit-ci-status={summary.status}
          aria-label={tooltipText}
          className={cn(
            'inline-flex shrink-0 items-center',
            variant === 'toolbar' && toolbarClass,
            variant === 'icon' && (isFailed ? 'mr-1.5 text-fail' : isSuccess ? 'mr-1.5 text-ok' : 'mr-1.5 text-warn'),
            className
          )}
        >
          {content}
        </span>
      </Tooltip>
    )
  }

  return (
    <Tooltip content={tooltipText} placement="top">
      <button
        type="button"
        data-commit-ci-status={summary.status}
        aria-label={tooltipText}
        onClick={(e) => {
          e.stopPropagation()
          openSafeExternalUrl(safeWebUrl)
        }}
        className={cn(
          'relative z-20 inline-flex shrink-0 cursor-pointer items-center justify-center',
          variant === 'toolbar'
            ? cn(toolbarClass, 'active:scale-95')
            : variant === 'icon'
              ? cn('mr-1.5 rounded p-0.5 transition-opacity hover:bg-[var(--overlay-08)] hover:opacity-85', isFailed ? 'text-fail' : isSuccess ? 'text-ok' : 'text-warn')
              : 'rounded transition-opacity hover:opacity-85',
          className
        )}
      >
        {content}
      </button>
    </Tooltip>
  )
}
