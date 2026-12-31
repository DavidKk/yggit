'use client'

import Link from 'next/link'
import React, { useMemo } from 'react'
import { LuChevronLeft, LuClipboardCheck, LuGitBranch, LuGitGraph, LuGithub, LuGitlab } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { WorkdeskBoard } from '@/components/workdesk/WorkdeskBoard'
import { useGitDriver } from '@/lib/git/driver'
import { buildGitWorkbenchHref, buildWorkdeskTabHref } from '@/lib/workdesk/pulse-routes'
import { formatRepoSourceTooltip, normalizeSnapshotKey } from '@/lib/workdesk/pulse-snapshots'

import { useWorkdeskPulseContext } from './WorkdeskPulseShell'

export interface WorkdeskRisksTabProps {
  repoSlug?: string
  repoKey?: string
  remoteUrl?: string
  repoName?: string
}

function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

/**
 * Tab 2 (`/workdesk/risks` and `/workdesk/risks/<...repoSlug>`):
 * Pure Workdesk Inspection & Governance Task Board (`WorkdeskBoard`) sharing the persistent
 * `264px` grouped repo sidebar (`全部巡检总览` + per-project filter) across all 3 tabs.
 */
export function WorkdeskRisksTab({ repoSlug, repoKey, remoteUrl, repoName }: WorkdeskRisksTabProps) {
  const t = useT()
  const { mode } = useGitDriver()
  const { repos, snapshots, openMobileDrawer } = useWorkdeskPulseContext()

  const isRepoScope = Boolean(repoSlug || remoteUrl)

  const matchedRepo = useMemo(() => {
    if (!isRepoScope) return undefined
    const targetNorm = normalizeSnapshotKey(remoteUrl || repoKey || repoSlug || '')
    return repos.find((r) => normalizeSnapshotKey(r.httpsUrl || r.repoKey || r.fullPath) === targetNorm || (repoSlug && r.repoKey.endsWith(repoSlug)))
  }, [isRepoScope, remoteUrl, repoKey, repoSlug, repos])

  const matchedSnapshot = useMemo(() => {
    if (!isRepoScope) return undefined
    const key = normalizeSnapshotKey(matchedRepo?.httpsUrl || remoteUrl || repoKey || repoSlug || '')
    return key ? snapshots[key] : undefined
  }, [isRepoScope, matchedRepo, remoteUrl, repoKey, repoSlug, snapshots])

  const resolvedRepoName = matchedRepo?.name || repoName || repoSlug?.split('/').filter(Boolean).pop() || ''
  const resolvedDisplayPath = matchedRepo?.repoKey || matchedRepo?.fullPath || repoSlug || repoKey || remoteUrl || ''
  const resolvedProvider: 'github' | 'gitlab' = matchedRepo?.provider === 'github' ? 'github' : 'gitlab'
  const resolvedPrimaryBranch = matchedRepo?.defaultBranch || matchedSnapshot?.defaultBranch || ''
  const resolvedGitHref = useMemo(() => {
    if (!isRepoScope) return undefined
    const repoUrlOrPath = mode === 'local' ? matchedRepo?.id || resolvedDisplayPath : matchedRepo?.httpsUrl || remoteUrl || ''
    if (!repoUrlOrPath) return undefined
    return buildGitWorkbenchHref({
      repoUrlOrPath,
      branch: resolvedPrimaryBranch || undefined,
      mode,
    })
  }, [isRepoScope, matchedRepo, mode, remoteUrl, resolvedDisplayPath, resolvedPrimaryBranch])

  const scopedRepos = useMemo(() => {
    if (!isRepoScope) return undefined
    return [remoteUrl, matchedRepo?.httpsUrl, matchedRepo?.id, matchedRepo?.repoKey, repoKey, resolvedRepoName].filter((v): v is string => Boolean(v && v.trim()))
  }, [isRepoScope, matchedRepo, remoteUrl, repoKey, resolvedRepoName])

  const boardBaseHref = useMemo(() => buildWorkdeskTabHref('risks', { repoSlug, remoteUrl, mode }), [mode, remoteUrl, repoSlug])
  const mobileTitle = isRepoScope ? resolvedRepoName : t('gitAgent.workdeskGlobalInspectionsLabel') || 'All Inspections'
  const ProviderIcon = resolvedProvider === 'github' ? LuGithub : LuGitlab

  const headerSlot = isRepoScope ? (
    <div className="hidden shrink-0 flex-wrap items-center justify-between gap-3 lg:flex">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Tooltip content={formatRepoSourceTooltip(resolvedProvider, resolvedDisplayPath)} placement="top">
            <span className="inline-flex shrink-0 items-center">
              <ProviderIcon className="size-4.5 shrink-0 text-accent" aria-hidden="true" />
            </span>
          </Tooltip>
          <h1 className="m-0 font-mono text-lg font-bold tracking-tight text-ink">{resolvedRepoName}</h1>
          {resolvedPrimaryBranch ? (
            <Tooltip content={formatTemplate(t('gitAgent.workdeskTooltipDefaultBranch') || 'Default trunk branch: {branch}', { branch: resolvedPrimaryBranch })} placement="top">
              <span className="inline-flex h-6 cursor-default items-center gap-1 rounded-md border border-line bg-panel px-2 font-mono text-[11px] font-medium text-ink-muted">
                <LuGitBranch className="size-3 shrink-0 text-accent" aria-hidden="true" />
                <span>{resolvedPrimaryBranch}</span>
              </span>
            </Tooltip>
          ) : null}
        </div>
        {resolvedDisplayPath ? (
          <p dir="rtl" title={resolvedDisplayPath} className="m-0 mt-1 truncate text-left font-mono text-[11px] text-ink-soft">
            <bdi>{resolvedDisplayPath}</bdi>
          </p>
        ) : null}
      </div>

      {resolvedGitHref ? (
        <Tooltip content={t('gitAgent.workdeskTipOpenInGit') || 'Open this repository in the full PC Git Commit Graph workbench'} placement="bottom">
          <Link
            href={resolvedGitHref}
            data-testid="workdesk-inspections-open-git-btn"
            className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--accent)_45%,transparent)] bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] px-3 text-xs font-medium text-accent transition-colors hover:border-[color-mix(in_oklab,var(--accent)_68%,transparent)] hover:bg-[color-mix(in_oklab,var(--accent)_18%,var(--panel))] lg:inline-flex"
          >
            <LuGitGraph className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('gitAgent.workdeskOpenInGitBtn') || 'Open Commit Graph'}</span>
          </Link>
        </Tooltip>
      ) : null}
    </div>
  ) : (
    <div className="hidden shrink-0 flex-wrap items-center justify-between gap-3 lg:flex">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <LuClipboardCheck className="size-4.5 shrink-0 text-accent" aria-hidden="true" />
          <h1 className="m-0 text-lg font-bold tracking-tight text-ink">{t('gitAgent.workdeskGlobalInspectionsLabel') || 'All Inspections'}</h1>
        </div>
        <p className="m-0 mt-1 text-xs text-ink-soft">
          {t('gitAgent.workdeskGlobalInspectionsSubtitle') || 'Cross-repository branch hygiene, merge governance, and Agent watch task board.'}
        </p>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      {/* Mobile single-row project drill-back header (`‹ All Inspections` or `‹ admin`) — exact `12px` edge parity */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line/70 bg-panel px-3 lg:hidden">
        <button
          type="button"
          onClick={() => openMobileDrawer('repos')}
          data-testid="workdesk-inspections-open-repos-btn"
          aria-label={t('gitAgent.workdeskMobileOpenRepos') || 'Switch repository'}
          className="-ml-1 flex min-w-0 items-center gap-0.5 rounded py-1 pr-1 text-left transition-colors hover:bg-panel-2/70"
        >
          <LuChevronLeft className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
          <span className="truncate font-mono text-xs font-bold text-ink">{mobileTitle}</span>
        </button>

        {isRepoScope && resolvedPrimaryBranch ? (
          <span className="inline-flex h-5 items-center gap-1 rounded border border-line bg-panel-2/50 px-1.5 font-mono text-[10px] font-medium text-ink-muted">
            <LuGitBranch className="size-2.5 shrink-0 text-accent" aria-hidden="true" />
            <span>{resolvedPrimaryBranch}</span>
          </span>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <WorkdeskBoard scopedRepos={scopedRepos} hideScopeFilter hideTaskSettings boardBaseHref={boardBaseHref} headerSlot={headerSlot} />
      </div>
    </div>
  )
}
