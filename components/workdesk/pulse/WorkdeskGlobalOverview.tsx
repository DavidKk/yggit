'use client'

import React, { useMemo, useState } from 'react'
import { LuArrowRight, LuChevronRight, LuCircleAlert, LuCircleCheck, LuClock, LuGithub, LuGitlab, LuLayers, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, ScrollArea, Tooltip } from '@/components/sk'
import { cn } from '@/lib/utils'
import { buildPerceivedModulesFromSnapshots } from '@/lib/workdesk/capability-map-store'
import { aggregateGlobalPulse, formatRepoSourceTooltip, formatSnapshotAge, type GlobalPulseRiskItem, type RepoPulseSummarySnapshot } from '@/lib/workdesk/pulse-snapshots'
import { getCachedRepoDescription } from '@/lib/workdesk/repo-brief-store'

import { type CapabilityFileInspectTarget, WorkdeskCapabilityPanel } from './WorkdeskCapabilityPanel'

export interface WorkdeskGlobalOverviewProps {
  snapshots: RepoPulseSummarySnapshot[]
  totalTrackedRepos: number
  refreshingCount: number
  onSelectRepo: (repoKey: string) => void
  onVerifyRisk: (item: GlobalPulseRiskItem) => void
  onInspectFile?: (target: CapabilityFileInspectTarget) => void
}

function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

/**
 * Cross-repository executive snapshot overview (`/workdesk/overview` when `All Repositories` is selected).
 * Powered strictly by TTL-cached, head-SHA-short-circuited `RepoPulseSummarySnapshot` entries to avoid continuous recomputation.
 */
export function WorkdeskGlobalOverview({ snapshots, totalTrackedRepos, refreshingCount, onSelectRepo, onVerifyRisk, onInspectFile }: WorkdeskGlobalOverviewProps) {
  const t = useT()
  const [showAllRisks, setShowAllRisks] = useState(false)
  const [showAllRankedRepos, setShowAllRankedRepos] = useState(false)
  const aggregate = useMemo(() => aggregateGlobalPulse(snapshots), [snapshots])
  const globalModules = useMemo(() => buildPerceivedModulesFromSnapshots(snapshots), [snapshots])
  const visibleRisks = showAllRisks ? aggregate.topRisks : aggregate.topRisks.slice(0, 4)
  const visibleRankedRepos = showAllRankedRepos ? aggregate.rankedRepos : aggregate.rankedRepos.slice(0, 8)
  const snapshotAge = formatSnapshotAge(aggregate.newestScannedAt)
  const isRefreshing = refreshingCount > 0

  const statusText = isRefreshing
    ? formatTemplate(t('gitAgent.workdeskSnapshotScanningLabel') || 'Updating ({count})', { count: refreshingCount })
    : snapshotAge
      ? formatTemplate(t('gitAgent.workdeskSnapshotUpdatedAgo') || 'Snapshot {age} ago', { age: snapshotAge })
      : t('gitAgent.workdeskSnapshotEmpty') || 'No snapshot yet'

  return (
    <ScrollArea className="min-h-0 min-w-0 flex-1" scrollClassName="min-w-0 px-3 pt-4 pb-28 sm:px-6 lg:px-7 lg:pt-5">
      <div className="mx-auto flex w-full max-w-[1160px] shrink-0 flex-col gap-4">
        {/* Header: Title + Passive Snapshot Status */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <LuLayers className="size-4.5 shrink-0 text-accent" aria-hidden="true" />
              <h1 className="m-0 text-lg font-bold tracking-tight text-ink">{t('gitAgent.workdeskGlobalOverviewLabel') || 'All Repositories'}</h1>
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
              {t('gitAgent.workdeskGlobalOverviewSubtitle') || 'Cross-repository snapshot summary (TTL-cached to avoid continuous recomputation).'}
            </p>
          </div>
        </div>

        {/* Compact 4-KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tooltip content={t('gitAgent.workdeskTooltipKpiErrors') || 'Blocking or severe risks such as environment pollution or merge collisions.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiErrors') || 'High Risk'}</div>
              <div className={cn('mt-1 font-mono text-2xl font-bold tabular-nums', aggregate.totalErrors > 0 ? 'text-fail' : 'text-ink')}>{aggregate.totalErrors}</div>
            </div>
          </Tooltip>
          <Tooltip content={t('gitAgent.workdeskTooltipKpiWarnings') || 'Advisory warnings such as branches diverging from trunk.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiWarnings') || 'Needs Attention'}</div>
              <div className={cn('mt-1 font-mono text-2xl font-bold tabular-nums', aggregate.totalWarns > 0 ? 'text-warn' : 'text-ink')}>{aggregate.totalWarns}</div>
            </div>
          </Tooltip>
          <Tooltip content={t('gitAgent.workdeskTooltipKpiFlaggedRepos') || 'Cached repositories with at least one unverified risk signal.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiFlaggedRepos') || 'Flagged Repos'}</div>
              <div className={cn('mt-1 font-mono text-2xl font-bold tabular-nums', aggregate.flaggedReposCount > 0 ? 'text-accent' : 'text-ok')}>{aggregate.flaggedReposCount}</div>
            </div>
          </Tooltip>
          <Tooltip content={t('gitAgent.workdeskTooltipKpiInspectedRepos') || 'Repositories with a cached local pulse snapshot out of total tracked.'} placement="bottom">
            <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiInspectedRepos') || 'Inspected'}</div>
              <div className="mt-1 flex items-baseline gap-1 font-mono text-2xl font-bold text-ink tabular-nums">
                <span>{aggregate.inspectedReposCount}</span>
                {totalTrackedRepos > 0 ? <span className="text-xs font-medium text-ink-soft">/ {totalTrackedRepos}</span> : null}
              </div>
            </div>
          </Tooltip>
        </div>

        {/* Empty State when no snapshots have been cached yet */}
        {aggregate.inspectedReposCount === 0 ? (
          <section className="flex flex-col items-center gap-3 rounded-xl border border-line bg-panel px-6 py-12 text-center shadow-2xs">
            <LuLayers className="size-6 text-ink-soft" aria-hidden="true" />
            <div>
              <h2 className="m-0 text-sm font-semibold text-ink">{t('gitAgent.workdeskGlobalEmptyTitle') || 'No repository snapshots cached yet'}</h2>
              <p className="m-0 mt-1 text-xs text-ink-soft">
                {t('gitAgent.workdeskGlobalEmptyDesc') || 'Snapshots are populated passively in the background when authorized repositories are available.'}
              </p>
            </div>
          </section>
        ) : (
          <>
            {/* Cross-Repo Top Risk Queue */}
            <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
              <div className="flex items-center justify-between gap-2 border-b border-line/80 px-4 py-2.5">
                <div className="flex items-center gap-1.5">
                  <h2 className="m-0 inline-flex items-center text-xs leading-none font-bold text-ink">{t('gitAgent.workdeskGlobalTopRisksTitle') || 'Cross-Repo Risk Queue'}</h2>
                  <Tooltip
                    content={formatTemplate(t('gitAgent.workdeskTipPendingRisksCount') || 'Unverified risk signals awaiting review: {count}', {
                      count: aggregate.topRisks.length,
                    })}
                    placement="top"
                  >
                    <span className="inline-flex shrink-0 items-center">
                      <Badge tone={aggregate.topRisks.length > 0 ? 'accent' : 'ok'} size="mini" dot={false} className="font-mono font-semibold tabular-nums">
                        {aggregate.topRisks.length}
                      </Badge>
                    </span>
                  </Tooltip>
                </div>
              </div>

              {aggregate.topRisks.length === 0 ? (
                <div className="flex items-center gap-2 px-4 py-4 text-xs text-ink-soft">
                  <LuCircleCheck className="size-4 shrink-0 text-ok" aria-hidden="true" />
                  <span>{t('gitAgent.workdeskNoRisksTitle') || 'No flagged anomalies for this repository.'}</span>
                </div>
              ) : (
                <>
                  <div className="divide-y divide-line/60">
                    {visibleRisks.map((sig) => {
                      const isError = sig.severity === 'error'
                      return (
                        <div
                          key={`${sig.repoKey}:${sig.id}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => onVerifyRisk(sig)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              onVerifyRisk(sig)
                            }
                          }}
                          className="group flex cursor-pointer items-center justify-between gap-3 px-4 py-2 transition-colors hover:bg-panel-2/50"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <Tooltip
                              content={isError ? t('gitAgent.workdeskOverviewSeverityError') || 'High Risk' : t('gitAgent.workdeskOverviewSeverityWarn') || 'Attention'}
                              placement="top"
                            >
                              <span
                                className={cn(
                                  'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold',
                                  isError ? 'border-fail/30 bg-fail/10 text-fail' : 'border-warn/35 bg-warn/10 text-warn'
                                )}
                              >
                                {isError ? <LuCircleAlert className="size-3 shrink-0" aria-hidden="true" /> : <LuTriangleAlert className="size-3 shrink-0" aria-hidden="true" />}
                              </span>
                            </Tooltip>

                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <Tooltip content={formatRepoSourceTooltip(sig.provider, sig.remoteUrl || sig.repoKey)} placement="top" touchBehavior="passthrough">
                                  <span className="inline-flex shrink-0 items-center">
                                    <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-mono">
                                      {sig.repoName}
                                    </Badge>
                                  </span>
                                </Tooltip>
                                <span className="min-w-0 truncate text-xs font-semibold text-ink">{sig.title}</span>
                              </div>
                              <div className="mt-0.5 flex min-w-0 items-center gap-1 font-mono text-[11px] text-ink-soft">
                                <span className="min-w-0 truncate">{sig.sourceBranch || 'HEAD'}</span>
                                {sig.targetBranch ? (
                                  <>
                                    <LuArrowRight className="size-3 shrink-0 text-ink-soft/75" aria-hidden="true" />
                                    <span className="shrink-0">{sig.targetBranch}</span>
                                  </>
                                ) : null}
                                {sig.primaryFile ? <span className="min-w-0 truncate">· {sig.primaryFile}</span> : null}
                              </div>
                            </div>
                          </div>

                          <LuChevronRight className="size-3.5 shrink-0 text-ink-soft transition-transform group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden="true" />
                        </div>
                      )
                    })}
                  </div>
                  {aggregate.topRisks.length > 4 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllRisks((prev) => !prev)}
                      className="flex w-full cursor-pointer items-center justify-center border-t border-line/70 bg-panel-2/25 px-4 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-panel-2/55"
                    >
                      {showAllRisks
                        ? t('gitAgent.workdeskOverviewCollapseRisks') || 'Collapse'
                        : formatTemplate(t('gitAgent.workdeskOverviewExpandRisks') || 'All {count}', { count: aggregate.topRisks.length })}
                    </button>
                  ) : null}
                </>
              )}
            </section>

            {/* Single-Screen Proportional Capability / Module Landscape Treemap */}
            <WorkdeskCapabilityPanel scope="global" modules={globalModules} onSelectRepo={onSelectRepo} onInspectFile={onInspectFile} />

            {/* Aligned 4-Column Riskiest Repositories Grid (clean header + equal-width cells + expand toggle) */}
            <section data-testid="workdesk-global-ranked-repos" className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
              <div className="flex items-center justify-between gap-2 border-b border-line/80 px-4 py-2">
                <div className="flex items-center gap-1.5">
                  <h2 className="m-0 inline-flex items-center text-xs leading-none font-bold text-ink">
                    {t('gitAgent.workdeskGlobalRankedReposTitle') || 'Riskiest Repositories'}
                  </h2>
                  <Badge tone="neutral" size="mini" dot={false} className="font-mono font-semibold tabular-nums">
                    {aggregate.rankedRepos.length}
                  </Badge>
                </div>
                {aggregate.rankedRepos.length > 8 ? (
                  <button
                    type="button"
                    data-testid="workdesk-global-ranked-repos-toggle"
                    onClick={() => setShowAllRankedRepos((prev) => !prev)}
                    className="cursor-pointer text-xs font-medium text-accent hover:underline"
                  >
                    {showAllRankedRepos
                      ? t('gitAgent.workdeskOverviewCollapseRisks') || 'Collapse'
                      : formatTemplate(t('gitAgent.workdeskGlobalExpandRepos') || 'All {count}', { count: aggregate.rankedRepos.length })}
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
                {visibleRankedRepos.map((repo) => {
                  const Icon = repo.provider === 'github' ? LuGithub : LuGitlab
                  const repoDesc = repo.repoDescription || getCachedRepoDescription(repo.remoteUrl || repo.repoKey)
                  const tipContent = repoDesc ? `${repo.repoName} · ${repo.defaultBranch}\n${repoDesc}` : `${repo.repoName} · ${repo.defaultBranch}`
                  return (
                    <Tooltip key={repo.repoKey} content={tipContent} placement="top">
                      <button
                        type="button"
                        onClick={() => onSelectRepo(repo.repoKey)}
                        className="group flex h-8 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-line/80 bg-panel-2/35 px-2.5 text-left font-mono text-xs transition-colors hover:border-accent/45 hover:bg-panel-2"
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <Icon className={cn('size-3.5 shrink-0', repo.provider === 'github' ? 'text-ink-soft' : 'text-accent')} aria-hidden="true" />
                          <span className="truncate font-semibold text-ink">{repo.repoName}</span>
                        </span>

                        <span className="flex shrink-0 items-center gap-1 text-[10px] font-bold tabular-nums">
                          {repo.errorCount > 0 ? <span className="rounded bg-fail/12 px-1.5 py-0.25 text-fail">{repo.errorCount}</span> : null}
                          {repo.warnCount > 0 ? <span className="rounded bg-warn/12 px-1.5 py-0.25 text-warn">{repo.warnCount}</span> : null}
                          {repo.errorCount === 0 && repo.warnCount === 0 ? <LuCircleCheck className="size-3.5 shrink-0 text-ok" aria-hidden="true" /> : null}
                        </span>
                      </button>
                    </Tooltip>
                  )
                })}
              </div>
            </section>
          </>
        )}
      </div>
    </ScrollArea>
  )
}
