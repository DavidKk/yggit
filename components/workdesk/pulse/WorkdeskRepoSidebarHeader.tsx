'use client'

import { Menu } from '@base-ui/react/menu'
import React, { useEffect, useRef, useSyncExternalStore } from 'react'
import { LuCheck, LuChevronsDownUp, LuChevronsUpDown, LuCrosshair, LuFilter, LuFolderGit2, LuX } from 'react-icons/lu'

import { GIT_FIND_EVENT } from '@/components/git/gitFind'
import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Tooltip } from '@/components/sk'
import { dropdownItemClass, dropdownPopupClass } from '@/components/sk/dropdownMenu'
import { cn } from '@/lib/utils'

export type RepoSidebarFilterMode = 'all' | 'flagged' | 'recent'

export interface WorkdeskRepoSidebarHeaderProps {
  totalCount: number
  visibleCount: number
  filterMode: RepoSidebarFilterMode
  onFilterModeChange: (next: RepoSidebarFilterMode) => void
  filterOpen: boolean
  onFilterOpenChange: (open: boolean) => void
  query: string
  onQueryChange: (next: string) => void
  hasGroups?: boolean
  allGroupsExpanded?: boolean
  onToggleAllGroups?: () => void
  hasSelectedRepo?: boolean
  onFocusSelectedRepo?: () => void
  onCloseMobileDrawer?: () => void
}

const EMPTY_SUBSCRIBE = () => () => {}

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS X/i.test(navigator.userAgent)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function formatTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '')
}

/**
 * Compact single-row Workdesk repo sidebar header matching `/git` toolbar conventions:
 * - Left: folder icon + label + count Badge
 * - Right: Filter dropdown icon (`⌘⇧F` / `Ctrl+Shift+F`) and `/git`'s floating `GitSearchDropdown` (`/` or `⌘⇧K`)
 *   Note: `⌘K` is reserved globally for the top-bar Project Switcher menu (`projectMenuShortcuts.ts`).
 */
export function WorkdeskRepoSidebarHeader({
  totalCount,
  visibleCount,
  filterMode,
  onFilterModeChange,
  filterOpen,
  onFilterOpenChange,
  query,
  onQueryChange,
  hasGroups = false,
  allGroupsExpanded = false,
  onToggleAllGroups,
  hasSelectedRepo = false,
  onFocusSelectedRepo,
  onCloseMobileDrawer,
}: WorkdeskRepoSidebarHeaderProps) {
  const t = useT()
  const searchScopeRef = useRef<HTMLDivElement>(null)
  const isApple = useSyncExternalStore(EMPTY_SUBSCRIBE, isApplePlatform, () => false)
  const filterShortcut = isApple ? '⌘⇧F' : 'Ctrl+Shift+F'
  const searchShortcut = isApple ? '/ · ⌘⇧K' : '/ · Ctrl+Shift+K'

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const target = e.target
      if (target instanceof Element && target.closest('.xterm')) return

      const mod = e.metaKey || e.ctrlKey
      const isKeyK = e.code ? e.code === 'KeyK' : e.key.toLowerCase() === 'k'
      const isKeyF = e.code ? e.code === 'KeyF' : e.key.toLowerCase() === 'f'

      // '/' (outside editable inputs) or Cmd/Ctrl+Shift+K -> open the floating GitSearchDropdown
      if ((mod && e.shiftKey && !e.altKey && isKeyK) || (!mod && !e.altKey && e.key === '/' && !isEditableTarget(target))) {
        e.preventDefault()
        // Non-bubbling so WorkdeskHeaderSwitcher's window-level Cmd+F listener does not also fire.
        searchScopeRef.current?.dispatchEvent(new CustomEvent(GIT_FIND_EVENT))
        return
      }

      // Cmd/Ctrl+Shift+F -> toggle filter dropdown
      if (mod && e.shiftKey && !e.altKey && isKeyF) {
        e.preventDefault()
        onFilterOpenChange(!filterOpen)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [filterOpen, onFilterOpenChange])

  const filterActive = filterMode !== 'all'
  const filterOptions: Array<{ id: RepoSidebarFilterMode; label: string }> = [
    { id: 'all', label: t('gitAgent.workdeskSidebarFilterAll') || 'All repositories' },
    { id: 'flagged', label: t('gitAgent.workdeskSidebarFilterFlagged') || 'Flagged only' },
    { id: 'recent', label: t('gitAgent.workdeskSidebarFilterRecent') || 'Recently inspected' },
  ]

  const reposLabel = t('gitAgent.workdeskSidebarReposLabel') || 'Repositories'
  const filterLabel = formatTemplate(t('gitAgent.workdeskSidebarFilterAria') || 'Filter repositories ({shortcut})', { shortcut: filterShortcut })
  const searchLabel = formatTemplate(t('gitAgent.workdeskSidebarSearchAria') || 'Search repositories ({shortcut})', { shortcut: searchShortcut })
  const searchPlaceholder = t('gitAgent.workdeskSidebarSearchPlaceholder') || 'Search repos…'

  const badgeCount = filterActive || query.trim() ? `${visibleCount}/${totalCount}` : String(totalCount)

  return (
    <div ref={searchScopeRef} data-git-find="workdesk-repos" className="shrink-0 border-b border-line/70">
      <div className="flex h-10 items-center justify-between gap-2 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <LuFolderGit2 className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="inline-flex items-center text-xs leading-none font-bold text-ink">{reposLabel}</span>
          <Tooltip
            content={
              filterActive || query.trim()
                ? formatTemplate(t('gitAgent.workdeskTipRepoFilteredCount') || 'Showing {visible} matching of {total} repositories', {
                    visible: String(visibleCount),
                    total: String(totalCount),
                  })
                : formatTemplate(t('gitAgent.workdeskTipRepoTotalCount') || 'Total tracked repositories: {total}', { total: String(totalCount) })
            }
            placement="bottom"
          >
            <span className="inline-flex shrink-0 items-center">
              <Badge tone={filterActive || query.trim() ? 'accent' : 'neutral'} size="mini" dot={false} className="font-mono tabular-nums">
                {badgeCount}
              </Badge>
            </span>
          </Tooltip>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onFocusSelectedRepo ? (
            <Button
              variant="plain"
              size="icon"
              disabled={!hasSelectedRepo}
              aria-label={t('gitAgent.workdeskSidebarFocusRepo') || 'Focus current repository'}
              tooltip={t('gitAgent.workdeskSidebarFocusRepo') || 'Focus current repository'}
              tooltipPlacement="bottom"
              data-testid="workdesk-sidebar-focus-btn"
              onClick={onFocusSelectedRepo}
              className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            >
              <LuCrosshair className="size-3.5 shrink-0" aria-hidden="true" />
            </Button>
          ) : null}

          {onToggleAllGroups ? (
            <Button
              variant="plain"
              size="icon"
              disabled={!hasGroups}
              aria-label={allGroupsExpanded ? t('git.sidebar.collapseAll') || 'Collapse all' : t('git.sidebar.expandAll') || 'Expand all'}
              aria-pressed={allGroupsExpanded || undefined}
              tooltip={allGroupsExpanded ? t('git.sidebar.collapseAll') || 'Collapse all' : t('git.sidebar.expandAll') || 'Expand all'}
              tooltipPlacement="bottom"
              data-testid="workdesk-sidebar-toggle-groups-btn"
              onClick={onToggleAllGroups}
              className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            >
              {allGroupsExpanded ? <LuChevronsDownUp className="size-3.5 shrink-0" aria-hidden="true" /> : <LuChevronsUpDown className="size-3.5 shrink-0" aria-hidden="true" />}
            </Button>
          ) : null}

          <Menu.Root open={filterOpen} onOpenChange={onFilterOpenChange}>
            <Menu.Trigger
              render={
                <Button
                  variant="plain"
                  size="icon"
                  aria-label={filterLabel}
                  aria-pressed={filterActive || undefined}
                  tooltip={filterOpen ? undefined : filterLabel}
                  tooltipPlacement="bottom"
                  tooltipSuppressed={filterOpen}
                  data-testid="workdesk-sidebar-filter-btn"
                  className={cn(
                    'size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]',
                    (filterActive || filterOpen) &&
                      'bg-[color-mix(in_oklab,var(--accent)_16%,transparent)] text-accent hover:enabled:bg-[color-mix(in_oklab,var(--accent)_22%,transparent)] hover:enabled:text-accent'
                  )}
                />
              }
            >
              <LuFilter className="size-3.5 shrink-0" aria-hidden="true" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} positionMethod="fixed" className="z-popover">
                <Menu.Popup aria-label={reposLabel} className={dropdownPopupClass}>
                  {filterOptions.map((opt) => {
                    const selected = filterMode === opt.id
                    return (
                      <Menu.Item key={opt.id} data-testid={`workdesk-sidebar-filter-${opt.id}`} onClick={() => onFilterModeChange(opt.id)} className={dropdownItemClass}>
                        <span className="flex w-full items-center justify-between gap-3">
                          <span>{opt.label}</span>
                          {selected ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
                        </span>
                      </Menu.Item>
                    )
                  })}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>

          <GitSearchDropdown value={query} onChange={onQueryChange} label={searchLabel} placeholder={searchPlaceholder} align="end" className="mr-0" />

          {onCloseMobileDrawer ? (
            <Button
              variant="plain"
              size="icon"
              aria-label={t('common.close') || 'Close'}
              tooltip={t('common.close') || 'Close'}
              tooltipPlacement="bottom"
              data-testid="workdesk-mobile-drawer-close"
              onClick={onCloseMobileDrawer}
              className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)] hover:text-ink lg:hidden"
            >
              <LuX className="size-3.5 shrink-0" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
