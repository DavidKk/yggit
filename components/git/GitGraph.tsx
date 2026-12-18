'use client'

import { type CSSProperties, Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { measureCellsFit } from '@/components/git/fitColumn'
import { setGitUiDebugHoldGapLoading, setGitUiDebugPreviewGapStrip, useGitUiDebugHoldGapLoading, useGitUiDebugPreviewGapStrip } from '@/components/git/git-ui-debug'
import { GitGapStrip } from '@/components/git/graph/GitGapStrip'
import { buildCommitContextItems, buildStashContextItems, buildWorktreeContextItems } from '@/components/git/graph/graphContextItems'
import { GraphHoverCard } from '@/components/git/graph/GraphHoverCard'
import type { GraphOverlayHoverNode } from '@/components/git/graph/GraphNodesOverlay'
import { BRANCH_DEFAULT, BRANCH_MIN, type GitGraphProps, GRAPH_DEFAULT_WIDTH, GRAPH_MIN, type GraphContextMenu, MESSAGE_MIN } from '@/components/git/graph/GraphPrimitives'
import { GraphSegmentView } from '@/components/git/graph/GraphSegmentView'
import { useGraphHorizontalViewport } from '@/components/git/graph/useGraphPanning'
import { useGraphVirtualViewport } from '@/components/git/graph/useGraphVirtualViewport'
import { useBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import { buildRemoteProviderMap } from '@/components/git/mr/MrProviderIcon'
import { PanelSplitter } from '@/components/git/PanelSplitter'
import { FloatingMenu, type FloatingMenuItem } from '@/components/git/RefChipsCell'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { EmptyState, ScrollArea } from '@/components/sk'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { copyToClipboard } from '@/lib/clipboard'
import { clearBranchHoverPreview, getBranchHoverPreviewSnapshot, scheduleBranchHoverPreview, useBranchHoverPreview } from '@/lib/git/branch-hover-store'
import { requestDangerConfirm } from '@/lib/git/confirm-danger'
import { useContextMenuConfig } from '@/lib/git/context-menu-config'
import { getGitDriver } from '@/lib/git/driver'
import { COL, graphScene, PAD } from '@/lib/git/graph-scene'
import { buildGraphViewportLayout } from '@/lib/git/graph-viewport'
import type { GitHistorySegment } from '@/lib/git/history-segments'
import { isStashHidden, setStashHidden } from '@/lib/git/stash-visibility'
import { getBranchCommitHashes, stripKnownRemotePrefix } from '@/lib/git/topology'
import { GIT_WORKTREE_HASH, type GitCommit, type GitStash, type GitWorktree } from '@/lib/git/types'
import { isPositiveNumber, repoPrefKey, useGitUiPref, useGitUiReady } from '@/lib/git/ui-prefs'

function assignStashesToSegment(segment: GitHistorySegment, segmentIndex: number, totalSegments: number, stashes: GitStash[]): GitStash[] {
  if (totalSegments <= 1) return stashes
  const commitSet = new Set(segment.commits.map((c) => c.hash))
  return stashes.filter((stash) => {
    const matchedBase = commitSet.has(stash.base) || segment.commits.some((c) => c.hash.startsWith(stash.base) || stash.base.startsWith(c.hash))
    if (matchedBase) return true
    return segmentIndex === 0 && segment.startIndex === 0
  })
}

function GitGraphComponent({
  repo,
  remoteUrl,
  remoteSources,
  commits,
  segments,
  loadingPrevSegmentId,
  registerGapSentinel,
  onLoadPrevSegment,
  onJumpTop,
  worktree,
  stashes = [],
  highlight,
  lineageHashes,
  remoteNames = [],
  worktreeBranches = [],
  selectedHash,
  activeHoverBranch,
  onBranchHoverStart,
  onBranchHoverEnd,
  findNeedle = '',
  matchedHashes,
  scrollRef,
  focusRequest,
  revealHash,
  header,
  footer,
  conflicts,
  onSelect,
  onSelectWorktree,
  onOpenConflictView,
  onCheckoutBranch,
  onPushBranch,
  onPullBranch,
  onCreateBranch,
  onDeleteBranch,
  onRenameBranch,
  onRefresh,
  currentBranch,
  soloBranch,
  soloBranches,
  onSoloBranch,
  soloRemote,
  hiddenRemotes,
}: GitGraphProps) {
  const t = useT()
  const locale = useLocaleCode()
  const notify = useNotification()
  const confirmModal = useOptionalConfirm()
  const [contextConfig] = useContextMenuConfig()
  const spotlight = useOptionalSpotlight()
  const isSpotlightActive = Boolean(spotlight?.active && spotlight.targets.length > 0)
  const spotlightMap = spotlight?.targetsMap
  const [contextMenu, setContextMenu] = useState<GraphContextMenu | null>(null)
  const [hoveredHash, setHoveredHash] = useState<string | null>(null)
  const [hoveredNode, setHoveredNode] = useState<GraphOverlayHoverNode | null>(null)
  const isScrollingRef = useRef(false)
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const storeHoverBranch = useBranchHoverPreview()
  const { ciBySha } = useBranchCiStatuses({ repo, remoteUrl })
  const remoteProviders = useMemo(() => buildRemoteProviderMap({ remoteUrl, remoteSources, remoteNames }), [remoteNames, remoteSources, remoteUrl])

  const handleBranchPointerEnter = useCallback(
    (branchName: string) => {
      if (!branchName) return
      if (onBranchHoverStart) {
        onBranchHoverStart(branchName)
        return
      }
      scheduleBranchHoverPreview(branchName)
    },
    [onBranchHoverStart]
  )

  const handleBranchPointerLeave = useCallback(() => {
    if (onBranchHoverEnd) {
      onBranchHoverEnd()
      return
    }
    clearBranchHoverPreview()
  }, [onBranchHoverEnd])

  const handleClearBranchHover = useCallback(() => {
    if (!getBranchHoverPreviewSnapshot() && !activeHoverBranch) return
    clearBranchHoverPreview()
    onBranchHoverEnd?.()
  }, [activeHoverBranch, onBranchHoverEnd])

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) clearTimeout(scrollTimerRef.current)
    }
  }, [])

  const effectiveHoverBranch = activeHoverBranch ?? storeHoverBranch
  const isHoverBranchActive = Boolean(effectiveHoverBranch)
  const spotlightHashes = useMemo(() => {
    if (!spotlightMap || spotlightMap.size === 0) return null
    return new Set(Array.from(spotlightMap.keys()))
  }, [spotlightMap])

  const copyValue = async (value: string) => {
    const ok = await copyToClipboard(value)
    if (ok) notify.success(t('common.copied'))
    else notify.error(t('common.copyFailed'))
  }

  const worktreeContextItems = (wt: GitWorktree): FloatingMenuItem[] => buildWorktreeContextItems({ wt, repo, t, copyValue, onSelectWorktree })

  const handleStashAction = async (action: 'apply' | 'pop' | 'drop' | 'edit', index: number, message?: string) => {
    if (!repo) return
    if (action === 'drop') {
      const targetStash = stashes.find((s) => Number(s.name.match(/\d+/)?.[0] ?? -1) === index)
      const stashName = targetStash?.name || `stash@{${index}}`
      const confirmed = await requestDangerConfirm(confirmModal, {
        title: t('git.operations.deleteStash') || 'Delete Stash',
        description:
          t('git.operations.confirmDropStash', {
            repo,
            stash: stashName,
            subject: targetStash?.subject || '',
          }) || `Permanently delete ${stashName} from ${repo}?`,
        confirmLabel: t('git.operations.deleteStash') || 'Delete Stash',
        confirmVariant: 'fail',
      })
      if (!confirmed) return
    }
    try {
      const driver = getGitDriver()
      const res = await driver.stash(repo, { action, index, message })
      notify.success(res.message || 'Operation succeeded')
      await onRefresh?.()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Operation failed')
    }
  }

  const stashContextItems = (stash: GitStash): FloatingMenuItem[] =>
    buildStashContextItems({
      stash,
      repo,
      t,
      copyValue,
      onStashAction: handleStashAction,
      onHideStash: () => setHiddenStashes((prev) => setStashHidden(prev, stash, true)),
    })

  const [hiddenStashes, setHiddenStashes] = useGitUiPref(repo ? repoPrefKey(repo, 'hiddenStashes') : 'git.hiddenStashes.none', [] as string[], Array.isArray)
  const visibleStashes = useMemo(() => stashes.filter((stash) => !isStashHidden(hiddenStashes, stash)), [stashes, hiddenStashes])
  const debugGapPreview = useGitUiDebugPreviewGapStrip()
  const debugGapLoading = useGitUiDebugHoldGapLoading()

  const baseSegments = useMemo<GitHistorySegment[]>(() => {
    if (segments && segments.length > 0) {
      return segments.filter((seg) => seg.commits.length > 0)
    }
    return commits.length > 0 || worktree || visibleStashes.length > 0 ? [{ id: 'default', startIndex: 0, commits, hasMore: false }] : []
  }, [segments, commits, worktree, visibleStashes.length])

  const isDebugSplitActive = Boolean((debugGapPreview || debugGapLoading) && baseSegments.length === 1 && baseSegments[0].commits.length >= 6)

  const resolvedSegments = useMemo<GitHistorySegment[]>(() => {
    if (!isDebugSplitActive) return baseSegments
    const source = baseSegments[0]
    const splitAt = Math.min(6, source.commits.length - 3)
    return [
      { id: `${source.id}-debug-top`, startIndex: source.startIndex, commits: source.commits.slice(0, splitAt), hasMore: true },
      { id: `${source.id}-debug-bot`, startIndex: source.startIndex + splitAt + 477, commits: source.commits.slice(splitAt), hasMore: source.hasMore },
    ]
  }, [baseSegments, isDebugSplitActive])

  const allLoadedCommits = useMemo(() => {
    if (resolvedSegments.length === 0) return commits
    if (resolvedSegments.length === 1 && resolvedSegments[0].commits === commits) return commits
    return resolvedSegments.flatMap((seg) => seg.commits)
  }, [commits, resolvedSegments])

  const branchHashes = useMemo(() => {
    if (!effectiveHoverBranch) return null
    const hashes = getBranchCommitHashes(effectiveHoverBranch, allLoadedCommits, remoteNames)
    if (hashes.size > 0 && worktree && currentBranch && stripKnownRemotePrefix(effectiveHoverBranch, remoteNames) === stripKnownRemotePrefix(currentBranch, remoteNames)) {
      hashes.add(GIT_WORKTREE_HASH)
    }
    return hashes
  }, [allLoadedCommits, currentBranch, effectiveHoverBranch, remoteNames, worktree])
  const isBranchActive = Boolean(branchHashes && branchHashes.size > 0)

  const currentBranchLineage = useMemo(() => {
    const allCommits = allLoadedCommits
    const headCandidate =
      allCommits.find((c) => c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))) ||
      (currentBranch ? allCommits.find((c) => c.refs.some((r) => r === currentBranch || r === `refs/heads/${currentBranch}`)) : undefined)
    const actualHeadHash = headCandidate?.hash || commits[0]?.hash
    const isContiguousFromTop = resolvedSegments.every((seg, idx) =>
      idx === 0 ? seg.startIndex === 0 : seg.startIndex === resolvedSegments[idx - 1].startIndex + resolvedSegments[idx - 1].commits.length
    )
    if (!headCandidate || !isContiguousFromTop) {
      return { actualHeadHash, ancestorHashes: null as Set<string> | null }
    }
    const commitMap = new Map<string, GitCommit>()
    for (const c of allCommits) commitMap.set(c.hash, c)
    const ancestors = new Set<string>()
    const queue = [headCandidate.hash]
    for (let i = 0; i < queue.length; i++) {
      const h = queue[i]
      if (ancestors.has(h)) continue
      ancestors.add(h)
      const node = commitMap.get(h)
      if (node?.parents) {
        for (const p of node.parents) {
          if (!ancestors.has(p) && commitMap.has(p)) queue.push(p)
        }
      }
    }
    return { actualHeadHash, ancestorHashes: ancestors }
  }, [allLoadedCommits, commits, currentBranch, resolvedSegments])

  const commitContextItems = (commit: GitCommit, branchNames?: string[] | string, target?: 'branch' | 'commit' | 'graph'): FloatingMenuItem[] =>
    buildCommitContextItems({
      commit,
      branchNames,
      target,
      repo,
      remoteUrl,
      remoteNames,
      worktreeBranches,
      worktree,
      soloBranch,
      soloBranches,
      onSoloBranch,
      contextConfig,
      t,
      notify,
      onCheckoutBranch,
      onPushBranch,
      onPullBranch,
      onCreateBranch,
      onDeleteBranch,
      onRenameBranch,
      headCommitHash: currentBranchLineage.actualHeadHash,
      currentBranch,
      isCommitOnCurrentBranch: currentBranchLineage.ancestorHashes ? currentBranchLineage.ancestorHashes.has(commit.hash) : undefined,
      confirmModal,
      onRefresh,
    })

  const segmentScenes = useMemo(
    () =>
      resolvedSegments.map((segment, index) => {
        const prevSegment = index > 0 ? resolvedSegments[index - 1] : null
        const nextSegment = index < resolvedSegments.length - 1 ? resolvedSegments[index + 1] : null
        const continuesAbove = segment.startIndex > 0 && (!prevSegment || segment.startIndex > prevSegment.startIndex + prevSegment.commits.length)
        const continuesBelow = Boolean(nextSegment && nextSegment.startIndex > segment.startIndex + segment.commits.length)
        const segWorktree = segment.startIndex === 0 ? worktree : null
        const segStashes = assignStashesToSegment(segment, index, resolvedSegments.length, visibleStashes)
        return {
          segment,
          worktree: segWorktree,
          stashes: segStashes,
          scene: graphScene(segment.commits, segWorktree, segStashes, { continuesAbove, continuesBelow }),
        }
      }),
    [resolvedSegments, worktree, visibleStashes]
  )

  const maxLaneCount = useMemo(() => Math.max(1, ...segmentScenes.map((entry) => entry.scene.laneCount)), [segmentScenes])
  const contentWidth = useMemo(() => Math.max(PAD + maxLaneCount * COL, GRAPH_MIN), [maxLaneCount])

  const { setScrollViewportRef, registerSegmentEl, measureViewport, segmentRanges } = useGraphVirtualViewport({
    segmentScenes,
    forwardedScrollRef: scrollRef,
    focusRequest,
    revealHash,
  })

  const handleListScroll = useCallback(() => {
    isScrollingRef.current = true
    setHoveredNode((prev) => (prev ? null : prev))
    if (scrollTimerRef.current !== null) {
      clearTimeout(scrollTimerRef.current)
    }
    scrollTimerRef.current = setTimeout(() => {
      isScrollingRef.current = false
    }, 120)
    measureViewport()
  }, [measureViewport])

  const [branchWidth, setBranchWidth] = useGitUiPref('graph.branchWidth', BRANCH_DEFAULT, isPositiveNumber)
  const [graphView, setGraphView] = useGitUiPref('graph.viewWidth', GRAPH_DEFAULT_WIDTH, isPositiveNumber)
  const [liveGraphWidth, setLiveGraphWidth] = useState(graphView)
  const rafGraphWidthRef = useRef<number | null>(null)
  const prefsReady = useGitUiReady()
  const frameRef = useRef<HTMLDivElement>(null)
  const graphScrollRef = useRef<HTMLDivElement>(null)
  const branchRef = useRef(branchWidth)
  const graphRef = useRef(graphView)
  const cachedRoomRef = useRef<number | null>(null)
  const columns = `var(--git-branch-w) var(--git-graph-w) minmax(${MESSAGE_MIN}px, 1fr)`

  const dismissHoverNode = useCallback(() => setHoveredNode((curr) => (curr ? null : curr)), [])
  const { graphEdge, isHorizontalPanning, isSpringSettling, handleHorizontalPanScroll, syncGraphEdgeImmediate, scheduleImmediateEdgeSync } = useGraphHorizontalViewport({
    frameRef,
    graphScrollRef,
    branchRef,
    graphRef,
    contentWidth,
    onDismissHover: dismissHoverNode,
  })

  const graphViewport = useMemo(
    () => buildGraphViewportLayout({ viewWidth: liveGraphWidth, scrollLeft: graphEdge.scrollLeft, maxLaneCount, freePan: isHorizontalPanning }),
    [liveGraphWidth, graphEdge.scrollLeft, maxLaneCount, isHorizontalPanning]
  )

  // Defer inline vars until hydrate so GitUiBootScript values win on first paint.
  const frameStyle = (
    prefsReady
      ? {
          ['--git-branch-w']: `${branchWidth}px`,
          ['--git-graph-w']: `${graphView}px`,
        }
      : {}
  ) as CSSProperties

  useEffect(() => {
    branchRef.current = branchWidth
    graphRef.current = graphView
    setLiveGraphWidth(graphView)
    document.documentElement.style.setProperty('--git-branch-w', `${branchWidth}px`)
    document.documentElement.style.setProperty('--git-graph-w', `${graphView}px`)
    frameRef.current?.style.setProperty('--git-graph-scroll-x', '0px')
    scheduleImmediateEdgeSync()
  }, [branchWidth, graphView, scheduleImmediateEdgeSync])

  useEffect(() => {
    return () => {
      if (rafGraphWidthRef.current !== null) cancelAnimationFrame(rafGraphWidthRef.current)
    }
  }, [])
  const checkedOut = useMemo(() => new Set(worktreeBranches), [worktreeBranches])
  const room = () => cachedRoomRef.current ?? (cachedRoomRef.current = frameRef.current?.clientWidth || 960)
  const applyBranch = (next: number) => {
    branchRef.current = next
    frameRef.current?.style.setProperty('--git-branch-w', `${next}px`)
  }
  const applyGraph = useCallback(
    (next: number) => {
      graphRef.current = next
      frameRef.current?.style.setProperty('--git-graph-w', `${next}px`)
      if (rafGraphWidthRef.current === null) {
        rafGraphWidthRef.current = requestAnimationFrame(() => {
          rafGraphWidthRef.current = null
          setLiveGraphWidth(graphRef.current)
          syncGraphEdgeImmediate()
        })
      }
    },
    [syncGraphEdgeImmediate]
  )
  const resizeBranch = (delta: number) => {
    const max = Math.max(BRANCH_MIN, room() - graphRef.current - MESSAGE_MIN)
    applyBranch(Math.min(max, Math.max(BRANCH_MIN, branchRef.current + delta)))
  }
  const resizeGraph = (delta: number) => {
    const max = Math.max(GRAPH_MIN, room() - branchRef.current - MESSAGE_MIN)
    applyGraph(Math.min(max, Math.max(GRAPH_MIN, graphRef.current + delta)))
  }
  const commitBranch = () => {
    cachedRoomRef.current = null
    setBranchWidth(branchRef.current)
  }
  const commitGraph = () => {
    cachedRoomRef.current = null
    setLiveGraphWidth(graphRef.current)
    setGraphView(graphRef.current)
    scheduleImmediateEdgeSync()
  }
  const fitBranch = () => {
    const frame = frameRef.current
    if (!frame) return
    const measured = measureCellsFit(frame, '[data-git-branch-cell]')
    const fitted = Math.max(BRANCH_MIN, measured)
    const max = Math.max(BRANCH_MIN, room() - graphRef.current - MESSAGE_MIN)
    const next = Math.max(BRANCH_MIN, Math.min(max, fitted))
    applyBranch(next)
    setBranchWidth(next)
  }
  const fitGraph = () => {
    const max = Math.max(GRAPH_MIN, room() - branchRef.current - MESSAGE_MIN)
    const target = Math.max(GRAPH_MIN, contentWidth)
    const fitted = Math.max(GRAPH_MIN, Math.min(max, target))
    const isAlreadyFitted = Math.abs(graphRef.current - fitted) <= 2 && fitted > GRAPH_MIN
    const next = isAlreadyFitted ? GRAPH_MIN : fitted
    applyGraph(next)
    setLiveGraphWidth(next)
    setGraphView(next)
    if (frameRef.current) {
      for (const el of frameRef.current.querySelectorAll<HTMLElement>('[data-git-graph-pan]')) {
        el.scrollLeft = 0
      }
    }
    scheduleImmediateEdgeSync()
  }

  useEffect(() => {
    const max = Math.max(GRAPH_MIN, room() - branchRef.current - MESSAGE_MIN)
    if (graphRef.current > max) {
      applyGraph(max)
      setGraphView(max)
    }
    scheduleImmediateEdgeSync()
  }, [applyGraph, contentWidth, scheduleImmediateEdgeSync, setGraphView])

  if (commits.length === 0 && !worktree && stashes.length === 0) {
    return <EmptyState title={t('git.graph.noCommits')} message={t('git.graph.noCommitsMessage')} density="panel" />
  }

  const firstSegment = segmentScenes[0]?.segment

  return (
    <div
      ref={frameRef}
      data-git-graph-frame=""
      data-graph-spring={isSpringSettling ? 'true' : undefined}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      style={frameStyle}
    >
      <header className="relative z-20 shrink-0 select-none bg-panel">
        <div className="grid h-8 items-center text-xs text-ink-soft" style={{ gridTemplateColumns: columns }}>
          <span
            className="cursor-pointer px-2 text-left transition-colors hover:text-ink"
            title={t('git.graph.resizeBranch')}
            onDoubleClick={(e) => {
              e.preventDefault()
              fitBranch()
            }}
          >
            {t('git.graph.colBranch')}
          </span>
          <span
            className={`min-w-0 truncate cursor-pointer transition-colors hover:text-ink ${graphViewport.compact ? 'px-1 text-center' : 'px-2'}`}
            title={t('git.graph.resizeGraph')}
            onDoubleClick={(e) => {
              e.preventDefault()
              fitGraph()
            }}
          >
            {t('git.graph.colGraph')}
          </span>
          <span className="min-w-0 truncate pl-2">{t('git.graph.colMessage')}</span>
        </div>
        <div className="absolute inset-y-0 left-[var(--git-branch-w)] z-30 w-0">
          <PanelSplitter
            label={t('git.graph.resizeBranch')}
            value={branchWidth}
            min={BRANCH_MIN}
            max={640}
            line
            onResize={resizeBranch}
            onResizeEnd={commitBranch}
            onAutoFit={fitBranch}
          />
        </div>
        <div className="absolute inset-y-0 z-30 w-0" style={{ left: 'calc(var(--git-branch-w) + var(--git-graph-w))' }}>
          <PanelSplitter
            label={t('git.graph.resizeGraph')}
            value={graphView}
            min={GRAPH_MIN}
            max={960}
            line
            onResize={resizeGraph}
            onResizeEnd={commitGraph}
            onAutoFit={fitGraph}
          />
        </div>
      </header>
      <ScrollArea
        className="min-h-0 min-w-0 flex-1"
        indicator="both"
        reserveGutter={false}
        scrollRef={setScrollViewportRef}
        scrollProps={{ 'aria-label': t('git.graph.historyAria'), onScroll: handleListScroll }}
      >
        <div className="relative min-w-0" style={{ overflowAnchor: 'none' }}>
          {header}
          {firstSegment && firstSegment.startIndex > 0 ? (
            <div ref={(el) => registerGapSentinel?.(firstSegment.id, el)} data-git-gap-segment={firstSegment.id}>
              <GitGapStrip
                columns={columns}
                contentWidth={contentWidth}
                graphViewport={graphViewport}
                hiddenCount={firstSegment.startIndex}
                lowerRails={segmentScenes[0]?.scene.topRails}
                loading={loadingPrevSegmentId === firstSegment.id || debugGapLoading}
                canJumpTop={Boolean(onJumpTop)}
                onLoadPrev={onLoadPrevSegment ? () => onLoadPrevSegment(firstSegment.id) : undefined}
                onJumpTop={onJumpTop}
              />
            </div>
          ) : null}
          {segmentScenes.map((entry, idx) => {
            const prevEntry = idx > 0 ? segmentScenes[idx - 1] : null
            const gapCount = prevEntry ? Math.max(0, entry.segment.startIndex - (prevEntry.segment.startIndex + prevEntry.segment.commits.length)) : 0
            return (
              <Fragment key={entry.segment.id}>
                {prevEntry && gapCount > 0 ? (
                  <div ref={(el) => registerGapSentinel?.(entry.segment.id, el)} data-git-gap-segment={entry.segment.id}>
                    <GitGapStrip
                      columns={columns}
                      contentWidth={contentWidth}
                      graphViewport={graphViewport}
                      hiddenCount={gapCount}
                      upperRails={prevEntry.scene.bottomRails}
                      lowerRails={entry.scene.topRails}
                      loading={loadingPrevSegmentId === entry.segment.id || debugGapLoading}
                      canJumpTop={Boolean(onJumpTop)}
                      onLoadPrev={
                        !isDebugSplitActive && onLoadPrevSegment
                          ? () => onLoadPrevSegment(entry.segment.id)
                          : () => {
                              setGitUiDebugPreviewGapStrip(false)
                              setGitUiDebugHoldGapLoading(false)
                            }
                      }
                      onJumpTop={onJumpTop}
                    />
                  </div>
                ) : null}
                <GraphSegmentView
                  segmentId={entry.segment.id}
                  registerSegmentEl={registerSegmentEl}
                  visibleRange={segmentRanges[entry.segment.id]}
                  commits={entry.segment.commits}
                  scene={entry.scene}
                  worktree={entry.worktree}
                  visibleStashes={entry.stashes}
                  contentWidth={contentWidth}
                  graphViewport={graphViewport}
                  columns={columns}
                  selectedHash={selectedHash}
                  matchedHashes={matchedHashes}
                  findNeedle={findNeedle}
                  highlight={highlight}
                  lineageHashes={lineageHashes}
                  spotlightHashes={spotlightHashes}
                  spotlightMap={spotlightMap}
                  isSpotlightActive={isSpotlightActive}
                  isHoverBranchActive={isHoverBranchActive}
                  isBranchActive={isBranchActive}
                  branchHashes={branchHashes}
                  remoteNames={remoteNames}
                  remoteProviders={remoteProviders}
                  hiddenRemotes={hiddenRemotes}
                  soloRemote={soloRemote}
                  soloBranch={soloBranch}
                  soloBranches={soloBranches}
                  checkedOut={checkedOut}
                  currentBranch={currentBranch}
                  conflicts={conflicts}
                  ciBySha={ciBySha}
                  contextMenu={contextMenu}
                  hoveredHash={hoveredHash}
                  hoveredNode={hoveredNode}
                  isScrollingRef={isScrollingRef}
                  graphScrollRef={graphScrollRef}
                  syncGraphEdge={handleHorizontalPanScroll}
                  graphRightEdgeFade={!isHorizontalPanning && graphEdge.right && graphViewport.rightGutterWidth === 0 && !graphViewport.compact}
                  setContextMenu={setContextMenu}
                  setHoveredHash={setHoveredHash}
                  setHoveredNode={setHoveredNode}
                  onSelect={onSelect}
                  onSelectWorktree={onSelectWorktree}
                  onOpenConflictView={onOpenConflictView}
                  onCheckoutBranch={onCheckoutBranch}
                  onPushBranch={onPushBranch}
                  onPullBranch={onPullBranch}
                  onCreateBranch={onCreateBranch}
                  onDeleteBranch={onDeleteBranch}
                  onRenameBranch={onRenameBranch}
                  onSoloBranch={onSoloBranch}
                  onBranchPointerEnter={handleBranchPointerEnter}
                  onBranchPointerLeave={handleBranchPointerLeave}
                  onClearBranchHover={handleClearBranchHover}
                  locale={locale}
                  t={t}
                />
              </Fragment>
            )
          })}
          {contextMenu ? (
            <FloatingMenu
              anchor={contextMenu.anchor}
              ariaLabel={contextMenu.type === 'commit' ? contextMenu.commit.subject : contextMenu.type === 'stash' ? contextMenu.stash.name : t('git.sidebar.sections.worktree')}
              color={contextMenu.color}
              onClose={() => setContextMenu(null)}
              items={
                contextMenu.type === 'commit'
                  ? commitContextItems(contextMenu.commit, contextMenu.branches, contextMenu.target)
                  : contextMenu.type === 'stash'
                    ? stashContextItems(contextMenu.stash)
                    : worktreeContextItems(contextMenu.worktree)
              }
            />
          ) : null}
          {footer}
        </div>
      </ScrollArea>
      {hoveredNode ? (
        <GraphHoverCard
          hoveredNode={hoveredNode}
          contentWidth={graphViewport.canvasWidth}
          scrollLeft={graphViewport.scrollLeft}
          anchoredOutsidePan
          locale={locale}
          conflicts={conflicts}
          t={t}
        />
      ) : null}
      {/* Bottom horizontal scroll indicator bar for graph column */}
      {graphViewport.canvasWidth > liveGraphWidth && (
        <div
          className="pointer-events-none absolute bottom-0 z-30 h-1 overflow-hidden"
          style={{
            left: 'var(--git-branch-w)',
            width: 'var(--git-graph-w)',
          }}
          aria-hidden
        >
          <div
            className="h-0.5 rounded-full bg-[color-mix(in_oklab,var(--ink-soft)_50%,transparent)] shadow-xs transition-transform duration-75"
            style={{
              width: `${Math.max(18, (liveGraphWidth / graphViewport.canvasWidth) * liveGraphWidth)}px`,
              transform: `translateX(${(graphEdge.scrollLeft / Math.max(1, graphViewport.canvasWidth - liveGraphWidth)) * (liveGraphWidth - Math.max(18, (liveGraphWidth / graphViewport.canvasWidth) * liveGraphWidth))}px)`,
            }}
          />
        </div>
      )}
    </div>
  )
}

export const GitGraph = memo(GitGraphComponent)
