'use client'

import Image from 'next/image'
import { type Dispatch, memo, type MutableRefObject, type Ref, type SetStateAction, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LuInbox } from 'react-icons/lu'

import { GraphHoverCard, type GraphHoverNode } from '@/components/git/graph/GraphHoverCard'
import { type GraphContextMenu, GraphDefs, GraphStrokes, initials, isCommitCurrentBranch, MERGE_NODE_DOT, NODE_DOT } from '@/components/git/graph/GraphPrimitives'
import type { GraphRowRange } from '@/components/git/graph/useGraphVirtualViewport'
import { type RefChip, refChips } from '@/components/git/RefChipsCell'

const EMPTY_CHIPS: RefChip[] = []
const NODE_HOVER_DELAY_MS = 200
import type { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { findSpotlightTargetForHash } from '@/lib/agent/spotlight-types'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { resolveRecordSeverity, styleForConflictSeverity } from '@/lib/git/conflict-severity-ui'
import { type graphScene, laneColor, ROW } from '@/lib/git/graph-scene'
import { buildGraphViewportLayout, GRAPH_MIN_WIDTH, type GraphViewportLayout, resolveGraphNodePosition, resolveGraphPointPosition } from '@/lib/git/graph-viewport'
import { GIT_WORKTREE_HASH, type GitCommit, type GitStash, gitStashAsCommit } from '@/lib/git/types'
import { cn } from '@/lib/utils'

export type GraphOverlayHoverNode = GraphHoverNode & {
  color: string
  isMerge: boolean
}

function GraphAuthorAvatar({ author, src, size = NODE_DOT - 2 }: { author: string; src: string; size?: number }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const imgRef = useRef<HTMLImageElement | null>(null)

  useLayoutEffect(() => {
    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0) {
      setStatus('ready')
    }
  }, [src])

  return (
    <>
      {status !== 'ready' && initials(author)}
      {status !== 'error' && (
        <Image
          ref={imgRef}
          alt=""
          src={src}
          width={size}
          height={size}
          className="pointer-events-none absolute inset-0 m-auto rounded-full object-cover"
          style={{ width: size, height: size, opacity: status === 'ready' ? 1 : 0 }}
          unoptimized
          loading="eager"
          referrerPolicy="no-referrer"
          onLoad={() => setStatus('ready')}
          onError={() => setStatus('error')}
        />
      )}
    </>
  )
}

interface GraphCommitNodesLayerProps {
  visibleCommitIndices: number[]
  commits: GitCommit[]
  points: ReturnType<typeof graphScene>['points']
  commitRow: number[]
  graphViewport: GraphViewportLayout
  conflicts?: Record<string, MergeConflictRecord>
  lineageHashes?: Set<string> | null
  spotlightMap?: Map<string, unknown>
  isSpotlightActive: boolean
  headIndex: number
  isHoverBranchActive: boolean
  isBranchActive: boolean
  branchHashes: Set<string> | null
  soloRemote?: string | null
  hiddenRemotes?: string[]
  selectedHash?: string
  chipsByHash?: Map<string, RefChip[]>
  remoteNames: string[]
  branchAt: Map<string, string>
  isScrollingRef: MutableRefObject<boolean>
  isKeyboardNavRef?: MutableRefObject<boolean>
  onScheduleHoverNode: (hash: string, node: GraphOverlayHoverNode) => void
  onCancelHoverNode: (hash: string) => void
  onSelect?: (commit: GitCommit) => void
  setContextMenu: Dispatch<SetStateAction<GraphContextMenu | null>>
}

const GraphCommitNodesLayer = memo(function GraphCommitNodesLayer({
  visibleCommitIndices,
  commits,
  points,
  commitRow,
  graphViewport,
  conflicts,
  lineageHashes,
  spotlightMap,
  isSpotlightActive,
  headIndex,
  isHoverBranchActive,
  isBranchActive,
  branchHashes,
  soloRemote,
  hiddenRemotes,
  selectedHash,
  chipsByHash,
  remoteNames,
  branchAt,
  isScrollingRef,
  isKeyboardNavRef,
  onScheduleHoverNode,
  onCancelHoverNode,
  onSelect,
  setContextMenu,
}: GraphCommitNodesLayerProps) {
  return (
    <>
      {visibleCommitIndices.map((index) => {
        const commit = commits[index]
        if (!commit) return null
        const point = points[index]
        if (!point) return null
        const y = commitRow[index] * ROW + ROW / 2
        const tint = laneColor(point.color)
        const isMerge = commit.parents.length > 1
        const conflictRecord = conflicts?.[commit.hash]
        const isConflictedMerge = isMerge && Boolean(conflictRecord?.hasConflict)
        const conflictSeverity = resolveRecordSeverity(conflictRecord)
        const mergeBorderColor = isConflictedMerge ? styleForConflictSeverity(conflictSeverity).borderColorCss : tint
        const isLineageHit = lineageHashes?.has(commit.hash)
        const isSpotlightHit = Boolean(findSpotlightTargetForHash(spotlightMap, commit.hash))
        const isSpotlightDimmed = isSpotlightActive && !isSpotlightHit
        const isHead = index === headIndex || commit.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))
        const isTagged = commit.refs.some((r) => r.startsWith('tag: '))
        const isHoverBranchDimmed = isHoverBranchActive && isBranchActive && !branchHashes?.has(commit.hash)
        const isRemoteSoloDimmed = Boolean(soloRemote && !commit.refs.some((r) => r.startsWith(`${soloRemote}/`) || r === 'HEAD' || r.startsWith('HEAD -> ')))
        const isRemoteHiddenDimmed = Boolean(
          hiddenRemotes && hiddenRemotes.length > 0 && commit.refs.length > 0 && commit.refs.every((r) => hiddenRemotes.some((hr) => r.startsWith(`${hr}/`)))
        )
        const isDimmed = Boolean(
          (lineageHashes && lineageHashes.size > 0 && !isLineageHit && !isHead) || isSpotlightDimmed || isHoverBranchDimmed || isRemoteSoloDimmed || isRemoteHiddenDimmed
        )
        const isSelected = selectedHash === commit.hash
        const chips = chipsByHash
          ? (chipsByHash.get(commit.hash) ?? EMPTY_CHIPS)
          : commit.refs.length > 0
            ? refChips(commit.refs, remoteNames, { hiddenRemotes, soloRemote })
            : EMPTY_CHIPS
        const branch = branchAt.get(commit.hash) || ''
        const nodeRadius = (isMerge ? MERGE_NODE_DOT : NODE_DOT) / 2
        const nodeLayout = resolveGraphNodePosition(point.lane, nodeRadius, graphViewport)
        const nodeX = nodeLayout.displayX
        return (
          <span
            key={commit.hash}
            data-git-graph-dot
            data-git-node-hash={commit.hash}
            data-git-node-pinned={nodeLayout.pinnedSide ?? (nodeLayout.pinned ? 'center' : undefined)}
            className={cn(
              'pointer-events-auto cursor-pointer select-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full leading-none transition-[transform,opacity,box-shadow,background-color,color] duration-150',
              isMerge
                ? "before:content-[''] before:absolute before:-inset-1.5"
                : cn("before:content-[''] before:absolute before:-inset-1 text-[9px] font-semibold", isSelected ? 'text-white' : 'text-ink'),
              isSelected && 'z-10',
              isLineageHit && 'ring-[1.5px] ring-accent ring-offset-1 ring-offset-[var(--panel)] z-10 shadow-[0_0_6px_var(--accent)]',
              isSpotlightHit && 'ring-[1.5px] ring-accent ring-offset-1 ring-offset-[var(--panel)] z-20 shadow-[0_0_8px_var(--accent)]',
              isDimmed ? 'opacity-25' : ''
            )}
            style={
              isMerge
                ? {
                    left: nodeX,
                    top: y,
                    width: isSelected ? MERGE_NODE_DOT + 3 : MERGE_NODE_DOT,
                    height: isSelected ? MERGE_NODE_DOT + 3 : MERGE_NODE_DOT,
                    background: isSelected ? mergeBorderColor : 'var(--panel)',
                    border: isSelected ? '1.5px solid var(--panel)' : `${isConflictedMerge ? '2px' : '1.5px'} solid ${mergeBorderColor}`,
                    boxShadow: isSelected
                      ? `0 0 0 1.5px ${mergeBorderColor}, 0 1px 4px color-mix(in oklab, ${mergeBorderColor} 42%, transparent)`
                      : isConflictedMerge
                        ? `0 0 0 2px color-mix(in oklab, ${mergeBorderColor} 24%, transparent)`
                        : nodeLayout.pinned && graphViewport.compact
                          ? `0 0 0 1.5px var(--panel), 0 0 3px color-mix(in oklab, ${tint} 30%, transparent)`
                          : `0 0 3px color-mix(in oklab, ${tint} 30%, transparent)`,
                  }
                : {
                    left: nodeX,
                    top: y,
                    width: isSelected ? NODE_DOT + 2 : NODE_DOT,
                    height: isSelected ? NODE_DOT + 2 : NODE_DOT,
                    background: isSelected ? tint : 'var(--panel)',
                    boxShadow: isSelected
                      ? `0 0 0 1.5px var(--panel), 0 1px 4px color-mix(in oklab, ${tint} 44%, transparent)`
                      : isHead
                        ? `inset 0 0 0 1.5px ${tint}, 0 0 0 1px var(--panel), 0 0 4px color-mix(in oklab, ${tint} 60%, white)`
                        : nodeLayout.pinned && graphViewport.compact
                          ? `inset 0 0 0 1.5px ${tint}, 0 0 0 1.5px var(--panel)`
                          : `inset 0 0 0 1.5px ${tint}`,
                    animation: isHead && !isSelected ? 'wt-head-breathe 2.8s ease-in-out infinite' : undefined,
                    ['--node-tint' as string]: tint,
                  }
            }
            aria-label={`${commit.author}${commit.committer && commit.committer !== commit.author ? ` (${commit.committer})` : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              onSelect?.(commit)
            }}
            onPointerEnter={(event) => {
              if (isScrollingRef.current || isKeyboardNavRef?.current) return
              const rect = event.currentTarget.getBoundingClientRect()
              onScheduleHoverNode(commit.hash, {
                commit,
                x: nodeX,
                y,
                anchorRect: rect.width > 0 || rect.height > 0 ? { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height } : undefined,
                color: tint,
                isMerge,
                isConflictedMerge,
              })
            }}
            onPointerLeave={() => {
              onCancelHoverNode(commit.hash)
            }}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
              const branchList = [...chips.map((c) => c.label), ...(branch ? [branch] : [])]
              setContextMenu({
                type: 'commit',
                target: 'graph',
                commit,
                branches: branchList,
                color: tint,
                anchor: { x: event.clientX, y: event.clientY },
              })
            }}
          >
            {isMerge ? (
              <span className="size-1 rounded-full shrink-0" style={{ background: isSelected ? '#ffffff' : 'var(--wt-git-merge, var(--wt-merge, #d946ef))' }} aria-hidden />
            ) : (
              <>
                {commit.authorAvatarUrl ? (
                  <GraphAuthorAvatar key={commit.authorAvatarUrl} author={commit.author} src={commit.authorAvatarUrl} size={NODE_DOT - 2} />
                ) : (
                  initials(commit.author)
                )}
                {isTagged && (
                  <span
                    className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full border border-panel bg-[var(--focus-contrast,#3b82f6)] shadow-[0_0_3px_color-mix(in_oklab,var(--focus-contrast,#3b82f6)_60%,transparent)]"
                    title="Tag"
                    aria-hidden
                  />
                )}
              </>
            )}
          </span>
        )
      })}
    </>
  )
})

interface GraphNodesOverlayProps {
  graphScrollRef: Ref<HTMLDivElement>
  syncGraphEdge: () => void
  contentWidth: number
  graphViewport?: GraphViewportLayout
  scene: ReturnType<typeof graphScene>
  commits: GitCommit[]
  lineageHashes?: Set<string> | null
  spotlightHashes?: Set<string> | null
  spotlightMap?: Map<string, unknown>
  isSpotlightActive: boolean
  isHoverBranchActive: boolean
  isBranchActive: boolean
  branchHashes: Set<string> | null
  remoteNames: string[]
  hiddenRemotes?: string[]
  soloRemote?: string | null
  chipsByHash?: Map<string, RefChip[]>
  branchAt: Map<string, string>
  contextMenu: GraphContextMenu | null
  hoveredHash: string | null
  checkedOut: Set<string>
  headIndex: number
  currentBranch?: string
  selectedHash?: string
  visibleStashes: GitStash[]
  conflicts?: Record<string, MergeConflictRecord>
  isScrollingRef: MutableRefObject<boolean>
  isKeyboardNavRef?: MutableRefObject<boolean>
  visibleRange?: GraphRowRange
  hoveredNode: GraphOverlayHoverNode | null
  renderHoverCard?: boolean
  setHoveredHash: Dispatch<SetStateAction<string | null>>
  setHoveredNode: Dispatch<SetStateAction<GraphOverlayHoverNode | null>>
  setContextMenu: Dispatch<SetStateAction<GraphContextMenu | null>>
  onSelect?: (commit: GitCommit) => void
  locale: ReturnType<typeof useLocaleCode>
  t: ReturnType<typeof useT>
}

export const GraphNodesOverlay = memo(function GraphNodesOverlay({
  graphScrollRef,
  syncGraphEdge,
  contentWidth,
  graphViewport: explicitGraphViewport,
  scene,
  commits,
  lineageHashes,
  spotlightHashes,
  spotlightMap,
  isSpotlightActive,
  isHoverBranchActive,
  isBranchActive,
  branchHashes,
  remoteNames,
  hiddenRemotes,
  soloRemote,
  chipsByHash,
  branchAt,
  contextMenu,
  hoveredHash,
  checkedOut,
  headIndex,
  currentBranch,
  selectedHash,
  visibleStashes,
  conflicts,
  isScrollingRef,
  isKeyboardNavRef,
  visibleRange,
  hoveredNode,
  renderHoverCard = true,
  setHoveredHash,
  setHoveredNode,
  setContextMenu,
  onSelect,
  locale,
  t,
}: GraphNodesOverlayProps) {
  const { points } = scene
  const clipPrefix = useId().replace(/:/g, '')
  const hoverDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearHoverDelayTimer = useCallback(() => {
    if (hoverDelayTimerRef.current !== null) {
      clearTimeout(hoverDelayTimerRef.current)
      hoverDelayTimerRef.current = null
    }
  }, [])

  useEffect(() => clearHoverDelayTimer, [clearHoverDelayTimer])

  const scheduleHoverNode = useCallback(
    (hash: string, node: GraphOverlayHoverNode) => {
      clearHoverDelayTimer()
      if (isScrollingRef.current || isKeyboardNavRef?.current) return
      hoverDelayTimerRef.current = setTimeout(() => {
        hoverDelayTimerRef.current = null
        if (isScrollingRef.current || isKeyboardNavRef?.current) return
        setHoveredHash(hash)
        setHoveredNode(node)
      }, NODE_HOVER_DELAY_MS)
    },
    [clearHoverDelayTimer, isKeyboardNavRef, isScrollingRef, setHoveredHash, setHoveredNode]
  )

  const cancelHoverNode = useCallback(
    (hash: string) => {
      clearHoverDelayTimer()
      if (isScrollingRef.current || isKeyboardNavRef?.current) return
      setHoveredNode((prev) => (prev?.commit.hash === hash ? null : prev))
      setHoveredHash((prev) => (prev === hash ? null : prev))
    },
    [clearHoverDelayTimer, isKeyboardNavRef, isScrollingRef, setHoveredHash, setHoveredNode]
  )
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
  const minRow = Math.max(0, visibleRange?.start ?? 0)
  const maxRow = Math.min(scene.rows.length, visibleRange?.end ?? scene.rows.length)
  const minY = minRow * ROW
  const maxY = maxRow * ROW
  const svgTop = minY
  const svgHeight = Math.max(0, maxY - minY)
  const safeSvgHeight = Math.max(1, svgHeight)

  const visibleStrokes = useMemo(
    () => scene.strokes.filter((s) => (s.y2 ?? Number.POSITIVE_INFINITY) >= minY && (s.y1 ?? Number.NEGATIVE_INFINITY) <= maxY),
    [scene.strokes, minY, maxY]
  )

  const visibleCommitIndices = useMemo(() => {
    const indices: number[] = []
    for (let r = minRow; r < maxRow; r++) {
      const row = scene.rows[r]
      if (row?.kind === 'commit') indices.push(row.index)
    }
    return indices
  }, [scene.rows, minRow, maxRow])

  const visibleWipDots = useMemo(() => scene.dots.filter((dot) => dot.key === 'wip' && dot.y >= minY && dot.y <= maxY), [scene.dots, minY, maxY])

  const visibleStashMarks = useMemo(() => scene.stashMarks.filter((mark) => mark.y >= minY && mark.y <= maxY), [scene.stashMarks, minY, maxY])

  const canvasWidth = graphViewport.canvasWidth
  const hasStickyMask = !graphViewport.freePan && (graphViewport.leftGutterWidth > 0 || graphViewport.rightGutterWidth > 0)
  const railsMaskId = `${clipPrefix}-rails-mask`
  const railsMaskGradId = `${clipPrefix}-rails-mask-grad`
  const viewLeft = graphViewport.scrollLeft
  const viewWidth = Math.max(1, graphViewport.viewWidth)
  const leftFeatherStart = Math.min(1, Math.max(0, (graphViewport.leftGutterWidth - 4) / viewWidth))
  const leftFeatherEnd = Math.min(1, Math.max(leftFeatherStart, (graphViewport.leftGutterWidth + 2) / viewWidth))
  const rightFeatherStart = Math.min(1, Math.max(leftFeatherEnd, (viewWidth - graphViewport.rightGutterWidth - 2) / viewWidth))
  const rightFeatherEnd = Math.min(1, Math.max(rightFeatherStart, (viewWidth - graphViewport.rightGutterWidth + 4) / viewWidth))

  return (
    <>
      <div
        ref={graphScrollRef}
        data-git-graph-pan
        data-git-graph-freepan={graphViewport.freePan ? 'true' : undefined}
        data-git-graph-sticky={hasStickyMask ? 'true' : undefined}
        data-git-graph-compact={graphViewport.compact ? 'true' : undefined}
        className="pointer-events-none absolute top-0 left-[var(--git-branch-w)] z-[15] w-[var(--git-graph-w)] overflow-x-auto overflow-y-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ height: scene.height }}
        onScroll={syncGraphEdge}
      >
        <div className="relative" style={{ width: canvasWidth, height: scene.height }}>
          <svg
            className="pointer-events-none absolute left-0 overflow-visible"
            style={{ top: svgTop }}
            width={canvasWidth}
            height={svgHeight}
            viewBox={`0 ${svgTop} ${Math.max(1, canvasWidth)} ${safeSvgHeight}`}
            aria-hidden
          >
            <GraphDefs strokes={visibleStrokes} />
            {hasStickyMask ? (
              <defs>
                <linearGradient id={railsMaskGradId} gradientUnits="userSpaceOnUse" x1={viewLeft} y1={svgTop} x2={viewLeft + viewWidth} y2={svgTop}>
                  {graphViewport.leftGutterWidth > 0 ? (
                    <>
                      <stop offset="0%" stopColor="#ffffff" stopOpacity={0.32} />
                      <stop offset={`${(leftFeatherStart * 100).toFixed(2)}%`} stopColor="#ffffff" stopOpacity={0.32} />
                      <stop offset={`${(leftFeatherEnd * 100).toFixed(2)}%`} stopColor="#ffffff" stopOpacity={1} />
                    </>
                  ) : (
                    <stop offset="0%" stopColor="#ffffff" stopOpacity={1} />
                  )}
                  {graphViewport.rightGutterWidth > 0 ? (
                    <>
                      <stop offset={`${(rightFeatherStart * 100).toFixed(2)}%`} stopColor="#ffffff" stopOpacity={1} />
                      <stop offset={`${(rightFeatherEnd * 100).toFixed(2)}%`} stopColor="#ffffff" stopOpacity={0.32} />
                      <stop offset="100%" stopColor="#ffffff" stopOpacity={0.32} />
                    </>
                  ) : (
                    <stop offset="100%" stopColor="#ffffff" stopOpacity={1} />
                  )}
                </linearGradient>
                <mask id={railsMaskId} maskUnits="userSpaceOnUse" x={viewLeft} y={svgTop} width={viewWidth} height={safeSvgHeight}>
                  <rect x={viewLeft} y={svgTop} width={viewWidth} height={safeSvgHeight} fill={`url(#${railsMaskGradId})`} />
                </mask>
              </defs>
            ) : null}
            <g mask={hasStickyMask ? `url(#${railsMaskId})` : undefined}>
              <GraphStrokes
                strokes={visibleStrokes}
                lineageHashes={lineageHashes}
                spotlightHashes={spotlightHashes}
                branchHashes={isHoverBranchActive && isBranchActive ? branchHashes : null}
              />
            </g>
            {visibleCommitIndices.map((index) => {
              const commit = commits[index]
              if (!commit) return null
              const point = points[index]
              if (!point) return null
              const y = scene.commitRow[index] * ROW + ROW / 2
              const isMerge = commit.parents.length > 1
              const nodeRadius = (isMerge ? MERGE_NODE_DOT : NODE_DOT) / 2
              const nodeLayout = resolveGraphNodePosition(point.lane, nodeRadius, graphViewport)
              const color = laneColor(point.color)
              const chips = chipsByHash
                ? (chipsByHash.get(commit.hash) ?? EMPTY_CHIPS)
                : commit.refs.length > 0
                  ? refChips(commit.refs, remoteNames, { hiddenRemotes, soloRemote })
                  : EMPTY_CHIPS
              const isContextActive = contextMenu?.type === 'commit' && contextMenu.commit.hash === commit.hash
              const isHovered = isContextActive || hoveredHash === commit.hash
              const isHoverBranchDimmed = isHoverBranchActive && isBranchActive && !branchHashes?.has(commit.hash)
              const isSpotlightHit = Boolean(findSpotlightTargetForHash(spotlightMap, commit.hash))
              const isSpotlightDimmed = isSpotlightActive && !isSpotlightHit

              const showBadgeLine = chips.length > 0
              const isCommitCurrent = showBadgeLine ? isCommitCurrentBranch(commit, chips, checkedOut, headIndex, index, currentBranch) : false
              const badgeX1 = graphViewport.freePan ? 0 : graphViewport.scrollLeft
              const badgeX2 = nodeLayout.displayX - nodeRadius

              if (showBadgeLine && badgeX2 > badgeX1) {
                return (
                  <line
                    key={`badge:${commit.hash}`}
                    x1={badgeX1}
                    y1={y}
                    x2={badgeX2}
                    y2={y}
                    stroke={color}
                    strokeWidth={isCommitCurrent ? 2 : 1}
                    strokeDasharray={isCommitCurrent ? undefined : '3 3'}
                    strokeOpacity={(isHoverBranchDimmed || isSpotlightDimmed) && !isHovered ? 0.18 : isCommitCurrent ? 1 : 0.7}
                    strokeLinecap="round"
                  />
                )
              }

              if (!nodeLayout.tether) return null

              const isLineageHit = lineageHashes?.has(commit.hash)
              const isHead = index === headIndex || commit.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))
              const isRemoteSoloDimmed = Boolean(soloRemote && !commit.refs.some((r) => r.startsWith(`${soloRemote}/`) || r === 'HEAD' || r.startsWith('HEAD -> ')))
              const isRemoteHiddenDimmed = Boolean(
                hiddenRemotes && hiddenRemotes.length > 0 && commit.refs.length > 0 && commit.refs.every((r) => hiddenRemotes.some((hr) => r.startsWith(`${hr}/`)))
              )
              const isDimmed = Boolean(
                (lineageHashes && lineageHashes.size > 0 && !isLineageHit && !isHead) || isSpotlightDimmed || isHoverBranchDimmed || isRemoteSoloDimmed || isRemoteHiddenDimmed
              )

              return (
                <path
                  key={`tether:${commit.hash}`}
                  data-git-node-tether="true"
                  d={`M ${nodeLayout.tether.x1} ${y} L ${nodeLayout.tether.x2} ${y}`}
                  stroke={color}
                  strokeWidth={1}
                  strokeOpacity={isDimmed ? 0.08 : 0.24}
                  strokeLinecap="round"
                  fill="none"
                />
              )
            })}
            {visibleWipDots.map((dot) => {
              const isSelected = selectedHash === GIT_WORKTREE_HASH
              const isWipBranchDimmed = (isHoverBranchActive && isBranchActive && !branchHashes?.has(GIT_WORKTREE_HASH)) || isSpotlightActive
              const r = isSelected ? dot.radius + 1 : dot.radius
              const wipLayout = resolveGraphPointPosition(dot.x, r, graphViewport)
              return (
                <circle
                  key={dot.key}
                  data-git-wip-dot="true"
                  cx={wipLayout.displayX}
                  cy={dot.y}
                  r={r}
                  fill="var(--panel)"
                  stroke={dot.color}
                  strokeWidth={isSelected ? 2.5 : 2}
                  opacity={isWipBranchDimmed ? 0.25 : 1}
                  style={isSelected ? { filter: `drop-shadow(0 0 4px ${dot.color})` } : undefined}
                />
              )
            })}
          </svg>
          {visibleStashMarks.map((mark) => {
            const stash = visibleStashes.find((item) => item.hash === mark.hash)
            if (!stash) return null
            const tint = mark.color || 'var(--accent)'
            const isSelected = selectedHash === stash.hash
            const isStashSpotlightHit = Boolean(findSpotlightTargetForHash(spotlightMap, stash.hash))
            const isStashBranchDimmed = (isHoverBranchActive && isBranchActive && !branchHashes?.has(stash.hash)) || (isSpotlightActive && !isStashSpotlightHit)
            const stashLayout = resolveGraphPointPosition(mark.x, NODE_DOT / 2, graphViewport)
            const markX = stashLayout.displayX
            return (
              <span
                key={mark.key}
                data-git-graph-dot
                data-git-node-hash={stash.hash}
                data-git-node-pinned={stashLayout.pinnedSide ?? (stashLayout.pinned ? 'center' : undefined)}
                className={cn(
                  'pointer-events-auto cursor-pointer select-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border transition-[transform,opacity,box-shadow,background-color,color] duration-150',
                  isSelected ? 'z-10 border-solid' : 'border-dashed',
                  isStashBranchDimmed && !isSelected && 'opacity-25'
                )}
                style={{
                  left: markX,
                  top: mark.y,
                  width: isSelected ? NODE_DOT + 2 : NODE_DOT,
                  height: isSelected ? NODE_DOT + 2 : NODE_DOT,
                  borderColor: tint,
                  color: isSelected ? '#ffffff' : tint,
                  background: isSelected ? tint : 'var(--panel)',
                  boxShadow: isSelected
                    ? `0 0 0 1.5px var(--panel), 0 1px 4px color-mix(in oklab, ${tint} 42%, transparent)`
                    : stashLayout.pinned && graphViewport.compact
                      ? `0 0 0 1.5px var(--panel), 0 0 3px color-mix(in oklab, ${tint} 25%, transparent)`
                      : `0 0 3px color-mix(in oklab, ${tint} 25%, transparent)`,
                }}
                aria-label={stash.name}
                onClick={(e) => {
                  e.stopPropagation()
                  onSelect?.(gitStashAsCommit(stash))
                }}
                onPointerEnter={(event) => {
                  if (isScrollingRef.current || isKeyboardNavRef?.current) return
                  const rect = event.currentTarget.getBoundingClientRect()
                  scheduleHoverNode(stash.hash, {
                    commit: gitStashAsCommit(stash),
                    x: markX,
                    y: mark.y,
                    anchorRect: rect.width > 0 || rect.height > 0 ? { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height } : undefined,
                    color: tint,
                    isMerge: false,
                    isConflictedMerge: false,
                  })
                }}
                onPointerLeave={() => {
                  cancelHoverNode(stash.hash)
                }}
              >
                <LuInbox className="size-2.5" aria-hidden />
              </span>
            )
          })}
          <GraphCommitNodesLayer
            visibleCommitIndices={visibleCommitIndices}
            commits={commits}
            points={points}
            commitRow={scene.commitRow}
            graphViewport={graphViewport}
            conflicts={conflicts}
            lineageHashes={lineageHashes}
            spotlightMap={spotlightMap}
            isSpotlightActive={isSpotlightActive}
            headIndex={headIndex}
            isHoverBranchActive={isHoverBranchActive}
            isBranchActive={isBranchActive}
            branchHashes={branchHashes}
            soloRemote={soloRemote}
            hiddenRemotes={hiddenRemotes}
            selectedHash={selectedHash}
            chipsByHash={chipsByHash}
            remoteNames={remoteNames}
            branchAt={branchAt}
            isScrollingRef={isScrollingRef}
            isKeyboardNavRef={isKeyboardNavRef}
            onScheduleHoverNode={scheduleHoverNode}
            onCancelHoverNode={cancelHoverNode}
            onSelect={onSelect}
            setContextMenu={setContextMenu}
          />
        </div>
      </div>
      {renderHoverCard && hoveredNode && (
        <GraphHoverCard hoveredNode={hoveredNode} contentWidth={canvasWidth} scrollLeft={graphViewport.scrollLeft} anchoredOutsidePan locale={locale} conflicts={conflicts} t={t} />
      )}
    </>
  )
})
