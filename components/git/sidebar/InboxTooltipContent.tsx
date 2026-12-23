'use client'

import React from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import type { RepoInboxTask } from '@/lib/git/branch-inbox'
import type { MessageKey } from '@/lib/i18n'

function fmt(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''))
}

/**
 * Structured multi-line hover tooltip explaining why a task sits in the Inbox,
 * concrete affected paths/peers/commits, and what clicking the row will do.
 */
export function InboxTaskTooltipContent({ task }: { task: RepoInboxTask }) {
  const t = useT()
  const m = task.meta

  let categoryTitle = ''
  let summaryLine = task.detail
  let clickHint = ''

  if (task.kind === 'sensitive') {
    categoryTitle = t('gitAgent.branchInboxTipSensitiveTitle' as MessageKey) || 'Sensitive Secret / Credential Alert'
    summaryLine = [m?.lastCommitSubject, m?.issuePaths?.join(', ')].filter(Boolean).join(' · ')
    clickHint = t('gitAgent.branchInboxTipSensitiveHint' as MessageKey) || ''
  } else if (task.kind === 'case_issue') {
    categoryTitle = t('gitAgent.branchInboxTipCaseTitle' as MessageKey) || 'Filename Case Collision'
    summaryLine = m?.issuePaths?.join(' ↔ ') || task.detail
    clickHint = t('gitAgent.branchInboxTipCaseHint' as MessageKey) || ''
  } else if (task.kind === 'worktree') {
    categoryTitle = t('gitAgent.branchInboxTipWorktreeTitle' as MessageKey) || 'Uncommitted Workspace Changes'
    summaryLine = fmt(t('gitAgent.branchInboxTipWorktreeMeta' as MessageKey) || '{files} files · +{ins} / -{del} lines', {
      files: m?.fileCount ?? 0,
      ins: m?.insertions ?? 0,
      del: m?.deletions ?? 0,
    })
    clickHint = t('gitAgent.branchInboxTipWorktreeHint' as MessageKey) || ''
  } else if (task.kind === 'secondary_worktree') {
    categoryTitle = t('gitAgent.branchInboxTipSecondaryWtTitle' as MessageKey) || 'Dirty Secondary Worktree'
    summaryLine = task.detail
    clickHint = t('gitAgent.branchInboxTipSecondaryWtHint' as MessageKey) || ''
  } else if (task.kind === 'mr') {
    categoryTitle = t('gitAgent.branchInboxTipMrTitle' as MessageKey) || 'Blocked / Failing Merge Request'
    summaryLine = [
      m?.sourceBranch && m?.targetBranch ? `${m.sourceBranch} -> ${m.targetBranch}` : task.detail,
      m?.authorUsername ? `@${m.authorUsername}` : '',
      m?.mergeableStatus === 'conflicting' ? t('gitAgent.branchInboxMrConflictTag' as MessageKey) : '',
      m?.pipelineStatus === 'failed' ? t('gitAgent.branchInboxMrCiFailTag' as MessageKey) : '',
    ]
      .filter(Boolean)
      .join(' · ')
    clickHint = t('gitAgent.branchInboxTipMrHint' as MessageKey) || ''
  } else if (task.kind === 'branch_conflict') {
    categoryTitle = t('gitAgent.branchInboxTipConflictTitle' as MessageKey) || 'Team Collision / Merge Conflict'
    const parts: string[] = []
    if (m?.radarPeers?.length) {
      parts.push(
        fmt(t('gitAgent.branchInboxTipConflictRadar' as MessageKey) || 'Overlaps with @{peers}', {
          peers: m.radarPeers.map((u) => `@${u}`).join(', '),
        })
      )
    }
    if (m?.mergeConflicts && m.mergeConflicts > 0) {
      parts.push(fmt(t('gitAgent.branchInboxTipConflictLocal' as MessageKey) || '{count} conflict file(s)', { count: m.mergeConflicts }))
    }
    const files = [...(m?.conflictFiles || []), ...(m?.overlappingFiles || [])].slice(0, 3)
    if (files.length > 0) parts.push(files.join(', '))
    if (m?.lastCommitSubject) parts.push(m.lastCommitSubject)
    summaryLine = parts.join(' · ') || task.detail
    clickHint = t('gitAgent.branchInboxTipConflictHint' as MessageKey) || ''
  } else if (task.kind === 'branch_agent_ready') {
    categoryTitle = t('gitAgent.branchInboxTipAgentTitle' as MessageKey) || 'AI Agent Branch Awaiting Review'
    const metaLine = fmt(t('gitAgent.branchInboxTipAgentMeta' as MessageKey) || '{agent} · +{ahead} ahead', {
      agent: m?.agentNames?.join(', ') || 'Agent',
      agentCount: m?.agentCommitCount ?? 1,
      humanCount: m?.humanCommitCount ?? 0,
      ahead: m?.aheadCount ?? 0,
    })
    summaryLine = [metaLine, m?.lastCommitSubject].filter(Boolean).join('\n')
    clickHint = t('gitAgent.branchInboxTipAgentHint' as MessageKey) || ''
  } else if (task.kind === 'remote_update') {
    categoryTitle = t('gitAgent.branchInboxTipRemoteTitle' as MessageKey) || 'Upstream Commits Available'
    summaryLine = fmt(t('gitAgent.branchInboxTipRemoteMeta' as MessageKey) || 'Remote tracking ref {remote} has new commits', {
      remote: task.title,
    })
    clickHint = t('gitAgent.branchInboxTipRemoteHint' as MessageKey) || ''
  } else if (task.kind === 'workdesk_rule') {
    categoryTitle = t('gitAgent.branchInboxTipWorkdeskRuleTitle' as MessageKey) || 'Workdesk Task'
    summaryLine = [m?.matchSummary || task.detail, m?.issuePaths?.join(', ')].filter(Boolean).join('\n')
    clickHint = t('gitAgent.branchInboxTipWorkdeskRuleHint' as MessageKey) || ''
  } else if (task.kind === 'workdesk_agent') {
    categoryTitle = t('gitAgent.branchInboxTipWorkdeskAgentTitle' as MessageKey) || 'Workdesk Agent Watch'
    summaryLine = [m?.matchSummary || task.detail, m?.issuePaths?.join(', ')].filter(Boolean).join('\n')
    clickHint = t('gitAgent.branchInboxTipWorkdeskAgentHint' as MessageKey) || ''
  } else {
    categoryTitle = t('gitAgent.branchInboxTipAheadTitle' as MessageKey) || 'Unmerged Branch Pending MR'
    const aheadLine = fmt(t('gitAgent.branchInboxTipAheadMeta' as MessageKey) || '+{ahead} commit(s) ahead of trunk', {
      ahead: m?.aheadCount ?? 0,
    })
    summaryLine = [aheadLine, m?.lastCommitSubject].filter(Boolean).join('\n')
    clickHint = t('gitAgent.branchInboxTipAheadHint' as MessageKey) || ''
  }

  const ownerText = m?.ownerLabel ? (m.ownerGroupNames?.length ? `${m.ownerLabel} · ${m.ownerGroupNames.join(', ')}` : m.ownerLabel) : ''

  return (
    <div data-testid="inbox-tooltip-content" className="flex max-w-[290px] flex-col gap-1 text-left">
      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-ink">
        <span>{categoryTitle}</span>
      </div>
      <div className="break-words font-mono text-[11px] font-medium text-accent">{task.title}</div>
      {ownerText ? (
        <div className="text-[11px] text-ink">
          <span className="text-ink-soft">{t('gitAgent.branchInboxTipOwnerLabel' as MessageKey) || 'Owner'}: </span>
          <span className="font-medium">{ownerText}</span>
        </div>
      ) : null}
      {summaryLine ? <div className="whitespace-pre-line break-words text-[11px] leading-snug text-ink-soft">{summaryLine}</div> : null}
      {clickHint ? <div className="mt-0.5 border-t border-line/60 pt-1 text-[10px] text-ink-soft/85">{clickHint}</div> : null}
    </div>
  )
}
