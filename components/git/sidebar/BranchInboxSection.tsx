'use client'

import React, { useMemo } from 'react'
import {
  LuBot,
  LuChevronDown,
  LuChevronRight,
  LuCloudDownload,
  LuFolderGit2,
  LuGitBranch,
  LuGitPullRequest,
  LuInbox,
  LuLayers,
  LuShieldAlert,
  LuTriangleAlert,
} from 'react-icons/lu'

import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { useMultiRemoteBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, EmptyState, Tooltip } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { useTeamConflictRadar } from '@/components/team/useTeamConflictRadar'
import { useTeamDirectory } from '@/components/team/useTeamDirectory'
import { buildRepoInboxTasks, type RepoInboxSeverity, type RepoInboxTask } from '@/lib/git/branch-inbox'
import { useGitDriver } from '@/lib/git/driver'
import { buildMrListCacheKey, readCachedMrList } from '@/lib/git/mr-client-cache'
import { resolveDistinctPlatformRemotes } from '@/lib/git/platform-api'
import type { PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import type { GitLogView, GitRemoteProbe, GitSelection } from '@/lib/git/types'
import { isBoolean, repoPrefKey, useGitUiPref } from '@/lib/git/ui-prefs'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import { InboxTaskTooltipContent } from './InboxTooltipContent'

interface Props {
  view: GitLogView
  remoteUpdates?: GitRemoteProbe[]
  onViewBranchChanges?: (branchName: string, isRemote?: boolean) => void
  onSelect?: (selection: GitSelection) => void
  onSelectMr?: (item: PlatformMergeRequestSummary) => void
  onSwitchWorktree?: (worktreePath: string) => void
  onSelectWorktreeChanges?: () => void
}

function severityDotClass(severity: RepoInboxSeverity): string {
  if (severity === 'fail') return 'bg-fail'
  if (severity === 'warn') return 'bg-warn'
  if (severity === 'accent') return 'bg-accent'
  return 'bg-ink-soft/45'
}

function TaskIcon({ task }: { task: RepoInboxTask }) {
  if (task.kind === 'sensitive') return <LuShieldAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
  if (task.kind === 'case_issue' || task.kind === 'branch_conflict') return <LuTriangleAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
  if (task.kind === 'worktree') return <LuLayers className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
  if (task.kind === 'secondary_worktree') return <LuFolderGit2 className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
  if (task.kind === 'mr') {
    const iconColor = task.severity === 'fail' ? 'text-fail' : 'text-accent'
    return <LuGitPullRequest className={cn('size-3.5 shrink-0', iconColor)} aria-hidden="true" />
  }
  if (task.kind === 'branch_agent_ready') return <LuBot className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
  if (task.kind === 'remote_update') return <LuCloudDownload className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
  return <LuGitBranch className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
}

function resolveTaskRightTag(task: RepoInboxTask, t: ReturnType<typeof useT>): string {
  if (task.kind === 'worktree') {
    return (t('gitAgent.branchInboxWorktreeTag' as MessageKey) || '{count} files').replace('{count}', task.countLabel || '0')
  }
  if (task.kind === 'secondary_worktree') {
    return t('gitAgent.branchInboxWorktreeDirtyTag' as MessageKey) || 'Dirty'
  }
  if (task.kind === 'sensitive' || task.kind === 'case_issue') {
    return task.countLabel || '1'
  }
  if (task.kind === 'mr') {
    if (task.mr?.mergeableStatus === 'conflicting') return t('gitAgent.branchInboxMrConflictTag' as MessageKey) || 'Conflict'
    if (task.mr?.pipelineStatus === 'failed') return t('gitAgent.branchInboxMrCiFailTag' as MessageKey) || 'CI failed'
    return t('gitAgent.branchInboxMrOpenTag' as MessageKey) || 'MR'
  }
  if (task.kind === 'branch_conflict') return t('gitAgent.branchInboxConflictTag' as MessageKey) || 'Collision'
  if (task.kind === 'branch_agent_ready') return t('gitAgent.branchInboxAgentReadyTag' as MessageKey) || 'Agent'
  if (task.kind === 'remote_update') return t('gitAgent.branchInboxRemoteSyncTag' as MessageKey) || 'Pull'
  return task.countLabel || t('gitAgent.branchInboxReviewTag' as MessageKey) || 'Review'
}

function resolveTaskLabel(task: RepoInboxTask, t: ReturnType<typeof useT>): string {
  if (task.kind === 'worktree') {
    const base = t('gitAgent.branchInboxWorktreeLabel' as MessageKey) || 'Uncommitted changes'
    return task.branchName ? `${base} · ${task.branchName}` : base
  }
  if (task.kind === 'sensitive') {
    return `${t('gitAgent.branchInboxSensitiveLabel' as MessageKey) || 'Sensitive alert'} · ${task.title}`
  }
  if (task.kind === 'case_issue') {
    return `${t('gitAgent.branchInboxCaseLabel' as MessageKey) || 'Case collision'} · ${task.title}`
  }
  return task.title
}

/**
 * Single-line sidebar Inbox aggregating all actionable tasks in the current repository:
 * hygiene alerts, dirty worktrees, teammate collisions, open/conflicting MRs,
 * Agent-ready branches, remote pulls, and unmerged ahead branches.
 */
export function BranchInboxCollapsibleSection({ view, remoteUpdates = [], onViewBranchChanges, onSelect, onSelectMr, onSwitchWorktree, onSelectWorktreeChanges }: Props) {
  const t = useT()
  const { mode } = useGitDriver()
  const { status: teamStatus } = useTeamClientBinding()
  const { connected: teamConnected, directory: teamDirectory } = useTeamDirectory()
  const [expanded, setExpanded] = useGitUiPref(repoPrefKey(view.repo, 'inboxOpen'), false, isBoolean)
  const distinctPlatformRemotes = useMemo(
    () => resolveDistinctPlatformRemotes({ remoteUrl: view.remoteUrl, remoteSources: view.remoteSources }),
    [view.remoteSources, view.remoteUrl]
  )
  const { ciByBranch } = useMultiRemoteBranchCiStatuses({ repo: view.repo, sources: distinctPlatformRemotes })
  const { warningsByBranch } = useTeamConflictRadar({ repo: view.repo, remoteUrl: view.remoteUrl, currentBranch: view.head || view.branch })

  const cachedOpenMrs = useMemo(() => {
    const results: PlatformMergeRequestSummary[] = []
    const scopes = ['open', 'mine', 'current'] as const
    const targets = distinctPlatformRemotes.length > 0 ? distinctPlatformRemotes.map((s) => s.remoteUrl) : [view.remoteUrl || '']
    for (const rUrl of targets) {
      for (const scope of scopes) {
        const entry = readCachedMrList(buildMrListCacheKey({ mode, repo: view.repo, scope, branch: view.branch, remoteUrl: rUrl }))
        if (!entry?.items?.length) continue
        for (const item of entry.items) {
          if (item.state === 'open') results.push(item)
        }
      }
    }
    return results
  }, [distinctPlatformRemotes, mode, view.branch, view.remoteUrl, view.repo])

  const tasks = useMemo(
    () =>
      buildRepoInboxTasks({
        branches: view.branches,
        primaryBranch: view.primaryBranch,
        currentBranch: view.head || view.branch,
        commits: view.commits,
        remoteNames: view.remotes.map((r) => r.remote),
        worktree: view.worktree,
        worktrees: view.worktrees,
        sensitiveFindings: view.sensitiveFindings,
        caseIssues: view.caseIssues,
        remoteUpdates,
        openMrs: cachedOpenMrs,
        radarByBranch: warningsByBranch,
        ciByBranch,
        teamDirectory,
        currentTeamUsername: teamStatus.user?.username,
      }),
    [
      cachedOpenMrs,
      ciByBranch,
      remoteUpdates,
      teamDirectory,
      teamStatus.user?.username,
      view.branch,
      view.branches,
      view.caseIssues,
      view.commits,
      view.head,
      view.primaryBranch,
      view.remotes,
      view.sensitiveFindings,
      view.worktree,
      view.worktrees,
      warningsByBranch,
    ]
  )

  const handleTaskClick = (task: RepoInboxTask) => {
    if (task.kind === 'mr' && task.mr) {
      onSelectMr?.(task.mr)
      return
    }
    if (task.kind === 'secondary_worktree' && task.worktreePath) {
      onSwitchWorktree?.(task.worktreePath)
      return
    }
    if (task.kind === 'worktree' || task.kind === 'case_issue' || (task.kind === 'sensitive' && !task.branchName)) {
      if (onSelectWorktreeChanges) onSelectWorktreeChanges()
      else onSelect?.({ kind: 'all' })
      return
    }
    if (task.kind === 'remote_update' && task.remoteBranchName) {
      onSelect?.({ kind: 'remote', name: task.remoteBranchName })
      return
    }
    if (task.branchName) {
      onViewBranchChanges?.(task.branchName, false)
    }
  }

  return (
    <section data-testid="branch-inbox-section" className={cn('group/sec flex flex-col', expanded ? 'min-h-8 flex-1 border-b border-transparent hover:border-line' : 'shrink-0')}>
      <div className="flex h-8 w-full shrink-0 items-center">
        <Button
          variant="plain"
          data-testid="branch-inbox-toggle"
          className="h-8 min-w-0 flex-1 justify-start whitespace-nowrap border-0 px-3 font-normal text-ink-soft hover:enabled:bg-transparent"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <LuChevronDown className="size-3.5 shrink-0" aria-hidden /> : <LuChevronRight className="size-3.5 shrink-0" aria-hidden />}
          <LuInbox className="size-3.5 shrink-0" aria-hidden />
          <span data-git-sidebar-label className="shrink-0 whitespace-nowrap">
            {t('gitAgent.branchInboxTitle' as MessageKey) || 'Inbox'}
          </span>
          <Badge tone="neutral" size="mini" dot={false} className="shrink-0">
            <AnimatedCounter value={tasks.length} max={99} />
          </Badge>
        </Button>
      </div>

      {expanded ? (
        tasks.length === 0 ? (
          <EmptyState density="panel" className="min-h-24 px-3 py-4" title={t('gitAgent.branchInboxEmpty' as MessageKey) || 'No pending tasks'} />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pl-3 pr-2 pb-2">
            {tasks.slice(0, 20).map((task) => {
              const rowLabel = resolveTaskLabel(task, t)
              const rightTag = resolveTaskRightTag(task, t)
              const badgeTone = task.severity === 'fail' ? 'fail' : task.severity === 'warn' ? 'warn' : task.severity === 'accent' ? 'accent' : 'neutral'
              const ownerHandle = task.meta?.ownerUsername ? `@${task.meta.ownerUsername}` : teamConnected && task.meta?.ownerLabel ? task.meta.ownerLabel : ''
              return (
                <Tooltip key={task.id} content={<InboxTaskTooltipContent task={task} />} placement="right" triggerClassName="block w-full">
                  <button
                    type="button"
                    data-testid={task.branchName && task.kind.startsWith('branch_') ? `branch-inbox-row-${task.branchName}` : task.id}
                    onClick={() => handleTaskClick(task)}
                    className="group flex h-8 w-full cursor-pointer items-center justify-between gap-1.5 rounded px-2 text-left text-xs transition-colors hover:bg-[var(--overlay-08)]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="inline-flex size-3 shrink-0 items-center justify-center">
                        <span className={cn('size-1.5 shrink-0 rounded-full', severityDotClass(task.severity))} />
                      </span>
                      <TaskIcon task={task} />
                      <span className="truncate text-ink">{rowLabel}</span>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-1.5">
                      {ownerHandle ? <span className="max-w-[76px] truncate text-[11px] text-ink-soft">{ownerHandle}</span> : null}
                      <Badge tone={badgeTone} size="mini" dot={false} className="shrink-0 whitespace-nowrap">
                        {rightTag}
                      </Badge>
                    </div>
                  </button>
                </Tooltip>
              )
            })}
          </div>
        )
      ) : null}
    </section>
  )
}
