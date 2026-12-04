import prebuiltManifestJson from './generated/embedding-manifest.json'
import prebuiltSearchIndexJson from './generated/tool-search-index.json'
import { buildToolRetrievalText, rankToolsWithBm25 } from './tool-bm25'
import {
  getToolEmbeddingMirrorUrl,
  isToolEmbeddingEnabled,
  isToolEmbeddingMarkedReady,
  makeDynamicToolVectorKey,
  readDynamicToolVectors,
  writeDynamicToolVectors,
} from './tool-embedding-cache'
import { embedTextsInWorker } from './tool-embedding-client'
import {
  type DynamicToolVectorRecord,
  type EmbeddingManifestFile,
  TOOL_EMBEDDING_MODEL_SPEC,
  type ToolRetrievalScoreBreakdown,
  type ToolSearchIndexEntry,
  type ToolSearchIndexFile,
} from './tool-retrieval-types'
import type { AgentChatMessage, AgentToolDefinition } from './types'

const PREBUILT_SEARCH_INDEX = prebuiltSearchIndexJson as ToolSearchIndexFile
const PREBUILT_MANIFEST = prebuiltManifestJson as EmbeddingManifestFile

let cachedStaticVectorsPromise: Promise<Map<string, Float32Array> | null> | null = null

export interface ToolRetrievalRuntimeDeps {
  isEmbeddingActive?: () => boolean
  loadStaticVectors?: () => Promise<Map<string, Float32Array> | null>
  readDynamicVectors?: (modelId: string) => Promise<Map<string, DynamicToolVectorRecord>>
  writeDynamicVectors?: (records: DynamicToolVectorRecord[]) => Promise<void>
  embedTexts?: (texts: string[]) => Promise<number[][] | null>
}

export function getPrebuiltToolSearchEntries(): readonly ToolSearchIndexEntry[] {
  return PREBUILT_SEARCH_INDEX.entries
}

export function isManifestCompatible(manifest: EmbeddingManifestFile): boolean {
  return (
    manifest.modelId === TOOL_EMBEDDING_MODEL_SPEC.id &&
    manifest.dtype === TOOL_EMBEDDING_MODEL_SPEC.dtype &&
    manifest.pooling === TOOL_EMBEDDING_MODEL_SPEC.pooling &&
    manifest.normalize === TOOL_EMBEDDING_MODEL_SPEC.normalize &&
    manifest.dimensions === TOOL_EMBEDDING_MODEL_SPEC.dimensions
  )
}

export function decodePrebuiltVectorsBuffer(buffer: ArrayBuffer, manifest: EmbeddingManifestFile): Map<string, Float32Array> | null {
  if (!isManifestCompatible(manifest)) return null
  const dims = manifest.dimensions
  const expectedBytes = manifest.entries.length * dims * 4
  if (buffer.byteLength !== expectedBytes) return null

  const floats = new Float32Array(buffer)
  const map = new Map<string, Float32Array>()
  for (const entry of manifest.entries) {
    const start = entry.offset * dims
    const vec = floats.slice(start, start + dims)
    if (vec.length === dims) {
      map.set(entry.name, vec)
    }
  }
  return map
}

async function defaultLoadStaticVectors(): Promise<Map<string, Float32Array> | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null
  if (!isManifestCompatible(PREBUILT_MANIFEST)) return null
  if (cachedStaticVectorsPromise) return cachedStaticVectorsPromise

  cachedStaticVectorsPromise = (async () => {
    try {
      const res = await fetch('/generated/tool-embeddings.bin', { cache: 'force-cache' })
      if (!res.ok) return null
      const buf = await res.arrayBuffer()
      return decodePrebuiltVectorsBuffer(buf, PREBUILT_MANIFEST)
    } catch {
      return null
    }
  })()

  const resolved = await cachedStaticVectorsPromise
  if (!resolved) {
    cachedStaticVectorsPromise = null
  }
  return resolved
}

/** Reset in-memory static vector cache (used in tests or after asset updates). */
export function resetPrebuiltVectorsMemoryCache(): void {
  cachedStaticVectorsPromise = null
}

function stableTextFingerprint(text: string): string {
  // Fast deterministic 64-bit FNV-1a pair for client-side dynamic tool change detection.
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= code ^ (i & 0xff)
    h2 = Math.imul(h2, 0x01000193)
  }
  return `fnv:${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}-${text.length}`
}

export function cosineDotNormalized(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length)
  if (len === 0) return 0
  let sum = 0
  for (let i = 0; i < len; i += 1) {
    sum += (a[i] || 0) * (b[i] || 0)
  }
  return sum
}

function buildQueryWithRecentContext(prompt: string, history?: AgentChatMessage[]): string {
  if (!history || history.length === 0) return prompt
  const recentUsers = history
    .slice(-4)
    .filter((m) => m.role === 'user' && m.content?.trim())
    .map((m) => m.content!.trim().slice(0, 180))
  return [prompt.trim(), ...recentUsers.slice(-2)].filter(Boolean).join('\n')
}

/**
 * Retrieve top-K tools using hybrid L0 BM25 + L2 Granite 97M cosine similarity when ready,
 * falling back transparently to synchronous L0 BM25 when Embedding is disabled, uncached, or failing.
 */
export async function rankToolsHybridAsync(params: {
  prompt: string
  liveTools: AgentToolDefinition[]
  history?: AgentChatMessage[]
  topK?: number
  deps?: ToolRetrievalRuntimeDeps
}): Promise<{
  tools: AgentToolDefinition[]
  scores: ToolRetrievalScoreBreakdown[]
  usedEmbedding: boolean
}> {
  const { prompt, liveTools, history, topK = 12, deps } = params
  const effectiveQuery = buildQueryWithRecentContext(prompt, history)
  const bm25Results = rankToolsWithBm25(effectiveQuery, liveTools, PREBUILT_SEARCH_INDEX.entries)
  const bm25ByName = new Map(bm25Results.map((item) => [item.name, item]))

  const isEmbeddingActive = deps?.isEmbeddingActive ?? (() => isToolEmbeddingEnabled() && isToolEmbeddingMarkedReady())
  if (!isEmbeddingActive() || liveTools.length === 0) {
    const ordered = bm25Results.slice(0, topK)
    const byName = new Map(liveTools.map((t) => [t.function.name, t]))
    return {
      usedEmbedding: false,
      scores: ordered.map((item) => ({
        name: item.name,
        bm25: item.bm25,
        cosine: 0,
        score: item.normalizedBm25,
      })),
      tools: ordered.map((item) => byName.get(item.name)).filter((t): t is AgentToolDefinition => Boolean(t)),
    }
  }

  const loadStatic = deps?.loadStaticVectors ?? defaultLoadStaticVectors
  const readDynamic = deps?.readDynamicVectors ?? readDynamicToolVectors
  const writeDynamic = deps?.writeDynamicVectors ?? writeDynamicToolVectors
  const embedFn = deps?.embedTexts ?? ((texts: string[]) => embedTextsInWorker(texts, { mirrorUrl: getToolEmbeddingMirrorUrl() }))

  try {
    const [staticVectors, dynamicVectors] = await Promise.all([loadStatic(), readDynamic(TOOL_EMBEDDING_MODEL_SPEC.id)])
    const prebuiltMap = new Map(PREBUILT_SEARCH_INDEX.entries.map((e) => [e.name, e]))
    const toolVectors = new Map<string, ArrayLike<number>>()
    const missingForDynamic: Array<{ toolName: string; contentHash: string; text: string }> = []

    for (const tool of liveTools) {
      const name = tool.function.name
      const prebuiltVec = staticVectors?.get(name)
      const prebuiltEntry = prebuiltMap.get(name)
      if (prebuiltVec && prebuiltEntry && prebuiltEntry.description === (tool.function.description || '').trim()) {
        toolVectors.set(name, prebuiltVec)
        continue
      }

      const text = buildToolRetrievalText(tool, prebuiltMap)
      const contentHash = stableTextFingerprint(text)
      const cachedDynamic = dynamicVectors.get(name)
      if (cachedDynamic && cachedDynamic.contentHash === contentHash && cachedDynamic.vector.length === TOOL_EMBEDDING_MODEL_SPEC.dimensions) {
        toolVectors.set(name, cachedDynamic.vector)
      } else {
        missingForDynamic.push({ toolName: name, contentHash, text })
      }
    }

    const batchTexts = [prompt.trim() || effectiveQuery, ...missingForDynamic.map((item) => item.text)]
    const computedVectors = await embedFn(batchTexts)
    if (!computedVectors || computedVectors.length === 0 || !computedVectors[0]) {
      throw new Error('Embedding worker returned empty query vector.')
    }

    const queryVector = computedVectors[0]
    const toPersist: DynamicToolVectorRecord[] = []
    for (let i = 0; i < missingForDynamic.length; i += 1) {
      const vec = computedVectors[i + 1]
      const meta = missingForDynamic[i]
      if (!vec || vec.length !== TOOL_EMBEDDING_MODEL_SPEC.dimensions) continue
      toolVectors.set(meta.toolName, vec)
      toPersist.push({
        key: makeDynamicToolVectorKey(TOOL_EMBEDDING_MODEL_SPEC.id, meta.toolName),
        modelId: TOOL_EMBEDDING_MODEL_SPEC.id,
        toolName: meta.toolName,
        contentHash: meta.contentHash,
        dimensions: TOOL_EMBEDDING_MODEL_SPEC.dimensions,
        vector: vec,
        updatedAt: Date.now(),
      })
    }

    if (toPersist.length > 0) {
      await writeDynamic(toPersist).catch(() => undefined)
    }

    const rawCosines = new Map<string, number>()
    let minCos = Number.POSITIVE_INFINITY
    let maxCos = Number.NEGATIVE_INFINITY
    for (const tool of liveTools) {
      const vec = toolVectors.get(tool.function.name)
      const cos = vec ? Math.max(0, cosineDotNormalized(queryVector, vec)) : 0
      rawCosines.set(tool.function.name, cos)
      if (cos < minCos) minCos = cos
      if (cos > maxCos) maxCos = cos
    }
    const cosSpan = maxCos - minCos

    const scored: ToolRetrievalScoreBreakdown[] = liveTools.map((tool) => {
      const name = tool.function.name
      const bm25Item = bm25ByName.get(name)
      const bm25Norm = bm25Item?.normalizedBm25 ?? 0
      const cosine = rawCosines.get(name) ?? 0
      // Spread narrow Granite cosine bands (~0.65-0.88) across 0..1 so noisy BM25 term hits do not drown out clear semantic winners.
      const normCosine = cosSpan > 1e-6 ? (cosine - minCos) / cosSpan : cosine > 0 ? 1 : 0
      const exactBonus = bm25Item?.exactNameHit ? 0.35 : 0
      const score = 0.75 * normCosine + 0.25 * bm25Norm + exactBonus
      return {
        name,
        bm25: bm25Item?.bm25 ?? 0,
        cosine,
        score,
      }
    })

    scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    const byName = new Map(liveTools.map((t) => [t.function.name, t]))
    const picked = scored.slice(0, topK)
    return {
      usedEmbedding: true,
      scores: picked,
      tools: picked.map((s) => byName.get(s.name)).filter((t): t is AgentToolDefinition => Boolean(t)),
    }
  } catch {
    // Transparent fallback to L0 BM25 on any Worker / binary / IDB error
    const ordered = bm25Results.slice(0, topK)
    const byName = new Map(liveTools.map((t) => [t.function.name, t]))
    return {
      usedEmbedding: false,
      scores: ordered.map((item) => ({
        name: item.name,
        bm25: item.bm25,
        cosine: 0,
        score: item.normalizedBm25,
      })),
      tools: ordered.map((item) => byName.get(item.name)).filter((t): t is AgentToolDefinition => Boolean(t)),
    }
  }
}
