'use client'

import { getDriverMode, getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import { remoteIdentity } from '@/lib/git/project-access'
import { areCommitListsEquivalent, hasGitLogViewMetadataChanged } from '@/lib/git/refresh-diff'
import type { GitLogView } from '@/lib/git/types'
import { runWithForegroundPriority } from '@/lib/workdesk/scheduler'

interface CachedLogEntry {
  view: GitLogView
  updatedAt: number
}

const MAX_MEMORY_CACHE = 24
const PREFETCH_FRESH_MS = 30_000

const memoryCache = new Map<string, CachedLogEntry>()
const inFlightLoads = new Map<string, Promise<GitLogView>>()

/** Normalize a repo path or remote URL into a canonical cache key. */
export function repoLogCacheKey(repo: string): string {
  const trimmed = repo.trim()
  if (!trimmed) return ''
  const identity = remoteIdentity(trimmed)
  return identity ? `remote:${identity}` : `local:${trimmed}`
}

/** Return true when an unknown error represents an aborted fetch/operation. */
export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true
  return error instanceof Error && error.name === 'AbortError'
}

/** Read an in-memory cached GitLogView for the given repo. */
export function getCachedRepoLog(repo: string, mode = getDriverMode()): CachedLogEntry | null {
  const identity = repoLogCacheKey(repo)
  if (!identity) return null
  const key = `${mode}:${identity}`
  const hit = memoryCache.get(key)
  if (hit) {
    // Refresh LRU order
    memoryCache.delete(key)
    memoryCache.set(key, hit)
    return hit
  }
  return null
}

/** Store a GitLogView in the bounded in-memory LRU cache (never persisted to disk/storage). */
export function setCachedRepoLog(repo: string, view: GitLogView, mode = getDriverMode()): void {
  const entry: CachedLogEntry = { view, updatedAt: Date.now() }
  const keys = new Set([repoLogCacheKey(repo), repoLogCacheKey(view.repo)].filter(Boolean))
  for (const identity of keys) {
    const key = `${mode}:${identity}`
    if (memoryCache.has(key)) memoryCache.delete(key)
    else if (memoryCache.size >= MAX_MEMORY_CACHE) {
      const oldest = memoryCache.keys().next().value
      if (oldest) memoryCache.delete(oldest)
    }
    memoryCache.set(key, entry)
  }
}

/** Remove any cached or in-flight GitLogView entry for a repo after mutating refs/worktrees. */
export function invalidateCachedRepoLog(repo: string, mode = getDriverMode()): void {
  const identity = repoLogCacheKey(repo)
  if (!identity) return
  const key = `${mode}:${identity}`
  memoryCache.delete(key)
  inFlightLoads.delete(key)
}

/** Compare two GitLogView snapshots to avoid redundant UI resets during background revalidation. */
export function hasGitLogViewChanged(prev: GitLogView, next: GitLogView): boolean {
  return (
    prev.repo !== next.repo ||
    prev.displayPath !== next.displayPath ||
    prev.hasMore !== next.hasMore ||
    Boolean(prev.hasPrev) !== Boolean(next.hasPrev) ||
    (prev.startIndex ?? 0) !== (next.startIndex ?? 0) ||
    hasGitLogViewMetadataChanged(prev, next) ||
    !areCommitListsEquivalent(prev.commits, next.commits)
  )
}

/** Warm the tree diff cache for the top commit of a repo in the background. */
export function prefetchTopCommitDiff(view: GitLogView): void {
  const topHash = view.commits[0]?.hash
  if (!topHash || !view.repo) return
  try {
    const driver = getGitDriver()
    void driver.readCommitDiff({ repo: view.repo, hash: topHash, tree: true }).catch(() => {})
  } catch {
    // Ignore prefetch errors
  }
}

function raceAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    return Promise.reject(typeof DOMException !== 'undefined' ? new DOMException('Aborted', 'AbortError') : new Error('Aborted'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(typeof DOMException !== 'undefined' ? new DOMException('Aborted', 'AbortError') : new Error('Aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
    )
  })
}

/** Load a repo's log with per-repo in-flight deduplication and cache updates. */
export async function fetchRepoLogDeduplicated(
  repo: string,
  options: { locate?: string; fast?: boolean; signal?: AbortSignal; onProgress?: (stage: string) => void; mode?: GitDriverMode } = {}
): Promise<GitLogView> {
  const mode = options.mode ?? getDriverMode()
  const identity = repoLogCacheKey(repo)
  const locateSuffix = options.locate ? `:locate=${options.locate.trim().toLowerCase()}` : ''
  const key = `${mode}:${identity}${options.fast ? ':fast' : ''}${locateSuffix}`
  const canShareInFlight = Boolean(identity)
  if (canShareInFlight && inFlightLoads.has(key)) {
    return raceAbortSignal(inFlightLoads.get(key)!, options.signal)
  }
  const driver = getGitDriver(mode)
  const promise = runWithForegroundPriority(() => driver.readLog({ repo, locate: options.locate, fast: options.fast, onProgress: options.onProgress }))
    .then((view) => {
      if (!options.locate) {
        const existing = getCachedRepoLog(repo, mode)
        // Do not overwrite an already-hydrated cache entry with a fast dehydrated snapshot
        if (!view.dehydrated || !existing || existing.view.dehydrated) {
          setCachedRepoLog(repo, view, mode)
        }
      }
      return view
    })
    .finally(() => {
      if (canShareInFlight && inFlightLoads.get(key) === promise) {
        inFlightLoads.delete(key)
      }
    })
  if (canShareInFlight) {
    inFlightLoads.set(key, promise)
  }
  return raceAbortSignal(promise, options.signal)
}

/** Silently prefetch a remote repo's log and top commit diff if not recently cached. */
export function prefetchRepoLog(repo: string): void {
  const mode = getDriverMode()
  const identity = repoLogCacheKey(repo)
  if (!identity || inFlightLoads.has(`${mode}:${identity}`)) return
  const cached = getCachedRepoLog(repo, mode)
  if (cached && Date.now() - cached.updatedAt < PREFETCH_FRESH_MS) return
  void fetchRepoLogDeduplicated(repo, { mode })
    .then((view) => {
      prefetchTopCommitDiff(view)
    })
    .catch(() => {
      // Ignore background prefetch errors
    })
}

/** Clear all cached repo logs (primarily for tests). */
export function clearRepoLogCache(): void {
  memoryCache.clear()
  inFlightLoads.clear()
}
