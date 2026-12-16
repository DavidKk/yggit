'use client'

import { removeBrowserDownload, requestOpenDownloadCenter, upsertBrowserDownload } from '@/lib/downloads/browser-downloads'

import { clearDynamicToolVectors, clearToolEmbeddingModelCache, getToolEmbeddingMirrorUrl, isToolEmbeddingMarkedReady, markToolEmbeddingReady } from './tool-embedding-cache'
import { createToolEmbeddingWorker } from './tool-embedding-worker-factory'
import { TOOL_EMBEDDING_MODEL_SPEC } from './tool-retrieval-types'

export type ToolEmbeddingPhase = 'idle' | 'downloading' | 'preparing' | 'ready' | 'failed'

interface WorkerProgressPayload {
  status?: string
  file?: string
  loaded?: number
  total?: number
}

interface WorkerOutMessage {
  type: 'progress' | 'ready' | 'embedded' | 'unloaded' | 'error'
  requestId: string
  vectors?: number[][]
  error?: string
  event?: WorkerProgressPayload
}

export const TOOL_EMBEDDING_DOWNLOAD_ID = `browser-local:${TOOL_EMBEDDING_MODEL_SPEC.id}`
export const EMBEDDING_WORKER_IDLE_MS = 3 * 60 * 1000

let workerInstance: Worker | null = null
let activeLoadPromise: Promise<void> | null = null
let embedTailQueue: Promise<unknown> = Promise.resolve()
let activeWorkerTasks = 0
let idleHibernateTimer: ReturnType<typeof setTimeout> | null = null

function clearIdleHibernateTimer(): void {
  if (idleHibernateTimer !== null) {
    clearTimeout(idleHibernateTimer)
    idleHibernateTimer = null
  }
}

function terminateEmbeddingWorkerNow(): void {
  clearIdleHibernateTimer()
  if (!workerInstance) return
  try {
    workerInstance.postMessage({ type: 'unload', requestId: makeRequestId() })
  } catch {
    // Ignore postMessage errors during idle hibernation
  }
  workerInstance.terminate()
  workerInstance = null
  activeLoadPromise = null
}

function scheduleIdleHibernate(): void {
  clearIdleHibernateTimer()
  if (!workerInstance || activeWorkerTasks > 0) return
  idleHibernateTimer = setTimeout(() => {
    idleHibernateTimer = null
    if (activeWorkerTasks === 0) {
      terminateEmbeddingWorkerNow()
    }
  }, EMBEDDING_WORKER_IDLE_MS)
  ;(idleHibernateTimer as unknown as { unref?: () => void })?.unref?.()
}

function beginWorkerTask(): void {
  activeWorkerTasks += 1
  clearIdleHibernateTimer()
}

function endWorkerTask(): void {
  activeWorkerTasks = Math.max(0, activeWorkerTasks - 1)
  if (activeWorkerTasks === 0) {
    scheduleIdleHibernate()
  }
}

export function isEmbeddingWorkerAlive(): boolean {
  return workerInstance !== null
}

function makeRequestId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `emb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function getOrCreateEmbeddingWorker(): Worker {
  clearIdleHibernateTimer()
  if (!workerInstance) {
    workerInstance = createToolEmbeddingWorker()
  }
  return workerInstance
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`
}

function createEmbeddingProgressTracker(onProgress?: (phase: ToolEmbeddingPhase, percent?: number) => void) {
  const fileProgress = new Map<string, { loaded: number; total: number }>()
  let maxPercent = 0
  let isPreparing = false
  const startedAt = Date.now()

  return {
    handle(event: WorkerProgressPayload | undefined) {
      if (!event?.file) return
      const prev = fileProgress.get(event.file)
      const rawLoaded = typeof event.loaded === 'number' && Number.isFinite(event.loaded) ? event.loaded : 0
      const rawTotal = typeof event.total === 'number' && Number.isFinite(event.total) ? event.total : 0
      const total = Math.max(prev?.total ?? 0, rawTotal)

      if (event.status === 'done' && total > 0) {
        fileProgress.set(event.file, { loaded: total, total })
      } else if (total > 0) {
        fileProgress.set(event.file, { loaded: Math.min(total, Math.max(prev?.loaded ?? 0, rawLoaded)), total })
      }

      let sumLoaded = 0
      let sumTotal = 0
      for (const item of fileProgress.values()) {
        sumLoaded += item.loaded
        sumTotal += item.total
      }
      const denom = Math.max(sumTotal, TOOL_EMBEDDING_MODEL_SPEC.estimatedBytes)
      const computed = denom > 0 ? Math.min(99, Math.max(0, Math.round((sumLoaded / denom) * 100))) : undefined
      if (computed !== undefined && computed >= maxPercent) {
        maxPercent = computed
      }

      if (sumTotal > 0 && sumLoaded >= sumTotal) {
        isPreparing = true
      }

      const phase: ToolEmbeddingPhase = isPreparing ? 'preparing' : 'downloading'
      onProgress?.(phase, phase === 'preparing' ? undefined : maxPercent)
      upsertBrowserDownload({
        id: TOOL_EMBEDDING_DOWNLOAD_ID,
        kind: 'browser-local',
        title: TOOL_EMBEDDING_MODEL_SPEC.name,
        subtitle: 'WASM (1 thread)',
        status: 'running',
        phase: phase === 'preparing' ? 'prepare' : 'download',
        percent: phase === 'preparing' ? undefined : maxPercent,
        detail: phase === 'downloading' && sumLoaded > 0 ? `${formatBytes(sumLoaded)} / ${formatBytes(denom)}` : undefined,
        startedAt,
      })
    },
    markPreparing() {
      isPreparing = true
      onProgress?.('preparing')
      upsertBrowserDownload({
        id: TOOL_EMBEDDING_DOWNLOAD_ID,
        kind: 'browser-local',
        title: TOOL_EMBEDDING_MODEL_SPEC.name,
        subtitle: 'WASM (1 thread)',
        status: 'running',
        phase: 'prepare',
        startedAt,
      })
    },
    finish() {
      removeBrowserDownload(TOOL_EMBEDDING_DOWNLOAD_ID)
      onProgress?.('ready', 100)
    },
    fail(error: string) {
      upsertBrowserDownload({
        id: TOOL_EMBEDDING_DOWNLOAD_ID,
        kind: 'browser-local',
        title: TOOL_EMBEDDING_MODEL_SPEC.name,
        subtitle: 'WASM (1 thread)',
        status: 'failed',
        phase: 'download',
        error,
        startedAt,
      })
      onProgress?.('failed')
    },
  }
}

export async function ensureToolEmbeddingModel(options?: { mirrorUrl?: string; onProgress?: (phase: ToolEmbeddingPhase, percent?: number) => void }): Promise<void> {
  if (activeLoadPromise) return activeLoadPromise

  const mirrorUrl = options?.mirrorUrl !== undefined ? options.mirrorUrl : getToolEmbeddingMirrorUrl()
  const tracker = createEmbeddingProgressTracker(options?.onProgress)
  if (!isToolEmbeddingMarkedReady()) {
    requestOpenDownloadCenter()
  }
  tracker.markPreparing()

  beginWorkerTask()
  activeLoadPromise = new Promise<void>((resolve, reject) => {
    let worker: Worker
    try {
      worker = getOrCreateEmbeddingWorker()
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      tracker.fail(msg)
      reject(error)
      return
    }

    const requestId = makeRequestId()
    const handleMessage = (ev: MessageEvent<WorkerOutMessage>) => {
      const msg = ev.data
      if (!msg || msg.requestId !== requestId) return
      if (msg.type === 'progress') {
        tracker.handle(msg.event)
        return
      }
      if (msg.type === 'ready') {
        worker.removeEventListener('message', handleMessage)
        markToolEmbeddingReady()
        tracker.finish()
        resolve()
        return
      }
      if (msg.type === 'error') {
        worker.removeEventListener('message', handleMessage)
        const errMsg = msg.error || 'Failed to initialize Embedding model.'
        tracker.fail(errMsg)
        reject(new Error(errMsg))
      }
    }

    worker.addEventListener('message', handleMessage)
    worker.postMessage({ type: 'load', requestId, mirrorUrl })
  }).finally(() => {
    activeLoadPromise = null
    endWorkerTask()
  })

  return activeLoadPromise
}

/**
 * Compute normalized 384-dim vectors inside the dedicated WASM worker with concurrency = 1.
 * Returns null gracefully when Web Workers are unavailable (e.g. Node server/tests).
 */
export async function embedTextsInWorker(texts: string[], options?: { mirrorUrl?: string }): Promise<number[][] | null> {
  if (texts.length === 0) return []
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null

  const run = async (): Promise<number[][] | null> => {
    const mirrorUrl = options?.mirrorUrl !== undefined ? options.mirrorUrl : getToolEmbeddingMirrorUrl()
    beginWorkerTask()
    let worker: Worker
    try {
      worker = getOrCreateEmbeddingWorker()
    } catch {
      endWorkerTask()
      return null
    }

    return new Promise<number[][] | null>((resolve) => {
      const requestId = makeRequestId()
      const timeout = setTimeout(() => {
        worker.removeEventListener('message', handleMessage)
        resolve(null)
      }, 25_000)

      const handleMessage = (ev: MessageEvent<WorkerOutMessage>) => {
        const msg = ev.data
        if (!msg || msg.requestId !== requestId) return
        if (msg.type === 'embedded') {
          clearTimeout(timeout)
          worker.removeEventListener('message', handleMessage)
          markToolEmbeddingReady()
          resolve(Array.isArray(msg.vectors) ? msg.vectors : null)
          return
        }
        if (msg.type === 'error') {
          clearTimeout(timeout)
          worker.removeEventListener('message', handleMessage)
          resolve(null)
        }
      }

      worker.addEventListener('message', handleMessage)
      worker.postMessage({ type: 'embed', requestId, texts, mirrorUrl })
    }).finally(() => {
      endWorkerTask()
    })
  }

  const next = embedTailQueue.then(run, run)
  embedTailQueue = next.catch(() => undefined)
  return next
}

export async function clearToolEmbeddingStorage(): Promise<number> {
  terminateEmbeddingWorkerNow()
  removeBrowserDownload(TOOL_EMBEDDING_DOWNLOAD_ID)
  await clearDynamicToolVectors()
  return clearToolEmbeddingModelCache()
}
