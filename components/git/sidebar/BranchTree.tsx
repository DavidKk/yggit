'use client'

import React from 'react'
import { LuChevronDown, LuChevronRight, LuFolder, LuRadar, LuTriangleAlert } from 'react-icons/lu'

import { BranchCiBadge, FolderCiDot, resolveBranchCiSummary, summarizeFolderCiIssues } from '@/components/git/mr/BranchCiBadge'
import { RemoteBranchGovernanceBadges } from '@/components/git/mr/RemoteBranchGovernanceBadges'
import { handleTreeExpandKey, handleTreeParentKey } from '@/components/git/treeExpandKey'
import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import type { AgentSidebarAnnotation } from '@/lib/agent/spotlight-context'
import { resolveBranchGovernanceForItem } from '@/lib/git/branch-governance'
import type { BranchCiStatusSummary, PlatformBranchGovernance } from '@/lib/git/platform-mr-types'
import type { GitRemoteProbe, GitSelection } from '@/lib/git/types'
import type { MessageKey } from '@/lib/i18n'
import type { TeamConflictRadarWarning } from '@/lib/team/types'
import { cn } from '@/lib/utils'

import { LocalBranchStatusBadges, SidebarRow, SidebarSoloBadge } from './SidebarRow'
import { type BranchItem, type BranchNode, resolveSidebarLeftDotLayout, sidebarRowStateClass } from './sidebarUtils'

export interface BranchTreeProps {
  nodes: BranchNode[]
  depth: number
  active: string
  kind: 'local' | 'remote'
  folderOpen: (id: string) => boolean
  onToggleFolder: (id: string) => void
  onSetFolder: (id: string, next: boolean) => void
  onSelect: (selection: GitSelection) => void
  onContextMenu?: (e: React.MouseEvent, item: BranchItem, kind: 'local' | 'remote') => void
  onFolderContextMenu?: (e: React.MouseEvent, node: BranchNode, kind: 'local' | 'remote', folderId: string, expanded: boolean) => void
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => Promise<void> | void
  onSetUpstream?: (branch: string) => void
  soloBranch?: string | null
  soloBranches?: ReadonlySet<string>
  onToggleSoloBranch?: (branch: string) => void
  idPrefix?: string
  parentId?: string
  repo?: string
  updateByName?: Map<string, GitRemoteProbe>
  ciByBranch?: Map<string, BranchCiStatusSummary>
  radarByBranch?: Map<string, TeamConflictRadarWarning[]>
  governance?: PlatformBranchGovernance
  governanceByRemoteName?: Map<string, PlatformBranchGovernance>
  remoteSource?: string
  sidebarSpotlightMap?: Map<string, AgentSidebarAnnotation>
  onClearSidebarSpotlight?: () => void
  selectedBranches?: Set<string>
  adjacentPrevActive?: boolean
  onBranchClick?: (event: React.MouseEvent | undefined, item: BranchItem, kind: 'local' | 'remote') => void
  onBranchHoverStart?: (branchName: string) => void
  onBranchHoverEnd?: () => void
}

function resolveRadarBranchWarning(
  item: BranchItem,
  kind: 'local' | 'remote',
  remoteSource: string | undefined,
  radarByBranch?: Map<string, TeamConflictRadarWarning[]>
): TeamConflictRadarWarning | undefined {
  if (!radarByBranch || radarByBranch.size === 0) return undefined
  const cleanRemote = kind === 'remote' && remoteSource && item.name.startsWith(`${remoteSource}/`) ? item.name.slice(remoteSource.length + 1) : item.path || item.name
  const candidates = [item.name, item.path, cleanRemote].filter(Boolean)
  for (const key of candidates) {
    const warnings = radarByBranch.get(key)
    if (warnings && warnings.length > 0) return warnings[0]
  }
  return undefined
}

export function BranchTree({
  nodes,
  depth,
  active,
  kind,
  folderOpen,
  onToggleFolder,
  onSetFolder,
  onSelect,
  onContextMenu,
  onFolderContextMenu,
  onCheckoutBranch,
  onSetUpstream,
  soloBranch,
  soloBranches,
  onToggleSoloBranch,
  idPrefix = kind,
  parentId,
  repo: _repo,
  updateByName,
  ciByBranch,
  radarByBranch,
  governance,
  governanceByRemoteName,
  remoteSource,
  sidebarSpotlightMap,
  onClearSidebarSpotlight,
  selectedBranches,
  adjacentPrevActive = false,
  onBranchClick,
  onBranchHoverStart,
  onBranchHoverEnd,
}: BranchTreeProps) {
  const t = useT()
  const leftDotLayout = resolveSidebarLeftDotLayout(depth)
  return (
    <>
      {nodes.map((node) => {
        const folderId = `${idPrefix}:${node.id}`
        if (node.children.length === 0 && node.item) {
          const probe = updateByName?.get(node.item.name)
          const ciSummary = resolveBranchCiSummary({ item: node.item, kind, ciByBranch, remoteSource })
          const visibleCiSummary = ciSummary && (ciSummary.status === 'failed' || ciSummary.status === 'running' || ciSummary.status === 'pending') ? ciSummary : undefined
          const govTarget = resolveBranchGovernanceForItem({
            kind,
            branchPath: node.item.path,
            branchName: node.item.name,
            upstream: node.item.upstream,
            remoteSource,
            governance,
            governanceByRemoteName,
          })
          const itemKey = `${kind}:${node.item.name}`
          const radarWarning = resolveRadarBranchWarning(node.item, kind, remoteSource, radarByBranch)
          const radarCount = radarWarning ? (radarWarning.conflictFiles.length > 0 ? radarWarning.conflictFiles.length : radarWarning.overlappingPaths.length) : 0
          const radarTooltip = radarWarning
            ? (t('gitAgent.teamRadarSidebarTooltip' as MessageKey) || 'Team conflict radar: @{username} ({machine}) · {count} file(s)')
                .replace('{username}', radarWarning.username)
                .replace('{machine}', radarWarning.machineLabel)
                .replace('{count}', String(radarCount))
            : ''
          const spotlightTarget = sidebarSpotlightMap?.get(itemKey)
          const isSelected = Boolean(selectedBranches?.has(node.item.name)) || active === `${kind}:${node.item.name}`
          const isCurrentLeaf = kind === 'local' && Boolean(node.item.current)
          return (
            <SidebarRow
              key={folderId}
              label={node.label}
              branchName={node.item.name}
              sidebarItemKey={itemKey}
              spotlightTarget={spotlightTarget}
              onClearSpotlight={onClearSidebarSpotlight}
              multiSelectable
              adjacentPrevActive={adjacentPrevActive && isSelected}
              title={
                probe
                  ? t('git.sidebar.remoteNewTip', {
                      label: node.item.title || node.item.name,
                      tip: probe.remoteTip.slice(0, 7),
                    })
                  : node.item.title
              }
              current={node.item.current}
              isSolo={Boolean(soloBranches ? soloBranches.has(node.item.name) : soloBranch === node.item.name)}
              onUnsolo={onToggleSoloBranch ? () => onToggleSoloBranch(node.item!.name) : undefined}
              active={isSelected}
              depth={depth}
              parentId={parentId}
              notice={Boolean(probe)}
              ahead={node.item.ahead}
              behind={node.item.behind}
              upstream={node.item.upstream}
              kind={kind}
              leftSlot={visibleCiSummary ? <BranchCiBadge summary={visibleCiSummary} ahead={kind === 'local' ? node.item.ahead : undefined} /> : undefined}
              statusSlot={
                govTarget || radarWarning ? (
                  <span className="inline-flex items-center gap-1">
                    {radarWarning ? (
                      <Tooltip content={radarTooltip} placement="top">
                        <span
                          data-branch-radar-status={radarWarning.severity}
                          aria-label={radarTooltip}
                          className={cn('inline-flex size-4 shrink-0 items-center justify-center rounded', radarWarning.severity === 'error' ? 'text-fail' : 'text-warn')}
                        >
                          {radarWarning.severity === 'error' ? <LuTriangleAlert className="size-3" aria-hidden="true" /> : <LuRadar className="size-3" aria-hidden="true" />}
                        </span>
                      </Tooltip>
                    ) : null}
                    {govTarget ? (
                      <RemoteBranchGovernanceBadges
                        branchPath={govTarget.branchPath}
                        branchName={govTarget.branchName}
                        remoteSource={govTarget.remoteSource}
                        upstream={govTarget.upstream}
                        governance={govTarget.governance}
                        active={isSelected}
                      />
                    ) : null}
                  </span>
                ) : undefined
              }
              onSetUpstream={onSetUpstream ? () => onSetUpstream(node.item!.name) : undefined}
              onClick={(event) => {
                if (onBranchClick) onBranchClick(event, node.item!, kind)
                else onSelect({ kind, name: node.item!.name })
              }}
              onDoubleClick={isCurrentLeaf ? undefined : () => onCheckoutBranch?.(node.item!.name, kind === 'remote')}
              onContextMenu={(e) => onContextMenu?.(e, node.item!, kind)}
              onPointerEnter={() => onBranchHoverStart?.(node.item!.name)}
              onPointerLeave={() => onBranchHoverEnd?.()}
            />
          )
        }

        const expanded = folderOpen(folderId)
        const isCurrentBranch = kind === 'local' && node.item ? Boolean(node.item.current) : false
        const branchActive = node.item ? Boolean(selectedBranches?.has(node.item.name)) || active === `${kind}:${node.item.name}` : false
        const folderItemKey = node.item ? `${kind}:${node.item.name}` : undefined
        const folderSpotlight = folderItemKey ? sidebarSpotlightMap?.get(folderItemKey) : undefined
        const folderBranchCi = node.item ? resolveBranchCiSummary({ item: node.item, kind, ciByBranch, remoteSource }) : undefined
        const visibleFolderCi =
          folderBranchCi && (folderBranchCi.status === 'failed' || folderBranchCi.status === 'running' || folderBranchCi.status === 'pending') ? folderBranchCi : undefined
        const folderCiIssues = !expanded && !node.item ? summarizeFolderCiIssues(node, kind, ciByBranch, remoteSource) : { failedCount: 0, runningCount: 0 }
        const folderGovTarget = node.item
          ? resolveBranchGovernanceForItem({
              kind,
              branchPath: node.item.path,
              branchName: node.item.name,
              upstream: node.item.upstream,
              remoteSource,
              governance,
              governanceByRemoteName,
            })
          : null
        return (
          <div key={folderId}>
            <div
              role="treeitem"
              tabIndex={0}
              data-git-tree-id={folderId}
              data-git-sidebar-branch={node.item ? node.item.name : undefined}
              data-sidebar-item-key={folderItemKey}
              data-sidebar-spotlit={folderSpotlight ? 'true' : undefined}
              title={folderSpotlight?.reason || (node.item?.title && node.item.title !== node.label ? node.item.title : undefined)}
              aria-expanded={expanded}
              aria-selected={branchActive}
              aria-current={branchActive ? 'true' : undefined}
              data-current={isCurrentBranch ? 'true' : undefined}
              className={cn(
                'group/folder relative flex h-8 w-full cursor-pointer select-text items-center justify-start gap-1.5 rounded-none px-2 font-normal text-xs transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset',
                folderSpotlight ? 'focus-visible:ring-accent' : isCurrentBranch ? 'focus-visible:ring-ok' : 'focus-visible:ring-focus-contrast',
                sidebarRowStateClass({
                  current: isCurrentBranch,
                  active: branchActive,
                  adjacentPrevActive: adjacentPrevActive && branchActive,
                  muted: true,
                  spotlit: folderSpotlight ? (folderSpotlight.role === 'primary' ? 'primary' : 'secondary') : null,
                })
              )}
              style={depth > 0 ? { paddingLeft: 8 + depth * 14 } : undefined}
              onMouseDown={(event) => {
                if (node.item && (event.shiftKey || event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                }
              }}
              onClick={(event) => {
                const hasModifier = Boolean(event.shiftKey || event.metaKey || event.ctrlKey)
                const sel = typeof window !== 'undefined' ? window.getSelection() : null
                if (node.item && hasModifier) {
                  sel?.removeAllRanges()
                } else if (sel && sel.toString().trim().length > 0) {
                  return
                }
                if (node.item) {
                  if (onBranchClick) onBranchClick(event, node.item, kind)
                  else onSelect({ kind, name: node.item.name })
                } else {
                  onToggleFolder(folderId)
                }
              }}
              onDoubleClick={
                node.item && !isCurrentBranch
                  ? () => {
                      onCheckoutBranch?.(node.item!.name, kind === 'remote')
                    }
                  : undefined
              }
              onPointerEnter={() => {
                if (node.item) onBranchHoverStart?.(node.item.name)
              }}
              onPointerLeave={() => {
                if (node.item) onBranchHoverEnd?.()
              }}
              onContextMenu={(e) => {
                if (node.item) {
                  onContextMenu?.(e, node.item, kind)
                } else {
                  onFolderContextMenu?.(e, node, kind, folderId, expanded)
                }
              }}
              onKeyDown={(event: React.KeyboardEvent) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && node.item) {
                  event.preventDefault()
                  event.stopPropagation()
                  if (!isCurrentBranch) onCheckoutBranch?.(node.item.name, kind === 'remote')
                  return
                }
                if ((event.key === 'Enter' || event.key === ' ') && !event.metaKey && !event.ctrlKey && !event.altKey) {
                  event.preventDefault()
                  if (node.item) onSelect({ kind, name: node.item.name })
                  else onToggleFolder(folderId)
                  return
                }
                if (handleTreeExpandKey(event, expanded, (next) => onSetFolder(folderId, next))) return
                handleTreeParentKey(event, parentId)
              }}
            >
              {node.item && visibleFolderCi ? (
                <BranchCiBadge
                  summary={visibleFolderCi}
                  ahead={kind === 'local' ? node.item.ahead : undefined}
                  className={cn('absolute top-1/2 -translate-y-1/2', leftDotLayout.boxClass)}
                  style={{ left: leftDotLayout.left }}
                />
              ) : !node.item && folderCiIssues.failedCount + folderCiIssues.runningCount > 0 ? (
                <FolderCiDot
                  failedCount={folderCiIssues.failedCount}
                  runningCount={folderCiIssues.runningCount}
                  className={cn('absolute top-1/2 -translate-y-1/2', leftDotLayout.boxClass)}
                  style={{ left: leftDotLayout.left }}
                />
              ) : null}
              <span
                role="button"
                tabIndex={-1}
                className="inline-flex size-3.5 shrink-0 cursor-pointer items-center justify-center select-none"
                onClick={(event: React.MouseEvent) => {
                  event.stopPropagation()
                  onToggleFolder(folderId)
                }}
              >
                {expanded ? <LuChevronDown className="size-3" aria-hidden /> : <LuChevronRight className="size-3" aria-hidden />}
              </span>
              <LuFolder className={cn('size-3 shrink-0 select-none', branchActive || folderSpotlight ? 'text-current' : 'text-ink-soft')} aria-hidden />
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <span data-git-sidebar-label className="min-w-0 truncate whitespace-nowrap text-left text-xs select-text">
                  {node.label}
                </span>
                {folderGovTarget ? (
                  <RemoteBranchGovernanceBadges
                    branchPath={folderGovTarget.branchPath}
                    branchName={folderGovTarget.branchName}
                    remoteSource={folderGovTarget.remoteSource}
                    upstream={folderGovTarget.upstream}
                    governance={folderGovTarget.governance}
                    active={branchActive}
                  />
                ) : null}
                {node.item && (soloBranches ? soloBranches.has(node.item.name) : soloBranch === node.item.name) ? (
                  <SidebarSoloBadge
                    label={t('git.operations.soloBadge') || 'Solo'}
                    title={t('git.operations.unsoloBranch') || 'Unsolo branch'}
                    onClear={onToggleSoloBranch ? () => onToggleSoloBranch(node.item!.name) : undefined}
                  />
                ) : null}
              </div>
              {node.item &&
              kind === 'local' &&
              ((node.item.ahead !== undefined && node.item.ahead > 0) ||
                (node.item.behind !== undefined && node.item.behind > 0) ||
                Boolean(!node.item.upstream && onSetUpstream)) ? (
                <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-1">
                  <LocalBranchStatusBadges
                    ahead={node.item.ahead}
                    behind={node.item.behind}
                    upstream={node.item.upstream}
                    onSetUpstream={onSetUpstream ? () => onSetUpstream(node.item!.name) : undefined}
                    hoverVisibleClass="group-hover/folder:opacity-100"
                  />
                </div>
              ) : null}
            </div>
          </div>
        )
      })}
    </>
  )
}
