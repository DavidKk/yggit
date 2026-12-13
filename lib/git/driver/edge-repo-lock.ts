interface EdgeLockStore {
  queues: Map<string, Promise<void>>
  senderId: string
  channel?: BroadcastChannel | null
}

const EDGE_LOCK_STORE_SYMBOL = Symbol.for('yggit.edgeRepoWriteLockStore')
const EDGE_SYNC_CHANNEL = 'yggit:edge:repo-sync'

function getEdgeLockStore(): EdgeLockStore {
  const globalRecord = globalThis as Record<symbol, EdgeLockStore | undefined>
  if (!globalRecord[EDGE_LOCK_STORE_SYMBOL]) {
    globalRecord[EDGE_LOCK_STORE_SYMBOL] = {
      queues: new Map<string, Promise<void>>(),
      senderId: typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID() : `edge-${Math.random().toString(36).slice(2)}`,
    }
  }
  return globalRecord[EDGE_LOCK_STORE_SYMBOL]!
}

function getSyncChannel(): BroadcastChannel | null {
  const store = getEdgeLockStore()
  if (store.channel !== undefined) return store.channel
  if (typeof BroadcastChannel === 'undefined') {
    store.channel = null
    return null
  }
  try {
    const channel = new BroadcastChannel(EDGE_SYNC_CHANNEL)
    ;(channel as { unref?: () => void }).unref?.()
    store.channel = channel
  } catch {
    store.channel = null
  }
  return store.channel
}

export function resolveEdgeRepoLockKey(repoId: string): string {
  const trimmed = repoId.trim()
  return `yggit:edge:repo:${trimmed || 'default'}`
}

async function withInProcessQueue<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const { queues } = getEdgeLockStore()
  const prevQueue = queues.get(lockKey) ?? Promise.resolve()
  let releaseCurrent!: () => void
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve
  })
  const queuedTail = prevQueue.then(
    () => currentGate,
    () => currentGate
  )
  queues.set(lockKey, queuedTail)

  await prevQueue.catch(() => undefined)
  try {
    return await fn()
  } finally {
    releaseCurrent()
    if (queues.get(lockKey) === queuedTail) {
      queues.delete(lockKey)
    }
  }
}

/**
 * Serialize mutating EdgeGitDriver repository writes both within the current tab (FIFO queue)
 * and across browser tabs sharing the same IndexedDB directory handle via Web Locks API (`navigator.locks`).
 */
export async function withEdgeRepoWriteLock<T>(repoId: string, fn: () => Promise<T>): Promise<T> {
  const lockKey = resolveEdgeRepoLockKey(repoId)
  return withInProcessQueue(lockKey, async () => {
    const locks = typeof globalThis.navigator !== 'undefined' ? globalThis.navigator?.locks : undefined
    if (locks && typeof locks.request === 'function') {
      return await locks.request(lockKey, { mode: 'exclusive' }, fn)
    }
    return await fn()
  })
}

export function broadcastEdgeRepoMutation(repoId: string): void {
  const trimmed = repoId.trim()
  if (!trimmed) return
  const channel = getSyncChannel()
  if (!channel) return
  try {
    channel.postMessage({
      type: 'edge-repo-mutated',
      repoId: trimmed,
      senderId: getEdgeLockStore().senderId,
    })
  } catch {
    // Ignore restricted BroadcastChannel environments
  }
}

export function subscribeEdgeRepoMutations(listener: (repoId: string) => void): () => void {
  const channel = getSyncChannel()
  if (!channel || typeof channel.addEventListener !== 'function') {
    return () => {}
  }
  const ownSenderId = getEdgeLockStore().senderId
  const onMessage = (event: MessageEvent) => {
    const data = event?.data as { type?: string; repoId?: string; senderId?: string } | null
    if (!data || data.type !== 'edge-repo-mutated' || !data.repoId || data.senderId === ownSenderId) {
      return
    }
    listener(data.repoId)
  }
  channel.addEventListener('message', onMessage)
  return () => {
    channel.removeEventListener('message', onMessage)
  }
}
