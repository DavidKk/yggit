'use client'

import Link from 'next/link'
import React, { useMemo } from 'react'
import { LuCircleAlert, LuCircleCheck, LuFolderGit2, LuGitBranch, LuGithub, LuGitlab, LuGlobe, LuLayoutDashboard, LuSearch, LuShieldCheck } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Spinner } from '@/components/sk'
import { MobilePulseHomeSkeleton } from '@/components/workdesk/pulse/WorkdeskPulseSkeletons'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

import { formatMobileRelativeTime, useMobileRemoteCatalog } from './useMobileRemoteCatalog'

export interface MobilePulseHomeProps {
  onSelectRepo: (item: MobileRemoteProjectItem) => void
  onOpenSwitcher: () => void
}

/**
 * Mobile Repository Pulse Home.
 * Centers on Yggi Copilot, recent inspections, and accessible active repositories.
 * Repository search lives exclusively inside `MobileProjectSwitcherSheet` so this landing view stays calm and focused.
 */
export function MobilePulseHome({ onSelectRepo, onOpenSwitcher }: MobilePulseHomeProps) {
  const t = useT()
  const { recentRepos, remoteRepos, loading, authorizingId, unauthedProvidersWithClient, connectOAuth } = useMobileRemoteCatalog({
    perPage: 20,
  })

  const totalFlaggedCount = useMemo(() => {
    const byKey = new Map<string, number>()
    for (const r of recentRepos) byKey.set(r.repoKey, Math.max(byKey.get(r.repoKey) ?? 0, r.flaggedCount ?? 0))
    for (const r of remoteRepos) byKey.set(r.repoKey, Math.max(byKey.get(r.repoKey) ?? 0, r.flaggedCount ?? 0))
    let sum = 0
    for (const v of byKey.values()) sum += v
    return sum
  }, [recentRepos, remoteRepos])

  const sortedRecentRepos = useMemo(
    () =>
      [...recentRepos].sort((a, b) => {
        const diff = (b.flaggedCount ?? 0) - (a.flaggedCount ?? 0)
        if (diff !== 0) return diff
        return (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
      }),
    [recentRepos]
  )

  const recentKeys = useMemo(() => new Set(recentRepos.map((r) => r.repoKey)), [recentRepos])

  const activeReposToShow = useMemo(() => {
    const deduped = remoteRepos.filter((r) => !recentKeys.has(r.repoKey))
    return deduped.length > 0 ? deduped : remoteRepos
  }, [recentKeys, remoteRepos])

  const renderGroupedRepoRow = (item: MobileRemoteProjectItem, featured = false) => {
    const Icon = item.provider === 'github' ? LuGithub : LuGitlab
    const flagged = item.flaggedCount ?? 0
    const relTime = formatMobileRelativeTime(item.updatedAt)

    return (
      <button
        key={item.repoKey}
        type="button"
        onClick={() => onSelectRepo(item)}
        data-testid={`mobile-repo-card-${item.name}`}
        className={cn(
          'flex w-full flex-col gap-1 border-l-[3px] px-3 py-2.5 text-left transition-colors active:bg-panel-2/90',
          flagged > 0 ? 'border-l-warn bg-warn/[0.025]' : featured ? 'border-l-ok/65' : 'border-l-transparent'
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <Icon className={cn('mt-0.5 size-3.5 shrink-0', flagged > 0 ? 'text-warn' : 'text-accent')} aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere] font-mono text-[12px] leading-snug font-semibold text-ink">{item.fullPath || item.name}</span>
          </div>
          {flagged > 0 ? (
            <Badge tone="warn" size="mini">
              {flagged}
            </Badge>
          ) : featured ? (
            <LuCircleCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden="true" />
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-5 font-mono text-[10px] text-ink-soft tabular-nums">
          {item.defaultBranch ? (
            <span className="inline-flex items-center gap-0.5 text-ink-muted">
              <LuGitBranch className="size-2.5 shrink-0 text-accent" aria-hidden="true" />
              <span>{item.defaultBranch}</span>
            </span>
          ) : null}
          <span>{item.host}</span>
          {relTime ? <span>{relTime}</span> : null}
        </div>

        {item.latestPulseNote ? <p className="m-0 pl-5 break-words text-[11px] text-ink-muted">{item.latestPulseNote}</p> : null}
      </button>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3 py-3 pb-24">
      {/* Calm Ops Inspection Summary Strip */}
      <div className="grid grid-cols-3 gap-2">
        <div className="flex flex-col gap-0.5 rounded-xl border border-line/80 bg-panel px-3 py-2 shadow-2xs">
          <span className="text-[10px] font-medium tracking-wide text-ink-soft uppercase">{t('gitAgent.mobileHomeSummaryInspected') || 'Inspected'}</span>
          <span className="font-mono text-base font-bold text-ink tabular-nums">{recentRepos.length}</span>
        </div>

        <div className="flex flex-col gap-0.5 rounded-xl border border-line/80 bg-panel px-3 py-2 shadow-2xs">
          <span className="text-[10px] font-medium tracking-wide text-ink-soft uppercase">{t('gitAgent.mobileHomeSummaryActive') || 'Active Repos'}</span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-base font-bold text-ink tabular-nums">{remoteRepos.length}</span>
            {loading ? <Spinner className="size-3 text-accent" /> : null}
          </div>
        </div>

        <div className={cn('flex flex-col gap-0.5 rounded-xl border px-3 py-2 shadow-2xs', totalFlaggedCount > 0 ? 'border-warn/40 bg-warn/[0.06]' : 'border-line/80 bg-panel')}>
          <span className="flex items-center gap-1 text-[10px] font-medium tracking-wide text-ink-soft uppercase">
            {totalFlaggedCount > 0 ? <LuCircleAlert className="size-2.5 text-warn" aria-hidden="true" /> : null}
            <span className="truncate">{t('gitAgent.mobileHomeSummaryFlagged') || 'Flagged'}</span>
          </span>
          <span className={cn('font-mono text-base font-bold tabular-nums', totalFlaggedCount > 0 ? 'text-warn' : 'text-ok')}>{totalFlaggedCount}</span>
        </div>
      </div>

      {/* Unconnected OAuth provider prompt card */}
      {unauthedProvidersWithClient.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border border-accent/35 bg-accent/[0.06] p-3 shadow-2xs">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <LuShieldCheck className="size-4 shrink-0 text-accent" aria-hidden="true" />
            <span>{t('gitAgent.mobileHomeConnectPlatformTitle') || 'Connect Git Platform via OAuth'}</span>
          </div>
          <p className="m-0 text-[11px] leading-relaxed text-ink-soft">{t('gitAgent.mobileHomeConnectPlatformDesc')}</p>
          <div className="mt-0.5 flex flex-col gap-2">
            {unauthedProvidersWithClient.map((def) => (
              <Button
                key={def.id}
                type="button"
                variant="accent"
                size="md"
                loading={authorizingId === def.id}
                onClick={() => void connectOAuth(def)}
                className="h-9.5 w-full justify-center rounded-lg text-xs font-semibold"
              >
                <LuGlobe className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{(t('gitAgent.mobileGateAuthBtn') || 'Authorize with {name}').replace('{name}', def.displayName)}</span>
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Recently inspected repositories */}
      {sortedRecentRepos.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="m-0 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">{t('gitAgent.mobileHomeRecentSection') || 'Recently Inspected'}</h2>
            <Link
              href="/workdesk"
              data-testid="mobile-home-workdesk-link"
              className="inline-flex items-center gap-1 rounded-md border border-line/75 bg-panel/80 px-2 py-0.5 text-[11px] font-medium text-ink-muted transition-colors active:bg-panel-2"
            >
              <LuLayoutDashboard className="size-3 text-accent" aria-hidden="true" />
              <span>{t('gitAgent.mobileHomeWorkdeskShortcut') || 'Workdesk'}</span>
            </Link>
          </div>
          <div className="-mx-3 divide-y divide-line/60 border-y border-line/80 bg-panel">{sortedRecentRepos.map((item) => renderGroupedRepoRow(item, true))}</div>
        </section>
      ) : null}

      {/* Accessible active remote repositories (search lives inside the Switcher sheet) */}
      <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="m-0 truncate text-[11px] font-semibold tracking-wide text-ink-soft uppercase">
              {t('gitAgent.mobileHomeRemoteSection') || 'Accessible Remote Repositories'}
            </h2>
            {!loading && remoteRepos.length > 0 ? <span className="shrink-0 font-mono text-[10px] text-ink-soft tabular-nums">{remoteRepos.length}</span> : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {sortedRecentRepos.length === 0 ? (
              <Link
                href="/workdesk"
                data-testid="mobile-home-workdesk-link"
                className="inline-flex h-6 items-center gap-1 rounded-md border border-line/75 bg-panel/80 px-2 text-[11px] font-medium text-ink-muted transition-colors active:bg-panel-2"
              >
                <LuLayoutDashboard className="size-3 text-accent" aria-hidden="true" />
                <span>{t('gitAgent.mobileHomeWorkdeskShortcut') || 'Workdesk'}</span>
              </Link>
            ) : null}
            <button
              type="button"
              onClick={onOpenSwitcher}
              data-testid="mobile-home-open-switcher-btn"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-line/80 bg-panel px-2 text-[11px] font-medium text-ink-muted transition-colors active:bg-panel-2"
            >
              <LuSearch className="size-3 text-accent" aria-hidden="true" />
              <span>{t('gitAgent.mobileSwitcherOpenBtn') || 'Search'}</span>
            </button>
          </div>
        </div>

        {loading && activeReposToShow.length === 0 ? (
          <MobilePulseHomeSkeleton />
        ) : !loading && activeReposToShow.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-line/70 bg-panel/60 px-4 py-7 text-center shadow-2xs">
            <LuFolderGit2 className="size-6 text-ink-soft" aria-hidden="true" />
            <p className="m-0 text-xs text-ink-soft">{t('gitAgent.mobileHomeEmptyRepos') || 'No matching remote repositories found.'}</p>
          </div>
        ) : (
          <div className="-mx-3 divide-y divide-line/60 border-y border-line/80 bg-panel">{activeReposToShow.map((item) => renderGroupedRepoRow(item, false))}</div>
        )}
      </section>
    </div>
  )
}
