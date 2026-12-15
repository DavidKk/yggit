import { normalizeRemote, projectId } from '@/lib/git/identity'
import { secondaryWorktreeParam } from '@/lib/git/resolver'
import { isLocalModePathname } from '@/lib/git/route-mode'

export const LOCAL_WORKTREE_COOKIE_NAME = 'yggit_local_wt'
export const LOCAL_WORKTREE_STORAGE_KEY = 'yggit.git.localWorktree.v1'
const MAX_LOCAL_WORKTREE_ENTRIES = 10
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30

type WorktreePrefView = {
  repo: string
  remoteUrl?: string
  remoteSources?: Array<{ name: string; url: string }>
  worktrees?: Array<{ path: string }>
}

function isAbsoluteLocalPath(value: string): boolean {
  return value.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(value)
}

/**
 * Derive a compact deterministic key for matching a repository across SSR slug/remote params
 * and client worktree views without exposing filesystem paths in shareable URLs.
 */
export function localWorktreeKey(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  const identity = normalizeRemote(trimmed)
  if (identity) {
    return projectId(identity.key.toLowerCase())
  }
  const normalized = trimmed.replace(/[\\/]+$/, '').toLowerCase()
  return normalized ? projectId(normalized) : null
}

/**
 * Parse a serialized `{ [repoKey]: worktreePath }` map from a cookie value or localStorage JSON string.
 */
export function parseLocalWorktreeMap(raw: string | null | undefined): Record<string, string> {
  if (!raw || !raw.trim()) return {}
  let decoded = raw.trim()
  if (decoded.startsWith('%7B') || decoded.startsWith('%7b')) {
    try {
      decoded = decodeURIComponent(decoded)
    } catch {
      return {}
    }
  }
  try {
    const parsed = JSON.parse(decoded) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const entries: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof key === 'string' && key && typeof value === 'string') {
        const trimmedVal = value.trim()
        if (trimmedVal && isAbsoluteLocalPath(trimmedVal)) {
          entries[key] = trimmedVal
        }
      }
    }
    return entries
  } catch {
    return {}
  }
}

/**
 * Look up a locally persisted secondary worktree path from a raw cookie/storage string.
 */
export function readLocalWorktreePref(rawCookieOrStorage: string | null | undefined, candidateRepos: Array<string | null | undefined>): string | undefined {
  const map = parseLocalWorktreeMap(rawCookieOrStorage)
  if (Object.keys(map).length === 0) return undefined
  for (const candidate of candidateRepos) {
    const key = localWorktreeKey(candidate)
    if (key && map[key]) {
      return map[key]
    }
  }
  return undefined
}

function readBrowserCookieValue(name: string): string | null {
  if (typeof document === 'undefined') return null
  const prefix = `${name}=`
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length)
    }
  }
  return null
}

function resolveViewKeys(view: WorktreePrefView): { primaryKey: string | null; allKeys: string[] } {
  const remoteUrl = view.remoteUrl || view.remoteSources?.find((r) => r.name === 'origin')?.url || view.remoteSources?.[0]?.url
  const mainPath = view.worktrees?.[0]?.path || view.repo
  const remoteKey = localWorktreeKey(remoteUrl)
  const pathKey = localWorktreeKey(mainPath)
  const allKeys = [...new Set([remoteKey, pathKey].filter((k): k is string => Boolean(k)))]
  return { primaryKey: remoteKey || pathKey, allKeys }
}

/**
 * Persist or clear the active secondary worktree strictly in browser-local storage + cookie (never in URLs).
 */
export function syncLocalWorktreePref(view: WorktreePrefView | null | undefined): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !view?.repo) return
  if (!isLocalModePathname(window.location?.pathname)) return

  const { primaryKey, allKeys } = resolveViewKeys(view)
  if (!primaryKey) return

  let storageRaw: string | null = null
  try {
    storageRaw = window.localStorage.getItem(LOCAL_WORKTREE_STORAGE_KEY)
  } catch {
    storageRaw = null
  }
  const existingMap = parseLocalWorktreeMap(storageRaw || readBrowserCookieValue(LOCAL_WORKTREE_COOKIE_NAME))
  const secondaryPath = secondaryWorktreeParam(view)
  const mainPath = view.worktrees?.[0]?.path

  let nextMap: Record<string, string> | null = null
  if (secondaryPath) {
    if (existingMap[primaryKey] === secondaryPath && Object.keys(existingMap)[Object.keys(existingMap).length - 1] === primaryKey) {
      // Ensure cookie stays in sync if localStorage had it without the cookie
      const cookieMap = parseLocalWorktreeMap(readBrowserCookieValue(LOCAL_WORKTREE_COOKIE_NAME))
      if (cookieMap[primaryKey] === secondaryPath) return
    }
    const filtered = Object.entries(existingMap).filter(([k]) => !allKeys.includes(k))
    filtered.push([primaryKey, secondaryPath])
    nextMap = Object.fromEntries(filtered.slice(-MAX_LOCAL_WORKTREE_ENTRIES))
  } else if (mainPath && mainPath === view.repo) {
    const hasAnyKey = allKeys.some((k) => k in existingMap)
    if (!hasAnyKey) return
    nextMap = Object.fromEntries(Object.entries(existingMap).filter(([k]) => !allKeys.includes(k)))
  } else {
    return
  }

  const serialized = JSON.stringify(nextMap)
  try {
    if (Object.keys(nextMap).length === 0) {
      window.localStorage.removeItem(LOCAL_WORKTREE_STORAGE_KEY)
    } else {
      window.localStorage.setItem(LOCAL_WORKTREE_STORAGE_KEY, serialized)
    }
  } catch {
    // Ignore storage quota or restricted browsing mode
  }

  if (Object.keys(nextMap).length === 0) {
    document.cookie = `${LOCAL_WORKTREE_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`
  } else {
    document.cookie = `${LOCAL_WORKTREE_COOKIE_NAME}=${encodeURIComponent(serialized)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`
  }
}
