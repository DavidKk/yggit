'use client'

import { type CSSProperties, memo, useMemo } from 'react'

import { AnnotationBadge } from '@/components/git/agent/spotlight/AnnotationBadge'
import { CommitStatusBadge } from '@/components/git/CommitStatusBadge'
import { BADGE_H, commitFindHit, isCommitCurrentBranch } from '@/components/git/graph/GraphPrimitives'
import { refChips, RefChipsCell } from '@/components/git/RefChipsCell'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { DOT, type graphScene, laneColor, xAt } from '@/lib/git/graph-scene'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitCommit } from '@/lib/git/types'
import { cn } from '@/lib/utils'
import type { SpotlightTarget } from '@/services/git/agent-impact'

export interface GraphCommitRowProps {
  commit: GitCommit
  index: number
  point: ReturnType<typeof graphScene>['points'][number] | undefined
  headIndex: number
  branch: string
  columns: string
  selected: boolean
  isHovered: boolean
  findNeedle: string
  highlight: string
  isLineageActive: boolean
  isLineageHit: boolean
  spotlightTarget: SpotlightTarget | undefined
  isSpotlightDimmed: boolean
  isHoverBranchActive: boolean
  isBranchActive: boolean
  isHoverBranchMember: boolean
  remoteNames: string[]
  hiddenRemotes?: string[]
  soloRemote?: string | null
  soloBranch?: GitHistoryBranch | null
  checkedOut: Set<string>
  currentBranch?: string
  conflictRecord: MergeConflictRecord | undefined
  onSelect?: (commit: GitCommit) => void
  onOpenConflictView?: (hash: string, file?: string) => void
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => Promise<void> | void
  onPushBranch?: (branch: string) => Promise<void> | void
  onPullBranch?: (branch: string) => Promise<void> | void
  onCreateBranch?: (branch: string, startPoint?: string) => Promise<void> | void
  onDeleteBranch?: (branch: string) => Promise<void> | void
  onRenameBranch?: (oldName: string) => Promise<void> | void
  onSoloBranch?: (branch: string | null, isRemote?: boolean) => void
  onBranchPointerEnter: (branchName: string) => void
  onBranchPointerLeave: () => void
  onRowPointerEnter: (hash: string) => void
  onRowPointerLeave: (hash: string) => void
  onRowContextMenu: (target: 'branch' | 'commit' | 'graph', commit: GitCommit, branchList: string[], color: string, anchor: { x: number; y: number }) => void
}

/** Memoized single commit row so hover and selection updates only re-render touched rows. */
export const GraphCommitRow = memo(function GraphCommitRow({
  commit,
  index,
  point,
  headIndex,
  branch,
  columns,
  selected,
  isHovered,
  findNeedle,
  highlight,
  isLineageActive,
  isLineageHit,
  spotlightTarget,
  isSpotlightDimmed,
  isHoverBranchActive,
  isBranchActive,
  isHoverBranchMember,
  remoteNames,
  hiddenRemotes,
  soloRemote,
  soloBranch,
  checkedOut,
  currentBranch,
  conflictRecord,
  onSelect,
  onOpenConflictView,
  onCheckoutBranch,
  onPushBranch,
  onPullBranch,
  onCreateBranch,
  onDeleteBranch,
  onRenameBranch,
  onSoloBranch,
  onBranchPointerEnter,
  onBranchPointerLeave,
  onRowPointerEnter,
  onRowPointerLeave,
  onRowContextMenu,
}: GraphCommitRowProps) {
  const chips = useMemo(() => refChips(commit.refs, remoteNames, { hiddenRemotes, soloRemote }), [commit.refs, remoteNames, hiddenRemotes, soloRemote])
  const findHit = commitFindHit(commit, findNeedle)
  const color = point ? laneColor(point.color) : 'var(--accent)'
  const isSpotlightHit = Boolean(spotlightTarget)
  const isHead = index === headIndex || commit.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))
  const isCommitCurrent = isCommitCurrentBranch(commit, chips, checkedOut, headIndex, index, currentBranch)
  const isCurrentBranchHead = Boolean(
    isCommitCurrent || (currentBranch && commit.refs.some((r) => r === currentBranch || r === `HEAD -> ${currentBranch}` || r.endsWith(`/${currentBranch}`)))
  )
  const marked = Boolean(highlight && commit.refs.some((r) => r === highlight || r === `HEAD -> ${highlight}` || r === `tag: ${highlight}` || r.endsWith(`/${highlight}`)))
  const isBranchHit = isHoverBranchActive ? Boolean(isBranchActive && isHoverBranchMember) : isCurrentBranchHead || marked
  const rowTintClass = cn(
    isSpotlightHit && spotlightTarget?.role === 'primary'
      ? 'bg-[color-mix(in_oklab,var(--accent)_22%,transparent)] ring-1 ring-inset ring-accent/60'
      : isSpotlightHit
        ? 'bg-[color-mix(in_oklab,var(--accent)_14%,transparent)] ring-1 ring-inset ring-blue-500/40'
        : isLineageHit
          ? 'bg-[color-mix(in_oklab,var(--accent)_16%,transparent)] ring-1 ring-inset ring-accent/35'
          : ''
  )
  const isMerge = commit.parents.length > 1
  const isConflictedMerge = isMerge && Boolean(conflictRecord?.hasConflict)
  const nodeRadius = isMerge ? (selected ? 8.5 : 4) : selected ? 12.5 : isHead ? 10 : 8
  const nodeX = xAt(point?.lane ?? 0)

  const openMenu = (target: 'branch' | 'commit' | 'graph', x: number, y: number) => {
    const branchList = [...chips.map((c) => c.label), ...(branch ? [branch] : [])]
    onRowContextMenu(target, commit, branchList, color, { x, y })
  }

  return (
    <li
      className="group/commit git-commit-row relative z-0 h-[26px] max-h-[26px] min-w-0 shrink-0 overflow-visible hover:z-10"
      onPointerEnter={() => onRowPointerEnter(commit.hash)}
      onPointerLeave={() => onRowPointerLeave(commit.hash)}
    >
      <div
        className="git-graph-col-pill"
        data-selected={selected ? 'true' : 'false'}
        data-branch-hit={isBranchHit ? 'true' : 'false'}
        style={
          {
            '--row-tint': color,
            '--node-x': `${nodeX}px`,
            '--node-radius': `${nodeRadius}px`,
          } as CSSProperties
        }
      />
      <div
        className="git-message-col-pill"
        data-selected={selected ? 'true' : 'false'}
        data-branch-hit={isBranchHit ? 'true' : 'false'}
        style={{ '--row-tint': color } as CSSProperties}
      />
      <div
        role="row"
        tabIndex={0}
        aria-selected={selected}
        data-git-commit-hash={commit.hash}
        className={cn(
          'group/commit grid h-[26px] max-h-[26px] w-full min-w-0 cursor-pointer select-text items-center justify-start gap-0 rounded-none border-0 bg-transparent px-0 text-left leading-none font-normal outline-none focus:outline-none focus-visible:outline-none transition-opacity duration-150',
          findNeedle && !findHit && 'opacity-35',
          isLineageActive && !isLineageHit && !selected && !isHovered && 'opacity-35 hover:opacity-100',
          isSpotlightDimmed && !selected && !isHovered && 'opacity-35 hover:opacity-100',
          isHoverBranchActive && isBranchActive && !isHoverBranchMember && !selected && !isHovered && 'opacity-25 hover:opacity-100'
        )}
        style={{ gridTemplateColumns: columns }}
        onClick={() => {
          const sel = window.getSelection()
          if (sel && sel.toString().length > 0) return
          onSelect?.(commit)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onSelect?.(commit)
          }
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          openMenu('commit', event.clientX, event.clientY)
        }}
      >
        <span
          data-git-branch-cell
          className="flex h-[26px] min-h-0 min-w-0 items-center justify-start overflow-hidden bg-transparent pl-0.5"
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
            openMenu('branch', event.clientX, event.clientY)
          }}
        >
          {chips.length > 0 ? (
            <>
              <RefChipsCell
                chips={chips}
                commit={commit}
                checkedOut={checkedOut}
                color={color}
                remoteNames={remoteNames}
                onBranchHoverStart={onBranchPointerEnter}
                onBranchHoverEnd={onBranchPointerLeave}
                onSelectCommit={onSelect}
                onCheckoutBranch={onCheckoutBranch}
                onPushBranch={onPushBranch}
                onPullBranch={onPullBranch}
                onCreateBranch={onCreateBranch}
                onDeleteBranch={onDeleteBranch}
                onRenameBranch={onRenameBranch}
                currentBranch={currentBranch}
                soloBranch={soloBranch}
                onSoloBranch={onSoloBranch}
              />
              {spotlightTarget && <AnnotationBadge target={spotlightTarget} className="ml-1 shrink-0" />}
              <span
                className={cn('min-w-2 flex-1', isCommitCurrent ? 'h-0.5' : 'h-px')}
                style={{
                  background: isCommitCurrent ? color : undefined,
                  backgroundImage: isCommitCurrent ? undefined : `repeating-linear-gradient(to right, ${color} 0, ${color} 3px, transparent 3px, transparent 6px)`,
                  opacity: isCommitCurrent ? 1 : 0.7,
                }}
              />
            </>
          ) : branch ? (
            <>
              <span
                className={cn(
                  'max-w-full min-w-0 cursor-pointer items-center justify-start truncate rounded-sm px-2 text-[12px] leading-none font-medium select-text',
                  isHovered ? 'inline-flex opacity-[0.85]' : 'hidden opacity-[0.45] group-hover/commit:inline-flex'
                )}
                style={{
                  height: BADGE_H,
                  color,
                  background: `color-mix(in oklab, ${color} 16%, var(--panel))`,
                  border: `1px solid color-mix(in oklab, ${color} 30%, transparent)`,
                }}
                title={branch}
                onClick={(e) => {
                  e.stopPropagation()
                  onSelect?.(commit)
                }}
                onPointerEnter={() => onBranchPointerEnter(branch)}
                onPointerLeave={onBranchPointerLeave}
              >
                {branch}
              </span>
              {spotlightTarget && <AnnotationBadge target={spotlightTarget} className="ml-1 shrink-0" />}
              <span
                className={cn('h-px min-w-2 flex-1', isHovered ? 'inline-flex opacity-70' : 'hidden opacity-30 group-hover/commit:inline-flex')}
                style={{
                  backgroundImage: `repeating-linear-gradient(to right, ${color} 0, ${color} 3px, transparent 3px, transparent 6px)`,
                }}
              />
            </>
          ) : spotlightTarget ? (
            <>
              <AnnotationBadge target={spotlightTarget} className="ml-1 shrink-0" />
              <span
                className="h-0.5 min-w-2 flex-1"
                style={{
                  background: `linear-gradient(to right, ${color}, color-mix(in oklab, ${color} 20%, transparent))`,
                  opacity: 0.25,
                }}
              />
            </>
          ) : null}
        </span>
        <span
          className="flex h-[26px] min-h-0 items-center justify-end bg-transparent"
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
            openMenu('graph', event.clientX, event.clientY)
          }}
        >
          <span className="w-0.5 shrink-0" style={{ height: DOT, background: color }} aria-hidden />
        </span>
        <span
          data-git-message-cell
          className={cn('flex h-[26px] min-h-0 min-w-0 items-center overflow-hidden pl-2 pr-4', rowTintClass)}
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
            openMenu('commit', event.clientX, event.clientY)
          }}
        >
          {isConflictedMerge && <CommitStatusBadge commit={commit} conflict={conflictRecord} onOpenConflictView={onOpenConflictView} />}
          <span
            className="block min-w-0 flex-1 truncate text-sm leading-[1.35] font-normal select-text cursor-pointer transition-colors duration-150 text-ink"
            title={`${commit.short || commit.hash.slice(0, 7)} · ${commit.author} (${commit.date})\n${commit.subject}`}
          >
            {commit.subject}
          </span>
        </span>
      </div>
    </li>
  )
})
