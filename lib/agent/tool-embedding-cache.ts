import { EMBEDDING_VECTORS_DATABASE } from '@/lib/storage/databases'

import { clearLocalModelCache, inspectLocalModelCache, type LocalModelCacheInfo } from './local-models'
import { type DynamicToolVectorRecord, TOOL_EMBEDDING_MODEL_SPEC } from './tool-retrieval-types'

const ENABLED_STORAGE_KEY = 'yggit.tool-embedding.enabled'
const READY_STORAGE_KEY = 'yggit.tool-embedding.ready'
const MIRROR_STORAGE_KEY = 'yggit.tool-embedding.mirror'
const VECTOR_STORE_NAME = 'toolVectors'
const DB_VERSION = 1

const settingsListeners = new Set<() => void>()

function notifySettingsListeners(): void {
  for (const listener of settingsListeners) {
    listener()
  }
}

export function subscribeToolEmbeddingSettings(listener: () => void): () => void {
  settingsListeners.add(listener)
  return () => {
    settingsListeners.delete(listener)
  }
}

export function isToolEmbeddingEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(ENABLED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function setToolEmbeddingEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(ENABLED_STORAGE_KEY, enabled ? 'true' : 'false')
    notifySettingsListeners()
  } catch {
    // Ignore storage errors
  }
}

export function isToolEmbeddingMarkedReady(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(READY_STORAGE_KEY) === TOOL_EMBEDDING_MODEL_SPEC.id
  } catch {
    return false
  }
}

export function markToolEmbeddingReady(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(READY_STORAGE_KEY, TOOL_EMBEDDING_MODEL_SPEC.id)
    notifySettingsListeners()
  } catch {
    // Ignore storage errors
  }
}

export function clearToolEmbeddingReadyMark(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(READY_STORAGE_KEY)
    notifySettingsListeners()
  } catch {
    // Ignore storage errors
  }
}

export function getToolEmbeddingMirrorUrl(): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(MIRROR_STORAGE_KEY)?.trim() || ''
  } catch {
    return ''
  }
}

export function setToolEmbeddingMirrorUrl(mirrorUrl: string): void {
  if (typeof window === 'undefined') return
  try {
    const trimmed = mirrorUrl.trim()
    if (trimmed) {
      window.localStorage.setItem(MIRROR_STORAGE_KEY, trimmed)
    } else {
      window.localStorage.removeItem(MIRROR_STORAGE_KEY)
    }
    notifySettingsListeners()
  } catch {
    // Ignore storage errors
  }
}

export async function inspectToolEmbeddingModelCache(): Promise<LocalModelCacheInfo> {
  return inspectLocalModelCache(TOOL_EMBEDDING_MODEL_SPEC.repository)
}

export async function clearToolEmbeddingModelCache(): Promise<number> {
  clearToolEmbeddingReadyMark()
  return clearLocalModelCache(TOOL_EMBEDDING_MODEL_SPEC.repository)
}

function openVectorsDb(): Promise<IDBDatabase | null> {
  if (typeof globalThis === 'undefined' || !globalThis.indexedDB) {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    try {
      const req = globalThis.indexedDB.open(EMBEDDING_VECTORS_DATABASE, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(VECTOR_STORE_NAME)) {
          db.createObjectStore(VECTOR_STORE_NAME, { keyPath: 'key' })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => db.close()
        resolve(db)
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export function makeDynamicToolVectorKey(modelId: string, toolName: string): string {
  return `${modelId}:${toolName}`
}

export async function readDynamicToolVectors(modelId = TOOL_EMBEDDING_MODEL_SPEC.id): Promise<Map<string, DynamicToolVectorRecord>> {
  const result = new Map<string, DynamicToolVectorRecord>()
  const db = await openVectorsDb()
  if (!db) return result

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VECTOR_STORE_NAME, 'readonly')
      const store = tx.objectStore(VECTOR_STORE_NAME)
      const req = store.getAll()
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as DynamicToolVectorRecord[]) : []
        for (const row of rows) {
          if (row && row.modelId === modelId && row.dimensions === TOOL_EMBEDDING_MODEL_SPEC.dimensions && Array.isArray(row.vector)) {
            result.set(row.toolName, row)
          }
        }
        resolve(result)
      }
      req.onerror = () => resolve(result)
      tx.oncomplete = () => db.close()
      tx.onabort = () => db.close()
    } catch {
      db.close()
      resolve(result)
    }
  })
}

export async function writeDynamicToolVectors(records: DynamicToolVectorRecord[]): Promise<void> {
  if (records.length === 0) return
  const db = await openVectorsDb()
  if (!db) return

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VECTOR_STORE_NAME, 'readwrite')
      const store = tx.objectStore(VECTOR_STORE_NAME)
      for (const rec of records) {
        store.put(rec)
      }
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onabort = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function clearDynamicToolVectors(): Promise<void> {
  const db = await openVectorsDb()
  if (!db) return

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VECTOR_STORE_NAME, 'readwrite')
      tx.objectStore(VECTOR_STORE_NAME).clear()
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onabort = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}
