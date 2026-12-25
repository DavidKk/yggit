'use client'

import Link from 'next/link'
import React, { useMemo, useRef, useState } from 'react'
import {
  LuBot,
  LuChevronDown,
  LuChevronRight,
  LuClipboardList,
  LuCloudDownload,
  LuFolderGit2,
  LuGitBranch,
  LuGitPullRequest,
  LuInbox,
  LuLayers,
  LuLayoutDashboard,
  LuListFilter,
  LuShieldAlert,
  LuSparkles,
  LuTriangleAlert,
} from 'react-icons/lu'

import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { type FloatingAnchor, FloatingMenu, type FloatingMenuItem } from '@/components/git/FloatingMenu'
import { useMultiRemoteBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import { useRepoWorkdeskInbox } from '@/components/git/hooks/useRepoWorkdeskInbox'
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
import { withDriverModePath } from '@/lib/git/route-mode'
import type { GitLogView, GitRemoteProbe, GitSelection } from '@/lib/git/types'
import { isBoolean, repoPrefKey, useGitUiPref } from '@/lib/git/ui-prefs'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { buildSelfIdentitySet, computeRepoHasMyActivity, parseIdentityAliasEntries } from '@/lib/workdesk/author-identity'
import { mergeWorkdeskIntoRepoInbox } from '@/lib/workdesk/repo-inbox'

import { InboxTaskTooltipContent } from './InboxTooltipContent'

type InboxTypeFilter = 'all' | 'alerts' | 'mr' | 'worktree' | 'branch' | 'workdesk'

const INBOX_FILTER_KEYS: readonly InboxTypeFilter[] = ['all', 'alerts', 'mr', 'worktree', 'branch', 'workdesk']

function isInboxTypeFilter(value: unknown): value is InboxTypeFilter {
  return typeof value === 'string' && (INBOX_FILTER_KEYS as readonly string[]).includes(value)
}

function matchesInboxTypeFilter(task: RepoInboxTask, filter: InboxTypeFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'alerts') return task.kind === 'sensitive' || task.kind === 'case_issue' || task.kind === 'branch_conflict'
  if (filter === 'mr') return task.kind === 'mr'
  if (filter === 'worktree') return task.kind === 'worktree' || task.kind === 'secondary_worktree'
  if (filter === 'branch') return task.kind === 'branch_agent_ready' || task.kind === 'branch_ahead' || task.kind === 'remote_update'
  return task.kind === 'workdesk_rule' || task.kind === 'workdesk_agent'
}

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
  if (task.kind === 'workdesk_agent')
    return <LuSparkles className={cn('size-3.5 shrink-0', task.severity === 'fail' ? 'text-fail' : task.severity === 'warn' ? 'text-warn' : 'text-accent')} aria-hidden="true" />
  if (task.kind === 'workdesk_rule')
    return (
      <LuClipboardList className={cn('size-3.5 shrink-0', task.severity === 'fail' ? 'text-fail' : task.severity === 'warn' ? 'text-warn' : 'text-ink-soft')} aria-hidden="true" />
    )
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
  if (task.kind === 'workdesk_agent') return task.countLabel || t('gitAgent.branchInboxWorkdeskAgentTag' as MessageKey) || 'Agent'
  if (task.kind === 'workdesk_rule') return task.countLabel || t('gitAgent.branchInboxWorkdeskTag' as MessageKey) || 'Workdesk'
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
  const [typeFilter, setTypeFilter] = useGitUiPref<InboxTypeFilter>(repoPrefKey(view.repo, 'inboxTypeFilter'), 'all', isInboxTypeFilter)
  const [filterMenuAnchor, setFilterMenuAnchor] = useState<FloatingAnchor | null>(null)
  const filterBtnRef = useRef<HTMLButtonElement>(null)
  const distinctPlatformRemotes = useMemo(
    () => resolveDistinctPlatformRemotes({ remoteUrl: view.remoteUrl, remoteSources: view.remoteSources }),
    [view.remoteSources, view.remoteUrl]
  )
  const { ciByBranch } = useMultiRemoteBranchCiStatuses({ repo: view.repo, sources: distinctPlatformRemotes })
  const { warningsByBranch } = useTeamConflictRadar({ repo: view.repo, remoteUrl: view.remoteUrl, currentBranch: view.head || view.branch })
  const workdeskInbox = useRepoWorkdeskInbox(view.repo)
  const workdeskHref = withDriverModePath('/workdesk', mode)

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

  const tasks = useMemo(() => {
    const realtimeTasks = buildRepoInboxTasks({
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
    })
    const selfId = buildSelfIdentitySet([
      { name: view.gitUser?.name, email: view.gitUser?.email, username: teamStatus.user?.username },
      ...parseIdentityAliasEntries(workdeskInbox.taskFilter?.selfAliases),
    ])
    const repoHasMyActivity = computeRepoHasMyActivity(view, selfId)
    return mergeWorkdeskIntoRepoInbox({
      realtimeTasks,
      store: workdeskInbox.store,
      agentTasks: workdeskInbox.agentTasks,
      ignoredTargets: workdeskInbox.ignoredTargets,
      repo: view.repo,
      displayPath: view.displayPath,
      taskFilter: workdeskInbox.taskFilter,
      projectGroup: workdeskInbox.projectGroup,
      branches: view.branches,
      gitUser: view.gitUser,
      currentTeamUsername: teamStatus.user?.username,
      repoHasMyActivity,
    })
  }, [
    cachedOpenMrs,
    ciByBranch,
    remoteUpdates,
    teamDirectory,
    teamStatus.user?.username,
    view,
    warningsByBranch,
    workdeskInbox.agentTasks,
    workdeskInbox.ignoredTargets,
    workdeskInbox.projectGroup,
    workdeskInbox.store,
    workdeskInbox.taskFilter,
  ])

  const filterCounts = useMemo(() => {
    const counts: Record<InboxTypeFilter, number> = { all: tasks.length, alerts: 0, mr: 0, worktree: 0, branch: 0, workdesk: 0 }
    for (const task of tasks) {
      if (matchesInboxTypeFilter(task, 'alerts')) counts.alerts += 1
      else if (matchesInboxTypeFilter(task, 'mr')) counts.mr += 1
      else if (matchesInboxTypeFilter(task, 'worktree')) counts.worktree += 1
      else if (matchesInboxTypeFilter(task, 'branch')) counts.branch += 1
      else if (matchesInboxTypeFilter(task, 'workdesk')) counts.workdesk += 1
    }
    return counts
  }, [tasks])

  const filteredTasks = useMemo(() => tasks.filter((task) => matchesInboxTypeFilter(task, typeFilter)), [tasks, typeFilter])

  const filterLabels: Record<InboxTypeFilter, string> = {
    all: t('gitAgent.branchInboxFilterAll' as MessageKey) || 'All',
    alerts: t('gitAgent.branchInboxFilterAlerts' as MessageKey) || 'Alerts',
    mr: t('gitAgent.branchInboxFilterMr' as MessageKey) || 'MR',
    worktree: t('gitAgent.branchInboxFilterWorktree' as MessageKey) || 'Workspace',
    branch: t('gitAgent.branchInboxFilterBranch' as MessageKey) || 'Branches',
    workdesk: t('gitAgent.branchInboxFilterWorkdesk' as MessageKey) || 'Workdesk',
  }

  const filterMenuItems: FloatingMenuItem[] = INBOX_FILTER_KEYS.map((key) => ({
    key: `inbox-filter:${key}`,
    label: `${filterLabels[key]} (${filterCounts[key]})`,
    checked: typeFilter === key,
    onSelect: () => {
      setTypeFilter(key)
      if (!expanded) setExpanded(true)
    },
  }))

  const toolsPinned = Boolean(filterMenuAnchor) || typeFilter !== 'all'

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
            <AnimatedCounter value={filteredTasks.length} max={99} />
          </Badge>
        </Button>
        <div
          data-git-section-tools="inbox"
          className={cn(
            'mr-1 flex shrink-0 items-center transition-opacity',
            toolsPinned
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover/sec:pointer-events-auto group-hover/sec:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
          )}
        >
          <Button
            ref={filterBtnRef}
            variant="plain"
            size="icon"
            data-testid="branch-inbox-filter-btn"
            className={cn('size-6 shrink-0 hover:enabled:bg-[var(--overlay-08)]', typeFilter !== 'all' || Boolean(filterMenuAnchor) ? 'text-accent' : 'text-ink-soft')}
            aria-label={t('gitAgent.branchInboxFilterLabel' as MessageKey) || 'Filter by type'}
            aria-expanded={Boolean(filterMenuAnchor)}
            aria-haspopup="menu"
            tooltip={`${t('gitAgent.branchInboxFilterLabel' as MessageKey) || 'Filter by type'}: ${filterLabels[typeFilter]}`}
            onClick={(e) => {
              e.stopPropagation()
              if (filterMenuAnchor) {
                setFilterMenuAnchor(null)
                return
              }
              const rect = e.currentTarget.getBoundingClientRect()
              setFilterMenuAnchor({ x: rect.left, y: rect.bottom + 4, width: rect.width })
            }}
          >
            <LuListFilter className="size-3.5 shrink-0" aria-hidden="true" />
          </Button>
          <Tooltip content={t('gitAgent.branchInboxOpenWorkdeskTooltip' as MessageKey) || 'Open Workdesk'} placement="right">
            <Link
              href={workdeskHref}
              data-testid="branch-inbox-open-workdesk"
              aria-label={t('gitAgent.branchInboxOpenWorkdeskTooltip' as MessageKey) || 'Open Workdesk'}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-ink-soft transition-colors hover:bg-[var(--overlay-08)] hover:text-ink"
            >
              <LuLayoutDashboard className="size-3.5 shrink-0" aria-hidden="true" />
            </Link>
          </Tooltip>
        </div>
      </div>

      {filterMenuAnchor ? (
        <FloatingMenu
          anchor={filterMenuAnchor}
          ariaLabel={t('gitAgent.branchInboxFilterLabel' as MessageKey) || 'Filter by type'}
          color="var(--accent)"
          ignoreRef={filterBtnRef}
          onClose={() => setFilterMenuAnchor(null)}
          items={filterMenuItems}
        />
      ) : null}

      {expanded ? (
        filteredTasks.length === 0 ? (
          <EmptyState
            density="panel"
            className="min-h-24 px-3 py-4"
            title={
              typeFilter !== 'all' && tasks.length > 0
                ? t('gitAgent.branchInboxFilterEmpty' as MessageKey) || 'No matching tasks'
                : t('gitAgent.branchInboxEmpty' as MessageKey) || 'No pending tasks'
            }
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pl-3 pr-2 pb-2">
            {filteredTasks.slice(0, 20).map((task) => {
              const rowLabel = resolveTaskLabel(task, t)
              const rightTag = resolveTaskRightTag(task, t)
              const badgeTone = task.severity === 'fail' ? 'fail' : task.severity === 'warn' ? 'warn' : task.severity === 'accent' ? 'accent' : 'neutral'
              const ownerHandle = task.meta?.ownerUsername ? `@${task.meta.ownerUsername}` : teamConnected && task.meta?.ownerLabel ? task.meta.ownerLabel : ''
              const isWorkdeskLink = (task.kind === 'workdesk_rule' || task.kind === 'workdesk_agent') && Boolean(task.workdeskTaskId)
              const rowContent = (
                <>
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
                </>
              )
              const rowTestId = task.branchName && task.kind.startsWith('branch_') ? `branch-inbox-row-${task.branchName}` : task.id
              const rowClassName =
                'group flex h-8 w-full cursor-pointer items-center justify-between gap-1.5 rounded px-2 text-left text-xs transition-colors hover:bg-[var(--overlay-08)]'
              return (
                <Tooltip key={task.id} content={<InboxTaskTooltipContent task={task} />} placement="right" triggerClassName="block w-full">
                  {isWorkdeskLink ? (
                    <Link
                      href={withDriverModePath(`/workdesk/tasks/${encodeURIComponent(task.workdeskTaskId!)}`, mode)}
                      data-testid={rowTestId}
                      className={cn(rowClassName, 'no-underline')}
                    >
                      {rowContent}
                    </Link>
                  ) : (
                    <button type="button" data-testid={rowTestId} onClick={() => handleTaskClick(task)} className={rowClassName}>
                      {rowContent}
                    </button>
                  )}
                </Tooltip>
              )
            })}
          </div>
        )
      ) : null}
    </section>
  )
}
