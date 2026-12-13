import { AsyncLocalStorage } from 'node:async_hooks'
import path from 'node:path'

import { canonicalRepoPathKey, resolveMainWorktreePath } from '@/services/git/discover'

interface LocalRepoLockStore {
  queues: Map<string, Promise<void>>
  als: AsyncLocalStorage<Set<string>>
}

const LOCK_STORE_SYMBOL = Symbol.for('yggit.localRepoWriteLockStore')

function getLockStore(): LocalRepoLockStore {
  const globalRecord = globalThis as Record<symbol, LocalRepoLockStore | undefined>
  if (!globalRecord[LOCK_STORE_SYMBOL]) {
    globalRecord[LOCK_STORE_SYMBOL] = {
      queues: new Map<string, Promise<void>>(),
      als: new AsyncLocalStorage<Set<string>>(),
    }
  }
  return globalRecord[LOCK_STORE_SYMBOL]!
}

/**
 * Normalize a repository or linked worktree path onto its shared main repository key
 * so concurrent writes targeting either the main checkout or any linked worktree serialize safely.
 */
export function resolveLocalRepoLockKey(repoPath: string): string {
  const trimmed = repoPath.trim()
  if (!trimmed) return 'local:default'
  const resolved = path.resolve(trimmed)
  const mainRoot = resolveMainWorktreePath(resolved) || resolved
  const canonical = canonicalRepoPathKey(mainRoot) || canonicalRepoPathKey(resolved) || resolved
  return `local:${canonical}`
}

/**
 * Serialize mutating Local Git operations per canonical repository root (sharing locks across linked worktrees).
 * Re-entrant within the same AsyncLocalStorage execution chain so nested helper writes (e.g. commit -> push)
 * never self-deadlock, while concurrent requests or tabs strictly execute FIFO.
 */
export async function withLocalRepoWriteLock<T>(repoPath: string, fn: () => Promise<T>): Promise<T> {
  const lockKey = resolveLocalRepoLockKey(repoPath)
  const { queues, als } = getLockStore()
  const heldLocks = als.getStore()
  if (heldLocks?.has(lockKey)) {
    return fn()
  }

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

  const nextHeldLocks = new Set(heldLocks ?? [])
  nextHeldLocks.add(lockKey)

  try {
    return await als.run(nextHeldLocks, fn)
  } finally {
    releaseCurrent()
    if (queues.get(lockKey) === queuedTail) {
      queues.delete(lockKey)
    }
  }
}
