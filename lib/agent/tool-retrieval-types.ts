export const TOOL_EMBEDDING_MODEL_SPEC = {
  id: 'granite-97m-r2-q8',
  name: 'Granite Embedding 97M Multilingual R2 (INT8)',
  repository: 'onnx-community/granite-embedding-97m-multilingual-r2-ONNX',
  revision: 'main',
  dtype: 'q8' as const,
  pooling: 'cls' as const,
  normalize: true as const,
  dimensions: 384,
  estimatedBytes: 98 * 1024 * 1024,
} as const

export interface ToolSearchIndexEntry {
  name: string
  description: string
  parametersText: string
  aliases: string[]
  contentHash: string
}

export interface ToolSearchIndexFile {
  schemaVersion: number
  generatedAt: string
  toolsHash: string
  entries: ToolSearchIndexEntry[]
}

export interface EmbeddingManifestEntry {
  name: string
  offset: number
  contentHash: string
}

export interface EmbeddingManifestFile {
  schemaVersion: number
  modelId: string
  repository: string
  dtype: string
  pooling: 'cls'
  normalize: true
  dimensions: number
  toolsHash: string
  generatedAt: string
  entries: EmbeddingManifestEntry[]
}

export interface DynamicToolVectorRecord {
  key: string
  modelId: string
  toolName: string
  contentHash: string
  dimensions: number
  vector: number[]
  updatedAt: number
}

export interface ToolRetrievalScoreBreakdown {
  name: string
  bm25: number
  cosine: number
  score: number
}
