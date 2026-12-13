'use client'

import { normalizeRemoteCacheKey } from '@/lib/git/platform-api/remote-sources'
import type { MrListScope, PlatformAuthStatus, PlatformMergeRequestDetail, PlatformMergeRequestSummary, PlatformReviewCommentCollection } from '@/lib/git/platform-mr-types'

export const MR_LIST_FRESH_MS = 3 * 60_000
export const MR_DETAIL_FRESH_MS = 5 * 60_000
export const MR_COMMENTS_FRESH_MS = 3 * 60_000

const LIST_STORAGE_KEY = 'yggit:mr:list-cache:v1'
const DETAIL_STORAGE_KEY = 'yggit:mr:detail-cache:v1'
const MAX_LIST_ENTRIES = 24
const MAX_DETAIL_ENTRIES = 60
const MAX_COMMENT_ENTRIES = 40

export interface CachedMrListEntry {
  status: PlatformAuthStatus
  items: PlatformMergeRequestSummary[]
  totalCount: number
  cachedAt: number
}

export interface CachedMrDetailEntry {
  detail: PlatformMergeRequestDetail | null
  cachedAt: number
}

export interface CachedMrCommentsEntry {
  collection: PlatformReviewCommentCollection
  cachedAt: number
}

const listMemoryCache = new Map<string, CachedMrListEntry>()
const detailMemoryCache = new Map<string, CachedMrDetailEntry>()
const commentsMemoryCache = new Map<string, CachedMrCommentsEntry>()
const detailInFlight = new Map<string, Promise<PlatformMergeRequestDetail | null>>()
const commentsInFlight = new Map<string, Promise<PlatformReviewCommentCollection>>()
let storageHydrated = false

export function deduplicateMrDetailRequest(key: string, factory: () => Promise<PlatformMergeRequestDetail | null>): Promise<PlatformMergeRequestDetail | null> {
  const active = detailInFlight.get(key)
  if (active) return active
  const task = factory().finally(() => {
    detailInFlight.delete(key)
  })
  detailInFlight.set(key, task)
  return task
}

export function deduplicateMrCommentsRequest(key: string, factory: () => Promise<PlatformReviewCommentCollection>): Promise<PlatformReviewCommentCollection> {
  const active = commentsInFlight.get(key)
  if (active) return active
  const task = factory().finally(() => {
    commentsInFlight.delete(key)
  })
  commentsInFlight.set(key, task)
  return task
}

function readStorageMap<T>(storageKey: string): Map<string, T> {
  const map = new Map<string, T>()
  if (typeof window === 'undefined') return map
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return map
    const parsed = JSON.parse(raw) as Array<[string, T]>
    if (!Array.isArray(parsed)) return map
    for (const entry of parsed) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[1] && typeof entry[1] === 'object') {
        map.set(entry[0], entry[1])
      }
    }
  } catch {
    // Ignore corrupt or blocked localStorage entries
  }
  return map
}

function writeStorageMap<T>(storageKey: string, map: Map<string, T>, maxEntries: number): void {
  if (typeof window === 'undefined') return
  try {
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
    window.localStorage.setItem(storageKey, JSON.stringify([...map.entries()]))
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

function ensureHydrated(): void {
  if (storageHydrated || typeof window === 'undefined') return
  storageHydrated = true
  for (const [k, v] of readStorageMap<CachedMrListEntry>(LIST_STORAGE_KEY)) {
    listMemoryCache.set(k, v)
  }
  for (const [k, v] of readStorageMap<CachedMrDetailEntry>(DETAIL_STORAGE_KEY)) {
    detailMemoryCache.set(k, v)
  }
}

export function buildMrListCacheKey(params: { mode: string; repo: string; scope: MrListScope; branch?: string; query?: string; remoteUrl?: string }): string {
  const { mode, repo, scope, branch = '', query = '', remoteUrl = '' } = params
  return JSON.stringify([mode, repo.trim(), normalizeRemoteCacheKey(remoteUrl), scope, scope === 'current' ? branch.trim() : '', query.trim()])
}

export function buildMrDetailCacheKey(params: { mode: string; repo: string; commitHash?: string; number?: number; branch?: string; remoteUrl?: string }): string {
  const { mode, repo, commitHash = '', number = 0, branch = '', remoteUrl = '' } = params
  return JSON.stringify([mode, repo.trim(), normalizeRemoteCacheKey(remoteUrl), commitHash.trim(), number, branch.trim()])
}

/** Read cached MR list entry for stale-while-revalidate display with zero loading flicker. */
export function readCachedMrList(key: string): CachedMrListEntry | null {
  ensureHydrated()
  const hit = listMemoryCache.get(key)
  if (!hit) return null
  listMemoryCache.delete(key)
  listMemoryCache.set(key, hit)
  return hit
}

export function isMrListCacheFresh(entry: CachedMrListEntry, now = Date.now()): boolean {
  return now - entry.cachedAt < MR_LIST_FRESH_MS
}

export function writeCachedMrList(key: string, entry: Omit<CachedMrListEntry, 'cachedAt'> & { cachedAt?: number }): void {
  ensureHydrated()
  const record: CachedMrListEntry = {
    status: entry.status,
    items: entry.items,
    totalCount: entry.totalCount,
    cachedAt: entry.cachedAt ?? Date.now(),
  }
  if (listMemoryCache.has(key)) listMemoryCache.delete(key)
  listMemoryCache.set(key, record)
  writeStorageMap(LIST_STORAGE_KEY, listMemoryCache, MAX_LIST_ENTRIES)
}

/** Read cached MR detail entry (including negative null hits) for instant commit inspection. */
export function readCachedMrDetail(key: string): CachedMrDetailEntry | null {
  ensureHydrated()
  const hit = detailMemoryCache.get(key)
  if (!hit) return null
  detailMemoryCache.delete(key)
  detailMemoryCache.set(key, hit)
  return hit
}

export function isMrDetailCacheFresh(entry: CachedMrDetailEntry, now = Date.now()): boolean {
  return now - entry.cachedAt < MR_DETAIL_FRESH_MS
}

export function writeCachedMrDetail(key: string, detail: PlatformMergeRequestDetail | null, cachedAt = Date.now()): void {
  ensureHydrated()
  if (detailMemoryCache.has(key)) detailMemoryCache.delete(key)
  detailMemoryCache.set(key, { detail, cachedAt })
  writeStorageMap(DETAIL_STORAGE_KEY, detailMemoryCache, MAX_DETAIL_ENTRIES)
}

export function buildMrCommentsCacheKey(params: { mode: string; repo: string; number: number; headSha?: string; remoteUrl?: string }): string {
  const { mode, repo, number, headSha = '', remoteUrl = '' } = params
  return JSON.stringify([mode, repo.trim(), normalizeRemoteCacheKey(remoteUrl), number, headSha.trim()])
}

export function readCachedMrComments(key: string): CachedMrCommentsEntry | null {
  const hit = commentsMemoryCache.get(key)
  if (!hit) return null
  commentsMemoryCache.delete(key)
  commentsMemoryCache.set(key, hit)
  return hit
}

export function isMrCommentsCacheFresh(entry: CachedMrCommentsEntry, now = Date.now()): boolean {
  return now - entry.cachedAt < MR_COMMENTS_FRESH_MS
}

export function writeCachedMrComments(key: string, collection: PlatformReviewCommentCollection, cachedAt = Date.now()): void {
  if (commentsMemoryCache.has(key)) commentsMemoryCache.delete(key)
  while (commentsMemoryCache.size >= MAX_COMMENT_ENTRIES) {
    const oldest = commentsMemoryCache.keys().next().value
    if (oldest === undefined) break
    commentsMemoryCache.delete(oldest)
  }
  commentsMemoryCache.set(key, { collection, cachedAt })
}

/** Clear client-side MR caches (e.g. after manual force refresh or OAuth credential update). */
export function clearMrClientCache(repo?: string): void {
  ensureHydrated()
  if (!repo) {
    listMemoryCache.clear()
    detailMemoryCache.clear()
    commentsMemoryCache.clear()
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(LIST_STORAGE_KEY)
        window.localStorage.removeItem(DETAIL_STORAGE_KEY)
      } catch {
        // Ignore storage errors
      }
    }
    return
  }
  const cleanRepo = repo.trim()
  for (const key of [...listMemoryCache.keys()]) {
    if (key.includes(cleanRepo)) listMemoryCache.delete(key)
  }
  for (const key of [...detailMemoryCache.keys()]) {
    if (key.includes(cleanRepo)) detailMemoryCache.delete(key)
  }
  for (const key of [...commentsMemoryCache.keys()]) {
    if (key.includes(cleanRepo)) commentsMemoryCache.delete(key)
  }
  writeStorageMap(LIST_STORAGE_KEY, listMemoryCache, MAX_LIST_ENTRIES)
  writeStorageMap(DETAIL_STORAGE_KEY, detailMemoryCache, MAX_DETAIL_ENTRIES)
}
