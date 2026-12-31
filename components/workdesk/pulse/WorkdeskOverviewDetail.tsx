'use client'

import Link from 'next/link'
import React, { useMemo, useState } from 'react'
import { LuArrowRight, LuChevronLeft, LuChevronRight, LuCircleAlert, LuCircleCheck, LuGitBranch, LuGitGraph, LuGithub, LuGitlab, LuSparkles, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, ScrollArea, SegmentedNav, Tooltip } from '@/components/sk'
import type { MobileFlaggedSignal, MobileRepoPulseSnapshot } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'
import { formatRepoSourceTooltip } from '@/lib/workdesk/pulse-snapshots'
import { getCachedRepoDescription } from '@/lib/workdesk/repo-brief-store'

import { type CapabilityFileInspectTarget, WorkdeskCapabilityPanel } from './WorkdeskCapabilityPanel'
import { useWorkdeskPulseContext } from './WorkdeskPulseShell'

export interface WorkdeskOverviewDetailProps {
  displayPath?: string
  provider: 'github' | 'gitlab'
  pulse: MobileRepoPulseSnapshot
  openInGitHref?: string
  hiddenOnDesktop?: boolean
  clusteringPoolModules?: readonly PerceivedRepoModule[]
  onVerifySignal: (signal: MobileFlaggedSignal) => void
  onInspectFile?: (target: CapabilityFileInspectTarget) => void
}

type RiskFilterMode = 'all' | 'error' | 'warn'

/**
 * Right-hand repository pulse detail layout modeled after the approved executive hierarchy:
 * header (repo + branch chip + primary /git button) -> 1-line summary callout -> filterable risk table
 * -> bottom 60/40 split of recent merges & module hotspot bars. Uses Yggit theme tokens strictly.
 */
function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

export function WorkdeskOverviewDetail({
  displayPath,
  provider,
  pulse,
  openInGitHref,
  hiddenOnDesktop = false,
  clusteringPoolModules,
  onVerifySignal,
  onInspectFile,
}: WorkdeskOverviewDetailProps) {
  const t = useT()
  const { openMobileDrawer } = useWorkdeskPulseContext()
  const [riskFilter, setRiskFilter] = useState<RiskFilterMode>('all')
  const [showAllRisks, setShowAllRisks] = useState(false)

  const errorCount = useMemo(() => pulse.signals.filter((s) => !s.verified && s.severity === 'error').length, [pulse.signals])
  const warnCount = useMemo(() => pulse.signals.filter((s) => !s.verified && s.severity !== 'error').length, [pulse.signals])
  const totalActive = errorCount + warnCount

  const visibleSignals = useMemo(() => {
    const active = pulse.signals.filter((s) => !s.verified)
    if (riskFilter === 'error') return active.filter((s) => s.severity === 'error')
    if (riskFilter === 'warn') return active.filter((s) => s.severity !== 'error')
    return active
  }, [pulse.signals, riskFilter])

  const rawRepoPath = displayPath || pulse.repoKey
  const topModule = pulse.moduleHotspots[0]
  const topModuleName = pulse.topModuleName || topModule?.moduleName || ''
  const topModulePct = pulse.topModulePct ?? topModule?.percentage ?? 0
  const displayedSignals = showAllRisks ? visibleSignals : visibleSignals.slice(0, 5)
  const Icon = provider === 'github' ? LuGithub : LuGitlab

  const summaryLine =
    totalActive > 0
      ? errorCount > 0
        ? formatTemplate(t('gitAgent.workdeskOverviewSummaryErrors') || 'Detected {total} flagged risks; prioritize inspecting {errors} high-risk anomalies.', {
            total: totalActive,
            errors: errorCount,
          })
        : formatTemplate(t('gitAgent.workdeskOverviewSummaryWarns') || 'Detected {total} flagged risks; review branch baselines and overlapping edits.', { total: totalActive })
      : formatTemplate(t('gitAgent.workdeskOverviewSummaryHealthy') || 'Trunk {branch} is healthy; no branch pollution or merge collisions detected.', {
          branch: pulse.primaryBranch,
        })

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper', hiddenOnDesktop && 'lg:hidden')}>
      {/* Mobile single-row drill-back header (`‹ admin`) — exact `12px` edge parity with Branches */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line/70 bg-panel px-3 lg:hidden">
        <button
          type="button"
          onClick={() => openMobileDrawer('repos')}
          data-testid="workdesk-overview-open-repos-btn"
          aria-label={t('gitAgent.workdeskMobileOpenRepos') || 'Switch repository'}
          className="-ml-1 flex min-w-0 items-center gap-0.5 rounded py-1 pr-1 text-left transition-colors hover:bg-panel-2/70"
        >
          <LuChevronLeft className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
          <span className="truncate font-mono text-xs font-bold text-ink">{pulse.repoName}</span>
        </button>

        <span className="inline-flex h-5 items-center gap-1 rounded border border-line bg-panel-2/50 px-1.5 font-mono text-[10px] font-medium text-ink-muted">
          <LuGitBranch className="size-2.5 shrink-0 text-accent" aria-hidden="true" />
          <span>{pulse.primaryBranch}</span>
        </span>
      </div>

      <ScrollArea className="min-h-0 min-w-0 flex-1 bg-paper" scrollClassName="w-full min-w-0 px-3 py-4 pb-28 lg:px-6 lg:py-5 lg:pb-28">
        <div className="mx-auto flex w-full max-w-5xl shrink-0 flex-col gap-4">
          {/* Header: Repo title + branch chip + path + single primary commit graph CTA */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Tooltip content={formatRepoSourceTooltip(provider, displayPath || pulse.repoKey)} placement="top">
                  <span className="inline-flex shrink-0 items-center">
                    <Icon className="size-4.5 shrink-0 text-accent" aria-hidden="true" />
                  </span>
                </Tooltip>
                <h1 className="m-0 font-mono text-lg font-bold tracking-tight text-ink">{pulse.repoName}</h1>
                <Tooltip content={formatTemplate(t('gitAgent.workdeskTooltipDefaultBranch') || 'Default trunk branch: {branch}', { branch: pulse.primaryBranch })} placement="top">
                  <span className="inline-flex h-6 cursor-default items-center gap-1 rounded-md border border-line bg-panel px-2 font-mono text-[11px] font-medium text-ink-muted">
                    <LuGitBranch className="size-3 shrink-0 text-accent" aria-hidden="true" />
                    <span>{pulse.primaryBranch}</span>
                  </span>
                </Tooltip>
              </div>
              <p dir="rtl" title={rawRepoPath} className="m-0 mt-1 truncate text-left font-mono text-[11px] text-ink-soft">
                <bdi>{rawRepoPath}</bdi>
              </p>
              {(() => {
                const desc = pulse.repoDescription || getCachedRepoDescription(pulse.repoUrl || pulse.repoKey)
                return desc ? <p className="m-0 mt-0.5 truncate text-xs text-ink-muted">{desc}</p> : null
              })()}
            </div>

            {openInGitHref ? (
              <Tooltip content={t('gitAgent.workdeskTipOpenInGit') || 'Open this repository in the full PC Git Commit Graph workbench'} placement="bottom">
                <Link
                  href={openInGitHref}
                  data-testid="workdesk-overview-open-git-btn"
                  className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--accent)_45%,transparent)] bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] px-3 text-xs font-medium text-accent transition-colors hover:border-[color-mix(in_oklab,var(--accent)_68%,transparent)] hover:bg-[color-mix(in_oklab,var(--accent)_18%,var(--panel))] lg:inline-flex"
                >
                  <LuGitGraph className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('gitAgent.workdeskOpenInGitBtn') || 'Graph'}</span>
                </Link>
              </Tooltip>
            ) : null}
          </div>

          {/* 4-KPI Strip (High Risk | Needs Attention | Recent Commits | Top Changed Module) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tooltip content={t('gitAgent.workdeskTooltipKpiErrors') || 'Blocking or severe risks such as environment pollution or merge collisions.'} placement="bottom">
              <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
                <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiErrors') || 'High Risk'}</div>
                <div className={cn('mt-1 font-mono text-2xl font-bold tabular-nums', errorCount > 0 ? 'text-fail' : 'text-ink')}>{errorCount}</div>
              </div>
            </Tooltip>
            <Tooltip content={t('gitAgent.workdeskTooltipKpiWarnings') || 'Advisory warnings such as branches diverging from trunk.'} placement="bottom">
              <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
                <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiWarnings') || 'Needs Attention'}</div>
                <div className={cn('mt-1 font-mono text-2xl font-bold tabular-nums', warnCount > 0 ? 'text-warn' : 'text-ink')}>{warnCount}</div>
              </div>
            </Tooltip>
            <Tooltip content={t('gitAgent.workdeskTooltipKpiRecentCommits') || 'Recent sampled commits and branch merges on the trunk branch.'} placement="bottom">
              <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
                <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiRecentCommits') || 'Recent Commits'}</div>
                <div className="mt-1 flex items-baseline gap-1.5 font-mono text-2xl font-bold text-ink tabular-nums">
                  <span>{pulse.recentWindowCommits}</span>
                  {pulse.recentWindowMerges > 0 ? (
                    <span className="font-sans text-[11px] font-medium text-ink-soft">
                      {formatTemplate(t('gitAgent.workdeskKpiMergesSuffix') || '{count} merges', { count: pulse.recentWindowMerges })}
                    </span>
                  ) : null}
                </div>
              </div>
            </Tooltip>
            <Tooltip content={t('gitAgent.workdeskTooltipKpiTopModule') || 'Primary module with the highest share of recent file changes.'} placement="bottom">
              <div className="cursor-default rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
                <div className="text-[11px] font-medium text-ink-soft">{t('gitAgent.workdeskKpiTopModule') || 'Top Changed Module'}</div>
                {topModuleName ? (
                  <div className="mt-1.5 flex min-w-0 items-baseline justify-between gap-2 font-mono">
                    <span className="truncate text-base font-bold text-accent" title={topModuleName}>
                      {topModuleName}
                    </span>
                    <span className="shrink-0 text-sm font-bold text-ink tabular-nums">{topModulePct}%</span>
                  </div>
                ) : (
                  <div className="mt-1 font-mono text-2xl font-bold text-ink-soft">—</div>
                )}
              </div>
            </Tooltip>
          </div>

          {/* One-line Executive Inspection Callout */}
          <div className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent/[0.08] px-3.5 py-2.5 text-xs text-ink">
            <LuSparkles className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="min-w-0 leading-relaxed">
              <strong className="font-semibold">{t('gitAgent.workdeskOverviewSummaryLabel') || 'Pulse Summary:'}</strong>
              {summaryLine}
            </span>
          </div>

          {/* Primary Focus: Flagged Risks Table with Severity Filter Pills */}
          <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 px-4 py-2.5">
              <div className="flex items-center gap-1.5">
                <h2 className="m-0 inline-flex items-center text-xs leading-none font-bold text-ink">{t('gitAgent.mobileHomeSummaryFlagged') || 'Flagged'}</h2>
                <Tooltip
                  content={formatTemplate(t('gitAgent.workdeskTipPendingRisksCount') || 'Unverified risk signals awaiting review: {count}', { count: totalActive })}
                  placement="top"
                >
                  <span className="inline-flex shrink-0 items-center">
                    <Badge tone={totalActive > 0 ? 'accent' : 'ok'} size="mini" dot={false} className="font-mono font-semibold tabular-nums">
                      {totalActive}
                    </Badge>
                  </span>
                </Tooltip>
              </div>

              {totalActive > 0 ? (
                <SegmentedNav<RiskFilterMode>
                  size="mini"
                  aria-label="Filter risks by severity"
                  value={riskFilter}
                  onChange={setRiskFilter}
                  items={[
                    {
                      id: 'all',
                      label: (t('gitAgent.workdeskOverviewFilterAll') || 'All').replace(/\s*\{count\}/, ''),
                      badge: totalActive,
                      tooltip: t('gitAgent.workdeskTipRiskFilterAll') || 'Show all unverified risk signals',
                      testId: 'workdesk-risk-filter-all',
                    },
                    {
                      id: 'error',
                      label: (t('gitAgent.workdeskOverviewFilterError') || 'High Risk').replace(/\s*\{count\}/, ''),
                      badge: errorCount,
                      badgeTone: 'fail',
                      tooltip: t('gitAgent.workdeskTipRiskFilterError') || 'Show only high-risk anomalies',
                      testId: 'workdesk-risk-filter-error',
                    },
                    {
                      id: 'warn',
                      label: (t('gitAgent.workdeskOverviewFilterWarn') || 'Needs Attention').replace(/\s*\{count\}/, ''),
                      badge: warnCount,
                      badgeTone: 'warn',
                      tooltip: t('gitAgent.workdeskTipRiskFilterWarn') || 'Show only advisory warnings',
                      testId: 'workdesk-risk-filter-warn',
                    },
                  ]}
                />
              ) : null}
            </div>

            {visibleSignals.length === 0 ? (
              <div className="flex items-center gap-2 px-4 py-5 text-xs text-ink-soft">
                <LuCircleCheck className="size-4 shrink-0 text-ok" aria-hidden="true" />
                <span>{t('gitAgent.workdeskNoRisksTitle') || 'No flagged anomalies for this repository.'}</span>
              </div>
            ) : (
              <>
                <div className="divide-y divide-line/60">
                  {displayedSignals.map((sig) => {
                    const isError = sig.severity === 'error'
                    return (
                      <div
                        key={sig.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onVerifySignal(sig)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            onVerifySignal(sig)
                          }
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-panel-2/50"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <span
                            className={cn(
                              'mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold',
                              isError ? 'border-fail/30 bg-fail/10 text-fail' : 'border-warn/35 bg-warn/10 text-warn'
                            )}
                          >
                            {isError ? <LuCircleAlert className="size-3 shrink-0" aria-hidden="true" /> : <LuTriangleAlert className="size-3 shrink-0" aria-hidden="true" />}
                            <span>{isError ? t('gitAgent.workdeskOverviewSeverityError') || 'High Risk' : t('gitAgent.workdeskOverviewSeverityWarn') || 'Attention'}</span>
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-semibold text-ink">{sig.title}</div>
                            <div className="mt-0.5 flex min-w-0 items-center gap-1 font-mono text-[11px] text-ink-soft">
                              <span className="min-w-0 truncate">{sig.sourceBranch || 'HEAD'}</span>
                              <LuArrowRight className="size-3 shrink-0 text-ink-soft/75" aria-hidden="true" />
                              <span className="shrink-0">{sig.targetBranch || pulse.primaryBranch}</span>
                              {sig.primaryFile ? <span className="min-w-0 truncate">· {sig.primaryFile}</span> : null}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="inline-flex items-center gap-0.5 text-xs font-medium text-accent transition-transform group-hover:translate-x-0.5">
                            <span>{isError ? t('gitAgent.workdeskOverviewActionDiff') || 'Diff' : t('gitAgent.workdeskOverviewActionVerify') || 'Verify'}</span>
                            <LuChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {visibleSignals.length > 5 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllRisks((prev) => !prev)}
                    className="flex w-full cursor-pointer items-center justify-center border-t border-line/70 bg-panel-2/25 px-4 py-2 text-xs font-medium text-accent transition-colors hover:bg-panel-2/55"
                  >
                    {showAllRisks
                      ? t('gitAgent.workdeskOverviewCollapseRisks') || 'Collapse'
                      : formatTemplate(t('gitAgent.workdeskOverviewExpandRisks') || 'All {count}', { count: visibleSignals.length })}
                  </button>
                ) : null}
              </>
            )}
          </section>

          {/* 4D Universal Module & Opt-In AI Business Capability Situational Panel */}
          <WorkdeskCapabilityPanel scope="repo" modules={pulse.perceivedModules || []} clusteringPoolModules={clusteringPoolModules} onInspectFile={onInspectFile} />
        </div>
      </ScrollArea>
    </div>
  )
}
