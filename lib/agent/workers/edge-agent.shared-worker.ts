import { createEdgeSharedWorkerHost, type WorkerPortLike } from '../edge-worker-core'

const host = createEdgeSharedWorkerHost()

interface SharedWorkerGlobalScopeLike {
  addEventListener: (type: 'connect', listener: (event: MessageEvent<unknown> & { ports: WorkerPortLike[] }) => void) => void
}

;(self as unknown as SharedWorkerGlobalScopeLike).addEventListener('connect', (event) => {
  const port = event.ports?.[0]
  if (port) {
    host.connectPort(port)
  }
})
