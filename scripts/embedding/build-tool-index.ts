import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { env, pipeline } from '@huggingface/transformers'

import { type EmbeddingManifestFile, TOOL_EMBEDDING_MODEL_SPEC, type ToolSearchIndexFile } from '@/lib/agent/tool-retrieval-types'

import { collectBuiltInToolCatalog, computeCatalogToolsHash } from './collect-tool-catalog'

const ROOT = process.cwd()
const SEARCH_INDEX_PATH = path.join(ROOT, 'lib/agent/generated/tool-search-index.json')
const MANIFEST_PATH = path.join(ROOT, 'lib/agent/generated/embedding-manifest.json')
const VECTORS_BIN_PATH = path.join(ROOT, 'public/generated/tool-embeddings.bin')

function parseJsonSafe<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

function readExistingVectors(manifest: EmbeddingManifestFile | null): Map<string, { contentHash: string; vector: Float32Array }> {
  const existing = new Map<string, { contentHash: string; vector: Float32Array }>()
  if (!manifest || !existsSync(VECTORS_BIN_PATH)) return existing
  if (
    manifest.modelId !== TOOL_EMBEDDING_MODEL_SPEC.id ||
    manifest.dtype !== TOOL_EMBEDDING_MODEL_SPEC.dtype ||
    manifest.pooling !== TOOL_EMBEDDING_MODEL_SPEC.pooling ||
    manifest.dimensions !== TOOL_EMBEDDING_MODEL_SPEC.dimensions
  ) {
    return existing
  }

  const buf = readFileSync(VECTORS_BIN_PATH)
  const expectedBytes = manifest.entries.length * TOOL_EMBEDDING_MODEL_SPEC.dimensions * 4
  if (buf.byteLength !== expectedBytes) return existing

  const floats = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
  for (let i = 0; i < manifest.entries.length; i += 1) {
    const entry = manifest.entries[i]
    const start = entry.offset * TOOL_EMBEDDING_MODEL_SPEC.dimensions
    const slice = floats.slice(start, start + TOOL_EMBEDDING_MODEL_SPEC.dimensions)
    if (slice.length === TOOL_EMBEDDING_MODEL_SPEC.dimensions) {
      existing.set(entry.name, { contentHash: entry.contentHash, vector: slice })
    }
  }
  return existing
}

function runCheck(): number {
  const catalog = collectBuiltInToolCatalog()
  const toolsHash = computeCatalogToolsHash(catalog)
  const indexJson = parseJsonSafe<ToolSearchIndexFile>(SEARCH_INDEX_PATH)
  const manifest = parseJsonSafe<EmbeddingManifestFile>(MANIFEST_PATH)

  const issues: string[] = []
  if (!indexJson) {
    issues.push(`Missing L0 index: ${path.relative(ROOT, SEARCH_INDEX_PATH)}`)
  } else if (indexJson.toolsHash !== toolsHash || indexJson.entries.length !== catalog.length) {
    issues.push(`Stale L0 index (expected ${toolsHash}, found ${indexJson.toolsHash})`)
  }

  if (!manifest) {
    issues.push(`Missing embedding manifest: ${path.relative(ROOT, MANIFEST_PATH)}`)
  } else {
    if (
      manifest.modelId !== TOOL_EMBEDDING_MODEL_SPEC.id ||
      manifest.pooling !== TOOL_EMBEDDING_MODEL_SPEC.pooling ||
      manifest.dimensions !== TOOL_EMBEDDING_MODEL_SPEC.dimensions
    ) {
      issues.push('Embedding manifest model/pooling/dimensions mismatch')
    }
    if (manifest.toolsHash !== toolsHash || manifest.entries.length !== catalog.length) {
      issues.push(`Stale embedding manifest (expected ${toolsHash}, found ${manifest.toolsHash})`)
    }
  }

  if (!existsSync(VECTORS_BIN_PATH)) {
    issues.push(`Missing embedding binary: ${path.relative(ROOT, VECTORS_BIN_PATH)}`)
  } else if (manifest) {
    const actualBytes = readFileSync(VECTORS_BIN_PATH).byteLength
    const expectedBytes = manifest.entries.length * manifest.dimensions * 4
    if (actualBytes !== expectedBytes) {
      issues.push(`Invalid embedding binary size (expected ${expectedBytes} bytes, found ${actualBytes})`)
    }
  }

  if (issues.length > 0) {
    process.stderr.write('[embedding:check] FAILED:\n')
    for (const issue of issues) {
      process.stderr.write(`  - ${issue}\n`)
    }
    process.stderr.write('Run "pnpm embedding:build" locally to refresh prebuilt tool search indexes.\n')
    return 1
  }

  process.stdout.write(`[embedding:check] OK (${catalog.length} tools, hash ${toolsHash.slice(0, 18)}...)\n`)
  return 0
}

async function runBuild(rebuild: boolean): Promise<number> {
  const catalog = collectBuiltInToolCatalog()
  const toolsHash = computeCatalogToolsHash(catalog)
  const now = new Date().toISOString()

  mkdirSync(path.dirname(SEARCH_INDEX_PATH), { recursive: true })
  mkdirSync(path.dirname(VECTORS_BIN_PATH), { recursive: true })

  const searchIndexFile: ToolSearchIndexFile = {
    schemaVersion: 1,
    generatedAt: now,
    toolsHash,
    entries: catalog.map(({ retrievalText: _unused, ...entry }) => entry),
  }
  writeFileSync(SEARCH_INDEX_PATH, `${JSON.stringify(searchIndexFile, null, 2)}\n`, 'utf8')
  process.stdout.write(`[embedding:build] Wrote L0 search index (${catalog.length} tools) -> ${path.relative(ROOT, SEARCH_INDEX_PATH)}\n`)

  const existingManifest = rebuild ? null : parseJsonSafe<EmbeddingManifestFile>(MANIFEST_PATH)
  const cachedVectors = rebuild ? new Map() : readExistingVectors(existingManifest)

  if (!rebuild && existingManifest?.toolsHash === toolsHash && cachedVectors.size === catalog.length) {
    process.stdout.write(`[embedding:build] Vectors already up to date (${catalog.length} tools, 0 recomputed).\n`)
    return 0
  }

  const missing = catalog.filter((item) => cachedVectors.get(item.name)?.contentHash !== item.contentHash)
  process.stdout.write(
    `[embedding:build] Recomputing ${missing.length}/${catalog.length} tools with ${TOOL_EMBEDDING_MODEL_SPEC.repository} (${TOOL_EMBEDDING_MODEL_SPEC.dtype}, pooling=${TOOL_EMBEDDING_MODEL_SPEC.pooling})...\n`
  )

  const hfEndpoint = process.env.HF_ENDPOINT?.trim()
  if (hfEndpoint) {
    env.remoteHost = hfEndpoint.endsWith('/') ? hfEndpoint : `${hfEndpoint}/`
    process.stdout.write(`[embedding:build] Using HF_ENDPOINT=${env.remoteHost}\n`)
  }

  const extractor = await pipeline('feature-extraction', TOOL_EMBEDDING_MODEL_SPEC.repository, {
    revision: TOOL_EMBEDDING_MODEL_SPEC.revision,
    dtype: TOOL_EMBEDDING_MODEL_SPEC.dtype,
  })

  for (const item of missing) {
    const out = await extractor(item.retrievalText, {
      pooling: TOOL_EMBEDDING_MODEL_SPEC.pooling,
      normalize: TOOL_EMBEDDING_MODEL_SPEC.normalize,
    })
    const vec = new Float32Array(TOOL_EMBEDDING_MODEL_SPEC.dimensions)
    const rawData = out.data as Float32Array | number[]
    for (let d = 0; d < TOOL_EMBEDDING_MODEL_SPEC.dimensions; d += 1) {
      vec[d] = rawData[d] ?? 0
    }
    cachedVectors.set(item.name, { contentHash: item.contentHash, vector: vec })
  }

  const dims = TOOL_EMBEDDING_MODEL_SPEC.dimensions
  const flat = new Float32Array(catalog.length * dims)
  const manifestEntries = catalog.map((item, idx) => {
    const rec = cachedVectors.get(item.name)
    if (!rec) {
      throw new Error(`Missing computed vector for ${item.name}`)
    }
    flat.set(rec.vector, idx * dims)
    return {
      name: item.name,
      offset: idx,
      contentHash: item.contentHash,
    }
  })

  writeFileSync(VECTORS_BIN_PATH, Buffer.from(flat.buffer))
  const manifestFile: EmbeddingManifestFile = {
    schemaVersion: 1,
    modelId: TOOL_EMBEDDING_MODEL_SPEC.id,
    repository: TOOL_EMBEDDING_MODEL_SPEC.repository,
    dtype: TOOL_EMBEDDING_MODEL_SPEC.dtype,
    pooling: TOOL_EMBEDDING_MODEL_SPEC.pooling,
    normalize: TOOL_EMBEDDING_MODEL_SPEC.normalize,
    dimensions: dims,
    toolsHash,
    generatedAt: now,
    entries: manifestEntries,
  }
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifestFile, null, 2)}\n`, 'utf8')
  process.stdout.write(`[embedding:build] Wrote ${flat.byteLength} bytes -> ${path.relative(ROOT, VECTORS_BIN_PATH)}\n`)
  return 0
}

async function main() {
  const args = new Set(process.argv.slice(2))
  if (args.has('--check')) {
    process.exit(runCheck())
  }
  const code = await runBuild(args.has('--rebuild'))
  process.exit(code)
}

void main().catch((err) => {
  process.stderr.write(`[embedding:build] Error: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
