'use client'

import React from 'react'
import { LuArchive, LuShieldCheck, LuStar, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { resolveRemoteBranchGovernance } from '@/lib/git/branch-governance'
import type { PlatformBranchGovernance } from '@/lib/git/platform-mr-types'
import { cn } from '@/lib/utils'

/**
 * Compact default-branch and protected-branch status icons rendered right after a branch name
 * (for remote branches and upstream-tracked local branches).
 */
export function RemoteBranchGovernanceBadges({
  branchPath,
  branchName,
  remoteSource,
  upstream,
  governance,
  active = false,
}: {
  branchPath?: string
  branchName: string
  remoteSource?: string
  upstream?: string
  governance?: PlatformBranchGovernance
  active?: boolean
}) {
  const t = useT()
  if (!governance) return null

  const { isDefault, isProtected, matchedRule } = resolveRemoteBranchGovernance({
    branchPath,
    branchName,
    remoteSource,
    governance,
  })

  if (!isDefault && !isProtected) return null

  const provider = governance.provider === 'github' ? 'GitHub' : 'GitLab'
  const upstreamNote = upstream ? t('git.mr.upstreamGovernanceNote', { upstream }) : undefined
  const defaultTooltip = [t('git.mr.defaultBranchTooltip', { provider }), upstreamNote].filter(Boolean).join(' · ')

  const protectedParts: string[] = [t('git.mr.protectedBranchTooltip', { provider })]
  if (matchedRule?.pattern) {
    const cleanBranch = (branchPath || '').trim() || branchName
    if (matchedRule.pattern.includes('*') || matchedRule.pattern !== cleanBranch) {
      protectedParts.push(t('git.mr.protectedBranchRuleNote', { pattern: matchedRule.pattern }))
    }
  }
  if (matchedRule?.pushAccessSummary) {
    protectedParts.push(t('git.mr.protectedBranchPushNote', { access: matchedRule.pushAccessSummary }))
  }
  if (matchedRule?.mergeAccessSummary) {
    protectedParts.push(t('git.mr.protectedBranchMergeNote', { access: matchedRule.mergeAccessSummary }))
  }
  if (matchedRule?.allowForcePush !== undefined) {
    protectedParts.push(matchedRule.allowForcePush ? t('git.mr.protectedBranchForcePushAllowed') : t('git.mr.protectedBranchForcePushBlocked'))
  }
  if (upstreamNote) {
    protectedParts.push(upstreamNote)
  }
  const protectedTooltip = protectedParts.join(' · ')

  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {isDefault ? (
        <Tooltip content={defaultTooltip} placement="top">
          <span
            data-remote-branch-default="true"
            aria-label={defaultTooltip}
            className={cn('inline-flex shrink-0 items-center justify-center select-none', active ? 'text-current' : 'text-accent')}
          >
            <LuStar className="size-3 shrink-0 fill-current/20" aria-hidden="true" />
          </span>
        </Tooltip>
      ) : null}
      {isProtected ? (
        <Tooltip content={protectedTooltip} placement="top">
          <span
            data-remote-branch-protected="true"
            aria-label={protectedTooltip}
            className={cn('inline-flex shrink-0 items-center justify-center select-none', active ? 'text-current' : 'text-warn')}
          >
            <LuShieldCheck className="size-3 shrink-0" aria-hidden="true" />
          </span>
        </Tooltip>
      ) : null}
    </span>
  )
}

/**
 * Compact archived/missing status icon rendered right after the Remote section title/count.
 */
export function RemoteArchivedBadge({ governance, remoteNames }: { governance?: PlatformBranchGovernance; remoteNames?: string[] }) {
  const t = useT()
  if (!governance || (!governance.archived && !governance.remoteMissing && !governance.repositoryDisabled)) return null

  const provider = governance.provider === 'github' ? 'GitHub' : 'GitLab'
  const baseTooltip = governance.remoteMissing ? t('git.mr.remoteMissingTooltip', { provider }) : t('git.mr.remoteArchivedTooltip', { provider })
  const cleanNames = remoteNames?.map((name) => name.trim()).filter(Boolean) || []
  const tooltip = cleanNames.length > 0 ? `${baseTooltip} (${cleanNames.join(', ')})` : baseTooltip
  const Icon = governance.remoteMissing ? LuTriangleAlert : LuArchive

  return (
    <Tooltip content={tooltip} placement="top">
      <span
        data-remote-archived={governance.remoteMissing ? 'missing' : 'true'}
        aria-label={tooltip}
        className="inline-flex shrink-0 items-center justify-center text-warn select-none"
      >
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      </span>
    </Tooltip>
  )
}
