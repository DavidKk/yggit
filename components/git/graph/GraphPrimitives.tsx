'use client'

import { Fragment, memo, type ReactNode, type Ref, useMemo } from 'react'

import { type FloatingAnchor, type refChips } from '@/components/git/RefChipsCell'
import { hasSpotlightHashMatch } from '@/lib/agent/spotlight-types'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import type { GraphLayoutState } from '@/lib/git/graph'
import { DOT, type graphScene, isHighlightedStroke, laneColor, type Stroke } from '@/lib/git/graph-scene'
import { GRAPH_MIN_WIDTH } from '@/lib/git/graph-viewport'
import type { GitHistorySegment } from '@/lib/git/history-segments'
import type { GitCommit, GitRemoteSource, GitStash, GitWorktree } from '@/lib/git/types'

export type GitGraphProps = {
  repo?: string
  remoteUrl?: string
  remoteSources?: GitRemoteSource[]
  commits: GitCommit[]
  segments?: GitHistorySegment[]
  segmentLayoutSeeds?: Record<string, GraphLayoutState>
  loadingPrevSegmentId?: string | null
  registerGapSentinel?: (segmentId: string, el: HTMLDivElement | null) => void
  onLoadPrevSegment?: (segmentId: string) => void
  onJumpTop?: () => void
  onLocateCommit?: (hash: string) => void
  worktree: GitWorktree | null
  stashes?: GitStash[]
  highlight: string
  lineageHashes?: Set<string> | null
  remoteNames?: string[]
  worktreeBranches?: string[]
  selectedHash?: string
  activeHoverBranch?: string | null
  onBranchHoverStart?: (branchName: string) => void
  onBranchHoverEnd?: () => void
  findNeedle?: string
  matchedHashes?: ReadonlySet<string> | null
  scrollRef?: Ref<HTMLDivElement>
  focusRequest?: { hash: string } | null
  revealHash?: string
  header?: ReactNode
  messageHeaderRight?: ReactNode
  footer?: ReactNode
  conflicts?: Record<string, MergeConflictRecord>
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
  onRefresh?: () => Promise<void> | void
  currentBranch?: string
  soloBranch?: import('@/lib/git/scope').GitHistoryBranch | null
  soloBranches?: readonly import('@/lib/git/scope').GitHistoryBranch[]
  onSoloBranch?: (branch: string | null, isRemote?: boolean) => void
  soloRemote?: string | null
  hiddenRemotes?: string[]
}

export const BADGE_H = DOT
export const NODE_DOT = 16
export const MERGE_NODE_DOT = 8

export function isCommitCurrentBranch(
  commit: GitCommit,
  chips: ReturnType<typeof refChips>,
  checkedOut: Set<string>,
  headIndex: number | null | undefined,
  index: number,
  currentBranch?: string
): boolean {
  if (index === headIndex) return true
  if (chips.some((chip) => chip.kind === 'head' || checkedOut.has(chip.name))) return true
  if (commit.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))) return true
  if (currentBranch) {
    if (checkedOut.has(currentBranch) && chips.some((chip) => chip.name === currentBranch)) return true
    if (commit.refs.some((r) => r === currentBranch || r === `HEAD -> ${currentBranch}` || r.endsWith(`/${currentBranch}`))) return true
    if (chips.some((chip) => chip.name === currentBranch || chip.name === `origin/${currentBranch}` || chip.name.endsWith(`/${currentBranch}`))) return true
  }
  return false
}

export type GraphContextMenu =
  | {
      type: 'commit'
      target?: 'branch' | 'commit' | 'graph'
      commit: GitCommit
      branches: string[]
      color: string
      anchor: FloatingAnchor
    }
  | {
      type: 'stash'
      stash: GitStash
      color: string
      anchor: FloatingAnchor
    }
  | {
      type: 'worktree'
      worktree: GitWorktree
      color: string
      anchor: FloatingAnchor
    }

export const BRANCH_MIN = 130
export const MESSAGE_MIN = 140
export const BRANCH_DEFAULT = 160
export const GRAPH_MIN = GRAPH_MIN_WIDTH
export const GRAPH_DEFAULT_WIDTH = 240

const DATE_KEY_CACHE_MAX = 4096
const dateKeyCache = new Map<string, string>()

export function toDateKey(dateStr?: string): string {
  if (!dateStr) return ''
  const cached = dateKeyCache.get(dateStr)
  if (cached !== undefined) return cached
  const d = new Date(dateStr)
  const key = Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  if (dateKeyCache.size >= DATE_KEY_CACHE_MAX) {
    dateKeyCache.clear()
  }
  dateKeyCache.set(dateStr, key)
  return key
}

export function stashFindHit(stash: GitStash, needle: string) {
  if (!needle) return true
  const hay = `${stash.subject}\n${stash.name}\n${stash.hash}`.toLowerCase()
  return hay.includes(needle)
}

export function commitFindHit(commit: GitCommit, needle: string) {
  if (!needle) return true
  const hay = `${commit.subject}\n${commit.author}\n${commit.hash}\n${commit.refs.join('\n')}`.toLowerCase()
  return hay.includes(needle)
}

export function _refHit(ref: string, name: string): boolean {
  return ref === name || ref === `HEAD -> ${name}` || ref === `tag: ${name}`
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return [...parts[0]][0]?.toUpperCase() || '?'
  return `${[...parts[0]][0] || ''}${[...parts[1]][0] || ''}`.toUpperCase()
}

/** Memoized SVG linearGradient definitions layer to avoid DOM churn on hover / selection. */
export const GraphDefs = memo(function GraphDefs({
  strokes,
}: {
  strokes: Stroke[]
  commits?: GitCommit[]
  points?: ReturnType<typeof graphScene>['points']
  commitRow?: number[]
  remoteNames?: string[]
  checkedOut?: Set<string>
  headIndex?: number | null
}) {
  return (
    <defs>
      <style>{`
        @keyframes wt-head-breathe {
          0%, 100% {
            box-shadow: inset 0 0 0 1.5px var(--node-tint, var(--accent, #3b82f6)), 0 0 0 1px var(--panel), 0 0 3px color-mix(in oklab, var(--node-tint, var(--accent, #3b82f6)) 50%, transparent);
          }
          50% {
            box-shadow: inset 0 0 0 2px var(--node-tint, var(--accent, #3b82f6)), 0 0 0 1px var(--panel), 0 0 5px color-mix(in oklab, var(--node-tint, var(--accent, #3b82f6)) 80%, white);
          }
        }
      `}</style>
      {strokes
        .filter((s) => s.startColor !== undefined && s.targetColor !== undefined && s.startColor !== s.targetColor)
        .map((s) => {
          const gradId = 'wt-grad-' + s.key.replace(/[^a-zA-Z0-9_-]/g, '_')
          return (
            <linearGradient key={gradId} id={gradId} gradientUnits="userSpaceOnUse" x1={s.x1 ?? 0} y1={s.y1 ?? 0} x2={s.x2 ?? 0} y2={s.y2 ?? 0}>
              <stop offset="0%" stopColor={laneColor(s.startColor!)} />
              <stop offset="100%" stopColor={laneColor(s.targetColor!)} />
            </linearGradient>
          )
        })}
    </defs>
  )
})

type CoalescedStroke = {
  key: string
  d: string
  strokePaint: string
  strokeWidth: number
  dashed: boolean
  opacity: number
  needsBridgeMask: boolean
  childHash?: string
  parentHash?: string
  isHighlighted: boolean
  fromLane: number
  color: number
  x?: number
  y1?: number
  y2?: number
}

function appendOrBridgeVerticalRun(runs: CoalescedStroke[], candidate: CoalescedStroke) {
  const x = candidate.x!
  const y1 = candidate.y1!
  const y2 = candidate.y2!

  let tailMatchIdx = -1
  let headMatchIdx = -1
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i]
    if (r.x !== x) continue
    if (r.y2 !== undefined && Math.abs(r.y2 - y1) < 0.01) tailMatchIdx = i
    if (r.y1 !== undefined && Math.abs(y2 - r.y1) < 0.01) headMatchIdx = i
  }

  if (tailMatchIdx >= 0 && headMatchIdx >= 0 && tailMatchIdx !== headMatchIdx) {
    const first = runs[tailMatchIdx]
    const second = runs[headMatchIdx]
    first.y2 = second.y2
    first.d = `M ${x} ${first.y1} L ${x} ${first.y2}`
    first.childHash = undefined
    first.parentHash = undefined
    runs.splice(headMatchIdx, 1)
    return
  }

  if (tailMatchIdx >= 0) {
    const target = runs[tailMatchIdx]
    target.y2 = y2
    target.d = `M ${x} ${target.y1} L ${x} ${target.y2}`
    if (target.childHash !== candidate.childHash) target.childHash = undefined
    if (target.parentHash !== candidate.parentHash) target.parentHash = undefined
    return
  }

  if (headMatchIdx >= 0) {
    const target = runs[headMatchIdx]
    target.y1 = y1
    target.d = `M ${x} ${target.y1} L ${x} ${target.y2}`
    if (target.childHash !== candidate.childHash) target.childHash = undefined
    if (target.parentHash !== candidate.parentHash) target.parentHash = undefined
    return
  }

  runs.push(candidate)
}

function strokeMatchesEdge(stroke: Stroke, predicate: (edge: { childHash: string; parentHash: string }) => boolean): boolean {
  if (stroke.edges && stroke.edges.length > 0) {
    return stroke.edges.some(predicate)
  }
  return Boolean(stroke.childHash && stroke.parentHash && predicate({ childHash: stroke.childHash, parentHash: stroke.parentHash }))
}

function coalesceStrokes(strokes: Stroke[], lineageHashes?: Set<string> | null, spotlightHashes?: Set<string> | null, branchHashes?: Set<string> | null): CoalescedStroke[] {
  const hasLineage = Boolean(lineageHashes && lineageHashes.size > 0)
  const hasSpotlight = Boolean(spotlightHashes && spotlightHashes.size > 0)
  const hasBranch = Boolean(branchHashes && branchHashes.size > 0)
  const anyHighlightActive = hasLineage || hasSpotlight || hasBranch

  const straightRunsByKey = new Map<string, CoalescedStroke[]>()
  const straightRunOrder: CoalescedStroke[][] = []
  const bridgeOrOther: CoalescedStroke[] = []

  for (const stroke of strokes) {
    const isTrunk = stroke.fromLane === 0 && stroke.toLane === 0
    const hasGrad = stroke.startColor !== undefined && stroke.targetColor !== undefined && stroke.startColor !== stroke.targetColor
    const gradId = 'wt-grad-' + stroke.key.replace(/[^a-zA-Z0-9_-]/g, '_')
    const strokePaint = hasGrad ? `url(#${gradId})` : laneColor(stroke.color)

    const isLineage = isHighlightedStroke(stroke, lineageHashes)
    const isSpotlight = Boolean(
      hasSpotlight && strokeMatchesEdge(stroke, (edge) => hasSpotlightHashMatch(spotlightHashes, edge.childHash) && hasSpotlightHashMatch(spotlightHashes, edge.parentHash))
    )
    const isBranch = Boolean(hasBranch && strokeMatchesEdge(stroke, (edge) => Boolean(branchHashes?.has(edge.childHash) && branchHashes?.has(edge.parentHash))))
    const isHighlighted = hasBranch ? isBranch : isLineage || isSpotlight
    const strokeWidth = isHighlighted ? (stroke.dashed ? 2.6 : isTrunk ? 3.2 : 2.6) : stroke.dashed ? 1.4 : isTrunk ? 2.5 : 1.8
    const opacity = hasBranch ? (isBranch ? 1 : 0.25) : anyHighlightActive ? (isHighlighted ? 1 : 0.18) : 1
    const finalStroke = isHighlighted ? (stroke.color !== undefined ? laneColor(stroke.color) : 'var(--accent)') : strokePaint
    const needsBridgeMask = Boolean(stroke.bridge && Math.abs((stroke.fromLane ?? 0) - (stroke.toLane ?? 0)) > 1)
    const dashed = Boolean(stroke.dashed)

    const isStraightVertical =
      !stroke.bridge &&
      !hasGrad &&
      stroke.fromLane === stroke.toLane &&
      stroke.x1 !== undefined &&
      stroke.x2 !== undefined &&
      stroke.x1 === stroke.x2 &&
      stroke.y1 !== undefined &&
      stroke.y2 !== undefined

    if (isStraightVertical) {
      const runKey = `${stroke.fromLane}:${stroke.color}:${dashed ? 1 : 0}:${isHighlighted ? 1 : 0}`
      let bucket = straightRunsByKey.get(runKey)
      if (!bucket) {
        bucket = []
        straightRunsByKey.set(runKey, bucket)
        straightRunOrder.push(bucket)
      }
      appendOrBridgeVerticalRun(bucket, {
        key: stroke.key,
        d: stroke.d,
        strokePaint: finalStroke,
        strokeWidth,
        dashed,
        opacity,
        needsBridgeMask: false,
        childHash: stroke.childHash,
        parentHash: stroke.parentHash,
        isHighlighted,
        fromLane: stroke.fromLane,
        color: stroke.color,
        x: stroke.x1,
        y1: stroke.y1,
        y2: stroke.y2,
      })
      continue
    }

    bridgeOrOther.push({
      key: stroke.key,
      d: stroke.d,
      strokePaint: finalStroke,
      strokeWidth,
      dashed,
      opacity,
      needsBridgeMask,
      childHash: stroke.childHash,
      parentHash: stroke.parentHash,
      isHighlighted,
      fromLane: stroke.fromLane,
      color: stroke.color,
    })
  }

  const flattenedStraight = straightRunOrder.flat()
  return [...flattenedStraight, ...bridgeOrOther]
}

/** Memoized SVG tree branch strokes layer to prevent re-renders on hover or loading state. */
export const GraphStrokes = memo(function GraphStrokes({
  strokes,
  lineageHashes,
  spotlightHashes,
  branchHashes,
}: {
  strokes: Stroke[]
  lineageHashes?: Set<string> | null
  spotlightHashes?: Set<string> | null
  branchHashes?: Set<string> | null
}) {
  const renderedStrokes = useMemo(() => coalesceStrokes(strokes, lineageHashes, spotlightHashes, branchHashes), [strokes, lineageHashes, spotlightHashes, branchHashes])

  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      {renderedStrokes.map((stroke) => {
        if (stroke.needsBridgeMask) {
          return (
            <Fragment key={stroke.key}>
              <path d={stroke.d} stroke="var(--panel)" strokeWidth={3} strokeLinecap="butt" opacity={stroke.opacity} />
              <path
                d={stroke.d}
                data-git-edge-child={stroke.childHash}
                data-git-edge-parent={stroke.parentHash}
                data-git-edge-highlighted={stroke.isHighlighted || undefined}
                stroke={stroke.strokePaint}
                strokeWidth={stroke.strokeWidth}
                strokeDasharray={stroke.dashed ? '3 3' : undefined}
                opacity={stroke.opacity}
                className="transition-opacity duration-200"
              />
            </Fragment>
          )
        }
        return (
          <path
            key={stroke.key}
            d={stroke.d}
            data-git-edge-child={stroke.childHash}
            data-git-edge-parent={stroke.parentHash}
            data-git-edge-highlighted={stroke.isHighlighted || undefined}
            stroke={stroke.strokePaint}
            strokeWidth={stroke.strokeWidth}
            strokeDasharray={stroke.dashed ? '3 3' : undefined}
            opacity={stroke.opacity}
            className="transition-opacity duration-200"
          />
        )
      })}
    </g>
  )
})
