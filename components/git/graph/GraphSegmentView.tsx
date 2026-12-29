'use client'

import { type Dispatch, memo, type MutableRefObject, type RefObject, type SetStateAction, useCallback, useMemo } from 'react'

import { GraphCommitRow } from '@/components/git/graph/GraphCommitRow'
import { GraphNodesOverlay, type GraphOverlayHoverNode } from '@/components/git/graph/GraphNodesOverlay'
import { type GraphContextMenu, MERGE_NODE_DOT, NODE_DOT, toDateKey } from '@/components/git/graph/GraphPrimitives'
import { DateBoundaryDividers, StashRow, WorktreeRow } from '@/components/git/graph/GraphSpecialRows'
import type { GraphRowRange } from '@/components/git/graph/useGraphVirtualViewport'
import { branchAtCommits, type RefChip, refChips } from '@/components/git/RefChipsCell'
import type { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { findSpotlightTargetForHash } from '@/lib/agent/spotlight-types'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { graphScene, ROW } from '@/lib/git/graph-scene'
import { buildGraphViewportLayout, GRAPH_MIN_WIDTH, type GraphViewportLayout, resolveGraphNodePosition, resolveGraphPointPosition } from '@/lib/git/graph-viewport'
import type { BranchCiStatusSummary, PlatformProvider } from '@/lib/git/platform-mr-types'
import { GIT_WORKTREE_HASH, type GitCommit, type GitStash, type GitWorktree } from '@/lib/git/types'
import type { SpotlightTarget } from '@/services/git/agent-impact'

const EMPTY_CHIPS: RefChip[] = []

export interface GraphSegmentViewProps {
  segmentId: string
  registerSegmentEl?: (segmentId: string, el: HTMLDivElement | null) => void
  visibleRange?: GraphRowRange
  commits: GitCommit[]
  scene: ReturnType<typeof graphScene>
  worktree: GitWorktree | null
  visibleStashes: GitStash[]
  contentWidth: number
  graphViewport?: GraphViewportLayout
  columns: string
  selectedHash?: string
  matchedHashes?: ReadonlySet<string> | null
  findNeedle: string
  highlight: string
  lineageHashes?: Set<string> | null
  spotlightHashes: Set<string> | null
  spotlightMap?: Map<string, SpotlightTarget>
  isSpotlightActive: boolean
  isHoverBranchActive: boolean
  isBranchActive: boolean
  branchHashes: Set<string> | null
  remoteNames: string[]
  remoteProviders?: Record<string, PlatformProvider | undefined>
  hiddenRemotes?: string[]
  soloRemote?: string | null
  soloBranch?: import('@/lib/git/scope').GitHistoryBranch | null
  soloBranches?: readonly import('@/lib/git/scope').GitHistoryBranch[]
  checkedOut: Set<string>
  currentBranch?: string
  conflicts?: Record<string, MergeConflictRecord>
  ciBySha?: Map<string, BranchCiStatusSummary>
  contextMenu: GraphContextMenu | null
  hoveredHash: string | null
  hoveredNode: GraphOverlayHoverNode | null
  isScrollingRef: MutableRefObject<boolean>
  isKeyboardNavRef?: MutableRefObject<boolean>
  graphScrollRef: RefObject<HTMLDivElement | null>
  syncGraphEdge: () => void
  graphRightEdgeFade: boolean
  setContextMenu: Dispatch<SetStateAction<GraphContextMenu | null>>
  setHoveredHash: Dispatch<SetStateAction<string | null>>
  setHoveredNode: Dispatch<SetStateAction<GraphOverlayHoverNode | null>>
  onSelect?: (commit: GitCommit) => void
  onSelectWorktree?: () => void
  onOpenConflictView?: (hash: string, file?: string) => void
  onCheckoutBranch?: (branch: string, isRemote?: boolean) => Promise<void> | void
  onMergeBranch?: (branch: string) => Promise<void> | void
  onRebaseBranch?: (branch: string) => Promise<void> | void
  onPushBranch?: (branch: string) => Promise<void> | void
  onPullBranch?: (branch: string) => Promise<void> | void
  onCreateBranch?: (branch: string, startPoint?: string) => Promise<void> | void
  onDeleteBranch?: (branch: string) => Promise<void> | void
  onRenameBranch?: (oldName: string) => Promise<void> | void
  onSoloBranch?: (branch: string | null, isRemote?: boolean) => void
  onBranchPointerEnter: (branchName: string) => void
  onBranchPointerLeave: () => void
  onClearBranchHover: () => void
  locale: ReturnType<typeof useLocaleCode>
  t: ReturnType<typeof useT>
}

export const GraphSegmentView = memo(function GraphSegmentView({
  segmentId,
  registerSegmentEl,
  visibleRange,
  commits,
  scene,
  worktree,
  visibleStashes,
  contentWidth,
  graphViewport: explicitGraphViewport,
  columns,
  selectedHash,
  matchedHashes,
  findNeedle,
  highlight,
  lineageHashes,
  spotlightHashes,
  spotlightMap,
  isSpotlightActive,
  isHoverBranchActive,
  isBranchActive,
  branchHashes,
  remoteNames,
  remoteProviders,
  hiddenRemotes,
  soloRemote,
  soloBranch,
  soloBranches,
  checkedOut,
  currentBranch,
  conflicts,
  ciBySha,
  contextMenu,
  hoveredHash,
  hoveredNode,
  isScrollingRef,
  isKeyboardNavRef,
  graphScrollRef,
  syncGraphEdge,
  graphRightEdgeFade,
  setContextMenu,
  setHoveredHash,
  setHoveredNode,
  onSelect,
  onSelectWorktree,
  onOpenConflictView,
  onCheckoutBranch,
  onMergeBranch,
  onRebaseBranch,
  onPushBranch,
  onPullBranch,
  onCreateBranch,
  onDeleteBranch,
  onRenameBranch,
  onSoloBranch,
  onBranchPointerEnter,
  onBranchPointerLeave,
  onClearBranchHover,
  locale,
  t,
}: GraphSegmentViewProps) {
  const { points, headIndex } = scene
  const graphViewport = useMemo(
    () =>
      explicitGraphViewport ??
      buildGraphViewportLayout({
        viewWidth: Math.max(contentWidth, GRAPH_MIN_WIDTH),
        scrollLeft: 0,
        maxLaneCount: scene.laneCount,
      }),
    [contentWidth, explicitGraphViewport, scene.laneCount]
  )
  const branchAt = useMemo(() => branchAtCommits(commits, points, remoteNames), [commits, points, remoteNames])
  const chipsByHash = useMemo(() => {
    const map = new Map<string, RefChip[]>()
    const filterOpts = { hiddenRemotes, soloRemote }
    for (const commit of commits) {
      if (commit.refs.length === 0) continue
      const chips = refChips(commit.refs, remoteNames, filterOpts)
      if (chips.length > 0) map.set(commit.hash, chips)
    }
    return map
  }, [commits, remoteNames, hiddenRemotes, soloRemote])

  const dateBoundaries = useMemo(() => {
    const boundaries: Array<{ rowIndex: number; date: string }> = []
    for (let rowIndex = 1; rowIndex < scene.rows.length; rowIndex++) {
      const row = scene.rows[rowIndex]
      const currDate = row.kind === 'commit' ? commits[row.index]?.date : row.kind === 'stash' ? row.stash.date : ''
      const prevRow = scene.rows[rowIndex - 1]
      const prevDate = prevRow?.kind === 'commit' ? commits[prevRow.index]?.date : prevRow?.kind === 'stash' ? prevRow.stash.date : ''
      if (currDate && prevDate && toDateKey(currDate) !== toDateKey(prevDate)) {
        boundaries.push({ rowIndex, date: currDate })
      }
    }
    return boundaries
  }, [scene.rows, commits])

  const startRow = Math.max(0, visibleRange?.start ?? 0)
  const endRow = Math.min(scene.rows.length, visibleRange?.end ?? scene.rows.length)
  const visibleRows = useMemo(() => scene.rows.slice(startRow, endRow), [scene.rows, startRow, endRow])
  const visibleDateBoundaries = useMemo(() => dateBoundaries.filter((b) => b.rowIndex >= startRow && b.rowIndex <= endRow), [dateBoundaries, startRow, endRow])

  const handleRowPointerEnter = useCallback(
    (hash: string) => {
      if (isScrollingRef.current || isKeyboardNavRef?.current) return
      setHoveredHash(hash)
      onClearBranchHover()
    },
    [isKeyboardNavRef, isScrollingRef, onClearBranchHover, setHoveredHash]
  )

  const handleRowPointerLeave = useCallback(
    (hash: string) => {
      if (isScrollingRef.current || isKeyboardNavRef?.current) return
      setHoveredHash((prev) => (prev === hash ? null : prev))
    },
    [isKeyboardNavRef, isScrollingRef, setHoveredHash]
  )

  const handleRowContextMenu = useCallback(
    (target: 'branch' | 'commit' | 'graph', commit: GitCommit, branchList: string[], color: string, anchor: { x: number; y: number }) => {
      setContextMenu({
        type: 'commit',
        target,
        commit,
        branches: branchList,
        color,
        anchor,
      })
    },
    [setContextMenu]
  )

  const isLineageActive = Boolean(lineageHashes && lineageHashes.size > 0)

  const handleSegmentRef = useCallback(
    (el: HTMLDivElement | null) => {
      registerSegmentEl?.(segmentId, el)
    },
    [registerSegmentEl, segmentId]
  )

  return (
    <div ref={handleSegmentRef} className="relative min-w-0" data-git-segment-id={segmentId}>
      <DateBoundaryDividers dateBoundaries={visibleDateBoundaries} locale={locale} />
      <ol className="m-0 box-border list-none" style={{ height: scene.height, paddingTop: startRow * ROW }}>
        {visibleRows.map((row) => {
          if (row.kind === 'worktree' && worktree) {
            const wipDot = scene.dots.find((dot) => dot.key === 'wip')
            const wipPos = wipDot ? resolveGraphPointPosition(wipDot.x, wipDot.radius, graphViewport) : resolveGraphNodePosition(0, NODE_DOT / 2, graphViewport)
            return (
              <WorktreeRow
                key="worktree"
                worktree={worktree}
                scene={scene}
                nodeX={wipPos.displayX}
                pinnedSide={wipPos.pinnedSide}
                isBranchDimmed={(isHoverBranchActive && isBranchActive && !branchHashes?.has(GIT_WORKTREE_HASH)) || isSpotlightActive}
                headIndex={headIndex}
                selectedHash={selectedHash}
                contextMenu={contextMenu}
                columns={columns}
                onSelectWorktree={onSelectWorktree}
                setContextMenu={setContextMenu}
                t={t}
              />
            )
          }
          if (row.kind === 'stash') {
            const stashPoint = scene.stashPoints.get(row.stash.hash)
            const stashPos = resolveGraphNodePosition(stashPoint?.lane ?? 0, NODE_DOT / 2, graphViewport)
            const isStashSpotlightHit = Boolean(findSpotlightTargetForHash(spotlightMap, row.stash.hash))
            return (
              <StashRow
                key={row.stash.name}
                stash={row.stash}
                scene={scene}
                nodeX={stashPos.displayX}
                pinnedSide={stashPos.pinnedSide}
                isBranchDimmed={(isHoverBranchActive && isBranchActive && !branchHashes?.has(row.stash.hash)) || (isSpotlightActive && !isStashSpotlightHit)}
                selectedHash={selectedHash}
                findNeedle={findNeedle}
                contextMenu={contextMenu}
                columns={columns}
                onSelect={onSelect}
                setContextMenu={setContextMenu}
              />
            )
          }
          if (row.kind !== 'commit') return null
          const index = row.index
          const commit = commits[index]
          if (!commit) return null
          const selected = selectedHash === commit.hash
          const isLineageHit = isLineageActive && Boolean(lineageHashes?.has(commit.hash))
          const isContextActive = contextMenu?.type === 'commit' && contextMenu.commit.hash === commit.hash
          const spotlightTarget = findSpotlightTargetForHash(spotlightMap, commit.hash)
          const isSpotlightDimmed = isSpotlightActive && !spotlightTarget
          const isHovered = isContextActive || hoveredHash === commit.hash
          const isHoverBranchMember = Boolean(branchHashes?.has(commit.hash))
          const point = points[index]
          const isMerge = commit.parents.length > 1
          const commitPos = resolveGraphNodePosition(point?.lane ?? 0, (isMerge ? MERGE_NODE_DOT : NODE_DOT) / 2, graphViewport)

          return (
            <GraphCommitRow
              key={commit.hash}
              commit={commit}
              index={index}
              point={point}
              nodeX={commitPos.displayX}
              pinnedSide={commitPos.pinnedSide}
              headIndex={headIndex}
              branch={branchAt.get(commit.hash) || ''}
              columns={columns}
              selected={selected}
              isHovered={isHovered}
              isFilterDimmed={Boolean(matchedHashes && !matchedHashes.has(commit.hash))}
              findNeedle={findNeedle}
              highlight={highlight}
              isLineageActive={isLineageActive}
              isLineageHit={isLineageHit}
              spotlightTarget={spotlightTarget}
              isSpotlightDimmed={isSpotlightDimmed}
              isHoverBranchActive={isHoverBranchActive}
              isBranchActive={isBranchActive}
              isHoverBranchMember={isHoverBranchMember}
              chips={chipsByHash.get(commit.hash) ?? EMPTY_CHIPS}
              remoteNames={remoteNames}
              remoteProviders={remoteProviders}
              soloBranch={soloBranch}
              soloBranches={soloBranches}
              checkedOut={checkedOut}
              currentBranch={currentBranch}
              conflictRecord={conflicts?.[commit.hash]}
              ciSummary={ciBySha?.get(commit.hash.toLowerCase())}
              onSelect={onSelect}
              onOpenConflictView={onOpenConflictView}
              onCheckoutBranch={onCheckoutBranch}
              onMergeBranch={onMergeBranch}
              onRebaseBranch={onRebaseBranch}
              onPushBranch={onPushBranch}
              onPullBranch={onPullBranch}
              onCreateBranch={onCreateBranch}
              onDeleteBranch={onDeleteBranch}
              onRenameBranch={onRenameBranch}
              onSoloBranch={onSoloBranch}
              onBranchPointerEnter={onBranchPointerEnter}
              onBranchPointerLeave={onBranchPointerLeave}
              onRowPointerEnter={handleRowPointerEnter}
              onRowPointerLeave={handleRowPointerLeave}
              onRowContextMenu={handleRowContextMenu}
            />
          )
        })}
      </ol>
      <GraphNodesOverlay
        graphScrollRef={graphScrollRef}
        syncGraphEdge={syncGraphEdge}
        contentWidth={contentWidth}
        graphViewport={graphViewport}
        scene={scene}
        commits={commits}
        lineageHashes={lineageHashes}
        spotlightHashes={spotlightHashes}
        spotlightMap={spotlightMap}
        isSpotlightActive={isSpotlightActive}
        isHoverBranchActive={isHoverBranchActive}
        isBranchActive={isBranchActive}
        branchHashes={branchHashes}
        remoteNames={remoteNames}
        hiddenRemotes={hiddenRemotes}
        soloRemote={soloRemote}
        chipsByHash={chipsByHash}
        branchAt={branchAt}
        contextMenu={contextMenu}
        hoveredHash={hoveredHash}
        checkedOut={checkedOut}
        headIndex={headIndex}
        currentBranch={currentBranch}
        selectedHash={selectedHash}
        visibleStashes={visibleStashes}
        conflicts={conflicts}
        isScrollingRef={isScrollingRef}
        isKeyboardNavRef={isKeyboardNavRef}
        visibleRange={visibleRange}
        hoveredNode={hoveredNode}
        renderHoverCard={false}
        setHoveredHash={setHoveredHash}
        setHoveredNode={setHoveredNode}
        setContextMenu={setContextMenu}
        onSelect={onSelect}
        locale={locale}
        t={t}
      />
      {graphRightEdgeFade ? (
        <div
          className="pointer-events-none absolute top-0 z-[3] h-full w-4 bg-[linear-gradient(to_left,color-mix(in_oklab,var(--panel)_88%,transparent),transparent)]"
          style={{ left: 'calc(var(--git-branch-w) + var(--git-graph-w) - 1rem)', height: scene.height }}
          aria-hidden
        />
      ) : null}
    </div>
  )
})
