/** @jest-environment jsdom */
import { broadcastEdgeRepoMutation, resolveEdgeRepoLockKey, subscribeEdgeRepoMutations, withEdgeRepoWriteLock } from '@/lib/git/driver/edge-repo-lock'

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

describe('Edge repository Web Lock and cross-tab sync', () => {
  it('acquires navigator.locks exclusive lock when available', async () => {
    const requested: Array<{ name: string; mode: string; hasSignal: boolean }> = []
    const originalLocks = navigator.locks

    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: jest.fn(async (name: string, options: { mode: string; signal?: AbortSignal }, callback: () => Promise<unknown>) => {
          requested.push({ name, mode: options.mode, hasSignal: Boolean(options.signal) })
          return await callback()
        }),
      },
    })

    try {
      const result = await withEdgeRepoWriteLock('edge_demo_1', async () => 'ok')
      expect(result).toBe('ok')
      expect(requested).toEqual([{ name: resolveEdgeRepoLockKey('edge_demo_1'), mode: 'exclusive', hasSignal: true }])
    } finally {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: originalLocks })
    }
  })

  it('fails fast with LOCK_TIMEOUT when acquiring the Web Lock exceeds lockWaitTimeoutMs', async () => {
    const originalLocks = navigator.locks
    let aborted = false
    const fn = jest.fn(async () => 'never-called')

    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: jest.fn(
          (_name: string, options: { mode: string; signal?: AbortSignal }, _callback: () => Promise<unknown>) =>
            new Promise((_resolve, reject) => {
              options.signal?.addEventListener('abort', () => {
                aborted = true
                reject(options.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
              })
            })
        ),
      },
    })

    try {
      await expect(withEdgeRepoWriteLock('edge_stalled', fn, { lockWaitTimeoutMs: 25 })).rejects.toThrow(/LOCK_TIMEOUT/)
      expect(aborted).toBe(true)
      expect(fn).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: originalLocks })
    }
  })

  it('serializes concurrent writes with in-process FIFO fallback when Web Locks API is absent', async () => {
    const order: string[] = []
    const p1 = withEdgeRepoWriteLock('edge_same', async () => {
      order.push('1:start')
      await delay(25)
      order.push('1:end')
    })
    const p2 = withEdgeRepoWriteLock('edge_same', async () => {
      order.push('2:start')
      order.push('2:end')
    })

    await Promise.all([p1, p2])
    expect(order).toEqual(['1:start', '1:end', '2:start', '2:end'])
  })

  it('ignores own BroadcastChannel messages and dispatches peer tab mutations', () => {
    const listeners = new Set<(event: MessageEvent) => void>()
    const posted: unknown[] = []
    const globalRef = globalThis as { BroadcastChannel?: typeof BroadcastChannel }
    const originalBc = globalRef.BroadcastChannel
    const storeSym = Symbol.for('yggit.edgeRepoWriteLockStore')
    const storeRecord = globalThis as Record<symbol, { channel?: unknown } | undefined>
    const prevChannel = storeRecord[storeSym]?.channel

    class MockBroadcastChannel {
      addEventListener(_type: string, cb: (event: MessageEvent) => void) {
        listeners.add(cb)
      }
      removeEventListener(_type: string, cb: (event: MessageEvent) => void) {
        listeners.delete(cb)
      }
      postMessage(msg: unknown) {
        posted.push(msg)
        for (const listener of listeners) {
          listener({ data: msg } as MessageEvent)
        }
      }
    }

    globalRef.BroadcastChannel = MockBroadcastChannel as unknown as typeof BroadcastChannel
    if (storeRecord[storeSym]) {
      storeRecord[storeSym]!.channel = undefined
    }

    const received: string[] = []
    const unsub = subscribeEdgeRepoMutations((repoId) => received.push(repoId))

    try {
      // Broadcast from this same tab -> should be ignored locally
      broadcastEdgeRepoMutation('edge_repo_self')
      expect(posted).toHaveLength(1)
      expect(received).toEqual([])

      // Simulated broadcast from another tab -> should notify listener
      for (const listener of listeners) {
        listener({ data: { type: 'edge-repo-mutated', repoId: 'edge_repo_peer', senderId: 'other-tab' } } as MessageEvent)
      }
      expect(received).toEqual(['edge_repo_peer'])
    } finally {
      unsub()
      globalRef.BroadcastChannel = originalBc
      if (storeRecord[storeSym]) {
        storeRecord[storeSym]!.channel = prevChannel
      }
    }
  })
})
