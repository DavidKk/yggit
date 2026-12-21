'use client'

import { useEffect, useMemo, useState } from 'react'

import { getGitDriver } from '@/lib/git/driver'
import { computeGraphLayoutSeed, type GraphLayoutState, type GraphTopologyNode } from '@/lib/git/graph'
import type { GitHistorySegment } from '@/lib/git/history-segments'

const MAX_CACHE_ENTRIES = 8
const MAX_TOPOLOGY_FETCH = 10000

const topologyCache = new Map<string, GraphTopologyNode[]>()

function makeCacheKey(repo: string, scope: string): string {
  return `${repo}\0${scope || '*'}`
}

function getCachedTopology(key: string): GraphTopologyNode[] | null {
  const hit = topologyCache.get(key)
  if (!hit) return null
  topologyCache.delete(key)
  topologyCache.set(key, hit)
  return hit
}

function setCachedTopology(key: string, nodes: GraphTopologyNode[]) {
  if (topologyCache.has(key)) topologyCache.delete(key)
  topologyCache.set(key, nodes)
  if (topologyCache.size > MAX_CACHE_ENTRIES) {
    const oldest = topologyCache.keys().next().value
    if (oldest !== undefined) topologyCache.delete(oldest)
  }
}

/**
 * Populate the topology seed cache synchronously before merging a located detached segment,
 * so the segment renders with final lane placement and colors on its very first frame.
 */
export function seedTopologyCache(repo: string, scope: string, nodes?: readonly GraphTopologyNode[]) {
  if (!repo || !nodes || nodes.length === 0) return
  const key = makeCacheKey(repo, scope)
  const existing = topologyCache.get(key)
  if (existing && existing.length >= nodes.length) return
  setCachedTopology(key, [...nodes])
}

function computeSeedsFromNodes(segments: readonly GitHistorySegment[], nodes: readonly GraphTopologyNode[]): Record<string, GraphLayoutState> | undefined {
  const next: Record<string, GraphLayoutState> = {}
  let cursor = 0
  let runningState: GraphLayoutState | undefined
  const ordered = [...segments].filter((s) => s.startIndex > 0).sort((a, b) => a.startIndex - b.startIndex)
  for (const seg of ordered) {
    if (seg.startIndex > nodes.length) break
    if (seg.startIndex > cursor) {
      runningState = computeGraphLayoutSeed(nodes.slice(cursor, seg.startIndex), runningState)
      cursor = seg.startIndex
    }
    if (runningState) {
      next[seg.id] = runningState
    }
  }
  return Object.keys(next).length > 0 ? next : undefined
}

/**
 * Compute topology seeds synchronously when cached (e.g. bundled with `locate&includeTopology=1`),
 * and lazily fetch lightweight `hash + parents` topology only on cache miss for detached segments.
 */
export function useSegmentTopologySeeds(params: { repo: string; scope: string; segments: readonly GitHistorySegment[] }): Record<string, GraphLayoutState> | undefined {
  const { repo, scope, segments } = params
  const hasDetachedSegment = segments.some((seg) => seg.startIndex > 0)
  const maxStart = hasDetachedSegment ? Math.max(...segments.map((seg) => seg.startIndex)) : 0
  const cacheKey = makeCacheKey(repo, scope)
  const segmentSignature = hasDetachedSegment ? segments.map((s) => `${s.id}:${s.startIndex}`).join('|') : ''

  const [fetchedVersion, setFetchedVersion] = useState(0)

  const cachedNodes = hasDetachedSegment && repo ? getCachedTopology(cacheKey) : null
  const hasCompleteCache = Boolean(cachedNodes && cachedNodes.length >= maxStart)

  const seeds = useMemo(() => {
    if (!hasDetachedSegment || !cachedNodes || !hasCompleteCache) return undefined
    return computeSeedsFromNodes(segments, cachedNodes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, fetchedVersion, hasCompleteCache, hasDetachedSegment, segmentSignature])

  useEffect(() => {
    if (!hasDetachedSegment || hasCompleteCache || !repo || maxStart <= 0 || maxStart > MAX_TOPOLOGY_FETCH) {
      return
    }
    let driverMode = 'local'
    try {
      driverMode = getGitDriver()?.mode || 'local'
    } catch {
      driverMode = 'local'
    }
    if (driverMode !== 'local' || typeof fetch !== 'function') {
      return
    }

    const controller = new AbortController()
    const query = new URLSearchParams({
      repo,
      ref: scope || '*',
      topology: '1',
      skip: '0',
      take: String(maxStart),
    })

    fetch(`/api/git/log?${query.toString()}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { ok?: boolean; data?: { nodes?: GraphTopologyNode[] }; nodes?: GraphTopologyNode[] } | null) => {
        if (controller.signal.aborted || !body) return
        const nodes = body.data?.nodes ?? body.nodes
        if (!Array.isArray(nodes) || nodes.length === 0) return
        setCachedTopology(cacheKey, nodes)
        setFetchedVersion((v) => v + 1)
      })
      .catch(() => {})

    return () => controller.abort()
  }, [cacheKey, hasCompleteCache, hasDetachedSegment, maxStart, repo, scope])

  return seeds
}
