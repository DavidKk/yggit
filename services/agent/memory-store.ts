import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { sanitizeMemoryText } from '@/lib/agent/episode-distiller'
import type { AgentEpisodeRecord, AgentPatternMemory } from '@/lib/agent/memory-types'
import { rankTextDocumentsWithBm25 } from '@/lib/agent/tool-bm25'

const MAX_SERVER_EPISODES = 120
const MAX_SERVER_PATTERNS = 80

interface MemoryFileEnvelope<T> {
  version: number
  updatedAt: number
  items: T[]
}

function resolveMemoryDir(dataDir?: string): string {
  return path.join(dataDir || DATA_DIR, 'agent-memory')
}

function episodesFilePath(dataDir?: string): string {
  return path.join(resolveMemoryDir(dataDir), 'episodes.json')
}

function patternsFilePath(dataDir?: string): string {
  return path.join(resolveMemoryDir(dataDir), 'patterns.json')
}

function readEnvelope<T>(filePath: string): T[] {
  try {
    if (!fs.existsSync(filePath)) return []
    const raw = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<MemoryFileEnvelope<T>>
    return Array.isArray(parsed.items) ? parsed.items : []
  } catch {
    return []
  }
}

function writeEnvelopeAtomic<T>(filePath: string, items: T[]): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  const payload: MemoryFileEnvelope<T> = {
    version: 1,
    updatedAt: Date.now(),
    items,
  }
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
  fs.renameSync(tmpPath, filePath)
}

function sanitizeServerEpisode(ep: AgentEpisodeRecord): AgentEpisodeRecord {
  return {
    ...ep,
    title: sanitizeMemoryText(ep.title || '').slice(0, 80),
    summaryL1: sanitizeMemoryText(ep.summaryL1 || '').slice(0, 600),
    touchedFiles: (ep.touchedFiles || []).map((f) => sanitizeMemoryText(f)).slice(0, 12),
    toolsUsed: (ep.toolsUsed || []).map((t) => sanitizeMemoryText(t)).slice(0, 8),
    tags: (ep.tags || []).map((t) => sanitizeMemoryText(t)).slice(0, 10),
    excerpts: ep.excerpts?.map((ex) => ({
      ...ex,
      content: sanitizeMemoryText(ex.content || '').slice(0, 600),
    })),
  }
}

function sanitizeServerPattern(pat: AgentPatternMemory): AgentPatternMemory {
  return {
    ...pat,
    title: sanitizeMemoryText(pat.title || '').slice(0, 100),
    patternDigest: sanitizeMemoryText(pat.patternDigest || '').slice(0, 900),
    referenceFiles: (pat.referenceFiles || []).map((f) => sanitizeMemoryText(f)).slice(0, 12),
    tags: (pat.tags || []).map((t) => sanitizeMemoryText(t)).slice(0, 12),
  }
}

export function listServerEpisodes(options?: { dataDir?: string; query?: string; repo?: string; limit?: number }): AgentEpisodeRecord[] {
  let items = readEnvelope<AgentEpisodeRecord>(episodesFilePath(options?.dataDir))
    .map(sanitizeServerEpisode)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  const repoFilter = (options?.repo || '').trim().toLowerCase()
  const query = (options?.query || '').trim().toLowerCase()
  const limit = Math.min(60, Math.max(1, options?.limit ?? 30))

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

export function inspectServerEpisode(episodeId: string, options?: { dataDir?: string }): AgentEpisodeRecord | null {
  if (!episodeId) return null
  const found = readEnvelope<AgentEpisodeRecord>(episodesFilePath(options?.dataDir)).find((ep) => ep.episodeId === episodeId) ?? null
  return found ? sanitizeServerEpisode(found) : null
}

export function upsertServerEpisode(episode: AgentEpisodeRecord, options?: { dataDir?: string }): AgentEpisodeRecord {
  const clean = sanitizeServerEpisode(episode)
  const filePath = episodesFilePath(options?.dataDir)
  const existing = readEnvelope<AgentEpisodeRecord>(filePath).filter((item) => item.episodeId !== clean.episodeId)
  const next = [clean, ...existing].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, MAX_SERVER_EPISODES)
  writeEnvelopeAtomic(filePath, next)
  return clean
}

export function deleteServerEpisode(episodeId: string, options?: { dataDir?: string }): boolean {
  const filePath = episodesFilePath(options?.dataDir)
  const existing = readEnvelope<AgentEpisodeRecord>(filePath)
  const next = existing.filter((item) => item.episodeId !== episodeId)
  if (next.length === existing.length) return false
  writeEnvelopeAtomic(filePath, next)
  return true
}

export function listServerPatterns(options?: { dataDir?: string; query?: string; repo?: string; limit?: number }): AgentPatternMemory[] {
  let items = readEnvelope<AgentPatternMemory>(patternsFilePath(options?.dataDir)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  const repoFilter = (options?.repo || '').trim().toLowerCase()
  const query = (options?.query || '').trim().toLowerCase()
  const limit = Math.min(80, Math.max(1, options?.limit ?? 40))

  if (repoFilter) {
    items = items.filter((p) => p.sourceScopeLabel.toLowerCase().includes(repoFilter) || p.sourceProjectKey.toLowerCase().includes(repoFilter))
  }
  if (query) {
    items = items.filter((p) => `${p.title}\n${p.patternDigest}\n${p.tags.join(' ')}\n${p.referenceFiles.join(' ')}`.toLowerCase().includes(query))
  }
  return items.slice(0, limit)
}

/**
 * Upserts a distilled pattern memory, merging in-place when BM25 detects an existing near-duplicate in the same project/kind.
 */
export function upsertServerPattern(pattern: AgentPatternMemory, options?: { dataDir?: string }): AgentPatternMemory {
  const clean = sanitizeServerPattern(pattern)
  const filePath = patternsFilePath(options?.dataDir)
  const existing = readEnvelope<AgentPatternMemory>(filePath)

  const sameScope = existing.filter((item) => item.patternId !== clean.patternId && item.sourceProjectKey === clean.sourceProjectKey && item.kind === clean.kind)
  let duplicateTargetId: string | null = null
  if (sameScope.length > 0) {
    const exactTitleMatch = sameScope.find((item) => item.title.trim().toLowerCase() === clean.title.trim().toLowerCase())
    if (exactTitleMatch) {
      duplicateTargetId = exactTitleMatch.patternId
    } else {
      const ranked = rankTextDocumentsWithBm25(
        `${clean.title} ${clean.tags.join(' ')}`,
        sameScope.map((item) => ({
          id: item.patternId,
          text: `${item.title}\n${item.patternDigest}\n${item.tags.join(' ')}`,
        }))
      )
      const top = ranked[0]
      if (top && top.score >= (sameScope.length === 1 ? 0.8 : 2.5)) {
        duplicateTargetId = top.id
      }
    }
  }

  const targetId = duplicateTargetId || clean.patternId
  const prior = existing.find((item) => item.patternId === targetId)
  const merged: AgentPatternMemory = prior
    ? {
        ...prior,
        ...clean,
        patternId: prior.patternId,
        createdAt: prior.createdAt,
        referenceFiles: Array.from(new Set([...(prior.referenceFiles || []), ...(clean.referenceFiles || [])])).slice(0, 12),
        tags: Array.from(new Set([...(prior.tags || []), ...(clean.tags || [])])).slice(0, 12),
        promotedSkillId: clean.promotedSkillId ?? prior.promotedSkillId,
      }
    : clean

  const next = [merged, ...existing.filter((item) => item.patternId !== targetId && item.patternId !== clean.patternId)]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, MAX_SERVER_PATTERNS)
  writeEnvelopeAtomic(filePath, next)
  return merged
}

export function markServerPatternPromoted(patternId: string, skillId: string, options?: { dataDir?: string }): AgentPatternMemory | null {
  const filePath = patternsFilePath(options?.dataDir)
  const existing = readEnvelope<AgentPatternMemory>(filePath)
  let updated: AgentPatternMemory | null = null
  const next = existing.map((item) => {
    if (item.patternId !== patternId) return item
    updated = { ...item, promotedSkillId: skillId, updatedAt: Date.now() }
    return updated
  })
  if (!updated) return null
  writeEnvelopeAtomic(filePath, next)
  return updated
}

export function deleteServerPattern(patternId: string, options?: { dataDir?: string }): boolean {
  const filePath = patternsFilePath(options?.dataDir)
  const existing = readEnvelope<AgentPatternMemory>(filePath)
  const next = existing.filter((item) => item.patternId !== patternId)
  if (next.length === existing.length) return false
  writeEnvelopeAtomic(filePath, next)
  return true
}
