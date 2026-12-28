'use client'

import React, { useCallback, useMemo } from 'react'
import {
  LuArchive,
  LuArrowRightLeft,
  LuBoxes,
  LuChevronDown,
  LuChevronRight,
  LuCloud,
  LuEyeOff,
  LuFolder,
  LuFolderGit2,
  LuGitBranch,
  LuInbox,
  LuKeyRound,
  LuLogOut,
  LuMonitor,
  LuTag,
  LuTriangleAlert,
} from 'react-icons/lu'

import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { useMultiRemoteBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import { useRemoteHostAuthStates } from '@/components/git/hooks/useRemoteHostAuthStates'
import { RemoteSourceIcon, resolveRemoteProviderByName } from '@/components/git/mr/MrProviderIcon'
import { RemoteArchivedBadge } from '@/components/git/mr/RemoteBranchGovernanceBadges'
import { handleTreeExpandKey, handleTreeParentKey } from '@/components/git/treeExpandKey'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Tooltip } from '@/components/sk'
import { useTeamConflictRadar } from '@/components/team/useTeamConflictRadar'
import type { AgentSidebarAnnotation } from '@/lib/agent/spotlight-context'
import { maskUserHomePath } from '@/lib/format-home-path'
import { resolveDistinctPlatformRemotes } from '@/lib/git/platform-api'
import type { PlatformBranchGovernance } from '@/lib/git/platform-mr-types'
import type { GitLogView, GitRemoteProbe, GitSelection, GitWorktreeEntry } from '@/lib/git/types'
import { cn } from '@/lib/utils'

import { BranchTree } from './BranchTree'
import { SidebarRow } from './SidebarRow'
import { type BranchItem, type BranchNode, type BranchRow, openFolderInHost, type SectionId, type SidebarRowType, visibleBranchRows } from './sidebarUtils'
import { StashTooltipContent } from './StashTooltipContent'
import { useAnimatedStashList } from './useAnimatedStashList'

const MAX_SIDEBAR_BRANCHES = 300

function limitRows(rows: BranchRow[], prefix: string, focusRowId: string | undefined) {
  return rows.filter(({ node }, index) => index < MAX_SIDEBAR_BRANCHES || focusRowId === `${prefix}:${node.id}` || focusRowId?.startsWith(`${prefix}:${node.id}/`))
}

export interface SidebarSectionItem {
  id: SectionId
  title: string
  total: number
  matchCount: number
  icon: any
  rows: SidebarRowType[]
  notice?: number
  headerStatus?: React.ReactNode
  expand?: { allOpen: boolean; disabled: boolean; onToggle: () => void }
  searchPlaceholder: string
}

export interface UseSidebarSectionsOptions {
  view: GitLogView
  isEdge?: boolean
  localMatchCount: number
  localAllOpen: boolean
  localFolderIds: string[]
  toggleLocalAll: () => void
  localTree: BranchNode[]
  folderOpen: (id: string) => boolean
  toggleFolder: (id: string) => void
  setFolderOpen: (id: string, next: boolean) => void
  onSelect: (selection: GitSelection) => void
  focusRowId?: string
  selectedLocalBranches?: Set<string>
  selectedRemoteBranches?: Set<string>
  onBranchClick?: (e: React.MouseEvent | undefined, item: BranchItem, kind: 'local' | 'remote') => void
  handleBranchContextMenu: (e: React.MouseEvent, item: BranchItem, kind: 'local' | 'remote') => void
  handleFolderContextMenu: (e: React.MouseEvent, node: BranchNode, kind: 'local' | 'remote', folderId: string, expanded: boolean) => void
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => Promise<void> | void
  setSetUpstreamBranch: (branch: string | null) => void
  soloBranch?: import('@/lib/git/scope').GitHistoryBranch | null
  soloBranches?: readonly import('@/lib/git/scope').GitHistoryBranch[]
  onSoloBranch?: (branch: string | null, isRemote?: boolean) => void
  onSetSoloBranches?: (branches: import('@/lib/git/scope').GitHistoryBranch[]) => void
  onBranchHoverStart?: (branchName: string) => void
  onBranchHoverEnd?: () => void
  remoteMatchCount: number
  remoteUpdates: GitRemoteProbe[]
  remoteAllOpen: boolean
  remoteTrees: Array<{ source: string; count: number; tree: BranchNode[]; branches: GitLogView['remotes'] }>
  remoteFolderIds: string[]
  toggleRemoteAll: () => void
  remoteNeedle: string
  openRemotes: Record<string, boolean>
  remoteDefault: boolean
  updatesByRemote: Map<string, number>
  governanceByRemoteName?: Map<string, PlatformBranchGovernance>
  setOpenRemotes: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  handleRemoteGroupContextMenu: (e: React.MouseEvent, group: { source: string; count: number; tree: BranchNode[] }) => void
  soloRemote?: string | null
  hiddenRemotes?: string[]
  updateByName: Map<string, GitRemoteProbe>
  filteredStashes: GitLogView['stashes']
  selectedStashes?: Set<string>
  onStashClick?: (e: React.MouseEvent | undefined, stash: GitLogView['stashes'][number]) => void
  active: string
  handleStashContextMenu: (e: React.MouseEvent, stash: { name: string; subject?: string; hash: string }) => void
  filteredTags: GitLogView['tags']
  handleTagContextMenu: (e: React.MouseEvent, tag: { name: string; tip: string }) => void
  filteredWorktrees: GitLogView['worktrees']
  selectedWorktrees?: Set<string>
  onWorktreeClick?: (e: React.MouseEvent | undefined, entry: GitWorktreeEntry) => void
  handleWorktreeContextMenu: (e: React.MouseEvent, entry: GitWorktreeEntry) => void
  filteredSubmodules: GitLogView['submodules']
  onOpenRepo: (repo: string) => void
  onSwitchWorktree?: (worktreePath: string) => void
  onManagePrunableWorktree?: (entry: GitWorktreeEntry) => void
  sidebarSpotlightMap?: Map<string, AgentSidebarAnnotation>
  onClearSidebarSpotlight?: () => void
}

export function useSidebarSections({
  view,
  isEdge = false,
  localMatchCount,
  localAllOpen,
  localFolderIds,
  toggleLocalAll,
  localTree,
  folderOpen,
  toggleFolder,
  setFolderOpen,
  onSelect,
  focusRowId,
  selectedLocalBranches,
  selectedRemoteBranches,
  onBranchClick,
  handleBranchContextMenu,
  handleFolderContextMenu,
  onCheckoutBranch,
  setSetUpstreamBranch,
  soloBranch,
  soloBranches,
  onSoloBranch,
  onSetSoloBranches: _onSetSoloBranches,
  onBranchHoverStart,
  onBranchHoverEnd,
  remoteMatchCount,
  remoteUpdates,
  remoteAllOpen,
  remoteTrees,
  remoteFolderIds,
  toggleRemoteAll,
  remoteNeedle,
  openRemotes,
  remoteDefault,
  updatesByRemote,
  governanceByRemoteName,
  setOpenRemotes,
  handleRemoteGroupContextMenu,
  soloRemote,
  hiddenRemotes,
  updateByName,
  filteredStashes,
  selectedStashes,
  onStashClick,
  active,
  handleStashContextMenu,
  filteredTags,
  handleTagContextMenu,
  filteredWorktrees,
  selectedWorktrees,
  onWorktreeClick,
  handleWorktreeContextMenu,
  filteredSubmodules,
  onOpenRepo,
  onSwitchWorktree,
  onManagePrunableWorktree,
  sidebarSpotlightMap,
  onClearSidebarSpotlight,
}: UseSidebarSectionsOptions): SidebarSectionItem[] {
  const t = useT()
  const notify = useNotification()
  const distinctPlatformRemotes = useMemo(
    () => resolveDistinctPlatformRemotes({ remoteUrl: view.remoteUrl, remoteSources: view.remoteSources }),
    [view.remoteSources, view.remoteUrl]
  )
  const { ciByBranch, ciByRemoteName } = useMultiRemoteBranchCiStatuses({ repo: view.repo, sources: distinctPlatformRemotes })
  const { warningsByBranch: radarByBranch } = useTeamConflictRadar({ repo: view.repo, remoteUrl: view.remoteUrl, currentBranch: view.head || view.branch })
  const remoteAuthBySource = useRemoteHostAuthStates({ remoteUrl: view.remoteUrl, remoteSources: view.remoteSources })
  const animatedStashes = useAnimatedStashList(filteredStashes, view.repo)

  const archivedRemoteHeaderStatus = useMemo(() => {
    if (!governanceByRemoteName) return undefined
    const archivedNames: string[] = []
    let archivedGov: PlatformBranchGovernance | undefined
    for (const [remoteAlias, gov] of governanceByRemoteName.entries()) {
      if (!gov.archived && !gov.remoteMissing && !gov.repositoryDisabled) continue
      if (!archivedGov) archivedGov = gov
      if (!archivedNames.includes(remoteAlias)) archivedNames.push(remoteAlias)
    }
    return archivedGov ? <RemoteArchivedBadge governance={archivedGov} remoteNames={archivedNames} /> : undefined
  }, [governanceByRemoteName])

  const activeSoloBranches = useMemo(() => soloBranches ?? (soloBranch ? [soloBranch] : []), [soloBranch, soloBranches])
  const localSoloSet = useMemo(() => new Set(activeSoloBranches.filter((b) => b.kind === 'local').map((b) => b.name)), [activeSoloBranches])
  const remoteSoloSet = useMemo(() => new Set(activeSoloBranches.filter((b) => b.kind === 'remote').map((b) => b.name)), [activeSoloBranches])

  const openWorktreeFolder = useCallback(
    (targetPath: string) => openFolderInHost(targetPath, () => notify.error(t('git.errors.openFolder') || 'Could not open folder')),
    [notify, t]
  )

  return useMemo(
    (): SidebarSectionItem[] => [
      {
        id: 'local',
        title: t('git.sidebar.sections.local'),
        total: view.branches.length,
        matchCount: localMatchCount,
        icon: LuGitBranch,
        searchPlaceholder: t('git.sidebar.search.branch'),
        expand: { allOpen: localAllOpen, disabled: localFolderIds.length === 0, onToggle: toggleLocalAll },
        rows: (() => {
          const allRows = visibleBranchRows(localTree, 'local', folderOpen, 0, 'section:local')
          const visibleRows = limitRows(allRows, 'local', focusRowId)
          const rows: SidebarRowType[] = visibleRows.map((row, idx) => {
            const prevItem = idx > 0 ? visibleRows[idx - 1]?.node.item : undefined
            const adjacentPrevActive = Boolean(prevItem && (selectedLocalBranches?.has(prevItem.name) || active === `local:${prevItem.name}`))
            return {
              id: `local:${row.node.id}`,
              render: () => (
                <BranchTree
                  nodes={[row.node]}
                  depth={row.depth}
                  active={active}
                  kind="local"
                  folderOpen={folderOpen}
                  onToggleFolder={toggleFolder}
                  onSetFolder={setFolderOpen}
                  onSelect={onSelect}
                  selectedBranches={selectedLocalBranches}
                  adjacentPrevActive={adjacentPrevActive}
                  onBranchClick={onBranchClick}
                  onContextMenu={handleBranchContextMenu}
                  onFolderContextMenu={handleFolderContextMenu}
                  onCheckoutBranch={onCheckoutBranch}
                  onSetUpstream={(b) => setSetUpstreamBranch(b)}
                  soloBranch={soloBranch?.kind === 'local' ? soloBranch.name : null}
                  soloBranches={localSoloSet}
                  onToggleSoloBranch={onSoloBranch ? (name) => onSoloBranch(name, false) : undefined}
                  parentId={row.parentId}
                  repo={view.repo}
                  ciByBranch={ciByBranch}
                  radarByBranch={radarByBranch}
                  governanceByRemoteName={governanceByRemoteName}
                  sidebarSpotlightMap={sidebarSpotlightMap}
                  onClearSidebarSpotlight={onClearSidebarSpotlight}
                  onBranchHoverStart={onBranchHoverStart}
                  onBranchHoverEnd={onBranchHoverEnd}
                />
              ),
            }
          })
          if (allRows.length > MAX_SIDEBAR_BRANCHES) {
            rows.push({
              id: 'local:truncated_notice',
              render: () => (
                <div className="flex flex-col gap-1 px-3 py-2 text-[11px] text-ink-soft bg-panel-2/40 border-t border-line/40 select-none">
                  <span>
                    {t('git.sidebar.truncatedNotice', {
                      count: MAX_SIDEBAR_BRANCHES,
                      total: allRows.length,
                    }) || `已显示前 ${MAX_SIDEBAR_BRANCHES} 个分支（共 ${allRows.length} 个），建议使用上方搜索框精确查找。`}
                  </span>
                </div>
              ),
            })
          }
          return rows
        })(),
      },
      {
        id: 'remote',
        title: t('git.sidebar.sections.remote'),
        total: view.remotes.length,
        matchCount: remoteMatchCount,
        icon: LuCloud,
        searchPlaceholder: t('git.sidebar.search.remote'),
        notice: remoteUpdates.length,
        headerStatus: archivedRemoteHeaderStatus,
        expand: {
          allOpen: remoteAllOpen,
          disabled: remoteTrees.length === 0 && remoteFolderIds.length === 0,
          onToggle: toggleRemoteAll,
        },
        rows: remoteTrees.flatMap((group): SidebarRowType[] => {
          const sourceId = `remote-source:${group.source}`
          const expanded = Boolean(remoteNeedle) || (openRemotes[group.source] ?? remoteDefault)
          const sourceUpdates = updatesByRemote.get(group.source) || 0
          const authState = remoteAuthBySource.get(group.source)
          const remoteCiByBranch = ciByRemoteName.get(group.source) ?? ciByBranch
          const remoteGovernance = governanceByRemoteName?.get(group.source)
          const remoteProvider = resolveRemoteProviderByName(group.source, { remoteUrl: view.remoteUrl, remoteSources: view.remoteSources })
          const authTooltip = authState
            ? authState.authorized
              ? t('git.mr.remoteAuthReadyTip', { host: authState.host, username: authState.username || authState.host })
              : t('git.mr.remoteAuthManageTip', { host: authState.host })
            : ''
          return [
            {
              id: sourceId,
              render: () => (
                <div
                  role="treeitem"
                  tabIndex={0}
                  data-git-tree-id={sourceId}
                  aria-expanded={expanded}
                  aria-selected={false}
                  className={cn(
                    'group/remote flex h-8 w-full cursor-pointer select-text items-center justify-start gap-1.5 px-2 font-normal text-xs text-ink transition-colors hover:bg-[var(--overlay-06)] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus-contrast outline-none'
                  )}
                  onClick={() => setOpenRemotes((prev) => ({ ...prev, [group.source]: !(prev[group.source] ?? remoteDefault) }))}
                  onContextMenu={(e) => handleRemoteGroupContextMenu(e, group)}
                  onKeyDown={(event) => {
                    if ((event.key === 'Enter' || event.key === ' ') && !event.metaKey && !event.ctrlKey && !event.altKey) {
                      event.preventDefault()
                      setOpenRemotes((prev) => ({ ...prev, [group.source]: !(prev[group.source] ?? remoteDefault) }))
                      return
                    }
                    if (handleTreeExpandKey(event, expanded, (next) => setOpenRemotes((prev) => ({ ...prev, [group.source]: next })))) return
                    handleTreeParentKey(event, 'section:remote')
                  }}
                >
                  <span
                    role="button"
                    tabIndex={-1}
                    className="inline-flex size-3 shrink-0 cursor-pointer items-center justify-center select-none"
                    onClick={(e) => {
                      e.stopPropagation()
                      setOpenRemotes((prev) => ({ ...prev, [group.source]: !(prev[group.source] ?? remoteDefault) }))
                    }}
                  >
                    {expanded ? <LuChevronDown className="size-3 shrink-0" aria-hidden /> : <LuChevronRight className="size-3 shrink-0" aria-hidden />}
                  </span>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                    <RemoteSourceIcon provider={remoteProvider} className="size-3.5 shrink-0 text-ink-soft" />
                    <span data-git-sidebar-label className="min-w-0 truncate whitespace-nowrap text-left text-xs select-text">
                      {group.source}
                    </span>
                    <Badge tone="neutral" size="mini" dot={false} className="shrink-0 select-none">
                      <AnimatedCounter value={group.count} max={999} />
                    </Badge>
                    {soloRemote === group.source ? (
                      <Badge tone="accent" size="mini" dot={false} className="shrink-0 select-none">
                        {t('git.operations.soloBadge') || 'Solo'}
                      </Badge>
                    ) : hiddenRemotes?.includes(group.source) ? (
                      <span className="shrink-0 text-ink-soft/70 text-[10px] flex items-center gap-0.5" title={t('git.operations.remoteHiddenTip') || 'Hidden remote'}>
                        <LuEyeOff className="size-3" />
                        {t('git.operations.hiddenBadge') || 'Hidden'}
                      </span>
                    ) : sourceUpdates > 0 ? (
                      <Badge tone="accent" size="mini" dot={false} className="shrink-0 select-none" title={t('git.sidebar.remoteBranchUpdates', { count: sourceUpdates })}>
                        <AnimatedCounter value={sourceUpdates} max={99} />
                      </Badge>
                    ) : null}
                  </div>
                  {authState ? (
                    <Tooltip content={authTooltip} placement="top">
                      <button
                        type="button"
                        data-remote-auth-button={group.source}
                        aria-label={authTooltip}
                        onClick={(e) => {
                          e.stopPropagation()
                          window.dispatchEvent(
                            new CustomEvent('yggit:open_mr_auth', {
                              detail: { repo: view.repo, remoteUrl: authState.remoteUrl, remoteName: group.source },
                            })
                          )
                        }}
                        className={cn(
                          'inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded transition-opacity hover:bg-[var(--overlay-08)] focus-visible:opacity-100',
                          authState.authorized ? 'text-ok/85 hover:text-ok opacity-100' : 'text-ink-soft opacity-0 group-hover/remote:opacity-100 hover:text-ink'
                        )}
                      >
                        <LuKeyRound className="size-3" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
              ),
            },
            ...(expanded
              ? (() => {
                  const allRows = visibleBranchRows(group.tree, `remote:${group.source}`, folderOpen, 1, sourceId)
                  const visibleRows = limitRows(allRows, `remote:${group.source}`, focusRowId)
                  const branchRows = visibleRows.map((row, idx) => {
                    const prevItem = idx > 0 ? visibleRows[idx - 1]?.node.item : undefined
                    const adjacentPrevActive = Boolean(prevItem && (selectedRemoteBranches?.has(prevItem.name) || active === `remote:${prevItem.name}`))
                    return {
                      id: `remote:${group.source}:${row.node.id}`,
                      render: () => (
                        <BranchTree
                          nodes={[row.node]}
                          depth={row.depth}
                          active={active}
                          kind="remote"
                          folderOpen={folderOpen}
                          onToggleFolder={toggleFolder}
                          onSetFolder={setFolderOpen}
                          onSelect={onSelect}
                          selectedBranches={selectedRemoteBranches}
                          adjacentPrevActive={adjacentPrevActive}
                          onBranchClick={onBranchClick}
                          onContextMenu={handleBranchContextMenu}
                          onFolderContextMenu={handleFolderContextMenu}
                          onCheckoutBranch={onCheckoutBranch}
                          soloBranch={soloBranch?.kind === 'remote' ? soloBranch.name : null}
                          soloBranches={remoteSoloSet}
                          onToggleSoloBranch={onSoloBranch ? (name) => onSoloBranch(name, true) : undefined}
                          idPrefix={`remote:${group.source}`}
                          parentId={row.parentId}
                          repo={view.repo}
                          updateByName={updateByName}
                          ciByBranch={remoteCiByBranch}
                          radarByBranch={radarByBranch}
                          governance={remoteGovernance}
                          remoteSource={group.source}
                          sidebarSpotlightMap={sidebarSpotlightMap}
                          onClearSidebarSpotlight={onClearSidebarSpotlight}
                          onBranchHoverStart={onBranchHoverStart}
                          onBranchHoverEnd={onBranchHoverEnd}
                        />
                      ),
                    }
                  })
                  if (allRows.length > MAX_SIDEBAR_BRANCHES) {
                    branchRows.push({
                      id: `remote:${group.source}:truncated_notice`,
                      render: () => (
                        <div className="flex flex-col gap-1 px-3 py-2 text-[11px] text-ink-soft bg-panel-2/40 border-t border-line/40 select-none pl-6">
                          <span>
                            {t('git.sidebar.truncatedNotice', {
                              count: MAX_SIDEBAR_BRANCHES,
                              total: allRows.length,
                            }) || `已显示前 ${MAX_SIDEBAR_BRANCHES} 个分支（共 ${allRows.length} 个），建议使用上方搜索框精确查找。`}
                          </span>
                        </div>
                      ),
                    })
                  }
                  return branchRows
                })()
              : []),
          ]
        }),
      },
      {
        id: 'stash',
        title: t('git.sidebar.sections.stash'),
        total: view.stashes.length,
        matchCount: filteredStashes.length,
        icon: LuArchive,
        searchPlaceholder: t('git.sidebar.search.stash'),
        rows: animatedStashes.map((stash, index) => {
          const isExiting = Boolean(stash.isExiting)
          const isSelected = !isExiting && (Boolean(selectedStashes?.has(stash.name)) || active === `stash:${stash.name}`)
          const prevStash = index > 0 ? animatedStashes[index - 1] : null
          const prevSelected = Boolean(prevStash && !prevStash.isExiting && (Boolean(selectedStashes?.has(prevStash.name)) || active === `stash:${prevStash.name}`))
          return {
            id: isExiting ? `exiting:${stash.hash || stash.name}` : stash.hash || stash.name,
            render: () => (
              <SidebarRow
                key={isExiting ? `exiting:${stash.hash || stash.name}` : stash.hash || stash.name}
                label={stash.subject || stash.name}
                icon={LuInbox}
                depth={1}
                multiSelectable
                className={cn(stash.isEntering && 'git-row-enter', isExiting && 'git-row-exit')}
                active={isSelected}
                adjacentPrevActive={isSelected && prevSelected}
                parentId="section:stash"
                sidebarItemKey={`stash:${stash.name}`}
                tooltipContent={<StashTooltipContent stash={stash} />}
                tooltipPlacement="right"
                spotlightTarget={sidebarSpotlightMap?.get(`stash:${stash.name}`)}
                onClearSpotlight={onClearSidebarSpotlight}
                onClick={(event) => {
                  if (isExiting) return
                  if (onStashClick) onStashClick(event, stash)
                  else onSelect({ kind: 'stash', name: stash.name })
                }}
                onContextMenu={(e) => {
                  if (isExiting) return
                  handleStashContextMenu(e, stash)
                }}
              />
            ),
          }
        }),
      },
      {
        id: 'tag',
        title: t('git.sidebar.sections.tag'),
        total: view.tags.length,
        matchCount: filteredTags.length,
        icon: LuTag,
        searchPlaceholder: t('git.sidebar.search.tag'),
        rows: filteredTags.map((tag) => ({
          id: tag.name,
          render: () => (
            <SidebarRow
              key={tag.name}
              label={tag.name}
              icon={LuTag}
              depth={1}
              active={active === `tag:${tag.name}`}
              parentId="section:tag"
              sidebarItemKey={`tag:${tag.name}`}
              spotlightTarget={sidebarSpotlightMap?.get(`tag:${tag.name}`)}
              onClearSpotlight={onClearSidebarSpotlight}
              onClick={() => onSelect({ kind: 'tag', name: tag.name })}
              onContextMenu={(e) => handleTagContextMenu(e, tag)}
            />
          ),
        })),
      },
      {
        id: 'worktree',
        title: t('git.sidebar.sections.worktree'),
        total: view.worktrees.length,
        matchCount: filteredWorktrees.length,
        icon: LuFolderGit2,
        searchPlaceholder: t('git.sidebar.search.worktree'),
        rows: filteredWorktrees.map((entry, index) => {
          const branchLabel = entry.branch || t('git.sidebar.detached')
          const maskedPath = maskUserHomePath(entry.path)
          const isSelected = Boolean(selectedWorktrees?.has(entry.path)) || active === `worktree:${entry.path}`
          const prevEntry = index > 0 ? filteredWorktrees[index - 1] : null
          const prevSelected = Boolean(prevEntry && (Boolean(selectedWorktrees?.has(prevEntry.path)) || active === `worktree:${prevEntry.path}`))
          const mainWorktree = view.worktrees[0] && !view.worktrees[0].bare && !view.worktrees[0].prunable ? view.worktrees[0] : undefined
          const isLinkedWorktreeActive = !isEdge && Boolean(entry.current && mainWorktree && entry.path !== mainWorktree.path && !entry.prunable && !entry.bare)
          const switchable = !entry.current && !entry.prunable && !entry.bare && (!isEdge || Boolean(onSwitchWorktree))
          const manageMissing = !isEdge && Boolean(entry.prunable) && !entry.bare && Boolean(onManagePrunableWorktree)
          const canOpenFolder = !isEdge && !entry.prunable && !entry.bare
          const openFolderLabel = `${t('git.operations.openFolder') || 'Open folder'}: ${maskedPath}`
          const switchWorktreeLabel = t('git.operations.openWorktree') || 'Open linked worktree workspace'
          const exitWorktreeLabel = t('git.operations.exitWorktree') || 'Exit linked worktree workspace'
          const missingActionLabel = `${t('git.operations.missingWorktreeAction') || 'Repair or Remove Worktree…'}: ${maskedPath}`
          const rowTitle = switchable
            ? `${switchWorktreeLabel} (${branchLabel}): ${maskedPath}`
            : isLinkedWorktreeActive
              ? `${exitWorktreeLabel} (${branchLabel}): ${maskedPath}`
              : entry.prunable
                ? `${maskedPath} (${branchLabel}${entry.prunableReason ? `, ${entry.prunableReason}` : ''})`
                : `${branchLabel}: ${maskedPath}`

          const actionButtonClass =
            'inline-flex items-center justify-center rounded p-0.5 text-ink-soft opacity-0 transition-[opacity,color,background-color] group-hover/row:opacity-100 group-focus-visible/row:opacity-100 focus-visible:opacity-100 hover:text-focus-contrast hover:bg-[var(--overlay-08)] cursor-pointer select-none'
          const exitButtonClass =
            'inline-flex items-center justify-center rounded p-0.5 text-ink-soft opacity-75 transition-[opacity,color,background-color] group-hover/row:opacity-100 group-focus-visible/row:opacity-100 focus-visible:opacity-100 hover:text-accent hover:bg-[var(--overlay-08)] cursor-pointer select-none'

          const missingBadgeTip = entry.prunableReason ? `${maskedPath} (${entry.prunableReason})` : maskedPath
          const rightSlot = entry.prunable ? (
            manageMissing ? (
              <Tooltip content={`${missingBadgeTip} — ${t('git.operations.missingWorktreeAction') || 'Repair or Remove Worktree…'}`} placement="top">
                <button
                  type="button"
                  title=""
                  aria-label={missingActionLabel}
                  className="inline-flex items-center justify-center rounded p-0.5 text-warn hover:bg-warn/15 cursor-pointer select-none transition-colors"
                  onClick={(e) => {
                    e.stopPropagation()
                    onManagePrunableWorktree?.(entry)
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  <LuTriangleAlert className="size-3.5 shrink-0" aria-hidden />
                </button>
              </Tooltip>
            ) : (
              <Tooltip content={missingBadgeTip} placement="top">
                <span className="inline-flex items-center text-warn select-none" aria-label={entry.prunableReason || maskedPath}>
                  <LuTriangleAlert className="size-3.5 shrink-0" aria-hidden />
                </span>
              </Tooltip>
            )
          ) : canOpenFolder || switchable || isLinkedWorktreeActive ? (
            <span className="inline-flex items-center gap-0.5">
              {canOpenFolder && (
                <Tooltip content={openFolderLabel} placement="top">
                  <button
                    type="button"
                    title=""
                    aria-label={openFolderLabel}
                    className={actionButtonClass}
                    onClick={(e) => {
                      e.stopPropagation()
                      void openWorktreeFolder(entry.path)
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <LuFolder className="size-3 shrink-0" aria-hidden />
                  </button>
                </Tooltip>
              )}
              {switchable && (
                <Tooltip content={switchWorktreeLabel} placement="top">
                  <button
                    type="button"
                    title=""
                    aria-label={switchWorktreeLabel}
                    className={actionButtonClass}
                    onClick={(e) => {
                      e.stopPropagation()
                      ;(onSwitchWorktree ?? onOpenRepo)(entry.path)
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <LuArrowRightLeft className="size-3 shrink-0" aria-hidden />
                  </button>
                </Tooltip>
              )}
              {isLinkedWorktreeActive && mainWorktree && (
                <Tooltip content={exitWorktreeLabel} placement="top">
                  <button
                    type="button"
                    title=""
                    aria-label={exitWorktreeLabel}
                    className={exitButtonClass}
                    onClick={(e) => {
                      e.stopPropagation()
                      ;(onSwitchWorktree ?? onOpenRepo)(mainWorktree.path)
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <LuLogOut className="size-3 shrink-0" aria-hidden />
                  </button>
                </Tooltip>
              )}
            </span>
          ) : undefined

          return {
            id: entry.path,
            render: () => (
              <SidebarRow
                key={entry.path}
                label={branchLabel}
                icon={entry.current ? LuMonitor : LuFolderGit2}
                title={rowTitle}
                depth={1}
                multiSelectable
                current={entry.current}
                active={isSelected}
                adjacentPrevActive={isSelected && prevSelected}
                parentId="section:worktree"
                sidebarItemKey={`worktree:${entry.path}`}
                spotlightTarget={sidebarSpotlightMap?.get(`worktree:${entry.path}`)}
                onClearSpotlight={onClearSidebarSpotlight}
                rightSlot={rightSlot}
                onClick={(event) => (onWorktreeClick ? onWorktreeClick(event, entry) : onSelect({ kind: 'worktree', path: entry.path }))}
                onDoubleClick={switchable ? () => (onSwitchWorktree ?? onOpenRepo)(entry.path) : manageMissing ? () => onManagePrunableWorktree?.(entry) : undefined}
                onContextMenu={(e) => handleWorktreeContextMenu(e, entry)}
              />
            ),
          }
        }),
      },
      {
        id: 'submodule',
        title: t('git.sidebar.sections.submodule'),
        total: view.submodules.length,
        matchCount: filteredSubmodules.length,
        icon: LuBoxes,
        searchPlaceholder: t('git.sidebar.search.submodule'),
        rows: filteredSubmodules.map((sub) => ({
          id: sub.path,
          render: () => (
            <SidebarRow
              key={sub.path}
              label={sub.path}
              icon={LuBoxes}
              title={sub.describe || sub.hash}
              depth={1}
              active={false}
              parentId="section:submodule"
              sidebarItemKey={`submodule:${sub.path}`}
              spotlightTarget={sidebarSpotlightMap?.get(`submodule:${sub.path}`)}
              onClearSpotlight={onClearSidebarSpotlight}
              onClick={() => onOpenRepo(sub.repo)}
            />
          ),
        })),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      t,
      view,
      localMatchCount,
      localAllOpen,
      localFolderIds,
      localTree,
      folderOpen,
      toggleLocalAll,
      toggleFolder,
      setFolderOpen,
      active,
      onSelect,
      focusRowId,
      soloBranch,
      activeSoloBranches,
      localSoloSet,
      remoteSoloSet,
      onSoloBranch,
      remoteMatchCount,
      remoteAllOpen,
      remoteTrees,
      remoteFolderIds,
      remoteDefault,
      openRemotes,
      remoteUpdates,
      updatesByRemote,
      updateByName,
      ciByBranch,
      governanceByRemoteName,
      archivedRemoteHeaderStatus,
      filteredStashes,
      filteredTags,
      filteredWorktrees,
      filteredSubmodules,
      isEdge,
      onOpenRepo,
      openWorktreeFolder,
      onSwitchWorktree,
      onManagePrunableWorktree,
      soloRemote,
      hiddenRemotes,
    ]
  )
}
