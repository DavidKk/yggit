'use client'

import { Menu } from '@base-ui/react/menu'
import Link from 'next/link'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  LuCheck,
  LuChevronLeft,
  LuChevronRight,
  LuChevronsDownUp,
  LuChevronsUpDown,
  LuCrosshair,
  LuFilter,
  LuFolder,
  LuGitBranch,
  LuGitGraph,
  LuGithub,
  LuGitlab,
  LuX,
} from 'react-icons/lu'

import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { type BranchNode, buildBranchTree, collectAllBranchItems, collectFolderIds } from '@/components/git/sidebar/sidebarUtils'
import { useT } from '@/components/i18n/LocaleProvider'
import { MobileTimelineTree } from '@/components/mobile-app/pulse/MobileTimelineTree'
import { Badge, Button, ScrollArea, Tooltip } from '@/components/sk'
import { dropdownItemClass, dropdownPopupClass } from '@/components/sk/dropdownMenu'
import type { GitCommit, GitCommitChanges, GitLogView } from '@/lib/git/types'
import type { MobileBranchFlowItem, MobileBranchHealthState, MobileFlaggedSignal, MobileRepoPulseSnapshot } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'
import { formatRepoSourceTooltip } from '@/lib/workdesk/pulse-snapshots'

import { useIsWorkdeskDesktop } from './useWorkdeskCommitChanges'
import { WorkdeskCommitChangesSheet } from './WorkdeskCommitChangesSheet'
import { WorkdeskDesktopCommitView } from './WorkdeskDesktopCommitView'
import { useWorkdeskPulseContext } from './WorkdeskPulseShell'

export interface WorkdeskBranchDetailProps {
  repoId: string
  displayPath: string
  provider: 'github' | 'gitlab'
  view: GitLogView
  commitChangesByHash: Record<string, GitCommitChanges>
  pulse: MobileRepoPulseSnapshot
  activeBranch?: string
  commitHash?: string
  activeCommitObj: GitCommit | null
  activeSignal: MobileFlaggedSignal | null
  selectedFile: string
  markedLines: string
  openInGitHref?: string
  listBackHref: string
  onSelectBranch: (flow: MobileBranchFlowItem) => void
  onInspectCommit: (hash: string, filePath?: string) => void
  onCloseEvidence: () => void
  onMarkedLinesChange: (next: string) => void
  onSelectFilePath: (next: string) => void
  onToggleSignalVerified: (sig: MobileFlaggedSignal) => void
  loadEvidence: (params: { repoUrl: string; hash: string; filePath?: string; signal?: AbortSignal }) => Promise<GitCommitChanges>
}

type BranchFilterMode = 'all' | 'abnormal'

function branchDotClass(flow: MobileBranchFlowItem): string {
  if (flow.isPrimary) return 'bg-accent'
  if (flow.health === 'polluted') return 'bg-fail'
  if (flow.health === 'collision') return 'bg-warn'
  if (flow.health === 'diverged') return 'bg-ink-soft'
  return 'bg-ok'
}

/**
 * 3-pane single-repository branch inspector (`/workdesk/branches/<repo>`):
 * - Column 2 (`248px` flush `bg-panel` matching Column 1 repo sidebar identically):
 *   `h-10` header (`LuGitBranch 分支 <Badge>` + filter dropdown + floating `GitSearchDropdown`),
 *   `h-8` compact single-line branch rows with rich tooltips, and `h-9` sticky footer.
 * - Column 3 (`flex-1 bg-paper`):
 *   Milestone Tree (default when no commit selected) OR Code Slice / Milestone Tree switcher when inspecting a branch/commit.
 */
export function WorkdeskBranchDetail({
  repoId,
  displayPath,
  provider,
  view,
  commitChangesByHash,
  pulse,
  activeBranch,
  commitHash,
  activeCommitObj,
  activeSignal,
  selectedFile,
  markedLines,
  openInGitHref,
  listBackHref: _listBackHref,
  onSelectBranch,
  onInspectCommit,
  onCloseEvidence,
  onMarkedLinesChange,
  onSelectFilePath,
  onToggleSignalVerified,
  loadEvidence,
}: WorkdeskBranchDetailProps) {
  const t = useT()
  const isDesktop = useIsWorkdeskDesktop()
  const { mobileLeftDrawer, openMobileDrawer, closeMobileDrawer } = useWorkdeskPulseContext()
  const [branchQuery, setBranchQuery] = useState('')
  const [filterMode, setFilterMode] = useState<BranchFilterMode>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set())
  const [focusFlashBranch, setFocusFlashBranch] = useState<string | null>(null)
  const [pendingFocus, setPendingFocus] = useState<{ branchName: string; nonce: number } | null>(null)
  const branchSidebarRef = useRef<HTMLElement>(null)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!pendingFocus) return
    const raf = window.requestAnimationFrame(() => {
      const container = branchSidebarRef.current
      if (!container) return
      const target = container.querySelector<HTMLElement>(`[data-workdesk-branch-name="${CSS.escape(pendingFocus.branchName)}"]`)
      if (target) {
        target.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
        setFocusFlashBranch(pendingFocus.branchName)
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        flashTimerRef.current = setTimeout(() => setFocusFlashBranch(null), 1200)
      }
      setPendingFocus(null)
    })
    return () => window.cancelAnimationFrame(raf)
  }, [pendingFocus])

  const healthLabel = (health: MobileBranchHealthState, isPrimary: boolean) => {
    if (isPrimary) return t('gitAgent.mobileBranchPrimaryBadge') || 'Trunk'
    if (health === 'polluted') return t('gitAgent.mobileBranchStatePolluted') || 'Polluted'
    if (health === 'collision') return t('gitAgent.mobileBranchStateCollision') || 'Overlap'
    if (health === 'diverged') return t('gitAgent.mobileBranchStateDiverged') || 'Far Behind'
    return t('gitAgent.mobileBranchStateHealthy') || 'Clean'
  }

  const filteredFlows = useMemo(() => {
    const q = branchQuery.trim().toLowerCase()
    return pulse.branchFlows.filter((f) => {
      if (filterMode === 'abnormal' && (f.isPrimary || f.health === 'healthy')) return false
      if (!q) return true
      return f.name.toLowerCase().includes(q) || f.lastAuthor.toLowerCase().includes(q)
    })
  }, [branchQuery, filterMode, pulse.branchFlows])

  // Build a recursive slash-nested branch tree matching `/git` (`buildBranchTree`: folders first, alphabetical at every level).
  const { flowByName, branchTree, allFolderIds } = useMemo(() => {
    const byName = new Map<string, MobileBranchFlowItem>()
    for (const flow of filteredFlows) byName.set(flow.name, flow)
    const items = filteredFlows.map((flow) => ({
      name: flow.name,
      path: flow.name,
      title: flow.name,
      current: flow.isPrimary,
    }))
    const tree = buildBranchTree(items, branchQuery)
    const folderIds = collectFolderIds(tree, 'branch')
    return { flowByName: byName, branchTree: tree, allFolderIds: folderIds }
  }, [branchQuery, filteredFlows])

  const allGroupsExpanded = allFolderIds.length > 0 && allFolderIds.every((k) => expandedGroups.has(k))
  const handleToggleAllGroups = () => {
    if (allFolderIds.length === 0) return
    setExpandedGroups(allGroupsExpanded ? new Set() : new Set(allFolderIds))
  }
  const toggleGroup = (folderId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const focusTargetBranch = useMemo(() => {
    if (activeBranch && pulse.branchFlows.some((f) => f.name === activeBranch)) return activeBranch
    if (commitHash) {
      const matched = pulse.branchFlows.find((f) => f.tipHash === commitHash)
      if (matched) return matched.name
    }
    if (pulse.primaryBranch && pulse.branchFlows.some((f) => f.name === pulse.primaryBranch)) return pulse.primaryBranch
    return pulse.branchFlows[0]?.name
  }, [activeBranch, commitHash, pulse.branchFlows, pulse.primaryBranch])

  const handleFocusCurrentBranch = () => {
    if (!focusTargetBranch) return
    const isVisible = filteredFlows.some((f) => f.name === focusTargetBranch)
    if (!isVisible) {
      setFilterMode('all')
      setBranchQuery('')
    }
    const parts = focusTargetBranch.split('/').filter(Boolean)
    if (parts.length > 1) {
      setExpandedGroups((prev) => {
        const next = new Set(prev)
        let prefix = ''
        for (let i = 0; i < parts.length - 1; i += 1) {
          prefix = prefix ? `${prefix}/${parts[i]}` : parts[i]!
          next.add(`branch:${prefix}`)
        }
        return next
      })
    }
    setPendingFocus((prev) => ({ branchName: focusTargetBranch, nonce: (prev?.nonce ?? 0) + 1 }))
  }

  const filterActive = filterMode !== 'all'
  const badgeCount = filterActive || branchQuery.trim() ? `${filteredFlows.length}/${pulse.branchFlows.length}` : String(pulse.branchFlows.length)
  const Icon = provider === 'github' ? LuGithub : LuGitlab
  const rawRepoPath = displayPath || pulse.repoKey
  const branchTooltip = (t('gitAgent.workdeskTooltipDefaultBranch') || 'Default trunk branch: {branch}').replace('{branch}', pulse.primaryBranch)
  const filterOptions: Array<{ id: BranchFilterMode; label: string }> = [
    { id: 'all', label: t('gitAgent.workdeskBranchFilterAll') || 'All branches' },
    { id: 'abnormal', label: t('gitAgent.workdeskBranchFilterAbnormal') || 'Abnormal only' },
  ]

  const hasMobileBranchView = Boolean(activeBranch || commitHash)
  const isMobileBranchLayerOpen = hasMobileBranchView && mobileLeftDrawer === 'branches'
  const currentBranchName = activeBranch || pulse.primaryBranch
  const currentBranchFlow = pulse.branchFlows.find((f) => f.name === currentBranchName)

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-paper">
      {/* Column 2: Flush `248px` Branch Sidebar on PC; full-width animated drill-down Layer 2 below header on mobile */}
      <aside
        ref={branchSidebarRef}
        data-testid="workdesk-branch-sidebar"
        data-open={hasMobileBranchView ? (isMobileBranchLayerOpen ? 'true' : 'false') : undefined}
        className={cn(
          'flex min-h-0 flex-col overflow-hidden bg-panel lg:static lg:inset-auto lg:z-auto lg:flex lg:w-[248px] lg:flex-none lg:border-r lg:border-line lg:visible lg:pointer-events-auto lg:opacity-100 lg:transform-none',
          hasMobileBranchView ? 'workdesk-mobile-layer absolute inset-0 z-30 w-full' : 'w-full flex-1 lg:w-[248px] lg:flex-none'
        )}
      >
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3">
          {/* Mobile single-row drill-back header (`‹ admin  24`) — `-ml-1` offsets chevron SVG inset to match `12px` edge */}
          <button
            type="button"
            onClick={() => openMobileDrawer('repos')}
            data-testid="workdesk-branch-open-repos-btn"
            aria-label={t('gitAgent.workdeskMobileOpenRepos') || 'Switch repository'}
            className="-ml-1 flex min-w-0 items-center gap-0.5 rounded py-1 pr-1 text-left transition-colors hover:bg-panel-2/70 lg:hidden"
          >
            <LuChevronLeft className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
            <span className="truncate font-mono text-xs leading-none font-bold text-ink">{pulse.repoName}</span>
            <Badge tone={filterActive || branchQuery.trim() ? 'accent' : 'neutral'} size="mini" dot={false} className="ml-0.5 shrink-0 font-mono tabular-nums">
              {badgeCount}
            </Badge>
          </button>

          {/* Desktop Column 2 header (`Branches  24`) */}
          <div className="hidden min-w-0 items-center gap-1.5 lg:flex">
            <LuGitBranch className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="inline-flex items-center text-xs leading-none font-bold text-ink">{t('gitAgent.workdeskBranchSidebarLabel') || 'Branches'}</span>
            <Tooltip
              content={
                filterActive || branchQuery.trim()
                  ? (t('gitAgent.workdeskTipBranchFilteredCount') || 'Showing {visible} matching of {total} branches')
                      .replace('{visible}', String(filteredFlows.length))
                      .replace('{total}', String(pulse.branchFlows.length))
                  : (t('gitAgent.workdeskTipBranchTotalCount') || 'Total active branches in this repository: {total}').replace('{total}', String(pulse.branchFlows.length))
              }
              placement="bottom"
            >
              <span className="inline-flex shrink-0 items-center">
                <Badge tone={filterActive || branchQuery.trim() ? 'accent' : 'neutral'} size="mini" dot={false} className="font-mono tabular-nums">
                  {badgeCount}
                </Badge>
              </span>
            </Tooltip>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              variant="plain"
              size="icon"
              disabled={!focusTargetBranch}
              aria-label={t('gitAgent.workdeskBranchFocusCurrent') || 'Focus current branch'}
              tooltip={t('gitAgent.workdeskBranchFocusCurrent') || 'Focus current branch'}
              tooltipPlacement="bottom"
              data-testid="workdesk-branch-focus-btn"
              onClick={handleFocusCurrentBranch}
              className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            >
              <LuCrosshair className="size-3.5 shrink-0" aria-hidden="true" />
            </Button>

            <Button
              variant="plain"
              size="icon"
              disabled={allFolderIds.length === 0}
              aria-label={allGroupsExpanded ? t('git.sidebar.collapseAll') || 'Collapse all' : t('git.sidebar.expandAll') || 'Expand all'}
              aria-pressed={allGroupsExpanded || undefined}
              tooltip={allGroupsExpanded ? t('git.sidebar.collapseAll') || 'Collapse all' : t('git.sidebar.expandAll') || 'Expand all'}
              tooltipPlacement="bottom"
              data-testid="workdesk-branch-toggle-groups-btn"
              onClick={handleToggleAllGroups}
              className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            >
              {allGroupsExpanded ? <LuChevronsDownUp className="size-3.5 shrink-0" aria-hidden="true" /> : <LuChevronsUpDown className="size-3.5 shrink-0" aria-hidden="true" />}
            </Button>

            <Menu.Root open={filterOpen} onOpenChange={setFilterOpen}>
              <Menu.Trigger
                render={
                  <Button
                    variant="plain"
                    size="icon"
                    aria-label={t('gitAgent.workdeskBranchFilterAll') || 'Filter branches'}
                    aria-pressed={filterActive || undefined}
                    tooltip={filterOpen ? undefined : t('gitAgent.workdeskBranchFilterAll') || 'Filter branches'}
                    tooltipPlacement="bottom"
                    tooltipSuppressed={filterOpen}
                    data-testid="workdesk-branch-filter-btn"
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
                  <Menu.Popup aria-label={t('gitAgent.workdeskBranchSidebarLabel') || 'Branches'} className={dropdownPopupClass}>
                    {filterOptions.map((opt) => (
                      <Menu.Item key={opt.id} data-testid={`workdesk-branch-filter-${opt.id}`} onClick={() => setFilterMode(opt.id)} className={dropdownItemClass}>
                        <span className="flex w-full items-center justify-between gap-3">
                          <span>{opt.label}</span>
                          {filterMode === opt.id ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
                        </span>
                      </Menu.Item>
                    ))}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>

            <GitSearchDropdown
              value={branchQuery}
              onChange={setBranchQuery}
              label={t('gitAgent.workdeskBranchSearchPlaceholder') || 'Search branches…'}
              placeholder={t('gitAgent.workdeskBranchSearchPlaceholder') || 'Search branches…'}
              align="end"
              className="mr-0"
            />

            {hasMobileBranchView ? (
              <Button
                variant="plain"
                size="icon"
                aria-label={t('common.close') || 'Close'}
                tooltip={t('common.close') || 'Close'}
                tooltipPlacement="bottom"
                data-testid="workdesk-branch-drawer-close"
                onClick={closeMobileDrawer}
                className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)] hover:text-ink lg:hidden"
              >
                <LuX className="size-3.5 shrink-0" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1" scrollClassName="px-2 py-1.5 pb-20">
          {filteredFlows.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-ink-soft">—</div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {(() => {
                const buildTip = (flow: MobileBranchFlowItem) =>
                  [
                    flow.name,
                    `${healthLabel(flow.health, flow.isPrimary)}${
                      flow.baseBranch && !flow.isPrimary
                        ? ` (${(t('gitAgent.workdeskTipBranchBaseTarget') || 'Base: {base} → Target: {target}').replace('{base}', flow.baseBranch).replace('{target}', flow.targetBranch || pulse.primaryBranch)})`
                        : ''
                    }`,
                    flow.behindEstimate > 0
                      ? (t('gitAgent.workdeskTipBranchBehind') || 'Approximately {count}+ commits behind trunk').replace('{count}', String(flow.behindEstimate))
                      : '',
                    flow.ageDays > 0 ? (t('gitAgent.workdeskTipBranchStaleDays') || 'Inactive for {days} days').replace('{days}', String(flow.ageDays)) : '',
                    flow.lastAuthor ? (t('gitAgent.workdeskTipBranchLastAuthor') || 'Last commit author: {author}').replace('{author}', flow.lastAuthor) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')

                const renderBranchRow = (flow: MobileBranchFlowItem, displayName: string, depth: number) => {
                  const isSelected = activeBranch === flow.name || (!activeBranch && commitHash && flow.tipHash === commitHash)
                  const isFlashing = focusFlashBranch === flow.name
                  return (
                    <Tooltip key={flow.name} content={buildTip(flow)} placement="right">
                      <button
                        type="button"
                        onClick={() => {
                          closeMobileDrawer()
                          onSelectBranch(flow)
                        }}
                        style={{ paddingLeft: 4 + depth * 12 }}
                        data-workdesk-branch-name={flow.name}
                        data-testid={`workdesk-branch-row-${flow.name}`}
                        className={cn(
                          'flex h-8 w-full items-center justify-between gap-2 rounded-md pr-1 text-left transition-colors',
                          isSelected ? 'bg-accent/12 font-semibold text-ink hover:bg-accent/15' : 'text-ink-muted hover:bg-panel-2/70 hover:text-ink',
                          isFlashing && 'ring-2 ring-inset ring-accent/55'
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          <span className={cn('size-1.5 shrink-0 rounded-full', branchDotClass(flow))} aria-hidden="true" />
                          <span className="truncate font-mono text-xs">{displayName}</span>
                        </span>
                        {flow.behindEstimate > 0 ? (
                          <span className="shrink-0 font-mono text-[10px] text-ink-soft tabular-nums">-{flow.behindEstimate}+</span>
                        ) : flow.health === 'polluted' ? (
                          <span className="shrink-0 rounded bg-fail/12 px-1 font-mono text-[10px] font-semibold text-fail">!</span>
                        ) : null}
                      </button>
                    </Tooltip>
                  )
                }

                const forceExpanded = branchQuery.trim().length > 0 || filterActive
                // Recursively render nested folders and branches matching `/git` `buildBranchTree` (folders first, alphabetical).
                const renderNode = (node: BranchNode, depth: number): React.ReactNode => {
                  const isFolder = node.children.length > 0
                  if (!isFolder && node.item) {
                    const flow = flowByName.get(node.item.name)
                    return flow ? renderBranchRow(flow, node.label, depth) : null
                  }

                  const folderId = `branch:${node.id}`
                  const descendantItems = collectAllBranchItems(node)
                  const hasActive = descendantItems.some((item) => activeBranch === item.name || (!activeBranch && commitHash && flowByName.get(item.name)?.tipHash === commitHash))
                  const collapsed = !forceExpanded && !hasActive && !expandedGroups.has(folderId)
                  const selfFlow = node.item ? flowByName.get(node.item.name) : undefined
                  const selfSelected = selfFlow ? activeBranch === selfFlow.name || (!activeBranch && commitHash && selfFlow.tipHash === commitHash) : false

                  return (
                    <div key={folderId} className="flex flex-col gap-0.5" data-testid={`workdesk-branch-group-${node.id}`}>
                      <div
                        style={{ paddingLeft: 4 + depth * 12 }}
                        className={cn(
                          'flex h-6 w-full items-center justify-between gap-1 rounded pr-1 text-[11px] font-semibold transition-colors',
                          selfSelected ? 'bg-accent/12 text-ink' : 'text-ink-soft hover:bg-panel-2/60 hover:text-ink'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => toggleGroup(folderId)}
                          aria-expanded={!collapsed}
                          aria-label={node.label}
                          className={cn('flex h-full items-center gap-1 text-left', selfFlow ? 'shrink-0' : 'min-w-0 flex-1')}
                        >
                          <LuChevronRight className={cn('size-3 shrink-0 transition-transform duration-150 ease-out', !collapsed && 'rotate-90')} aria-hidden="true" />
                          <LuFolder className="size-3 shrink-0 text-accent/80" aria-hidden="true" />
                          {!selfFlow ? <span className="truncate font-mono">{node.label}</span> : null}
                        </button>
                        {selfFlow ? (
                          <Tooltip content={buildTip(selfFlow)} placement="right">
                            <button
                              type="button"
                              onClick={() => {
                                closeMobileDrawer()
                                onSelectBranch(selfFlow)
                              }}
                              data-workdesk-branch-name={selfFlow.name}
                              data-testid={`workdesk-branch-row-${selfFlow.name}`}
                              className={cn('min-w-0 flex-1 truncate rounded px-0.5 text-left font-mono', focusFlashBranch === selfFlow.name && 'ring-2 ring-accent/55')}
                            >
                              {node.label}
                            </button>
                          </Tooltip>
                        ) : null}
                        <Tooltip
                          content={(t('gitAgent.workdeskTipGroupBranchCount') || '{count} branches in this folder').replace('{count}', String(descendantItems.length))}
                          placement="right"
                        >
                          <span className="shrink-0 cursor-default font-mono text-[10px] font-normal tabular-nums text-ink-soft">{descendantItems.length}</span>
                        </Tooltip>
                      </div>
                      {collapsed ? null : <div className="workdesk-tree-expand flex flex-col gap-0.5">{node.children.map((child) => renderNode(child, depth + 1))}</div>}
                    </div>
                  )
                }

                return branchTree.map((node) => renderNode(node, 0))
              })()}
            </div>
          )}
        </ScrollArea>

        {/* Sticky footer matching Column 1 height (`h-9`); tapping repo name on mobile opens Layer 1 (`Repositories`) */}
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-t border-line bg-panel-2/40 px-3 text-[11px] text-ink-soft">
          <Tooltip content={formatRepoSourceTooltip(provider, displayPath || pulse.repoKey)} placement="top">
            <button
              type="button"
              onClick={() => openMobileDrawer('repos')}
              className="flex min-w-0 items-center gap-1.5 rounded px-0.5 font-mono transition-colors hover:text-ink lg:pointer-events-none lg:cursor-default"
            >
              <Icon className="size-3 shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate font-medium text-ink-muted">{pulse.repoName}</span>
            </button>
          </Tooltip>
          <Tooltip content={branchTooltip} placement="top">
            <span className="shrink-0 font-mono text-[10px]">{pulse.primaryBranch}</span>
          </Tooltip>
        </div>
      </aside>

      {/* Column 3: Permanent Milestone Tree Canvas + Antigravity-Web-style Pull-Up Commit Changes Sheet */}
      <div className={cn('relative min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper', hasMobileBranchView ? 'flex' : 'hidden lg:flex')}>
        {/* Mobile single-row drill-back header (`‹ auto_deve` + health pill) — exact `12px` edge parity */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line/70 bg-panel px-3 lg:hidden">
          <button
            type="button"
            onClick={() => openMobileDrawer('branches')}
            data-testid="workdesk-branch-open-drawer-btn"
            aria-label={t('gitAgent.workdeskBranchSidebarLabel') || 'Branches'}
            className="-ml-1 flex min-w-0 items-center gap-0.5 rounded py-1 pr-1 text-left transition-colors hover:bg-panel-2/70"
          >
            <LuChevronLeft className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
            <span className="truncate font-mono text-xs font-bold text-ink">{currentBranchName}</span>
          </button>

          {currentBranchFlow ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-ink-soft">
              <span className={cn('size-1.5 rounded-full', branchDotClass(currentBranchFlow))} aria-hidden="true" />
              <span>{healthLabel(currentBranchFlow.health, currentBranchFlow.isPrimary)}</span>
            </span>
          ) : null}
        </div>

        {/* Milestone Tree Scroll Area (always visible behind pull-up sheet on mobile; replaced by full-height inner view on PC when a commit is selected) */}
        <ScrollArea className={cn('min-h-0 flex-1 bg-panel lg:bg-paper', commitHash && 'lg:hidden')} scrollClassName="min-w-0 px-3 pt-0 pb-28 lg:px-7 lg:pt-5">
          <div className="mx-auto flex w-full max-w-5xl shrink-0 flex-col gap-4">
            {/* Desktop repository + active branch header */}
            <div className="hidden flex-wrap items-center justify-between gap-3 lg:flex">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Tooltip content={formatRepoSourceTooltip(provider, displayPath || pulse.repoKey)} placement="top">
                    <span className="inline-flex shrink-0 items-center">
                      <Icon className="size-4.5 shrink-0 text-accent" aria-hidden="true" />
                    </span>
                  </Tooltip>
                  <h1 className="m-0 font-mono text-lg font-bold tracking-tight text-ink">{pulse.repoName}</h1>
                  <Tooltip content={branchTooltip} placement="top">
                    <span className="inline-flex h-6 cursor-default items-center gap-1 rounded-md border border-line bg-panel px-2 font-mono text-[11px] font-medium text-ink-muted">
                      <LuGitBranch className="size-3 shrink-0 text-accent" aria-hidden="true" />
                      <span>{currentBranchName}</span>
                    </span>
                  </Tooltip>
                </div>
                <p dir="rtl" title={rawRepoPath} className="m-0 mt-1 truncate text-left font-mono text-[11px] text-ink-soft">
                  <bdi>{rawRepoPath}</bdi>
                </p>
              </div>

              {openInGitHref ? (
                <Tooltip content={t('gitAgent.workdeskTipOpenInGit') || 'Open this repository in the full PC Git Commit Graph workbench'} placement="bottom">
                  <Link
                    href={openInGitHref}
                    data-testid="workdesk-branch-open-git-btn"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--accent)_45%,transparent)] bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] px-3 text-xs font-medium text-accent transition-colors hover:border-[color-mix(in_oklab,var(--accent)_68%,transparent)] hover:bg-[color-mix(in_oklab,var(--accent)_18%,var(--panel))]"
                  >
                    <LuGitGraph className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('gitAgent.workdeskOpenInGitBtn') || 'Graph'}</span>
                  </Link>
                </Tooltip>
              ) : null}
            </div>

            {/* Milestone Tree (flush full-bleed list on mobile, card on desktop) */}
            <section className="lg:overflow-hidden lg:rounded-xl lg:border lg:border-line lg:bg-panel lg:shadow-2xs">
              <div className="hidden items-center justify-between border-b border-line/80 px-4 py-2.5 lg:flex">
                <h2 className="m-0 inline-flex items-center text-xs leading-none font-bold text-ink">{t('gitAgent.workdeskTreeSubHeading') || 'Milestone Tree'}</h2>
                <Tooltip
                  content={(t('gitAgent.workdeskTipSampledCommitsCount') || 'Number of recent commits sampled in this milestone view: {count}').replace(
                    '{count}',
                    String(view.commits.length)
                  )}
                  placement="top"
                >
                  <span className="inline-flex shrink-0 items-center">
                    <Badge tone="neutral" size="mini" dot={false} className="font-mono font-semibold tabular-nums">
                      {view.commits.length}
                    </Badge>
                  </span>
                </Tooltip>
              </div>
              <div className="lg:px-4 lg:py-1">
                <MobileTimelineTree
                  repoId={repoId}
                  view={view}
                  primaryBranch={pulse.primaryBranch}
                  commitChangesByHash={commitChangesByHash}
                  signals={pulse.signals}
                  activeCommitHash={commitHash}
                  onInspectCommit={(hash, file) => onInspectCommit(hash, file)}
                />
              </div>
            </section>
          </div>
        </ScrollArea>

        {/* PC (`>= lg`): Dedicated inner detail sub-page; Mobile (`< lg`): Pull-up bottom sheet over Milestone Tree */}
        {commitHash ? (
          isDesktop ? (
            <WorkdeskDesktopCommitView
              repoUrl={repoId}
              activeBranch={currentBranchName}
              commitHash={activeCommitObj?.hash || commitHash}
              commitSummary={activeCommitObj}
              signal={activeSignal}
              initialFilePath={selectedFile || activeSignal?.primaryFile}
              markedLines={markedLines}
              backLabel={t('gitAgent.workdeskBackToTimeline') || 'Back'}
              openInGitHref={openInGitHref}
              onMarkedLinesChange={onMarkedLinesChange}
              onSelectFilePath={onSelectFilePath}
              onToggleSignalVerified={onToggleSignalVerified}
              onBack={onCloseEvidence}
              loadEvidence={loadEvidence}
            />
          ) : (
            <WorkdeskCommitChangesSheet
              repoUrl={repoId}
              activeBranch={currentBranchName}
              commitHash={activeCommitObj?.hash || commitHash}
              commitSummary={activeCommitObj}
              signal={activeSignal}
              initialFilePath={selectedFile || activeSignal?.primaryFile}
              markedLines={markedLines}
              onMarkedLinesChange={onMarkedLinesChange}
              onSelectFilePath={onSelectFilePath}
              onToggleSignalVerified={onToggleSignalVerified}
              onClose={onCloseEvidence}
              loadEvidence={loadEvidence}
            />
          )
        ) : null}
      </div>
    </div>
  )
}
