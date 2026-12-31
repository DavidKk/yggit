'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import React, { Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { LuActivity, LuClipboardCheck, LuGitBranch, LuPanelLeft, LuPanelLeftClose } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { WorkdeskHeaderSwitcher } from '@/components/workdesk/WorkdeskHeaderSwitcher'
import { useGitDriver } from '@/lib/git/driver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import { cn } from '@/lib/utils'
import { buildWorkdeskTabHref, parseWorkdeskSlug, parseWorkdeskTabFromPath, type WorkdeskTab } from '@/lib/workdesk/pulse-routes'

export interface WorkdeskTabNavProps {
  activeTab: WorkdeskTab
  repoSlug?: string
  remoteUrl?: string
  branch?: string
  riskCount?: number
  mobileReposOpen?: boolean
  onToggleMobileRepos?: () => void
  className?: string
}

/**
 * Single-layer path-based underline navigation shared by PC and Mobile Workdesk views.
 * Engineered for zero layout shift and smooth sliding indicator feedback:
 * - Mounted once in persistent `/workdesk/layout.tsx` (never unmounts on tab switch).
 * - Each tab reserves its `font-semibold` width via a stacked invisible sizer so active state never nudges siblings.
 * - Single animated bottom bar glides smoothly to the hovered tab and returns to the active tab on mouse leave.
 * - Optional `All Projects` link sits outside the centered 3-tab group so entering/leaving a repo never shifts tabs.
 */
export function WorkdeskTabNav({ activeTab, repoSlug, remoteUrl, branch, mobileReposOpen = false, onToggleMobileRepos, className }: WorkdeskTabNavProps) {
  const t = useT()
  const { mode } = useGitDriver()
  const inWorkspaceHeader = useInWorkspaceHeader()

  const [hoveredTab, setHoveredTab] = useState<WorkdeskTab | null>(null)
  const [groupNode, setGroupNode] = useState<HTMLDivElement | null>(null)
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({ left: 0, width: 0, ready: false })
  const desktopTabRefs = useRef<Partial<Record<WorkdeskTab, HTMLAnchorElement | null>>>({})

  const tabs: Array<{ id: WorkdeskTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    {
      id: 'overview',
      label: t('gitAgent.workdeskTabOverview') || 'Overview',
      icon: LuActivity,
    },
    {
      id: 'branches',
      label: t('gitAgent.workdeskTabBranches') || 'Branches',
      icon: LuGitBranch,
    },
    {
      id: 'risks',
      label: t('gitAgent.workdeskTabRisks') || 'Inspections',
      icon: LuClipboardCheck,
    },
  ]

  const indicatorTab = hoveredTab ?? activeTab

  const measureIndicator = useCallback(() => {
    const el = desktopTabRefs.current[indicatorTab]
    if (!el) return
    const inset = 6
    const nextLeft = el.offsetLeft + inset
    const nextWidth = Math.max(0, el.offsetWidth - inset * 2)
    setIndicator((prev) => (prev.left === nextLeft && prev.width === nextWidth && prev.ready ? prev : { left: nextLeft, width: nextWidth, ready: true }))
  }, [indicatorTab])

  useLayoutEffect(() => {
    if (!inWorkspaceHeader || !groupNode) return
    measureIndicator()
    const raf = window.requestAnimationFrame(() => measureIndicator())
    if (typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(raf)
    }
    const observer = new ResizeObserver(() => measureIndicator())
    observer.observe(groupNode)
    return () => {
      window.cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [groupNode, inWorkspaceHeader, measureIndicator])

  const renderTabLinks = (compactMobile: boolean) =>
    tabs.map((tab) => {
      const Icon = tab.icon
      const isActive = activeTab === tab.id
      const isTarget = !compactMobile && indicatorTab === tab.id
      const href = buildWorkdeskTabHref(tab.id, { repoSlug, remoteUrl, branch, mode })
      return (
        <Link
          key={tab.id}
          ref={
            compactMobile
              ? undefined
              : (node) => {
                  desktopTabRefs.current[tab.id] = node
                }
          }
          href={href}
          data-testid={compactMobile ? `workdesk-tab-${tab.id}-mobile` : `workdesk-tab-${tab.id}`}
          aria-current={isActive ? 'page' : undefined}
          onMouseEnter={compactMobile ? undefined : () => setHoveredTab(tab.id)}
          onFocus={compactMobile ? undefined : () => setHoveredTab(tab.id)}
          onBlur={compactMobile ? undefined : () => setHoveredTab(null)}
          className={cn(
            'relative inline-flex shrink-0 items-center justify-center gap-1.5 px-2 text-xs whitespace-nowrap transition-colors',
            compactMobile ? 'h-9 flex-1 text-[11px]' : 'h-11 px-3',
            compactMobile && isActive && 'after:absolute after:inset-x-1.5 after:bottom-0 after:h-[2px] after:rounded-t-full after:bg-accent',
            isActive ? 'font-semibold text-ink' : isTarget ? 'font-medium text-ink' : 'font-medium text-ink-soft hover:text-ink'
          )}
        >
          <Icon className={cn('size-3.5 shrink-0 transition-colors', isActive || isTarget ? 'text-accent' : 'text-ink-soft/80')} aria-hidden="true" />
          <span className="inline-grid text-center">
            <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-semibold">
              {tab.label}
            </span>
            <span className="col-start-1 row-start-1 truncate">{tab.label}</span>
          </span>
        </Link>
      )
    })

  return (
    <>
      {/* PC (`>= md`): Workdesk switcher locked left; 3 tabs centered against the true page viewport (`lg:left-1/2`) */}
      {inWorkspaceHeader ? (
        <WorkspaceHeaderSlot>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {onToggleMobileRepos ? (
              <button
                type="button"
                onClick={onToggleMobileRepos}
                data-testid="workdesk-tablet-repos-toggle-btn"
                aria-label={t('gitAgent.workdeskMobileOpenRepos') || 'Switch repository'}
                aria-pressed={mobileReposOpen}
                className={cn(
                  'hidden size-7 shrink-0 items-center justify-center rounded-md border transition-colors md:inline-flex lg:hidden',
                  mobileReposOpen ? 'border-accent/40 bg-accent/12 text-accent' : 'border-line bg-panel text-ink-soft hover:bg-panel-2 hover:text-ink'
                )}
              >
                {mobileReposOpen ? <LuPanelLeftClose className="size-3.5" aria-hidden="true" /> : <LuPanelLeft className="size-3.5" aria-hidden="true" />}
              </button>
            ) : null}
            <div className="hidden min-w-0 shrink-0 items-center justify-start lg:flex">
              <WorkdeskHeaderSwitcher />
            </div>
            <nav
              aria-label="Workdesk views"
              data-testid="workdesk-tab-nav"
              className="hidden flex-1 items-center justify-center md:flex lg:flex-none lg:absolute lg:inset-y-0 lg:left-1/2 lg:z-10 lg:-translate-x-1/2"
            >
              <div ref={setGroupNode} onMouseLeave={() => setHoveredTab(null)} className="relative flex items-center gap-1">
                {renderTabLinks(false)}
                {/* Single sliding active/hover indicator bar */}
                <span
                  aria-hidden="true"
                  data-testid="workdesk-tab-indicator"
                  style={{
                    width: `${indicator.width}px`,
                    transform: `translate3d(${indicator.left}px, 0, 0)`,
                    opacity: indicator.ready ? 1 : 0,
                  }}
                  className="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-t-full bg-accent transition-[transform,width,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                />
              </div>
            </nav>
          </div>
        </WorkspaceHeaderSlot>
      ) : null}

      {/* Mobile (`< md`): Left repo sidebar toggle + 3-column underline tabs (replaces redundant drill-back bar) */}
      <nav
        aria-label="Workdesk views"
        data-testid="workdesk-tab-nav-mobile"
        className={cn('flex shrink-0 items-center gap-1 border-b border-line bg-panel-2/50 px-2 backdrop-blur-xs', inWorkspaceHeader && 'md:hidden', className)}
      >
        {onToggleMobileRepos ? (
          <>
            <button
              type="button"
              onClick={onToggleMobileRepos}
              data-testid="workdesk-mobile-repos-toggle-btn"
              aria-label={t('gitAgent.workdeskMobileOpenRepos') || 'Switch repository'}
              aria-pressed={mobileReposOpen}
              className={cn(
                'inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors',
                mobileReposOpen ? 'bg-accent/15 text-accent' : 'text-ink-soft hover:bg-panel-2 hover:text-ink'
              )}
            >
              {mobileReposOpen ? <LuPanelLeftClose className="size-4" aria-hidden="true" /> : <LuPanelLeft className="size-4" aria-hidden="true" />}
            </button>
            <span className="h-4 w-px shrink-0 bg-line/80" aria-hidden="true" />
          </>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center">{renderTabLinks(true)}</div>
      </nav>
    </>
  )
}

function WorkdeskPersistentTabNavInner({ mobileReposOpen, onToggleMobileRepos }: { mobileReposOpen?: boolean; onToggleMobileRepos?: () => void }) {
  const pathname = usePathname() || ''
  const searchParams = useSearchParams()
  const activeTab = parseWorkdeskTabFromPath(pathname) || 'overview'

  const logical = stripLocalPrefix(pathname)
  const parts = logical.split('/').filter(Boolean)
  const isPulseTab = parts[0] === 'workdesk' && (parts[1] === 'overview' || parts[1] === 'risks' || parts[1] === 'branches')
  const slugParts = isPulseTab ? parts.slice(2) : []
  const remoteParam = searchParams.get('remote') || undefined
  const branchParam = searchParams.get('branch') || undefined
  const parsed = slugParts.length > 0 ? parseWorkdeskSlug(activeTab, slugParts, remoteParam) : null

  return (
    <WorkdeskTabNav
      activeTab={activeTab}
      repoSlug={parsed?.repoSlug}
      remoteUrl={parsed?.remoteUrl || remoteParam}
      branch={branchParam}
      mobileReposOpen={mobileReposOpen}
      onToggleMobileRepos={onToggleMobileRepos}
    />
  )
}

function WorkdeskPersistentTabNavFallback({ mobileReposOpen, onToggleMobileRepos }: { mobileReposOpen?: boolean; onToggleMobileRepos?: () => void }) {
  const pathname = usePathname() || ''
  const activeTab = parseWorkdeskTabFromPath(pathname) || 'overview'
  return <WorkdeskTabNav activeTab={activeTab} mobileReposOpen={mobileReposOpen} onToggleMobileRepos={onToggleMobileRepos} />
}

/**
 * Route-aware wrapper mounted in `/workdesk/layout.tsx` and `/local/workdesk/layout.tsx`
 * so the navigation bar stays mounted across all Workdesk route transitions with zero reflow.
 */
export function WorkdeskPersistentTabNav({ mobileReposOpen, onToggleMobileRepos }: { mobileReposOpen?: boolean; onToggleMobileRepos?: () => void } = {}) {
  return (
    <Suspense fallback={<WorkdeskPersistentTabNavFallback mobileReposOpen={mobileReposOpen} onToggleMobileRepos={onToggleMobileRepos} />}>
      <WorkdeskPersistentTabNavInner mobileReposOpen={mobileReposOpen} onToggleMobileRepos={onToggleMobileRepos} />
    </Suspense>
  )
}
