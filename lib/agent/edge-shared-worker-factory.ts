'use client'

/** Separate Webpack worker URL instantiation cleanly so Jest CJS transforms stay isolated. */
export function createEdgeAgentSharedWorker(): SharedWorker | null {
  if (typeof window === 'undefined' || typeof SharedWorker === 'undefined') return null
  return new SharedWorker(new URL('./workers/edge-agent.shared-worker.ts', import.meta.url), {
    type: 'module',
    name: 'yggit-edge-agent-v1',
  })
}
