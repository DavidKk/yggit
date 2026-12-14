import { sanitizeMemoryText } from './episode-distiller'
import type { AgentEpisodeRecord, AgentPatternMemory } from './memory-types'

export const EPISODE_STORAGE_KEY = 'yggit.agent.episodes.v1'
export const PATTERN_MEMORY_STORAGE_KEY = 'yggit.agent.patterns.v1'
export const LAST_ROUTE_SCOPE_KEY = 'yggit.agent.last_scope.v1'
export const CONTINUOUS_STREAM_PREF_KEY = 'yggit.agent.continuous_stream.v1'
export const MEMORY_ENABLED_PREF_KEY = 'yggit.agent.cross_scope_memory_enabled.v1'

const MAX_CLIENT_EPISODES = 60
const MAX_CLIENT_PATTERNS = 80

export interface RecentScopeVisit {
  projectKey: string
  scopeLabel: string
  repoPath?: string
  visitedAt: number
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

export function isCrossScopeMemoryEnabled(): boolean {
  if (!hasStorage()) return true
  try {
    return window.localStorage.getItem(MEMORY_ENABLED_PREF_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setCrossScopeMemoryEnabled(enabled: boolean): void {
  if (!hasStorage()) return
  try {
    window.localStorage.setItem(MEMORY_ENABLED_PREF_KEY, enabled ? 'true' : 'false')
  } catch {
    // Ignore storage write errors
  }
}

export function readContinuousStreamPreference(): boolean {
  if (!hasStorage()) return false
  try {
    return window.localStorage.getItem(CONTINUOUS_STREAM_PREF_KEY) === 'true'
  } catch {
    return false
  }
}

export function writeContinuousStreamPreference(enabled: boolean): void {
  if (!hasStorage()) return
  try {
    window.localStorage.setItem(CONTINUOUS_STREAM_PREF_KEY, enabled ? 'true' : 'false')
  } catch {
    // Ignore storage write errors
  }
}

function readJsonArray<T>(key: string): T[] {
  if (!hasStorage()) return []
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function writeJsonArray<T>(key: string, items: T[]): void {
  if (!hasStorage()) return
  try {
    window.localStorage.setItem(key, JSON.stringify(items))
  } catch {
    // Ignore quota errors
  }
}

export function sanitizeEpisodeRecord(ep: AgentEpisodeRecord): AgentEpisodeRecord {
  return {
    ...ep,
    title: sanitizeMemoryText(ep.title).slice(0, 80),
    summaryL1: sanitizeMemoryText(ep.summaryL1).slice(0, 600),
    touchedFiles: (ep.touchedFiles || []).map((f) => sanitizeMemoryText(f)).slice(0, 12),
    toolsUsed: (ep.toolsUsed || []).map((t) => sanitizeMemoryText(t)).slice(0, 8),
    tags: (ep.tags || []).map((t) => sanitizeMemoryText(t)).slice(0, 10),
    excerpts: ep.excerpts?.map((ex) => ({
      ...ex,
      content: sanitizeMemoryText(ex.content).slice(0, 600),
    })),
  }
}

export function readStoredEpisodes(): AgentEpisodeRecord[] {
  if (!isCrossScopeMemoryEnabled()) return []
  return readJsonArray<AgentEpisodeRecord>(EPISODE_STORAGE_KEY).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

export function upsertStoredEpisode(episode: AgentEpisodeRecord): AgentEpisodeRecord[] {
  if (!isCrossScopeMemoryEnabled()) return []
  const clean = sanitizeEpisodeRecord(episode)
  const existing = readJsonArray<AgentEpisodeRecord>(EPISODE_STORAGE_KEY).filter((item) => item.episodeId !== clean.episodeId)
  const next = [clean, ...existing].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CLIENT_EPISODES)
  writeJsonArray(EPISODE_STORAGE_KEY, next)
  return next
}

export function deleteStoredEpisode(episodeId: string): AgentEpisodeRecord[] {
  const next = readJsonArray<AgentEpisodeRecord>(EPISODE_STORAGE_KEY).filter((item) => item.episodeId !== episodeId)
  writeJsonArray(EPISODE_STORAGE_KEY, next)
  return next
}

export function listClientEpisodes(params?: { query?: string; repo?: string; limit?: number }): AgentEpisodeRecord[] {
  const query = (params?.query || '').trim().toLowerCase()
  const repoFilter = (params?.repo || '').trim().toLowerCase()
  const limit = Math.min(30, Math.max(1, params?.limit ?? 12))
  let items = readStoredEpisodes()
  if (repoFilter) {
    items = items.filter(
      (ep) => ep.scopeLabel.toLowerCase().includes(repoFilter) || ep.projectKey.toLowerCase().includes(repoFilter) || (ep.repoPath || '').toLowerCase().includes(repoFilter)
    )
  }
  if (query) {
    items = items.filter((ep) => {
      const hay = `${ep.scopeLabel}\n${ep.title}\n${ep.summaryL1}\n${ep.tags.join(' ')}\n${ep.touchedFiles.join(' ')}`.toLowerCase()
      return hay.includes(query)
    })
  }
  return items.slice(0, limit)
}

export function inspectClientEpisode(episodeId: string): AgentEpisodeRecord | null {
  return readStoredEpisodes().find((ep) => ep.episodeId === episodeId) ?? null
}

export function readStoredPatterns(): AgentPatternMemory[] {
  if (!isCrossScopeMemoryEnabled()) return []
  return readJsonArray<AgentPatternMemory>(PATTERN_MEMORY_STORAGE_KEY).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

export function upsertStoredPatterns(patterns: AgentPatternMemory[]): void {
  if (!hasStorage()) return
  writeJsonArray(PATTERN_MEMORY_STORAGE_KEY, [...patterns].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, MAX_CLIENT_PATTERNS))
}

/** Track recent route visits so deictic phrases ("刚才/上一页") know the immediately preceding scope. */
export function recordRecentScopeVisit(visit: Omit<RecentScopeVisit, 'visitedAt'>): void {
  if (!hasStorage()) return
  try {
    const raw = window.localStorage.getItem(LAST_ROUTE_SCOPE_KEY)
    const parsed: { current?: RecentScopeVisit; previous?: RecentScopeVisit } = raw ? (JSON.parse(raw) as { current?: RecentScopeVisit; previous?: RecentScopeVisit }) : {}
    const now = Date.now()
    const nextCurrent: RecentScopeVisit = { ...visit, visitedAt: now }
    const nextPrevious = parsed.current && parsed.current.projectKey !== visit.projectKey ? parsed.current : parsed.previous
    window.localStorage.setItem(LAST_ROUTE_SCOPE_KEY, JSON.stringify({ current: nextCurrent, previous: nextPrevious }))
  } catch {
    // Ignore storage access errors
  }
}

export function readPreviousScopeVisit(currentProjectKey: string, maxAgeMs = 15 * 60_000): RecentScopeVisit | null {
  if (!hasStorage()) return null
  try {
    const raw = window.localStorage.getItem(LAST_ROUTE_SCOPE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { current?: RecentScopeVisit; previous?: RecentScopeVisit }
    const candidate = parsed.previous
    if (!candidate || candidate.projectKey === currentProjectKey) return null
    if (Date.now() - (candidate.visitedAt || 0) > maxAgeMs) return null
    return candidate
  } catch {
    return null
  }
}

export async function syncEpisodeToServerApi(episode: AgentEpisodeRecord): Promise<void> {
  if (typeof window === 'undefined') return
  try {
    await fetch('/api/git/agent/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'record_episode', episode }),
    })
  } catch {
    // Ignore background sync failures
  }
}
