'use client'

import React from 'react'
import { LuCloud, LuEye, LuGitBranch } from 'react-icons/lu'

import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { handleTreeParentKey } from '@/components/git/treeExpandKey'
import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import type { TooltipPlacement } from '@/components/sk/Tooltip/tooltipPosition'
import type { AgentSidebarAnnotation } from '@/lib/agent/spotlight-context'
import { cn } from '@/lib/utils'

import { resolveSidebarLeftDotLayout, sidebarRowStateClass } from './sidebarUtils'

/** Shared ahead/behind counters and set-upstream cloud icon trigger with instant tooltips for local branches. */
export function LocalBranchStatusBadges({
  ahead,
  behind,
  upstream,
  onSetUpstream,
  hoverVisibleClass = 'group-hover/row:opacity-100',
}: {
  ahead?: number
  behind?: number
  upstream?: string
  onSetUpstream?: () => void
  hoverVisibleClass?: string
}) {
  const t = useT()
  const upstreamLabel = t('git.operations.setUpstreamTitle') || t('git.operations.setUpstream') || 'Set Upstream Branch'

  return (
    <>
      {ahead !== undefined && ahead > 0 && (
        <Tooltip content={t('git.operations.aheadCommits', { count: ahead }) || `Ahead by ${ahead} commit${ahead > 1 ? 's' : ''}`} placement="top">
          <span className="font-mono text-[11px] text-ink-soft select-none flex items-center gap-0.5">
            <AnimatedCounter value={ahead} max={99} suffix=" ↑" />
          </span>
        </Tooltip>
      )}
      {behind !== undefined && behind > 0 && (
        <Tooltip content={t('git.operations.behindCommits', { count: behind }) || `Behind by ${behind} commit${behind > 1 ? 's' : ''}`} placement="top">
          <span className="font-mono text-[11px] text-ink-soft select-none flex items-center gap-0.5">
            <AnimatedCounter value={behind} max={99} suffix=" ↓" />
          </span>
        </Tooltip>
      )}
      {!upstream && onSetUpstream && (
        <Tooltip content={upstreamLabel} placement="top">
          <button
            type="button"
            aria-label={upstreamLabel}
            onClick={(e: React.MouseEvent) => {
              e.stopPropagation()
              onSetUpstream()
            }}
            className={cn(
              'opacity-0 focus-visible:opacity-100 hover:text-accent rounded px-1 text-[11px] text-ink-soft select-none transition-opacity flex items-center gap-0.5 cursor-pointer',
              hoverVisibleClass
            )}
          >
            <LuCloud className="size-3 shrink-0" aria-hidden="true" />
          </button>
        </Tooltip>
      )}
    </>
  )
}

/** Pure eye-icon solo indicator for focused branch rows (no trailing X); clicking unsolos that branch. */
export function SidebarSoloBadge({ title, testId = 'sidebar-branch-solo-badge', onClear }: { label?: string; title?: string; testId?: string; onClear?: () => void }) {
  if (!onClear) {
    return (
      <span data-testid={testId} title={title} aria-label={title} className="inline-flex shrink-0 items-center justify-center text-accent select-none">
        <LuEye className="size-3.5 shrink-0" aria-hidden="true" />
      </span>
    )
  }
  return (
    <span
      role="button"
      tabIndex={0}
      data-testid={testId}
      aria-label={title}
      title={title}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onClear()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          onClear()
        }
      }}
      className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-accent transition-colors hover:bg-accent/18 select-none"
    >
      <LuEye className="size-3.5 shrink-0" aria-hidden="true" />
    </span>
  )
}

export interface SidebarRowProps {
  label: string
  branchName?: string
  title?: string
  current?: boolean
  isSolo?: boolean
  onUnsolo?: () => void
  active: boolean
  adjacentPrevActive?: boolean
  depth?: number
  parentId?: string
  notice?: boolean
  ahead?: number
  behind?: number
  upstream?: string
  kind?: 'local' | 'remote'
  /** Optional leading icon rendered right before the row label (defaults to `LuGitBranch` for branch rows). */
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
  multiSelectable?: boolean
  className?: string
  /** Status dot slot rendered in the left gutter (e.g. CI status dot), taking precedence over `notice`. */
  leftSlot?: React.ReactNode
  /** Non-tool status icons/badges rendered right after the branch label (`Tools > Status Icons > Title`). */
  statusSlot?: React.ReactNode
  /** Interactive tool/action slot pinned to the right edge (`Tools > Status Icons > Title`). */
  rightSlot?: React.ReactNode
  spotlightTarget?: AgentSidebarAnnotation
  sidebarItemKey?: string
  tooltipContent?: React.ReactNode
  tooltipPlacement?: TooltipPlacement
  onClearSpotlight?: () => void
  onSetUpstream?: () => void
  onClick: (e?: React.MouseEvent) => void
  onDoubleClick?: () => void
  onContextMenu?: (e: React.MouseEvent) => void
  onPointerEnter?: () => void
  onPointerLeave?: () => void
}

export function SidebarRow({
  label,
  branchName,
  title,
  current,
  isSolo,
  onUnsolo,
  active,
  adjacentPrevActive = false,
  depth = 0,
  parentId,
  notice,
  ahead,
  behind,
  upstream,
  kind,
  icon: CustomIcon,
  multiSelectable,
  className,
  leftSlot,
  statusSlot,
  rightSlot,
  spotlightTarget,
  sidebarItemKey,
  tooltipContent,
  tooltipPlacement = 'right',
  onClearSpotlight: _onClearSpotlight,
  onSetUpstream,
  onClick,
  onDoubleClick,
  onContextMenu,
  onPointerEnter,
  onPointerLeave,
}: SidebarRowProps) {
  const t = useT()
  const hasLocalToolsOrCounters = kind === 'local' && ((ahead !== undefined && ahead > 0) || (behind !== undefined && behind > 0) || Boolean(!upstream && onSetUpstream))
  const hasRightContent = hasLocalToolsOrCounters || Boolean(rightSlot)
  const leftDotLayout = resolveSidebarLeftDotLayout(depth)

  const rowNode = (
    <div
      role="treeitem"
      tabIndex={0}
      data-git-sidebar-branch={branchName || (kind === 'local' ? label : undefined)}
      data-sidebar-item-key={sidebarItemKey}
      data-sidebar-spotlit={spotlightTarget ? 'true' : undefined}
      title={!tooltipContent ? spotlightTarget?.reason || (title && title !== label ? title : undefined) : undefined}
      aria-selected={active}
      aria-current={active ? 'true' : undefined}
      data-current={current ? 'true' : undefined}
      className={cn(
        'group/row relative flex h-8 w-full cursor-pointer select-text items-center justify-start px-2 font-normal text-xs transition-colors rounded-none outline-none focus-visible:ring-1 focus-visible:ring-inset',
        spotlightTarget ? 'focus-visible:ring-accent' : current ? 'focus-visible:ring-ok' : 'focus-visible:ring-focus-contrast',
        sidebarRowStateClass({
          current,
          active,
          adjacentPrevActive,
          spotlit: spotlightTarget ? (spotlightTarget.role === 'primary' ? 'primary' : 'secondary') : null,
        }),
        className
      )}
      style={depth > 0 ? { paddingLeft: 8 + depth * 14 } : undefined}
      onMouseDown={(event) => {
        if (multiSelectable && (event.shiftKey || event.metaKey || event.ctrlKey)) {
          event.preventDefault()
        }
      }}
      onClick={(event) => {
        const hasModifier = Boolean(event.shiftKey || event.metaKey || event.ctrlKey)
        const sel = typeof window !== 'undefined' ? window.getSelection() : null
        if (multiSelectable && hasModifier) {
          sel?.removeAllRanges()
        } else if (sel && sel.toString().trim().length > 0) {
          return
        }
        onClick(event)
      }}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onKeyDown={(event: React.KeyboardEvent) => {
        if (event.target instanceof HTMLElement && event.target !== event.currentTarget && event.target.closest('button')) return
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && onDoubleClick) {
          event.preventDefault()
          event.stopPropagation()
          onDoubleClick()
          return
        }
        if ((event.key === 'Enter' || event.key === ' ') && !event.metaKey && !event.ctrlKey && !event.altKey) {
          event.preventDefault()
          onClick()
          return
        }
        handleTreeParentKey(event, parentId)
      }}
    >
      {leftSlot || notice ? (
        <span style={{ left: leftDotLayout.left }} className={cn('absolute top-1/2 -translate-y-1/2 inline-flex items-center justify-center', leftDotLayout.boxClass)}>
          {leftSlot ?? (
            <span aria-label={t('git.sidebar.remoteNewAria')} className="inline-flex size-full items-center justify-center select-none">
              <span className={cn('size-1.5 rounded-full', active ? 'bg-current' : 'bg-accent')} />
            </span>
          )}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        <span data-git-sidebar-label className="min-w-0 whitespace-nowrap text-left select-text flex items-center">
          {CustomIcon ? (
            <CustomIcon className={cn('size-3.5 shrink-0 select-none mr-1.5', active || spotlightTarget ? 'text-current' : 'text-ink-soft')} aria-hidden />
          ) : kind === 'local' || kind === 'remote' ? (
            <LuGitBranch className={cn('size-3.5 shrink-0 select-none mr-1.5', active || spotlightTarget ? 'text-current' : 'text-ink-soft')} aria-hidden />
          ) : null}
          <span className="truncate">{label}</span>
        </span>
        {statusSlot}
        {isSolo ? <SidebarSoloBadge label={t('git.operations.soloBadge') || 'Solo'} title={t('git.operations.unsoloBranch') || 'Unsolo branch'} onClear={onUnsolo} /> : null}
      </div>
      {hasRightContent ? (
        <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          {kind === 'local' && <LocalBranchStatusBadges ahead={ahead} behind={behind} upstream={upstream} onSetUpstream={onSetUpstream} />}
          {rightSlot}
        </div>
      ) : null}
    </div>
  )

  if (tooltipContent) {
    return (
      <Tooltip content={tooltipContent} placement={tooltipPlacement} touchBehavior="passthrough" triggerClassName="block w-full">
        {rowNode}
      </Tooltip>
    )
  }

  return rowNode
}
