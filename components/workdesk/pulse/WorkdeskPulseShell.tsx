'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import React, { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { LuClipboardCheck, LuGitBranch, LuLayers } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useAgent } from '@/lib/agent/agent-context'
import { useGitDriver } from '@/lib/git/driver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'
import { buildWorkdeskTabHref, parseWorkdeskSlug, parseWorkdeskTabFromPath } from '@/lib/workdesk/pulse-routes'
import { normalizeSnapshotKey, type RepoPulseSummarySnapshot } from '@/lib/workdesk/pulse-snapshots'

import { usePulseCapabilityWebMcp } from './usePulseCapabilityWebMcp'
import { useWorkdeskProjectCatalog } from './useWorkdeskProjectCatalog'
import { useWorkdeskPulseSnapshots } from './useWorkdeskPulseSnapshots'
import { WorkdeskRepoSidebar } from './WorkdeskRepoSidebar'
import { WorkdeskPersistentTabNav } from './WorkdeskTabNav'

export type MobileDrawerLayer = 'closed' | 'repos' | 'branches'

export interface WorkdeskPulseContextValue {
  repos: MobileRemoteProjectItem[]
  snapshots: Record<string, RepoPulseSummarySnapshot>
  snapshotsList: RepoPulseSummarySnapshot[]
  scanningKeys: Set<string>
  upsertSnapshot: (snapshot: RepoPulseSummarySnapshot) => void
  mobileLeftDrawer: MobileDrawerLayer
  openMobileDrawer: (layer: 'repos' | 'branches') => void
  closeMobileDrawer: () => void
}

const WorkdeskPulseContext = createContext<WorkdeskPulseContextValue | null>(null)

export function useWorkdeskPulseContext(): WorkdeskPulseContextValue {
  const ctx = useContext(WorkdeskPulseContext)
  if (!ctx) {
    throw new Error('useWorkdeskPulseContext must be used inside WorkdeskPulseShell')
  }
  return ctx
}

function SidebarSlot({
  children,
  mobileLeftDrawer,
  openMobileDrawer,
  closeMobileDrawer,
}: {
  children: React.ReactNode
  mobileLeftDrawer: MobileDrawerLayer
  openMobileDrawer: (layer: 'repos' | 'branches') => void
  closeMobileDrawer: () => void
}) {
  const t = useT()
  const router = useRouter()
  const pathname = usePathname() || ''
  const searchParams = useSearchParams()
  const { mode } = useGitDriver()
  const { globalActiveRuns = [], setDockMode } = useAgent()

  const activeTab = parseWorkdeskTabFromPath(pathname) || 'overview'
  const showSidebar = activeTab === 'overview' || activeTab === 'risks' || activeTab === 'branches'

  const logical = stripLocalPrefix(pathname)
  const parts = logical.split('/').filter(Boolean)
  const isPulseTab = parts[0] === 'workdesk' && (parts[1] === 'overview' || parts[1] === 'risks' || parts[1] === 'branches')
  const slugParts = isPulseTab ? parts.slice(2) : []
  const remoteParam = searchParams.get('remote') || undefined
  const parsed = slugParts.length > 0 ? parseWorkdeskSlug(activeTab, slugParts, remoteParam) : null
  const isRepoScope = Boolean(parsed?.repoSlug || remoteParam)
  // Keep global overview, branches, and inspections immediately accessible on mobile;
  // repo selector always slides in cleanly as an overlay layer below the header.
  const useMobileReposOverlay = true

  // Close mobile drawer whenever switching tabs or leaving pulse sidebar routes so the target view is immediately visible.
  useEffect(() => {
    closeMobileDrawer()
  }, [showSidebar, activeTab, closeMobileDrawer])

  const { repos, projectFolders, projectGroupByKey, recentRepos, recentKeySet, catalogLoading, authorizingId, unauthedProvidersWithClient, connectOAuth } =
    useWorkdeskProjectCatalog(showSidebar)

  const tr = useCallback((k: string) => t(k as Parameters<typeof t>[0]), [t])
  const { snapshots, snapshotsList, scanningKeys, upsertSnapshot } = useWorkdeskPulseSnapshots({
    enabled: showSidebar,
    repos,
    tr,
  })
  usePulseCapabilityWebMcp(snapshotsList, showSidebar)

  const contextValue = useMemo<WorkdeskPulseContextValue>(
    () => ({
      repos,
      snapshots,
      snapshotsList,
      scanningKeys,
      upsertSnapshot,
      mobileLeftDrawer,
      openMobileDrawer,
      closeMobileDrawer,
    }),
    [closeMobileDrawer, mobileLeftDrawer, openMobileDrawer, repos, scanningKeys, snapshots, snapshotsList, upsertSnapshot]
  )

  const isTaskDetailRoute = parts[0] === 'workdesk' && parts[1] === 'tasks'
  const lastRepoKeyRef = React.useRef<string | undefined>(undefined)

  const selectedRepoKey = useMemo(() => {
    if (!isRepoScope) {
      return isTaskDetailRoute ? lastRepoKeyRef.current : undefined
    }
    const targetNorm = normalizeSnapshotKey(remoteParam || parsed?.remoteUrl || parsed?.repoSlug || '')
    const match = repos.find((r) => normalizeSnapshotKey(r.httpsUrl || r.repoKey || r.fullPath) === targetNorm || (parsed?.repoSlug && r.repoKey.endsWith(parsed.repoSlug)))
    return match?.repoKey
  }, [isRepoScope, isTaskDetailRoute, parsed, remoteParam, repos])

  useEffect(() => {
    if (!isTaskDetailRoute) {
      lastRepoKeyRef.current = selectedRepoKey
    }
  }, [isTaskDetailRoute, selectedRepoKey])

  const totalFlagged = useMemo(() => {
    let sum = 0
    const seen = new Set<string>()
    for (const r of repos) {
      const key = normalizeSnapshotKey(r.httpsUrl || r.repoKey || r.fullPath)
      if (!key || seen.has(key)) continue
      seen.add(key)
      const snap = snapshots[key]
      const count = snap ? snap.errorCount + snap.warnCount : r.flaggedCount
      if (typeof count === 'number') sum += count
    }
    return sum
  }, [repos, snapshots])

  const abnormalBranchCount = useMemo(() => {
    let count = 0
    for (const snap of snapshotsList) {
      count += (snap.topBranches || []).filter((b) => b.health !== 'healthy').length
    }
    return count
  }, [snapshotsList])

  if (!showSidebar) {
    return <WorkdeskPulseContext.Provider value={contextValue}>{children}</WorkdeskPulseContext.Provider>
  }

  const isBranchesTab = activeTab === 'branches'
  const isInspectionsTab = activeTab === 'risks'
  const pinnedLabel = isBranchesTab
    ? t('gitAgent.workdeskGlobalBranchesLabel') || 'All Branches'
    : isInspectionsTab
      ? t('gitAgent.workdeskGlobalInspectionsLabel') || 'All Inspections'
      : t('gitAgent.workdeskGlobalOverviewLabel') || 'All Repositories'
  const pinnedIcon = isBranchesTab ? (
    <LuGitBranch className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
  ) : isInspectionsTab ? (
    <LuClipboardCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
  ) : (
    <LuLayers className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
  )
  const pinnedBadge = isBranchesTab ? abnormalBranchCount : isInspectionsTab ? undefined : totalFlagged
  const pinnedTooltip = isBranchesTab
    ? `${t('gitAgent.workdeskKpiAbnormalBranches') || 'Abnormal'}: ${abnormalBranchCount}`
    : isInspectionsTab
      ? undefined
      : `${t('gitAgent.mobileHomeSummaryFlagged') || 'Flagged'}: ${totalFlagged}`

  const isMobileReposLayerOpen = useMobileReposOverlay && mobileLeftDrawer === 'repos'

  return (
    <WorkdeskPulseContext.Provider value={contextValue}>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Persistent `264px` sidebar — statically mounted across ALL 3 tabs on PC; animated full-width Layer 1 below header on mobile */}
        <div
          data-testid="workdesk-mobile-repos-layer"
          data-open={useMobileReposOverlay ? (isMobileReposLayerOpen ? 'true' : 'false') : undefined}
          className={cn(
            'min-h-0',
            useMobileReposOverlay
              ? 'workdesk-mobile-layer absolute inset-0 z-40 flex flex-col bg-panel lg:static lg:inset-auto lg:z-auto lg:h-full lg:flex-none lg:flex-row lg:visible lg:pointer-events-auto lg:opacity-100 lg:transform-none'
              : 'flex flex-1 lg:h-full lg:flex-none'
          )}
        >
          <WorkdeskRepoSidebar
            repos={repos}
            projectFolders={projectFolders}
            projectGroupByKey={projectGroupByKey}
            recentKeySet={recentKeySet}
            recentCount={recentRepos.length}
            snapshots={snapshots}
            scanningKeys={scanningKeys}
            catalogLoading={catalogLoading}
            activeRunsCount={globalActiveRuns.length}
            pinnedLabel={pinnedLabel}
            pinnedIcon={pinnedIcon}
            pinnedBadge={pinnedBadge}
            pinnedTooltip={pinnedTooltip}
            isPinnedSelected={!isRepoScope}
            selectedRepoKey={selectedRepoKey}
            onSelectPinned={() => {
              closeMobileDrawer()
              if (isRepoScope) router.push(buildWorkdeskTabHref(activeTab, { mode }))
            }}
            onSelectRepo={(item) => {
              closeMobileDrawer()
              if (item.httpsUrl) {
                router.push(buildWorkdeskTabHref(activeTab, { repoUrl: item.httpsUrl, remoteUrl: item.httpsUrl, mode }))
              }
            }}
            onOpenAgentSidebar={() => {
              closeMobileDrawer()
              setDockMode('dock-right')
            }}
            unauthedProvidersWithClient={unauthedProvidersWithClient}
            authorizingId={authorizingId}
            onConnectOAuth={(def) => void connectOAuth(def)}
            onCloseMobileDrawer={useMobileReposOverlay ? closeMobileDrawer : undefined}
          />
        </div>

        {/* Subpage Content Pane (always mounted & visible on mobile across all 3 tabs; repo list slides over as Layer 1) */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper">{children}</div>
      </div>
    </WorkdeskPulseContext.Provider>
  )
}

const EMPTY_CONTEXT: WorkdeskPulseContextValue = {
  repos: [],
  snapshots: {},
  snapshotsList: [],
  scanningKeys: new Set(),
  upsertSnapshot: () => {},
  mobileLeftDrawer: 'closed',
  openMobileDrawer: () => {},
  closeMobileDrawer: () => {},
}

/**
 * Persistent shell mounted once in `/workdesk/layout.tsx` and `/local/workdesk/layout.tsx`.
 * Keeps both the top tab navigation AND the `264px` grouped repo sidebar mounted across subpage switches
 * so expanded folders, search filters, scroll position, and snapshot state never reset.
 */
export function WorkdeskPulseShell({ children }: { children: React.ReactNode }) {
  const [mobileLeftDrawer, setMobileLeftDrawer] = useState<MobileDrawerLayer>('closed')
  const openMobileDrawer = useCallback((layer: 'repos' | 'branches') => setMobileLeftDrawer(layer), [])
  const closeMobileDrawer = useCallback(() => setMobileLeftDrawer('closed'), [])
  const toggleMobileRepos = useCallback(() => setMobileLeftDrawer((prev) => (prev === 'repos' ? 'closed' : 'repos')), [])

  useEffect(() => {
    if (mobileLeftDrawer === 'closed') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileLeftDrawer('closed')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileLeftDrawer])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      <WorkdeskPersistentTabNav mobileReposOpen={mobileLeftDrawer === 'repos'} onToggleMobileRepos={toggleMobileRepos} />
      <Suspense fallback={<WorkdeskPulseContext.Provider value={EMPTY_CONTEXT}>{children}</WorkdeskPulseContext.Provider>}>
        <SidebarSlot mobileLeftDrawer={mobileLeftDrawer} openMobileDrawer={openMobileDrawer} closeMobileDrawer={closeMobileDrawer}>
          {children}
        </SidebarSlot>
      </Suspense>
    </div>
  )
}
