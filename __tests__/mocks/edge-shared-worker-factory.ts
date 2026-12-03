export function createEdgeAgentSharedWorker(): SharedWorker | null {
  if (typeof window === 'undefined' || typeof (window as unknown as { SharedWorker?: unknown }).SharedWorker !== 'function') {
    return null
  }
  const Ctor = (window as unknown as { SharedWorker: new (url: string, opts?: unknown) => SharedWorker }).SharedWorker
  return new Ctor('edge-agent.shared-worker.ts', { type: 'module', name: 'yggit-edge-agent-v1' })
}
