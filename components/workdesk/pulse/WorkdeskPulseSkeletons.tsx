'use client'

import React from 'react'

import { Skeleton, SkeletonRegion } from '@/components/sk'
import { cn } from '@/lib/utils'

const REPO_NAME_WIDTHS = ['w-24', 'w-32', 'w-20', 'w-36', 'w-28', 'w-24', 'w-30', 'w-16', 'w-28', 'w-32']
const FULL_PATH_WIDTHS = ['w-[68%]', 'w-[54%]', 'w-[76%]', 'w-[60%]', 'w-[72%]', 'w-[48%]', 'w-[64%]', 'w-[58%]']
const DIFF_LINE_WIDTHS = ['w-[58%]', 'w-[74%]', 'w-[42%]', 'w-[86%]', 'w-[63%]', 'w-[35%]', 'w-[79%]', 'w-[52%]', 'w-[68%]', 'w-[46%]', 'w-[71%]', 'w-[39%]']

/**
 * Compact folder-group skeleton matching the default-collapsed `WorkdeskRepoSidebar` state.
 */
export function WorkdeskRepoListSkeleton({ rows = 5, label = 'Loading repositories' }: { rows?: number; label?: string }) {
  return (
    <SkeletonRegion label={label} className="flex flex-col gap-1 px-2 py-1.5">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="flex h-6 items-center justify-between gap-1.5 rounded px-1">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Skeleton className="size-3 shrink-0 rounded-sm" />
            <Skeleton className="size-3 shrink-0 rounded-sm" />
            <Skeleton className={cn('h-3', REPO_NAME_WIDTHS[idx % REPO_NAME_WIDTHS.length])} />
          </div>
          <Skeleton className="h-2.5 w-4 shrink-0" />
        </div>
      ))}
    </SkeletonRegion>
  )
}

/**
 * Global `/workdesk/branches` repository directory skeleton.
 */
export function WorkdeskBranchesCatalogSkeleton({ rows = 8, label = 'Loading repositories' }: { rows?: number; label?: string }) {
  return (
    <SkeletonRegion label={label} className="-mx-3 divide-y divide-line/60 border-y border-line/80 bg-panel lg:mx-0 lg:overflow-hidden lg:rounded-lg lg:border">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="flex flex-col gap-1.5 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Skeleton className="size-3.5 shrink-0 rounded-sm" />
            <Skeleton className={cn('h-3', FULL_PATH_WIDTHS[idx % FULL_PATH_WIDTHS.length])} />
          </div>
          <div className="flex items-center gap-2 pl-5">
            <Skeleton className="h-2.5 w-14" />
            <Skeleton className="h-2.5 w-24" />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  )
}

/**
 * Mobile home grouped repository list skeleton (`MobilePulseHome`).
 */
export function MobilePulseHomeSkeleton({ rows = 6, label = 'Loading repositories' }: { rows?: number; label?: string }) {
  return (
    <SkeletonRegion label={label} className="-mx-3 divide-y divide-line/60 border-y border-line/80 bg-panel">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="flex items-start justify-between gap-2 px-3 py-2.5">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <Skeleton className="size-3.5 shrink-0 rounded-sm" />
              <Skeleton className={cn('h-3', FULL_PATH_WIDTHS[idx % FULL_PATH_WIDTHS.length])} />
            </div>
            <div className="flex items-center gap-2 pl-5">
              <Skeleton className="h-2.5 w-16" />
              <Skeleton className="h-2.5 w-20" />
            </div>
          </div>
          {idx % 2 === 0 ? <Skeleton className="mt-0.5 h-4 w-6 shrink-0 rounded" /> : null}
        </div>
      ))}
    </SkeletonRegion>
  )
}

/**
 * Rounded card list skeleton for the mobile project switcher drawer.
 */
export function MobileProjectSwitcherListSkeleton({ rows = 6, label = 'Loading repositories' }: { rows?: number; label?: string }) {
  return (
    <SkeletonRegion label={label} className="divide-y divide-line/60 overflow-hidden rounded-xl border border-line/85 bg-panel shadow-2xs">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="flex items-center justify-between gap-2 px-3 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Skeleton className="size-3.5 shrink-0 rounded-sm" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className={cn('h-3', REPO_NAME_WIDTHS[idx % REPO_NAME_WIDTHS.length])} />
              <Skeleton className={cn('h-2.5', FULL_PATH_WIDTHS[idx % FULL_PATH_WIDTHS.length])} />
            </div>
          </div>
          <Skeleton className="h-4 w-10 shrink-0 rounded" />
        </div>
      ))}
    </SkeletonRegion>
  )
}

/**
 * Executive repository pulse detail skeleton mirroring `WorkdeskOverviewDetail` to prevent layout shift.
 */
export function WorkdeskOverviewDetailSkeleton({ label = 'Loading repository overview' }: { label?: string }) {
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
      <SkeletonRegion label={label} className="mx-auto flex w-full max-w-[1160px] flex-col gap-4 px-4 pt-5 pb-28 sm:px-6 lg:px-7">
        {/* Header: repo title + branch chip + path + commit graph button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="size-4.5 rounded-sm" />
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-6 w-20 rounded-md" />
            </div>
            <Skeleton className="mt-2 h-3 w-72 max-w-[85%]" />
          </div>
          <Skeleton className="hidden h-8 w-28 shrink-0 rounded-md lg:block" />
        </div>

        {/* 4-KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="rounded-xl border border-line bg-panel px-4 py-3 shadow-2xs">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="mt-2.5 h-6 w-16" />
            </div>
          ))}
        </div>

        {/* One-line Executive Callout */}
        <div className="flex items-center gap-2 rounded-lg border border-accent/20 bg-accent/[0.06] px-3.5 py-2.5">
          <Skeleton className="size-3.5 shrink-0 rounded-full" />
          <Skeleton className="h-3 w-[68%] max-w-lg" />
        </div>

        {/* Primary Card: Flagged Risks Table */}
        <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-4 w-6 rounded" />
            </div>
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-6 w-14 rounded-md" />
              <Skeleton className="h-6 w-16 rounded-md" />
              <Skeleton className="h-6 w-16 rounded-md" />
            </div>
          </div>
          <div className="divide-y divide-line/60">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Skeleton className="mt-0.5 h-5 w-14 shrink-0 rounded-md" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Skeleton className={cn('h-3.5', FULL_PATH_WIDTHS[idx % FULL_PATH_WIDTHS.length])} />
                    <Skeleton className="h-2.5 w-[45%]" />
                  </div>
                </div>
                <Skeleton className="h-3 w-14 shrink-0" />
              </div>
            ))}
          </div>
        </div>

        {/* Squarified Capability Treemap Landscape Skeleton */}
        <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-4 py-2.5">
            <div className="flex items-center gap-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-4 w-5 rounded" />
            </div>
            <Skeleton className="h-7 w-32 rounded-md" />
          </div>
          <div className="grid h-[332px] grid-cols-12 grid-rows-2 gap-2 p-3">
            <Skeleton className="col-span-5 row-span-2 h-full w-full rounded-lg" />
            <Skeleton className="col-span-4 row-span-1 h-full w-full rounded-lg" />
            <Skeleton className="col-span-3 row-span-1 h-full w-full rounded-lg" />
            <Skeleton className="col-span-3 row-span-1 h-full w-full rounded-lg" />
            <Skeleton className="col-span-2 row-span-1 h-full w-full rounded-lg" />
            <Skeleton className="col-span-2 row-span-1 h-full w-full rounded-lg" />
          </div>
        </div>
      </SkeletonRegion>
    </div>
  )
}

/**
 * Code slice diff skeleton mirroring `MobileEvidenceVerifier` hunk layout.
 */
export function MobileEvidenceSkeleton({ lines = 12, label = 'Loading code evidence' }: { lines?: number; label?: string }) {
  return (
    <SkeletonRegion label={label} className="flex flex-1 flex-col bg-panel">
      <div className="flex items-center gap-2 border-b border-line/60 bg-panel-2/50 px-3 py-1.5">
        <Skeleton className="h-2.5 w-44 max-w-[70%]" />
      </div>
      <div className="flex flex-col gap-1 py-2">
        {Array.from({ length: lines }).map((_, idx) => (
          <div key={idx} className="flex items-center gap-3 px-3 py-1">
            <Skeleton className="h-3 w-7 shrink-0 opacity-60" />
            <Skeleton className={cn('h-3', DIFF_LINE_WIDTHS[idx % DIFF_LINE_WIDTHS.length])} />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  )
}

/**
 * Permanent Risk Radar List skeleton mirroring `WorkdeskRisksTab` (`/workdesk/risks/<repo>`).
 */
export function WorkdeskRisksSkeleton({ label = 'Loading risk signals' }: { hasCommit?: boolean; label?: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line/70 bg-panel px-3 lg:hidden">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-3 w-6" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden px-0 pt-0 pb-28 lg:px-7 lg:pt-5">
        <SkeletonRegion label={label} className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          <div className="hidden flex-wrap items-center justify-between gap-3 lg:flex">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Skeleton className="size-4.5 rounded-sm" />
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-6 w-20 rounded-md" />
              </div>
              <Skeleton className="mt-2 h-3 w-72 max-w-[85%]" />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Skeleton className="h-8 w-24 rounded-md" />
              <Skeleton className="h-8 w-28 rounded-md" />
            </div>
          </div>

          <div className="bg-panel lg:overflow-hidden lg:rounded-xl lg:border lg:border-line lg:shadow-2xs">
            <div className="hidden items-center justify-between border-b border-line/80 px-4 py-2.5 lg:flex">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-6" />
            </div>
            <div className="divide-y divide-line/60">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="flex flex-col gap-2 px-3 py-3 lg:px-4">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-4 w-16 rounded" />
                    <Skeleton className="h-3 w-12" />
                  </div>
                  <Skeleton className={cn('h-3.5', FULL_PATH_WIDTHS[idx % FULL_PATH_WIDTHS.length])} />
                  <Skeleton className="h-2.5 w-[88%]" />
                </div>
              ))}
            </div>
          </div>
        </SkeletonRegion>
      </div>
    </div>
  )
}

/**
 * 3-pane skeleton mirroring `WorkdeskBranchDetail` (`/workdesk/branches/<repo>`):
 * - Column 2 (`248px` flush `bg-panel`): `h-10` header, folders-first branch rows + flat root branches, and `h-9` sticky footer.
 * - Column 3 (`flex-1 bg-paper`): Milestone Tree card (default) OR Evidence Diff pane when `hasCommit` is true.
 */
export function WorkdeskBranchesSkeleton({ hasCommit = false, label = 'Loading branches and timeline' }: { hasCommit?: boolean; label?: string }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-paper">
      {/* Column 2: 248px flush branch sidebar skeleton */}
      <SkeletonRegion
        label={label}
        className={cn(
          'flex min-h-0 w-full flex-col overflow-hidden bg-panel lg:w-[248px] lg:flex-none lg:border-r lg:border-line',
          hasCommit ? 'hidden lg:flex' : 'flex flex-1 lg:flex-none'
        )}
      >
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <Skeleton className="size-3.5 shrink-0 rounded-sm" />
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-4 w-6 rounded" />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Skeleton className="size-5 rounded-sm" />
            <Skeleton className="size-5 rounded-sm" />
            <Skeleton className="size-5 rounded-sm" />
            <Skeleton className="size-5 rounded-sm" />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden px-2 py-1.5">
          {/* Folders first matching `/git` branch tree ordering */}
          {Array.from({ length: 2 }).map((_, idx) => (
            <div key={`folder-${idx}`} className="flex h-6 items-center justify-between gap-1.5 rounded px-1">
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <Skeleton className="size-3 shrink-0 rounded-sm" />
                <Skeleton className="size-3 shrink-0 rounded-sm" />
                <Skeleton className={cn('h-3', idx === 0 ? 'w-12' : 'w-16')} />
              </div>
              <Skeleton className="h-2.5 w-4 shrink-0" />
            </div>
          ))}
          {/* Flat root branch rows */}
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={`branch-${idx}`} className="flex h-8 items-center justify-between gap-2 rounded-md px-1">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Skeleton className="size-1.5 shrink-0 rounded-full" />
                <Skeleton className={cn('h-3', REPO_NAME_WIDTHS[idx % REPO_NAME_WIDTHS.length])} />
              </div>
              {idx < 3 ? <Skeleton className="h-2.5 w-5 shrink-0" /> : null}
            </div>
          ))}
        </div>

        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-t border-line bg-panel-2/40 px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <Skeleton className="size-3 shrink-0 rounded-sm" />
            <Skeleton className="h-3 w-16" />
          </div>
          <Skeleton className="h-2.5 w-10 shrink-0" />
        </div>
      </SkeletonRegion>

      {/* Column 3: Permanent Milestone Tree skeleton */}
      <div className={cn('min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper', hasCommit ? 'flex' : 'hidden lg:flex')}>
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-line/70 bg-panel px-3 lg:hidden">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-3 w-12" />
        </div>
        <div className="min-h-0 flex-1 overflow-hidden px-3 pt-2 pb-28 lg:px-7 lg:pt-5">
          <SkeletonRegion label={label} className="mx-auto flex w-full max-w-5xl flex-col gap-4">
            <div className="hidden flex-wrap items-center justify-between gap-3 lg:flex">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Skeleton className="size-4.5 rounded-sm" />
                  <Skeleton className="h-5 w-28" />
                  <Skeleton className="h-6 w-20 rounded-md" />
                </div>
                <Skeleton className="mt-2 h-3 w-72 max-w-[85%]" />
              </div>
              <Skeleton className="hidden h-8 w-28 shrink-0 rounded-md lg:block" />
            </div>

            <div className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
              <div className="hidden items-center justify-between border-b border-line/80 px-4 py-2.5 lg:flex">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-3 w-6" />
              </div>
              <div className="flex flex-col gap-0 px-3 py-2 lg:px-4">
                {Array.from({ length: 7 }).map((_, idx) => (
                  <div key={idx} className="flex items-stretch gap-2.5">
                    <div className="flex w-[26px] shrink-0 flex-col items-center">
                      <Skeleton className="h-3 w-px rounded-none opacity-60" />
                      <Skeleton className="size-2.5 shrink-0 rounded-full" />
                      <Skeleton className="min-h-7 w-px flex-1 rounded-none opacity-60" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {idx > 0 && idx < 4 ? <Skeleton className="h-4 w-16 shrink-0 rounded" /> : null}
                          <Skeleton className={cn('h-3.5', FULL_PATH_WIDTHS[idx % FULL_PATH_WIDTHS.length])} />
                        </div>
                        <Skeleton className="h-2.5 w-8 shrink-0" />
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Skeleton className="h-2.5 w-14" />
                          <Skeleton className="h-2.5 w-12" />
                        </div>
                        <Skeleton className="h-3 w-10 shrink-0" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </SkeletonRegion>
        </div>
      </div>
    </div>
  )
}
