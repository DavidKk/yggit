'use client'

import { deleteEdgeIdbThread, type EdgeStoredAgentThread, readEdgeIdbThread } from './edge-idb'
import { createEdgeAgentSharedWorker } from './edge-shared-worker-factory'
import type { EdgeWorkerClientMessage, EdgeWorkerServerMessage, EdgeWorkerStartRunPayload, WorkerPortLike } from './edge-worker-core'

type EdgeThreadListener = (thread: EdgeStoredAgentThread) => void

let sharedWorkerInstance: SharedWorker | null = null
let activePort: WorkerPortLike | null = null
const threadListeners = new Set<EdgeThreadListener>()
const pendingStarts = new Map<string, (res: { ok: true; thread: EdgeStoredAgentThread } | { ok: false; conflict: boolean; thread?: EdgeStoredAgentThread } | null) => void>()

function handleServerMessage(data: EdgeWorkerServerMessage | null): void {
  if (!data || typeof data.type !== 'string') return
  if (data.type === 'thread' && data.thread) {
    for (const listener of threadListeners) {
      try {
        listener(data.thread)
      } catch {
        // Ignore subscriber callback errors
      }
    }
    return
  }
  if (data.type === 'start_ack' && data.requestId) {
    const resolver = pendingStarts.get(data.requestId)
    if (!resolver) return
    pendingStarts.delete(data.requestId)
    if (data.ok && data.thread) {
      resolver({ ok: true, thread: data.thread })
    } else {
      resolver({ ok: false, conflict: Boolean(data.conflict), thread: data.thread })
    }
  }
}

function getEdgeWorkerPort(): WorkerPortLike | null {
  if (activePort) return activePort
  try {
    const worker = sharedWorkerInstance ?? createEdgeAgentSharedWorker()
    if (!worker || !worker.port) return null
    sharedWorkerInstance = worker
    const port = worker.port as WorkerPortLike
    port.addEventListener('message', (event: MessageEvent<unknown>) => {
      handleServerMessage((event.data as EdgeWorkerServerMessage | null) ?? null)
    })
    port.start?.()
    activePort = port
    return port
  } catch {
    return null
  }
}

export function isEdgeSharedWorkerSupported(): boolean {
  return getEdgeWorkerPort() !== null
}

/** Subscribe a UI tab to live EDGE SharedWorker thread broadcasts. */
export function subscribeEdgeWorkerThreads(listener: EdgeThreadListener): () => void {
  threadListeners.add(listener)
  getEdgeWorkerPort()
  return () => {
    threadListeners.delete(listener)
  }
}

/** Request latest thread snapshot from SharedWorker or IndexedDB fallback. */
export async function fetchEdgeWorkerThread(projectKey: string): Promise<EdgeStoredAgentThread | null> {
  const port = getEdgeWorkerPort()
  if (port) {
    try {
      port.postMessage({ type: 'subscribe', projectKey } satisfies EdgeWorkerClientMessage)
    } catch {
      // Ignore postMessage failure and fall back to IndexedDB
    }
  }
  return readEdgeIdbThread(projectKey)
}

/** Dispatch an EDGE OpenAPI run to the shared browser worker so closing this tab does not abort while peer tabs remain open. */
export async function startEdgeWorkerRun(
  payload: EdgeWorkerStartRunPayload
): Promise<{ ok: true; thread: EdgeStoredAgentThread } | { ok: false; conflict: boolean; thread?: EdgeStoredAgentThread } | null> {
  const port = getEdgeWorkerPort()
  if (!port) return null

  const requestId = `ew_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingStarts.delete(requestId)
      resolve(null)
    }, 2_500)

    pendingStarts.set(requestId, (result) => {
      clearTimeout(timer)
      resolve(result)
    })

    try {
      port.postMessage({ type: 'start_run', requestId, payload } satisfies EdgeWorkerClientMessage)
    } catch {
      clearTimeout(timer)
      pendingStarts.delete(requestId)
      resolve(null)
    }
  })
}

/** Request cancellation of an active EDGE SharedWorker run by assistant message/run ID. */
export function cancelEdgeWorkerRun(runId: string): boolean {
  if (!runId) return false
  const port = getEdgeWorkerPort()
  if (!port) return false
  try {
    port.postMessage({ type: 'cancel_run', runId } satisfies EdgeWorkerClientMessage)
    return true
  } catch {
    return false
  }
}

/** Clear EDGE IndexedDB + SharedWorker state for a project. */
export async function clearEdgeWorkerThread(projectKey: string): Promise<void> {
  const port = getEdgeWorkerPort()
  if (port) {
    try {
      port.postMessage({ type: 'clear_thread', projectKey } satisfies EdgeWorkerClientMessage)
    } catch {
      // Ignore worker notification failure
    }
  }
  await deleteEdgeIdbThread(projectKey)
}
