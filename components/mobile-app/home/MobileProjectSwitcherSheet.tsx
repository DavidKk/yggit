'use client'

import Link from 'next/link'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuCheck, LuChevronRight, LuFolder, LuFolderGit2, LuGitBranch, LuGithub, LuGitlab, LuLayoutDashboard, LuSearch, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Spinner, TextInput } from '@/components/sk'
import { MobileProjectSwitcherListSkeleton } from '@/components/workdesk/pulse/WorkdeskPulseSkeletons'
import { projectOpenTarget } from '@/lib/git/project-access'
import type { GitProjectView } from '@/lib/git/types'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

import { formatMobileRelativeTime, useMobileRemoteCatalog } from './useMobileRemoteCatalog'

const DISMISS_DISTANCE_PX = 72
const DISMISS_VELOCITY_PX_PER_MS = 0.45

export interface MobileProjectSwitcherSheetProps {
  open: boolean
  currentRepoUrl?: string
  activeWorkdesk?: boolean
  /** Optional catalog projects (used on /workdesk mobile so it shares the same full-screen left drawer). */
  catalogProjects?: GitProjectView[]
  folders?: string[]
  onClose: () => void
  onSelectRepo?: (item: MobileRemoteProjectItem) => void
  onOpenCatalogPath?: (path: string) => void
}

/**
 * Full-screen left-sliding mobile project switcher drawer with its own dedicated repository search box.
 * Symmetrical counterpart to `MobileAgentSidebarOverlay` (which slides full-screen from the right):
 * slides in from the left (`translateX(-100%) -> 0`) and includes a right-edge vertical drag handle
 * to swipe/drag left to dismiss.
 */
export function MobileProjectSwitcherSheet({
  open,
  currentRepoUrl,
  activeWorkdesk = false,
  catalogProjects,
  folders = [],
  onClose,
  onSelectRepo,
  onOpenCatalogPath,
}: MobileProjectSwitcherSheetProps) {
  const t = useT()
  const isCatalogMode = Array.isArray(catalogProjects)
  const [query, setQuery] = useState('')
  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [mounted, setMounted] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setMounted(true)
  }, [])
  const dragStateRef = useRef<{ active: boolean; startX: number; lastX: number; lastTime: number; velocity: number }>({
    active: false,
    startX: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
  })

  const { recentRepos, remoteRepos, loading } = useMobileRemoteCatalog({
    query,
    enabled: open && !isCatalogMode,
    perPage: 25,
  })

  useEffect(() => {
    if (!open) {
      setQuery('')
      setDragX(0)
      setDragging(false)
      dragStateRef.current.active = false
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 180)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.clearTimeout(timer)
    }
  }, [open, onClose])

  const finishDrag = (currentDx: number) => {
    const state = dragStateRef.current
    if (!state.active) return
    state.active = false
    setDragging(false)
    const shouldDismiss = currentDx <= -DISMISS_DISTANCE_PX || (state.velocity <= -DISMISS_VELOCITY_PX_PER_MS && currentDx <= -28)
    setDragX(0)
    if (shouldDismiss) onClose()
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!open) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const now = performance.now()
    dragStateRef.current = { active: true, startX: e.clientX, lastX: e.clientX, lastTime: now, velocity: 0 }
    setDragging(true)
    setDragX(0)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current
    if (!state.active) return
    const now = performance.now()
    const dt = Math.max(1, now - state.lastTime)
    state.velocity = (e.clientX - state.lastX) / dt
    state.lastX = e.clientX
    state.lastTime = now
    const dx = Math.min(0, e.clientX - state.startX)
    setDragX(dx)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const dx = Math.min(0, e.clientX - dragStateRef.current.startX)
    finishDrag(dx)
  }

  const filteredRecent = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return recentRepos
    return recentRepos.filter((r) => r.name.toLowerCase().includes(q) || r.fullPath.toLowerCase().includes(q))
  }, [query, recentRepos])

  const groupedCatalog = useMemo(() => {
    if (!isCatalogMode || !catalogProjects) return []
    const q = query.trim().toLowerCase()
    const filtered = q
      ? catalogProjects.filter((p) => {
          const name = (p.label || p.name || '').toLowerCase()
          const url = (p.httpsUrl || '').toLowerCase()
          const local = (p.localPath || '').toLowerCase()
          return name.includes(q) || url.includes(q) || local.includes(q) || (p.group || '').toLowerCase().includes(q)
        })
      : catalogProjects

    const map = new Map<string, GitProjectView[]>()
    for (const f of folders) map.set(f, [])
    for (const p of filtered) {
      const groupName = p.group || 'Projects'
      if (!map.has(groupName)) map.set(groupName, [])
      map.get(groupName)!.push(p)
    }
    return [...map.entries()].filter(([, items]) => items.length > 0)
  }, [catalogProjects, folders, isCatalogMode, query])

  const normalizedCurrent = (currentRepoUrl || '').replace(/\.git$/i, '').toLowerCase()

  const renderRemoteRow = (item: MobileRemoteProjectItem) => {
    const Icon = item.provider === 'github' ? LuGithub : LuGitlab
    const isCurrent = Boolean(normalizedCurrent && item.httpsUrl.replace(/\.git$/i, '').toLowerCase() === normalizedCurrent)
    const relTime = formatMobileRelativeTime(item.updatedAt)

    return (
      <button
        key={item.repoKey}
        type="button"
        onClick={() => {
          onSelectRepo?.(item)
          onClose()
        }}
        data-testid={`mobile-switcher-item-${item.name}`}
        className={cn('flex w-full items-center justify-between gap-2.5 px-3 py-2.5 text-left transition-colors active:bg-panel-2', isCurrent && 'bg-accent/[0.06]')}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-md border',
              isCurrent ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line/80 bg-panel-2 text-ink-soft'
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold text-ink">{item.name}</span>
              {isCurrent ? (
                <Badge tone="accent" size="mini" dot={false}>
                  {t('gitAgent.mobileSwitcherCurrentBadge') || 'Current'}
                </Badge>
              ) : null}
              {(item.flaggedCount ?? 0) > 0 ? (
                <Badge tone="warn" size="mini">
                  {item.flaggedCount}
                </Badge>
              ) : null}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[11px] text-ink-soft">
              <span className="truncate">{item.fullPath}</span>
              {item.defaultBranch ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-ink-muted">
                  <LuGitBranch className="size-2.5" aria-hidden="true" />
                  <span>{item.defaultBranch}</span>
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {relTime ? <span className="font-mono text-[10px] text-ink-soft tabular-nums">{relTime}</span> : null}
          {isCurrent ? <LuCheck className="size-4 text-accent" aria-hidden="true" /> : <LuChevronRight className="size-3.5 text-ink-soft" aria-hidden="true" />}
        </div>
      </button>
    )
  }

  const renderCatalogRow = (p: GitProjectView) => {
    const Icon = p.host === 'github' ? LuGithub : LuGitlab
    const displayName = p.label || p.name
    const hostLabel = (() => {
      try {
        return p.httpsUrl ? new URL(p.httpsUrl).hostname : p.host
      } catch {
        return p.host
      }
    })()

    return (
      <button
        key={p.id || p.httpsUrl || p.localPath}
        type="button"
        onClick={() => {
          onOpenCatalogPath?.(projectOpenTarget(p))
          onClose()
        }}
        data-testid={`mobile-switcher-item-${p.name}`}
        className="flex w-full items-center justify-between gap-2.5 px-3 py-2.5 text-left transition-colors active:bg-panel-2"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-md border border-line/80 bg-panel-2 text-ink-soft">
            <Icon className="size-3.5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-ink">{displayName}</div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-ink-soft">{hostLabel}</div>
          </div>
        </div>
        <LuChevronRight className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
      </button>
    )
  }

  if (!mounted) return null

  return createPortal(
    <div
      data-testid="mobile-project-switcher-drawer"
      role="dialog"
      aria-modal={open || undefined}
      aria-label={t('gitAgent.mobileSwitcherTitle') || 'Switch Repository'}
      aria-hidden={!open || undefined}
      style={{
        transform: open ? `translateX(${dragX}px)` : 'translateX(-100%)',
      }}
      className={cn(
        'fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-panel',
        dragging ? 'transition-none' : 'transition-transform duration-200 ease-out',
        open ? 'pointer-events-auto shadow-2xl' : 'pointer-events-none'
      )}
    >
      {/* Right-edge vertical drag handle: swipe/drag left to dismiss */}
      <div
        role="slider"
        tabIndex={open ? 0 : -1}
        aria-label={t('common.close') || 'Drag left to close switcher'}
        aria-valuemin={0}
        aria-valuemax={DISMISS_DISTANCE_PX}
        aria-valuenow={Math.min(DISMISS_DISTANCE_PX, Math.round(Math.abs(dragX)))}
        data-testid="mobile-switcher-drag-handle"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => finishDrag(0)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'ArrowLeft') onClose()
        }}
        className="absolute inset-y-0 right-0 z-50 flex w-4 touch-pan-y cursor-grab items-center justify-center pr-0.5 active:cursor-grabbing"
      >
        <span aria-hidden="true" className={cn('h-12 w-1 rounded-full transition-colors', dragging ? 'bg-accent' : 'bg-ink-soft/35')} />
      </div>

      {/* Top Header (h-11 matches MobileTopBar & AgentWorkspace) */}
      <div className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-line bg-panel-2/70 px-3 pt-[env(safe-area-inset-top)] pr-5 select-none">
        <span className="truncate text-[13px] font-semibold text-ink">{t('gitAgent.mobileSwitcherTitle') || 'Switch Repository'}</span>
        <button
          type="button"
          onClick={onClose}
          data-testid="mobile-switcher-close-btn"
          aria-label={t('common.close') || 'Close'}
          className="inline-flex size-7 items-center justify-center rounded-md text-ink-soft active:bg-[var(--overlay-08)]"
        >
          <LuX className="size-4" aria-hidden="true" />
        </button>
      </div>

      {/* Dedicated Search Input (only inside the Switcher drawer, 16px prevents iOS zoom) */}
      <div className="shrink-0 border-b border-line/70 bg-panel px-3 py-2.5 pr-5">
        <div className="relative">
          <LuSearch className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
          <TextInput
            ref={inputRef}
            unstyled
            stopKeyPropagation={false}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="mobile-switcher-search-input"
            placeholder={t('gitAgent.mobileHomeSearchPlaceholder') || 'Search remote repositories…'}
            className="h-9 w-full rounded-lg border border-line/90 bg-paper pr-8 pl-8.5 text-[16px] text-ink outline-none placeholder:text-xs placeholder:text-ink-soft focus:border-accent"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('common.clear') || 'Clear'}
              className="absolute top-1/2 right-2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded text-ink-soft active:bg-panel-2"
            >
              <LuX className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto bg-paper/60 px-3 py-3 pr-5 pb-[max(24px,env(safe-area-inset-bottom))]">
        {/* Workdesk / Repository Pulse switcher row (keeps both clearly separate yet one tap away) */}
        <div className="flex flex-col gap-1.5">
          <Link
            href="/workdesk"
            onClick={onClose}
            data-testid="mobile-switcher-workdesk-link"
            className={cn(
              'flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 shadow-2xs transition-colors active:bg-panel-2',
              activeWorkdesk ? 'border-accent/40 bg-accent/[0.08]' : 'border-line/85 bg-panel'
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-7 shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/10 text-accent">
                <LuLayoutDashboard className="size-3.5" aria-hidden="true" />
              </div>
              <span className="truncate text-xs font-semibold text-ink">{t('workdesk.topbarTitle') || 'Workdesk'}</span>
            </div>
            {activeWorkdesk ? (
              <LuCheck className="size-4 shrink-0 text-accent" aria-hidden="true" />
            ) : (
              <LuChevronRight className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
            )}
          </Link>
        </div>

        {/* Mode A: Catalog Projects (used on /workdesk mobile) */}
        {isCatalogMode ? (
          groupedCatalog.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-line/70 bg-panel/70 px-4 py-8 text-center">
              <LuFolderGit2 className="size-5 text-ink-soft" aria-hidden="true" />
              <p className="m-0 text-xs text-ink-soft">{t('gitAgent.mobileHomeEmptyRepos') || 'No matching remote repositories found.'}</p>
            </div>
          ) : (
            groupedCatalog.map(([groupName, items]) => (
              <section key={groupName} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between px-0.5">
                  <h4 className="m-0 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">
                    <LuFolder className="size-3 text-accent" aria-hidden="true" />
                    <span className="truncate">{groupName}</span>
                  </h4>
                  <span className="font-mono text-[10px] text-ink-soft tabular-nums">{items.length}</span>
                </div>
                <div className="divide-y divide-line/60 overflow-hidden rounded-xl border border-line/85 bg-panel shadow-2xs">{items.map(renderCatalogRow)}</div>
              </section>
            ))
          )
        ) : (
          /* Mode B: Remote OAuth Repositories (used on /git mobile) */
          <>
            {filteredRecent.length > 0 ? (
              <section className="flex flex-col gap-1.5">
                <h4 className="m-0 px-0.5 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">{t('gitAgent.mobileHomeRecentSection') || 'Recently Inspected'}</h4>
                <div className="divide-y divide-line/60 overflow-hidden rounded-xl border border-line/85 bg-panel shadow-2xs">{filteredRecent.map(renderRemoteRow)}</div>
              </section>
            ) : null}

            <section className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-0.5">
                <h4 className="m-0 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">{t('gitAgent.mobileHomeRemoteSection') || 'Accessible Remote Repositories'}</h4>
                {loading ? <Spinner className="size-3.5 text-accent" /> : <span className="font-mono text-[10px] text-ink-soft tabular-nums">{remoteRepos.length}</span>}
              </div>

              {loading && remoteRepos.length === 0 ? (
                <MobileProjectSwitcherListSkeleton />
              ) : !loading && remoteRepos.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-line/70 bg-panel/70 px-4 py-7 text-center">
                  <LuFolderGit2 className="size-5 text-ink-soft" aria-hidden="true" />
                  <p className="m-0 text-xs text-ink-soft">{t('gitAgent.mobileHomeEmptyRepos') || 'No matching remote repositories found.'}</p>
                </div>
              ) : (
                <div className="divide-y divide-line/60 overflow-hidden rounded-xl border border-line/85 bg-panel shadow-2xs">{remoteRepos.map(renderRemoteRow)}</div>
              )}
            </section>
          </>
        )}
      </div>
    </div>,
    document.body
  )
}
