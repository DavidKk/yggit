'use client'

import { readStoredEpisodes, readStoredPatterns } from './episode-store'
import type { AgentEpisodeRecord, AgentPatternMemory } from './memory-types'
import { rankTextDocumentsWithBm25 } from './tool-bm25'
import { isToolEmbeddingMarkedReady } from './tool-embedding-cache'
import { embedTextsInWorker } from './tool-embedding-client'

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length)
  let dot = 0
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i]
  }
  return dot
}

export interface SemanticMemoryHit {
  id: string
  kind: 'episode' | 'pattern'
  scopeLabel: string
  title: string
  digest: string
  score: number
}

/**
 * Cross-lingual recall across episodes and distilled patterns.
 * Uses 10-language Unicode BM25 first and optionally augments with the shared multilingual ONNX embedding worker when ready.
 */
export async function rankMemoryWithCrossLingualFallback(
  query: string,
  options?: { episodes?: AgentEpisodeRecord[]; patterns?: AgentPatternMemory[]; limit?: number }
): Promise<SemanticMemoryHit[]> {
  const cleanQuery = (query || '').trim()
  if (!cleanQuery) return []
  const episodes = options?.episodes ?? readStoredEpisodes()
  const patterns = options?.patterns ?? readStoredPatterns()
  const limit = Math.max(1, options?.limit ?? 5)

  const candidates = [
    ...patterns.map((p) => ({
      key: `pat:${p.patternId}`,
      id: p.patternId,
      kind: 'pattern' as const,
      scopeLabel: p.sourceScopeLabel,
      title: p.title,
      digest: p.patternDigest,
      searchText: `${p.sourceScopeLabel}\n${p.title}\n${p.patternDigest}\n${p.tags.join(' ')}\n${p.referenceFiles.join(' ')}`,
    })),
    ...episodes.map((e) => ({
      key: `ep:${e.episodeId}`,
      id: e.episodeId,
      kind: 'episode' as const,
      scopeLabel: e.scopeLabel,
      title: e.title,
      digest: e.summaryL1,
      searchText: `${e.scopeLabel}\n${e.title}\n${e.summaryL1}\n${e.tags.join(' ')}\n${e.touchedFiles.join(' ')}`,
    })),
  ]

  if (candidates.length === 0) return []

  const bm25Scores = new Map(
    rankTextDocumentsWithBm25(
      cleanQuery,
      candidates.map((c) => ({ id: c.key, text: c.searchText }))
    ).map((r) => [r.id, r.score])
  )

  const topBm25 = Math.max(0, ...bm25Scores.values())
  const vectorScores = new Map<string, number>()

  if (topBm25 < 2 && isToolEmbeddingMarkedReady()) {
    const vectors = await embedTextsInWorker([cleanQuery, ...candidates.slice(0, 24).map((c) => c.searchText)])
    if (vectors && vectors.length >= 2) {
      const qVec = vectors[0]
      for (let i = 0; i < Math.min(24, candidates.length); i += 1) {
        const docVec = vectors[i + 1]
        if (!docVec) continue
        const sim = cosineSimilarity(qVec, docVec)
        if (sim >= 0.36) {
          vectorScores.set(candidates[i].key, sim * 10)
        }
      }
    }
  }

  return candidates
    .map((c) => ({
      id: c.id,
      kind: c.kind,
      scopeLabel: c.scopeLabel,
      title: c.title,
      digest: c.digest,
      score: (bm25Scores.get(c.key) ?? 0) + (vectorScores.get(c.key) ?? 0),
    }))
    .filter((item) => item.score > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}
