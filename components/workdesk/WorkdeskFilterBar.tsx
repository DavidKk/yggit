'use client'

import React, { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuCheck, LuChevronDown, LuFolderGit2, LuListFilter, LuSearch, LuTriangleAlert, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Checkbox, TextInput } from '@/components/sk'
import { useFloatingPanel } from '@/components/sk/useFloatingPanel'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { WorkdeskBoardFilterEvaluation, WorkdeskSeverityFilterMode, WorkdeskTaskFilterState } from '@/lib/workdesk/task-filter'

import { WorkdeskOwnerFilterMenu } from './WorkdeskOwnerFilterMenu'

interface WorkdeskFilterBarProps {
  filter: WorkdeskTaskFilterState
  evaluation: WorkdeskBoardFilterEvaluation
  onPatchFilter: (patch: Partial<WorkdeskTaskFilterState>) => void
  hideScopeFilter?: boolean
}

type OpenPopover = 'author' | 'scope' | 'severity' | null

const pillBtnBase =
  'relative isolate box-border inline-flex h-7 shrink-0 cursor-pointer appearance-none items-center justify-center gap-1 rounded-md border px-2 font-inherit text-[11px] font-medium leading-none transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-focus-contrast/60'
const pillIdleClass = 'border-line bg-panel text-ink-muted hover:border-accent/40 hover:bg-panel-2/80 hover:text-ink'
const pillActiveClass = 'border-accent/55 bg-accent/10 text-accent hover:border-accent/70 hover:bg-accent/15'

export function WorkdeskFilterBar({ filter, evaluation, onPatchFilter, hideScopeFilter = false }: WorkdeskFilterBarProps) {
  const t = useT()
  const [openMenu, setOpenMenu] = useState<OpenPopover>(null)
  const [mounted, setMounted] = useState(false)

  const scopeAnchorRef = useRef<HTMLButtonElement>(null)
  const severityAnchorRef = useRef<HTMLButtonElement>(null)
  const scopePanelRef = useRef<HTMLDivElement>(null)
  const severityPanelRef = useRef<HTMLDivElement>(null)

  const authorMenuId = useId()
  const scopeMenuId = useId()
  const severityMenuId = useId()

  useEffect(() => {
    setMounted(true)
  }, [])

  const scopePanelStyle = useFloatingPanel({
    open: openMenu === 'scope',
    anchorRef: scopeAnchorRef,
    panelRef: scopePanelRef,
    maxHeight: 360,
    widthMode: 'content',
  })

  const severityPanelStyle = useFloatingPanel({
    open: openMenu === 'severity',
    anchorRef: severityAnchorRef,
    panelRef: severityPanelRef,
    maxHeight: 220,
    widthMode: 'content',
  })

  useEffect(() => {
    if (openMenu !== 'scope' && openMenu !== 'severity') return
    const activeAnchor = openMenu === 'scope' ? scopeAnchorRef : severityAnchorRef
    const activePanel = openMenu === 'scope' ? scopePanelRef : severityPanelRef
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (activeAnchor.current?.contains(target) || activePanel.current?.contains(target)) return
      setOpenMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpenMenu(null)
      activeAnchor.current?.focus()
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [openMenu])

  const scopeActiveCount = filter.groups.length + filter.repos.length + (filter.repoQuery.trim() ? 1 : 0)
  const scopeLabel =
    filter.groups.length === 1 && filter.repos.length === 0 && !filter.repoQuery.trim()
      ? filter.groups[0]
      : filter.repos.length === 1 && filter.groups.length === 0 && !filter.repoQuery.trim()
        ? evaluation.availableRepos.find((r) => r.id === filter.repos[0])?.name || filter.repos[0]
        : t('workdesk.filter.scopeBtn' as MessageKey) || 'Projects & Groups'

  const severityLabel =
    filter.severity === 'warning_up'
      ? t('workdesk.filter.severityWarnUp' as MessageKey) || 'Warn & Blocking'
      : filter.severity === 'blocking_only'
        ? t('workdesk.filter.severityBlocking' as MessageKey) || 'Blocking Only'
        : t('workdesk.filter.severityAll' as MessageKey) || 'All Levels'

  const toggleGroup = (groupName: string) => {
    const exists = filter.groups.includes(groupName)
    const next = exists ? filter.groups.filter((g) => g !== groupName) : [...filter.groups, groupName]
    onPatchFilter({ groups: next })
  }

  const toggleRepo = (repoId: string) => {
    const exists = filter.repos.includes(repoId)
    const next = exists ? filter.repos.filter((r) => r !== repoId) : [...filter.repos, repoId]
    onPatchFilter({ repos: next })
  }

  const visibleRepoOptions = evaluation.availableRepos.filter((r) => {
    if (filter.groups.length > 0 && !filter.groups.includes(r.group)) return false
    if (filter.repoQuery.trim()) {
      const q = filter.repoQuery.trim().toLowerCase()
      return r.name.toLowerCase().includes(q) || r.group.toLowerCase().includes(q)
    }
    return true
  })

  return (
    <div data-testid="workdesk-filter-bar" className="flex min-w-0 flex-wrap items-center gap-1.5">
      {/* 1. Unified 2-tab Owner Filter (All | Mine/Others multi-select + autocomplete + bottom identity settings) */}
      <WorkdeskOwnerFilterMenu
        open={openMenu === 'author'}
        onOpenChange={(next) => setOpenMenu(next ? 'author' : null)}
        menuId={authorMenuId}
        mounted={mounted}
        filter={filter}
        evaluation={evaluation}
        onPatchFilter={onPatchFilter}
      />

      {/* 2. Project Group & Repository Scope Filter (hidden when persistent left repo sidebar drives selection) */}
      {!hideScopeFilter ? (
        <button
          ref={scopeAnchorRef}
          type="button"
          aria-expanded={openMenu === 'scope'}
          aria-controls={scopeMenuId}
          data-testid="workdesk-filter-scope-trigger"
          onClick={() => setOpenMenu((prev) => (prev === 'scope' ? null : 'scope'))}
          className={cn(pillBtnBase, scopeActiveCount > 0 ? pillActiveClass : pillIdleClass)}
        >
          <LuFolderGit2 className="size-3 shrink-0" aria-hidden="true" />
          <span className="max-w-28 truncate">{scopeLabel}</span>
          {scopeActiveCount > 0 && (
            <Badge tone="accent" size="mini" dot={false} className="ml-0.5 font-mono text-[10px]">
              {scopeActiveCount}
            </Badge>
          )}
          <LuChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" />
        </button>
      ) : null}

      {/* 3. Severity Filter */}
      <button
        ref={severityAnchorRef}
        type="button"
        aria-expanded={openMenu === 'severity'}
        aria-controls={severityMenuId}
        data-testid="workdesk-filter-severity-trigger"
        onClick={() => setOpenMenu((prev) => (prev === 'severity' ? null : 'severity'))}
        className={cn(pillBtnBase, filter.severity !== 'all' ? pillActiveClass : pillIdleClass)}
      >
        <LuTriangleAlert className="size-3 shrink-0" aria-hidden="true" />
        <span>{severityLabel}</span>
        <LuChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" />
      </button>

      {/* Project Group & Repository Scope Portal */}
      {mounted &&
        openMenu === 'scope' &&
        createPortal(
          <div
            ref={scopePanelRef}
            id={scopeMenuId}
            role="dialog"
            style={scopePanelStyle}
            className="z-popover flex w-68 flex-col gap-2 overflow-hidden rounded-lg border border-line bg-panel p-2.5 text-xs shadow-lg"
          >
            <div className="relative flex items-center">
              <LuSearch className="pointer-events-none absolute left-2 size-3.5 text-ink-soft" aria-hidden="true" />
              <TextInput
                type="text"
                unstyled
                autoComplete="off"
                value={filter.repoQuery}
                onChange={(e) => onPatchFilter({ repoQuery: e.target.value })}
                placeholder={t('workdesk.filter.searchPlaceholder' as MessageKey) || 'Filter project, branch, or keyword...'}
                data-testid="workdesk-filter-search-input"
                className="h-7 w-full rounded-md border border-line bg-panel-2/60 pr-6 pl-7 text-xs text-ink placeholder:text-ink-soft focus:border-accent focus:outline-none"
              />
              {filter.repoQuery && (
                <button
                  type="button"
                  onClick={() => onPatchFilter({ repoQuery: '' })}
                  className="absolute right-1.5 inline-flex size-4 cursor-pointer items-center justify-center rounded text-ink-soft hover:text-ink"
                >
                  <LuX className="size-3" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-0.5">
              {evaluation.availableGroups.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div className="px-1 text-[10px] font-semibold text-ink-soft">{t('workdesk.filter.groupsHeading' as MessageKey) || 'Project Groups'}</div>
                  {evaluation.availableGroups.map((group) => {
                    const checked = filter.groups.includes(group.name)
                    return (
                      <label key={group.name} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-panel-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <Checkbox checked={checked} onCheckedChange={() => toggleGroup(group.name)} />
                          <span className="truncate text-ink">{group.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-ink-soft">{group.count}</span>
                      </label>
                    )
                  })}
                </div>
              )}

              {visibleRepoOptions.length > 0 && (
                <div className="flex flex-col gap-1 border-t border-line/60 pt-1.5">
                  <div className="px-1 text-[10px] font-semibold text-ink-soft">{t('workdesk.filter.reposHeading' as MessageKey) || 'Repositories'}</div>
                  {visibleRepoOptions.map((repo) => {
                    const checked = filter.repos.includes(repo.id)
                    return (
                      <label key={repo.id} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-panel-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <Checkbox checked={checked} onCheckedChange={() => toggleRepo(repo.id)} />
                          <span className="truncate text-ink">{repo.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-ink-soft">{repo.count}</span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>

            {scopeActiveCount > 0 && (
              <div className="flex justify-end border-t border-line/60 pt-1.5">
                <button
                  type="button"
                  onClick={() => onPatchFilter({ groups: [], repos: [], repoQuery: '' })}
                  className="cursor-pointer text-[11px] font-medium text-accent hover:underline"
                >
                  {t('workdesk.filter.clearScopeBtn' as MessageKey) || 'Clear project filter'}
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Severity Menu Portal */}
      {mounted &&
        openMenu === 'severity' &&
        createPortal(
          <div
            ref={severityPanelRef}
            id={severityMenuId}
            role="menu"
            style={severityPanelStyle}
            className="z-popover flex min-w-44 flex-col rounded-lg border border-line bg-panel p-1.5 text-xs shadow-lg"
          >
            {(
              [
                { mode: 'all', label: t('workdesk.filter.severityAll' as MessageKey) || 'All Levels' },
                { mode: 'warning_up', label: t('workdesk.filter.severityWarnUp' as MessageKey) || 'Warning & Blocking' },
                { mode: 'blocking_only', label: t('workdesk.filter.severityBlocking' as MessageKey) || 'Blocking Only' },
              ] as Array<{ mode: WorkdeskSeverityFilterMode; label: string }>
            ).map((opt) => {
              const selected = filter.severity === opt.mode
              return (
                <button
                  key={opt.mode}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-testid={`workdesk-filter-severity-${opt.mode}`}
                  onClick={() => {
                    onPatchFilter({ severity: opt.mode })
                    setOpenMenu(null)
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors',
                    selected ? 'bg-accent/12 text-accent font-medium' : 'text-ink hover:bg-panel-2'
                  )}
                >
                  <span>{opt.label}</span>
                  {selected && <LuCheck className="size-3 shrink-0 text-accent" aria-hidden="true" />}
                </button>
              )
            })}
          </div>,
          document.body
        )}
    </div>
  )
}

export function WorkdeskDetailFilterBanner({ shownCount, unfilteredCount, onResetFilter }: { shownCount: number; unfilteredCount: number; onResetFilter: () => void }) {
  const t = useT()
  return (
    <div
      data-testid="workdesk-detail-filter-banner"
      className="box-border flex h-7 shrink-0 items-center justify-between gap-2 border-b border-line/70 bg-accent/[0.06] px-3 text-[11px] text-ink-muted"
    >
      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
        <LuListFilter className="size-3 shrink-0 text-accent" aria-hidden="true" />
        <span className="truncate">
          {t('workdesk.filter.detailActiveHint' as MessageKey, { shown: shownCount, total: unfilteredCount }) || `Filtered (${shownCount}/${unfilteredCount})`}
        </span>
      </span>
      <button type="button" onClick={onResetFilter} data-testid="workdesk-detail-filter-reset" className="shrink-0 cursor-pointer font-medium text-accent hover:underline">
        {t('workdesk.filter.resetBtn' as MessageKey) || 'Reset'}
      </button>
    </div>
  )
}
