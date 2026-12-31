'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { LuChevronRight, LuFolder, LuFolderGit2, LuGithub, LuGitlab, LuGlobe, LuShieldCheck } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, ScrollArea, Spinner, Tooltip } from '@/components/sk'
import type { ManagedOAuthProviderDefinition } from '@/lib/git/platform-auth-registry'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'
import { formatRepoSourceTooltip, normalizeSnapshotKey, type RepoPulseSummarySnapshot } from '@/lib/workdesk/pulse-snapshots'

import { WorkdeskRepoListSkeleton } from './WorkdeskPulseSkeletons'
import { type RepoSidebarFilterMode, WorkdeskRepoSidebarHeader } from './WorkdeskRepoSidebarHeader'

export interface WorkdeskRepoSidebarProps {
  repos: MobileRemoteProjectItem[]
  projectFolders: string[]
  projectGroupByKey: Record<string, string>
  recentKeySet: Set<string>
  recentCount: number
  snapshots: Record<string, RepoPulseSummarySnapshot>
  scanningKeys: Set<string>
  catalogLoading: boolean
  activeRunsCount: number
  pinnedLabel: string
  pinnedIcon: React.ReactNode
  pinnedBadge?: number
  pinnedTooltip?: string
  isPinnedSelected: boolean
  selectedRepoKey?: string
  onSelectPinned: () => void
  onSelectRepo: (item: MobileRemoteProjectItem) => void
  onOpenAgentSidebar: () => void
  unauthedProvidersWithClient?: ManagedOAuthProviderDefinition[]
  authorizingId?: string | null
  onConnectOAuth?: (def: ManagedOAuthProviderDefinition) => void
  onCloseMobileDrawer?: () => void
}

/**
 * Shared `264px` grouped repository sidebar used identically across `/workdesk/overview` and `/workdesk/branches`.
 * Features default-collapsed project folders, always-visible expand/collapse all, filter dropdown, floating `GitSearchDropdown`,
 * platform source tooltips, risk badge tooltips, and sticky bottom status footer.
 */
export function WorkdeskRepoSidebar({
  repos,
  projectFolders,
  projectGroupByKey,
  recentKeySet,
  recentCount,
  snapshots,
  scanningKeys,
  catalogLoading,
  activeRunsCount,
  pinnedLabel,
  pinnedIcon,
  pinnedBadge,
  pinnedTooltip,
  isPinnedSelected,
  selectedRepoKey,
  onSelectPinned,
  onSelectRepo,
  onOpenAgentSidebar,
  unauthedProvidersWithClient = [],
  authorizingId = null,
  onConnectOAuth,
  onCloseMobileDrawer,
}: WorkdeskRepoSidebarProps) {
  const t = useT()
  const [sidebarQuery, setSidebarQuery] = useState('')
  const [filterMode, setFilterMode] = useState<RepoSidebarFilterMode>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set())
  const [focusFlashKey, setFocusFlashKey] = useState<string | null>(null)
  const [pendingFocus, setPendingFocus] = useState<{ repoKey: string; nonce: number } | null>(null)
  const sidebarRootRef = useRef<HTMLElement>(null)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!pendingFocus) return
    const raf = window.requestAnimationFrame(() => {
      const container = sidebarRootRef.current
      if (!container) return
      const target = container.querySelector<HTMLElement>(`[data-workdesk-repo-key="${CSS.escape(pendingFocus.repoKey)}"]`)
      if (target) {
        target.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
        setFocusFlashKey(pendingFocus.repoKey)
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        flashTimerRef.current = setTimeout(() => setFocusFlashKey(null), 1200)
      }
      setPendingFocus(null)
    })
    return () => window.cancelAnimationFrame(raf)
  }, [pendingFocus])

  const getRepoFlaggedCount = (item: MobileRemoteProjectItem): number | undefined => {
    const key = normalizeSnapshotKey(item.httpsUrl || item.repoKey || item.fullPath)
    const snap = snapshots[key]
    if (snap) return snap.errorCount + snap.warnCount
    return item.flaggedCount
  }

  const filteredRepos = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase()
    return repos.filter((r) => {
      const key = normalizeSnapshotKey(r.httpsUrl || r.repoKey || r.fullPath)
      if (filterMode === 'flagged' && (getRepoFlaggedCount(r) ?? 0) <= 0) return false
      if (filterMode === 'recent' && !recentKeySet.has(key)) return false
      if (!q) return true
      return r.name.toLowerCase().includes(q) || r.fullPath.toLowerCase().includes(q)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterMode, recentKeySet, repos, sidebarQuery, snapshots])

  const repoGroups = useMemo(() => {
    const buckets = new Map<string, MobileRemoteProjectItem[]>()
    const ungrouped: MobileRemoteProjectItem[] = []
    for (const item of filteredRepos) {
      const urlKey = normalizeSnapshotKey(item.httpsUrl || item.repoKey || item.fullPath)
      const g = projectGroupByKey[urlKey] || projectGroupByKey[normalizeSnapshotKey(item.id)] || projectGroupByKey[normalizeSnapshotKey(item.repoKey)] || ''
      if (g) {
        const list = buckets.get(g) || []
        list.push(item)
        buckets.set(g, list)
      } else {
        ungrouped.push(item)
      }
    }
    if (buckets.size === 0) return null
    const order = new Map(projectFolders.map((name, idx) => [name, idx]))
    const named = Array.from(buckets.entries()).sort(([a], [b]) => {
      const ai = order.has(a) ? order.get(a)! : Number.MAX_SAFE_INTEGER
      const bi = order.has(b) ? order.get(b)! : Number.MAX_SAFE_INTEGER
      if (ai !== bi) return ai - bi
      return a.localeCompare(b)
    })
    if (ungrouped.length > 0) named.push(['', ungrouped])
    return named
  }, [filteredRepos, projectFolders, projectGroupByKey])

  const allGroupKeys = useMemo(() => (repoGroups ? repoGroups.map(([name]) => name || '__ungrouped__') : []), [repoGroups])
  const allGroupsExpanded = allGroupKeys.length > 0 && allGroupKeys.every((k) => expandedGroups.has(k))

  const handleToggleAllGroups = () => {
    if (allGroupKeys.length === 0) return
    setExpandedGroups(allGroupsExpanded ? new Set() : new Set(allGroupKeys))
  }

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const selectedRepoItem = useMemo(
    () => (!isPinnedSelected && selectedRepoKey ? repos.find((r) => r.repoKey === selectedRepoKey) : undefined),
    [isPinnedSelected, repos, selectedRepoKey]
  )

  const handleFocusSelectedRepo = () => {
    if (!selectedRepoItem) return
    const isVisible = filteredRepos.some((r) => r.repoKey === selectedRepoItem.repoKey)
    if (!isVisible) {
      setFilterMode('all')
      setSidebarQuery('')
    }
    const urlKey = normalizeSnapshotKey(selectedRepoItem.httpsUrl || selectedRepoItem.repoKey || selectedRepoItem.fullPath)
    const groupName =
      projectGroupByKey[urlKey] || projectGroupByKey[normalizeSnapshotKey(selectedRepoItem.id)] || projectGroupByKey[normalizeSnapshotKey(selectedRepoItem.repoKey)] || ''
    const hasAnyGrouped = repos.some((item) => {
      const uk = normalizeSnapshotKey(item.httpsUrl || item.repoKey || item.fullPath)
      return Boolean(projectGroupByKey[uk] || projectGroupByKey[normalizeSnapshotKey(item.id)] || projectGroupByKey[normalizeSnapshotKey(item.repoKey)])
    })
    if (hasAnyGrouped) {
      const gKey = groupName || '__ungrouped__'
      setExpandedGroups((prev) => {
        if (prev.has(gKey)) return prev
        const next = new Set(prev)
        next.add(gKey)
        return next
      })
    }
    setPendingFocus((prev) => ({ repoKey: selectedRepoItem.repoKey, nonce: (prev?.nonce ?? 0) + 1 }))
  }

  const renderRepoRow = (item: MobileRemoteProjectItem) => {
    const Icon = item.provider === 'github' ? LuGithub : LuGitlab
    const normKey = normalizeSnapshotKey(item.httpsUrl || item.repoKey || item.fullPath)
    const flagged = getRepoFlaggedCount(item) ?? 0
    const isScanning = scanningKeys.has(normKey)
    const isSelected = !isPinnedSelected && selectedRepoKey === item.repoKey
    const isFlashing = focusFlashKey === item.repoKey

    const snap = snapshots[normKey]
    let badgeTip = `${t('gitAgent.mobileHomeSummaryFlagged') || 'Flagged'}: ${flagged}`
    if (snap) {
      const parts: string[] = []
      if (snap.errorCount > 0) parts.push((t('gitAgent.workdeskTooltipErrorCount') || 'High risk: {count}').replace('{count}', String(snap.errorCount)))
      if (snap.warnCount > 0) parts.push((t('gitAgent.workdeskTooltipWarnCount') || 'Needs attention: {count}').replace('{count}', String(snap.warnCount)))
      if (parts.length > 0) badgeTip = parts.join(' · ')
    }

    return (
      <button
        key={item.repoKey}
        type="button"
        onClick={() => onSelectRepo(item)}
        data-workdesk-repo-key={item.repoKey}
        data-testid={`workdesk-overview-repo-${item.name}`}
        className={cn(
          'flex h-8 w-full items-center justify-between gap-2 rounded-md px-1 text-left transition-colors',
          isSelected ? 'lg:bg-accent/12 lg:text-ink lg:font-semibold hover:bg-accent/15' : 'text-ink-muted hover:bg-panel-2/70 hover:text-ink',
          isFlashing && 'ring-2 ring-inset ring-accent/55'
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Tooltip content={formatRepoSourceTooltip(item.provider, item.httpsUrl || item.fullPath, item.host)} placement="top">
            <span className="inline-flex shrink-0 items-center">
              <Icon className={cn('size-3.5 shrink-0', item.provider === 'github' ? 'text-ink-soft' : 'text-accent')} aria-hidden="true" />
            </span>
          </Tooltip>
          <span className="truncate font-mono text-xs">{item.name}</span>
        </div>
        {isScanning ? (
          <Spinner className="size-2.5 shrink-0 text-ink-soft/70" />
        ) : flagged > 0 ? (
          <Tooltip content={badgeTip} placement="top">
            <span
              className={cn(
                'inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded px-1 font-mono text-[10px] font-semibold tabular-nums',
                isSelected ? 'bg-accent/20 text-accent' : 'bg-warn/15 text-warn'
              )}
            >
              {flagged}
            </span>
          </Tooltip>
        ) : null}
      </button>
    )
  }

  return (
    <aside ref={sidebarRootRef} className="flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-panel lg:w-[264px] lg:flex-none lg:border-r lg:border-line">
      <WorkdeskRepoSidebarHeader
        totalCount={repos.length}
        visibleCount={filteredRepos.length}
        filterMode={filterMode}
        onFilterModeChange={setFilterMode}
        filterOpen={filterOpen}
        onFilterOpenChange={setFilterOpen}
        query={sidebarQuery}
        onQueryChange={setSidebarQuery}
        hasGroups={Boolean(repoGroups && repoGroups.length > 0)}
        allGroupsExpanded={allGroupsExpanded}
        onToggleAllGroups={handleToggleAllGroups}
        hasSelectedRepo={Boolean(selectedRepoItem)}
        onFocusSelectedRepo={handleFocusSelectedRepo}
        onCloseMobileDrawer={onCloseMobileDrawer}
      />

      {/* Pinned Global Overview Entry (available on both PC and Mobile drill-down) */}
      <div className="shrink-0 border-b border-line/60 px-2 py-1.5">
        <button
          type="button"
          onClick={onSelectPinned}
          data-testid="workdesk-overview-all-repos-btn"
          className={cn(
            'flex h-8 w-full items-center justify-between gap-2 rounded-md px-1 text-left transition-colors',
            isPinnedSelected ? 'bg-accent/12 font-semibold text-ink hover:bg-accent/15' : 'text-ink-muted hover:bg-panel-2/70 hover:text-ink'
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {pinnedIcon}
            <span className="truncate text-xs">{pinnedLabel}</span>
          </span>
          {pinnedBadge && pinnedBadge > 0 ? (
            <Tooltip content={pinnedTooltip || String(pinnedBadge)} placement="top">
              <span
                className={cn(
                  'inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded px-1 font-mono text-[10px] font-semibold tabular-nums',
                  isPinnedSelected ? 'bg-accent/20 text-accent' : 'bg-warn/15 text-warn'
                )}
              >
                {pinnedBadge}
              </span>
            </Tooltip>
          ) : null}
        </button>
      </div>

      {unauthedProvidersWithClient.length > 0 && onConnectOAuth ? (
        <div className="mx-3 my-2 flex shrink-0 flex-col gap-1.5 rounded-lg border border-accent/30 bg-accent/[0.06] p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
            <LuShieldCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span>OAuth</span>
          </div>
          {unauthedProvidersWithClient.map((def) => (
            <Button
              key={def.id}
              type="button"
              variant="accent"
              size="sm"
              loading={authorizingId === def.id}
              onClick={() => onConnectOAuth(def)}
              className="h-7 w-full justify-center text-[11px]"
            >
              <LuGlobe className="size-3 shrink-0" aria-hidden="true" />
              <span>{def.displayName}</span>
            </Button>
          ))}
        </div>
      ) : null}

      <ScrollArea className="min-h-0 flex-1" scrollClassName="px-2 py-1.5 pb-4">
        {catalogLoading && filteredRepos.length === 0 ? (
          <WorkdeskRepoListSkeleton />
        ) : !catalogLoading && filteredRepos.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-3 py-10 text-center">
            <LuFolderGit2 className="size-5 text-ink-soft" aria-hidden="true" />
            <p className="m-0 text-xs text-ink-soft">{t('gitAgent.mobileHomeEmptyRepos') || 'No matching repositories found.'}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {!repoGroups
              ? filteredRepos.map(renderRepoRow)
              : repoGroups.map(([groupName, items]) => {
                  const gKey = groupName || '__ungrouped__'
                  const collapsed = sidebarQuery.trim().length === 0 && !expandedGroups.has(gKey)
                  const label = groupName || t('gitAgent.workdeskSidebarUngrouped') || 'Ungrouped'
                  return (
                    <div key={gKey} className="mb-1 flex flex-col gap-0.5" data-testid={`workdesk-repo-group-${gKey}`}>
                      <button
                        type="button"
                        onClick={() => toggleGroup(gKey)}
                        aria-expanded={!collapsed}
                        className="flex h-6 w-full items-center justify-between gap-1.5 rounded px-1 text-[11px] font-semibold text-ink-soft transition-colors hover:bg-panel-2/60 hover:text-ink"
                      >
                        <span className="flex min-w-0 items-center gap-1">
                          <LuChevronRight className={cn('size-3 shrink-0 transition-transform duration-150 ease-out', !collapsed && 'rotate-90')} aria-hidden="true" />
                          <LuFolder className="size-3 shrink-0 text-accent/80" aria-hidden="true" />
                          <span className="truncate">{label}</span>
                        </span>
                        <Tooltip
                          content={(t('gitAgent.workdeskTipGroupRepoCount') || '{count} repositories in this folder').replace('{count}', String(items.length))}
                          placement="right"
                        >
                          <span className="shrink-0 cursor-default font-mono text-[10px] font-normal tabular-nums text-ink-soft">{items.length}</span>
                        </Tooltip>
                      </button>
                      {collapsed ? null : <div className="workdesk-tree-expand flex flex-col gap-0.5 pl-2">{items.map(renderRepoRow)}</div>}
                    </div>
                  )
                })}
          </div>
        )}
      </ScrollArea>

      <div className="flex h-9 shrink-0 items-center justify-between border-t border-line bg-panel-2/40 px-3 text-[11px] text-ink-soft tabular-nums">
        <Tooltip content={t('gitAgent.workdeskTooltipRecentInspectedFooter') || 'Recently opened or inspected repositories.'} placement="top">
          <span className="cursor-default">
            {t('gitAgent.mobileHomeSummaryInspected') || 'Inspected'} {recentCount}
          </span>
        </Tooltip>
        <Tooltip content={t('gitAgent.workdeskTooltipRunningAgentsFooter') || 'Click to open the Yggi sidebar and view active Agent runs.'} placement="top">
          <button
            type="button"
            onClick={onOpenAgentSidebar}
            className={cn('inline-flex items-center gap-1 transition-colors hover:text-ink', activeRunsCount > 0 && 'font-medium text-accent')}
          >
            <span>
              {t('gitAgent.workdeskActiveRunsHeading') || 'Running Agents'} {activeRunsCount}
            </span>
          </button>
        </Tooltip>
      </div>
    </aside>
  )
}
