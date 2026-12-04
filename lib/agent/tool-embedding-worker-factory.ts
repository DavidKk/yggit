export function createToolEmbeddingWorker(): Worker {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    throw new Error('Web Workers are not supported in this environment.')
  }
  return new Worker(new URL('./workers/tool-embedding.worker.ts', import.meta.url), { type: 'module' })
}
