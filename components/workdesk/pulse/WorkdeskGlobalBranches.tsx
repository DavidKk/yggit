'use client'

import React, { useMemo, useState } from 'react'
import { LuArrowRight, LuChevronRight, LuCircleCheck, LuClock, LuGitBranch, LuGitMerge, LuTag } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { formatMobileRelativeTime } from '@/components/mobile-app/home/useMobileRemoteCatalog'
import { Badge, ScrollArea, SegmentedNav, Tooltip } from '@/components/sk'
import type { MobileBranchHealthState } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'
import {
  aggregateGlobalBranches,
  formatRepoSourceTooltip,
  formatSnapshotAge,
  type GlobalPulseBranchItem,
  type GlobalPulseMergeItem,
  type RepoPulseSummarySnapshot,
} from '@/lib/workdesk/pulse-snapshots'

export interface WorkdeskGlobalBranchesProps {
  snapshots: RepoPulseSummarySnapshot[]
  onInspectBranch: (branch: GlobalPulseBranchItem) => void
  onInspectMerge: (merge: GlobalPulseMergeItem) => void
}

type GlobalBranchesViewMode = 'abnormal' | 'tickets' | 'timeline'

function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

function branchHealthStyle(health: MobileBranchHealthState): string {
  if (health === 'polluted') return 'border-fail/30 bg-fail/10 text-fail'
  if (health === 'collision') return 'border-warn/35 bg-warn/10 text-warn'
  if (health === 'diverged') return 'border-line bg-panel-2 text-ink-muted'
  return 'border-ok/30 bg-ok/10 text-ok'
}

/**
 * Cross-repository branch sanity, ticket-grouped tracking, and milestone timeline overview (`/workdesk/branches`).
 * Reuses the passive TTL-cached `RepoPulseSummarySnapshot` store so zero extra network fan-out is required.
 */
export function WorkdeskGlobalBranches({ snapshots, onInspectBranch, onInspectMerge }: WorkdeskGlobalBranchesProps) {
  const t = useT()
  const [viewMode, setViewMode] = useState<GlobalBranchesViewMode>('tickets')

  const aggregate = useMemo(() => aggregateGlobalBranches(snapshots), [snapshots])
  const snapshotAge = formatSnapshotAge(aggregate.newestScannedAt)
  const statusText = snapshotAge
    ? formatTemplate(t('gitAgent.workdeskSnapshotUpdatedAgo') || 'Snapshot {age} ago', { age: snapshotAge })
    : t('gitAgent.workdeskSnapshotEmpty') || 'No snapshot yet'

  const healthLabel = (health: MobileBranchHealthState) => {
    if (health === 'polluted') return t('gitAgent.mobileBranchStatePolluted') || 'Polluted'
    if (health === 'collision') return t('gitAgent.mobileBranchStateCollision') || 'Overlap'
    if (health === 'diverged') return t('gitAgent.mobileBranchStateDiverged') || 'Far Behind'
    return t('gitAgent.mobileBranchStateHealthy') || 'Clean'
  }

  const healthTooltip = (health: MobileBranchHealthState) => {
    if (health === 'polluted') return t('gitAgent.workdeskTipHealthPolluted') || 'Polluted: mixed with commits from a test/staging environment branch'
    if (health === 'collision') return t('gitAgent.workdeskTipHealthCollision') || 'Overlap: modifies files concurrently touched by another active branch'
    if (health === 'diverged') return t('gitAgent.workdeskTipHealthDiverged') || 'Far Behind: significantly behind trunk or stagnant without syncing'
    return t('gitAgent.workdeskTipHealthClean') || 'Healthy: clean baseline with no detected overlap or pollution'
  }

  return (
    <ScrollArea className="min-h-0 min-w-0 flex-1" scrollClassName="min-w-0 px-3 pt-4 pb-28 sm:px-6 lg:px-7 lg:pt-5">
      <div className="mx-auto flex w-full max-w-[1160px] shrink-0 flex-col gap-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <LuGitBranch className="size-4.5 shrink-0 text-accent" aria-hidden="true" />
              <h1 className="m-0 text-lg font-bold tracking-tight text-ink">{t('gitAgent.workdeskGlobalBranchesLabel') || 'All Branches'}</h1>
              <Tooltip
                content={t('gitAgent.workdeskTooltipSnapshotPolicy') || 'Passively refreshed every 20 min; unchanged branch heads are skipped automatically.'}
                placement="bottom"
              >
                <span className="inline-flex h-6 cursor-default items-center gap-1 rounded-md border border-line bg-panel px-2 font-mono text-[11px] text-ink-soft tabular-nums">
                  <LuClock className="size-3 shrink-0" aria-hidden="true" />
                  <span>{statusText}</span>
                </span>
              </Tooltip>
            </div>
            <p className="m-0 mt-1 text-xs text-ink-soft">
              {t('gitAgent.workdeskGlobalBranchesSubtitle') || 'Cross-repository branch sanity, ticket aggregation, and milestone stream (TTL-cached).'}
            </p>
          </div>
        </div>

        {/* 4-KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tooltip content={t('gitAgent.workdeskTooltipKpiActiveBranches') || 'Total active branches counted across cached repository snapshots.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiActiveBranches') || 'Active Branches'}</div>
              <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">{aggregate.totalActiveBranches}</div>
            </div>
          </Tooltip>
          <Tooltip content={t('gitAgent.workdeskTooltipKpiAbnormalBranches') || 'Branches flagged with pollution, collision, or severe divergence.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiAbnormalBranches') || 'Abnormal'}</div>
              <div className={cn('mt-1 font-mono text-2xl font-bold tabular-nums', aggregate.abnormalBranchesCount > 0 ? 'text-fail' : 'text-ok')}>
                {aggregate.abnormalBranchesCount}
              </div>
            </div>
          </Tooltip>
          <Tooltip content={t('gitAgent.workdeskTooltipKpiDivergedBranches') || 'Branches lagging far behind trunk without syncing.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiDivergedBranches') || 'Diverged'}</div>
              <div className={cn('mt-1 font-mono text-2xl font-bold tabular-nums', aggregate.divergedBranchesCount > 0 ? 'text-warn' : 'text-ink')}>
                {aggregate.divergedBranchesCount}
              </div>
            </div>
          </Tooltip>
          <Tooltip content={t('gitAgent.workdeskTooltipKpiTicketGroups') || 'Unique ticket IDs extracted from active branch names across repositories.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiTicketGroups') || 'Tracked Tickets'}</div>
              <div className="mt-1 font-mono text-2xl font-bold text-accent tabular-nums">{aggregate.ticketGroupCount}</div>
            </div>
          </Tooltip>
        </div>

        {/* Main 3-Perspective Card */}
        <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 px-4 py-2.5">
            <h2 className="m-0 text-xs font-bold text-ink">
              {viewMode === 'abnormal'
                ? t('gitAgent.workdeskBranchesViewAbnormal') || 'Abnormal'
                : viewMode === 'tickets'
                  ? t('gitAgent.workdeskBranchesViewTickets') || 'By Ticket'
                  : t('gitAgent.workdeskBranchesViewTimeline') || 'Timeline'}
            </h2>
            <SegmentedNav<GlobalBranchesViewMode>
              size="mini"
              aria-label="Global branch view"
              value={viewMode}
              onChange={setViewMode}
              items={[
                {
                  id: 'tickets',
                  label: t('gitAgent.workdeskBranchesViewTickets') || 'By Ticket',
                  badge: aggregate.ticketGroupCount,
                  tooltip: t('gitAgent.workdeskTipBranchesTabTickets') || 'Group active branches across repositories by shared ticket / requirement ID',
                  testId: 'workdesk-branches-view-tickets',
                },
                {
                  id: 'abnormal',
                  label: t('gitAgent.workdeskBranchesViewAbnormal') || 'Abnormal',
                  badge: aggregate.abnormalBranchesCount,
                  tooltip: t('gitAgent.workdeskTipBranchesTabAbnormal') || 'List branches flagged with environment pollution, file overlap, or severe trunk divergence',
                  testId: 'workdesk-branches-view-abnormal',
                },
                {
                  id: 'timeline',
                  label: t('gitAgent.workdeskBranchesViewTimeline') || 'Timeline',
                  badge: aggregate.recentTimeline.length,
                  tooltip: t('gitAgent.workdeskTipBranchesTabTimeline') || 'Chronological stream of recent branch merges across cached repositories',
                  testId: 'workdesk-branches-view-timeline',
                },
              ]}
            />
          </div>

          {viewMode === 'abnormal' ? (
            aggregate.abnormalBranches.length === 0 ? (
              <div className="flex items-center gap-2 px-4 py-8 text-xs text-ink-soft">
                <LuCircleCheck className="size-4 shrink-0 text-ok" aria-hidden="true" />
                <span>{t('gitAgent.workdeskBranchesNoAbnormal') || 'No polluted, colliding, or diverged branches detected across cached snapshots.'}</span>
              </div>
            ) : (
              <div className="divide-y divide-line/60">
                {aggregate.abnormalBranches.map((br) => (
                  <div
                    key={`${br.repoKey}:${br.name}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onInspectBranch(br)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onInspectBranch(br)
                      }
                    }}
                    className="group flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-panel-2/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Tooltip content={formatRepoSourceTooltip(br.provider, br.remoteUrl || br.repoKey)} placement="top">
                          <span className="inline-flex shrink-0 items-center">
                            <Badge tone="neutral" size="mini" dot={false} className="font-mono">
                              {br.repoName}
                            </Badge>
                          </span>
                        </Tooltip>
                        <Tooltip content={healthTooltip(br.health)} placement="top" touchBehavior="passthrough">
                          <span className={cn('inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold', branchHealthStyle(br.health))}>
                            {healthLabel(br.health)}
                          </span>
                        </Tooltip>
                        {br.ticketId ? (
                          <Tooltip
                            content={formatTemplate(t('gitAgent.workdeskTipTicketBadge') || 'Linked ticket / requirement ID: {id}', { id: br.ticketId })}
                            placement="top"
                            touchBehavior="passthrough"
                          >
                            <span className="inline-flex shrink-0 items-center">
                              <Badge tone="accent" size="mini" dot={false} className="font-mono">
                                {br.ticketId}
                              </Badge>
                            </span>
                          </Tooltip>
                        ) : null}
                        <span className="min-w-0 truncate font-mono text-xs font-semibold text-ink">{br.name}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-soft tabular-nums">
                        <Tooltip
                          content={formatTemplate(t('gitAgent.workdeskTipBranchBaseTarget') || 'Base branch: {base} → Target branch: {target}', {
                            base: br.baseBranch,
                            target: br.targetBranch,
                          })}
                          placement="top"
                          touchBehavior="passthrough"
                        >
                          <span className="inline-flex items-center gap-1">
                            <span>{br.baseBranch}</span>
                            <LuArrowRight className="size-2.5 shrink-0" aria-hidden="true" />
                            <span>{br.targetBranch}</span>
                          </span>
                        </Tooltip>
                        {br.behindEstimate > 0 ? (
                          <Tooltip
                            content={formatTemplate(t('gitAgent.workdeskTipBranchBehind') || 'Approximately {count}+ commits behind trunk', { count: br.behindEstimate })}
                            placement="top"
                            touchBehavior="passthrough"
                          >
                            <span>-{br.behindEstimate}+</span>
                          </Tooltip>
                        ) : null}
                        {br.ageDays > 0 ? (
                          <Tooltip
                            content={formatTemplate(t('gitAgent.workdeskTipBranchStaleDays') || 'Inactive for {days} days', { days: br.ageDays })}
                            placement="top"
                            touchBehavior="passthrough"
                          >
                            <span>{br.ageDays}d</span>
                          </Tooltip>
                        ) : null}
                        {br.lastAuthor ? (
                          <Tooltip
                            content={formatTemplate(t('gitAgent.workdeskTipBranchLastAuthor') || 'Last commit author: {author}', { author: br.lastAuthor })}
                            placement="top"
                            touchBehavior="passthrough"
                          >
                            <span className="font-sans">{br.lastAuthor}</span>
                          </Tooltip>
                        ) : null}
                      </div>
                    </div>
                    <LuChevronRight className="size-3.5 shrink-0 text-ink-soft transition-transform group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden="true" />
                  </div>
                ))}
              </div>
            )
          ) : viewMode === 'tickets' ? (
            aggregate.ticketGroups.length === 0 ? (
              <div className="flex items-center gap-2 px-4 py-8 text-xs text-ink-soft">
                <LuTag className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
                <span>{t('gitAgent.workdeskBranchesNoTickets') || 'No ticket IDs detected in sampled branch names yet.'}</span>
              </div>
            ) : (
              <div className="divide-y divide-line/60">
                {aggregate.ticketGroups.map((group) => (
                  <div key={group.ticketId} className="flex flex-col gap-2 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Tooltip content={formatTemplate(t('gitAgent.workdeskTipTicketBadge') || 'Linked ticket / requirement ID: {id}', { id: group.ticketId })} placement="top">
                        <span className="inline-flex shrink-0 items-center">
                          <Badge tone="accent" size="mini" dot={false} className="font-mono font-bold">
                            {group.ticketId}
                          </Badge>
                        </span>
                      </Tooltip>
                      <Tooltip
                        content={formatTemplate(t('gitAgent.workdeskTipTicketRepoCount') || 'Active branches for this ticket were detected across {count} repositories', {
                          count: group.repoCount,
                        })}
                        placement="top"
                      >
                        <span className="cursor-default text-[11px] text-ink-soft tabular-nums">
                          {formatTemplate(t('gitAgent.workdeskBranchesRepoCountLabel') || '{count} repos', { count: group.repoCount })}
                        </span>
                      </Tooltip>
                    </div>
                    <div className="flex flex-col gap-1 pl-1">
                      {group.branches.map((br) => (
                        <button
                          key={`${br.repoKey}:${br.name}`}
                          type="button"
                          onClick={() => onInspectBranch(br)}
                          className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-panel-2/60"
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-2">
                            <Tooltip content={formatRepoSourceTooltip(br.provider, br.remoteUrl || br.repoKey)} placement="top">
                              <span className="inline-flex shrink-0 items-center">
                                <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-mono">
                                  {br.repoName}
                                </Badge>
                              </span>
                            </Tooltip>
                            <span className="truncate font-mono text-xs text-ink">{br.name}</span>
                          </span>
                          <Tooltip content={healthTooltip(br.health)} placement="top" touchBehavior="passthrough">
                            <span className={cn('inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold', branchHealthStyle(br.health))}>
                              {healthLabel(br.health)}
                            </span>
                          </Tooltip>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : aggregate.recentTimeline.length === 0 ? (
            <p className="m-0 px-4 py-8 text-xs text-ink-soft">—</p>
          ) : (
            <div className="divide-y divide-line/60">
              {aggregate.recentTimeline.map((merge) => {
                const relTime = formatMobileRelativeTime(merge.date)
                return (
                  <div
                    key={`${merge.repoKey}:${merge.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onInspectMerge(merge)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onInspectMerge(merge)
                      }
                    }}
                    className="flex cursor-pointer items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-panel-2/50"
                  >
                    <LuGitMerge className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold text-ink">
                          <Tooltip content={formatRepoSourceTooltip(merge.provider, merge.remoteUrl || merge.repoKey)} placement="top">
                            <span className="inline-flex shrink-0 items-center">
                              <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-mono">
                                {merge.repoName}
                              </Badge>
                            </span>
                          </Tooltip>
                          {merge.sourceBranch ? (
                            <span className="flex min-w-0 flex-1 items-center gap-1">
                              <span className="min-w-0 truncate">{merge.sourceBranch}</span>
                              <LuArrowRight className="size-3 shrink-0 text-accent" aria-hidden="true" />
                              <span className="shrink-0 font-mono text-[11px] font-medium text-ink-muted">{merge.targetBranch}</span>
                            </span>
                          ) : (
                            <span className="min-w-0 truncate">{merge.title}</span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-ink-soft tabular-nums">
                          <Tooltip content={formatTemplate(t('gitAgent.workdeskTooltipCommitHash') || 'Commit hash: {hash}', { hash: merge.headHash })} placement="top">
                            <span className="rounded border border-line/80 bg-panel-2 px-1.5 py-0.5 text-ink-muted">{merge.shortHash}</span>
                          </Tooltip>
                          {relTime ? (
                            <Tooltip content={merge.date ? new Date(merge.date).toLocaleString() : relTime} placement="top">
                              <span className="w-7 text-right">{relTime}</span>
                            </Tooltip>
                          ) : null}
                        </div>
                      </div>
                      {merge.sourceBranch ? <div className="truncate font-mono text-[11px] text-ink-soft">{merge.title}</div> : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </ScrollArea>
  )
}
