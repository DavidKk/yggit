import { env, pipeline } from '@huggingface/transformers'

import { TOOL_EMBEDDING_MODEL_SPEC } from '../tool-retrieval-types'

type EmbeddingWorkerInMessage =
  { type: 'load'; requestId: string; mirrorUrl?: string } | { type: 'embed'; requestId: string; texts: string[]; mirrorUrl?: string } | { type: 'unload'; requestId: string }

interface ProgressEventPayload {
  status?: string
  file?: string
  loaded?: number
  total?: number
}

const IDLE_RELEASE_MS = 4 * 60 * 1000
const DEFAULT_REMOTE_HOST = 'https://huggingface.co/'

let extractor: any = null
let activeMirrorHost = DEFAULT_REMOTE_HOST
let loadingPromise: Promise<void> | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

function scheduleIdleRelease(): void {
  clearIdleTimer()
  idleTimer = setTimeout(() => {
    disposeExtractor()
  }, IDLE_RELEASE_MS)
}

function disposeExtractor(): void {
  clearIdleTimer()
  try {
    extractor?.dispose?.()
  } catch {
    // Ignore dispose errors
  }
  extractor = null
}

function normalizeMirrorHost(mirrorUrl?: string): string {
  const trimmed = (mirrorUrl || '').trim()
  if (!trimmed) return DEFAULT_REMOTE_HOST
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

async function ensureExtractor(requestId: string, mirrorUrl?: string): Promise<void> {
  const targetHost = normalizeMirrorHost(mirrorUrl)
  if (extractor && activeMirrorHost === targetHost) {
    scheduleIdleRelease()
    return
  }

  if (extractor && activeMirrorHost !== targetHost) {
    disposeExtractor()
  }

  if (loadingPromise) {
    return loadingPromise
  }

  loadingPromise = (async () => {
    env.useBrowserCache = true
    if (env.backends?.onnx?.wasm) {
      // Single-thread WASM keeps CPU usage bounded and avoids competing with chat LLMs or DAG rendering.
      env.backends.onnx.wasm.numThreads = 1
    }
    env.remoteHost = targetHost
    activeMirrorHost = targetHost

    const progress_callback = (event: ProgressEventPayload) => {
      self.postMessage({
        type: 'progress',
        requestId,
        modelId: TOOL_EMBEDDING_MODEL_SPEC.id,
        event,
      })
    }

    extractor = await pipeline('feature-extraction', TOOL_EMBEDDING_MODEL_SPEC.repository, {
      revision: TOOL_EMBEDDING_MODEL_SPEC.revision,
      device: 'wasm',
      dtype: TOOL_EMBEDDING_MODEL_SPEC.dtype,
      progress_callback,
    })
    scheduleIdleRelease()
  })().finally(() => {
    loadingPromise = null
  })

  return loadingPromise
}

self.addEventListener('message', (ev: MessageEvent<EmbeddingWorkerInMessage>) => {
  const msg = ev.data
  if (!msg) return

  if (msg.type === 'unload') {
    disposeExtractor()
    self.postMessage({ type: 'unloaded', requestId: msg.requestId })
    return
  }

  if (msg.type === 'load') {
    void ensureExtractor(msg.requestId, msg.mirrorUrl)
      .then(() => {
        self.postMessage({
          type: 'ready',
          requestId: msg.requestId,
          modelId: TOOL_EMBEDDING_MODEL_SPEC.id,
          device: 'wasm',
        })
      })
      .catch((error) => {
        self.postMessage({
          type: 'error',
          requestId: msg.requestId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    return
  }

  if (msg.type === 'embed') {
    void (async () => {
      await ensureExtractor(msg.requestId, msg.mirrorUrl)
      clearIdleTimer()
      const vectors: number[][] = []
      const dims = TOOL_EMBEDDING_MODEL_SPEC.dimensions

      for (const text of msg.texts) {
        const clipped = text.slice(0, 1200)
        const out = await extractor(clipped, {
          pooling: TOOL_EMBEDDING_MODEL_SPEC.pooling,
          normalize: TOOL_EMBEDDING_MODEL_SPEC.normalize,
        })
        const raw = out.data as Float32Array | number[]
        const row = new Array<number>(dims)
        for (let d = 0; d < dims; d += 1) {
          row[d] = raw[d] ?? 0
        }
        vectors.push(row)
      }

      scheduleIdleRelease()
      self.postMessage({
        type: 'embedded',
        requestId: msg.requestId,
        vectors,
      })
    })().catch((error) => {
      scheduleIdleRelease()
      self.postMessage({
        type: 'error',
        requestId: msg.requestId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
})
