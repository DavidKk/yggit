import git from 'isomorphic-git'

import type { createDirectoryHandleFs } from './handle-fs'

export interface EdgeCommitMeta {
  oid: string
  parents: string[]
  timestamp: number
}

export interface EdgeMergeBaseContext {
  fs: ReturnType<typeof createDirectoryHandleFs>
  cache: object
  commitMetaCache: Map<string, Promise<EdgeCommitMeta | null>>
  shallowPromise?: Promise<Set<string>>
}

const MAX_COMMIT_META_CACHE = 4096
const PARENT1 = 1
const PARENT2 = 2
const BOTH = PARENT1 | PARENT2
const STALE = 4

interface QueueItem {
  oid: string
  timestamp: number
  seq: number
}

function compareQueueItems(a: QueueItem, b: QueueItem): number {
  if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp
  // Break timestamp ties in FIFO order so shallow / rapid commits expand breadth-first.
  return b.seq - a.seq
}

class CommitMaxHeap {
  private readonly items: QueueItem[] = []

  get size(): number {
    return this.items.length
  }

  push(item: QueueItem): void {
    this.items.push(item)
    let idx = this.items.length - 1
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1
      if (compareQueueItems(this.items[idx], this.items[parentIdx]) <= 0) break
      const tmp = this.items[idx]
      this.items[idx] = this.items[parentIdx]
      this.items[parentIdx] = tmp
      idx = parentIdx
    }
  }

  pop(): QueueItem | undefined {
    const top = this.items[0]
    const last = this.items.pop()
    if (this.items.length > 0 && last) {
      this.items[0] = last
      let idx = 0
      const len = this.items.length
      while (true) {
        const left = idx * 2 + 1
        const right = left + 1
        let best = idx
        if (left < len && compareQueueItems(this.items[left], this.items[best]) > 0) best = left
        if (right < len && compareQueueItems(this.items[right], this.items[best]) > 0) best = right
        if (best === idx) break
        const tmp = this.items[idx]
        this.items[idx] = this.items[best]
        this.items[best] = tmp
        idx = best
      }
    }
    return top
  }
}

async function getShallowSet(ctx: EdgeMergeBaseContext): Promise<Set<string>> {
  if (!ctx.shallowPromise) {
    ctx.shallowPromise = (async () => {
      try {
        const raw = await ctx.fs.promises.readFile('/.git/shallow', 'utf8')
        const lines = String(raw)
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
        return new Set(lines)
      } catch {
        return new Set<string>()
      }
    })()
  }
  return ctx.shallowPromise
}

function readCommitMeta(ctx: EdgeMergeBaseContext, oid: string, shallows: Set<string>): Promise<EdgeCommitMeta | null> {
  const cached = ctx.commitMetaCache.get(oid)
  if (cached) return cached

  const pending = git
    .readCommit({ fs: ctx.fs, dir: '/', oid, cache: ctx.cache })
    .then(({ commit }) => ({
      oid,
      parents: shallows.has(oid) ? [] : commit.parent || [],
      timestamp: commit.committer?.timestamp ?? commit.author?.timestamp ?? 0,
    }))
    .catch(() => null)

  ctx.commitMetaCache.set(oid, pending)
  if (ctx.commitMetaCache.size > MAX_COMMIT_META_CACHE) {
    const oldest = ctx.commitMetaCache.keys().next().value
    if (oldest !== undefined) ctx.commitMetaCache.delete(oldest)
  }
  void pending.then((meta) => {
    if (!meta && ctx.commitMetaCache.get(oid) === pending) {
      ctx.commitMetaCache.delete(oid)
    }
  })
  return pending
}

/**
 * Timestamp-ordered lowest common ancestor search (`paint_down_to_common` / `git merge-base --all`).
 * Avoids walking deep history down to the root commit when branches diverged recently, and reuses a shared commit metadata cache.
 */
export async function findEdgeMergeBases(ctx: EdgeMergeBaseContext, first: string, second: string): Promise<string[]> {
  if (!first || !second) return []
  if (first === second) return [first]

  const shallows = await getShallowSet(ctx)
  const [firstMeta, secondMeta] = await Promise.all([readCommitMeta(ctx, first, shallows), readCommitMeta(ctx, second, shallows)])
  if (!firstMeta || !secondMeta) return []

  const flags = new Map<string, number>()
  const metaMap = new Map<string, EdgeCommitMeta>([
    [first, firstMeta],
    [second, secondMeta],
  ])
  const inQueue = new Set<string>()
  const heap = new CommitMaxHeap()
  const results = new Set<string>()
  let seq = 0
  let nonStaleInQueue = 0

  const enqueue = (oid: string, meta: EdgeCommitMeta, addFlags: number) => {
    metaMap.set(oid, meta)
    const prev = flags.get(oid) ?? 0
    const next = prev | addFlags
    if (next === prev && prev !== 0) return
    flags.set(oid, next)

    if (!inQueue.has(oid)) {
      inQueue.add(oid)
      heap.push({ oid, timestamp: meta.timestamp, seq: seq++ })
      if ((next & STALE) === 0) nonStaleInQueue++
    } else if ((prev & STALE) === 0 && (next & STALE) !== 0) {
      nonStaleInQueue = Math.max(0, nonStaleInQueue - 1)
    }
  }

  enqueue(first, firstMeta, PARENT1)
  enqueue(second, secondMeta, PARENT2)

  while (nonStaleInQueue > 0 || (results.size > 1 && heap.size > 0)) {
    const item = heap.pop()
    if (!item) break
    inQueue.delete(item.oid)

    const currentFlags = flags.get(item.oid) ?? 0
    if ((currentFlags & STALE) === 0) {
      nonStaleInQueue = Math.max(0, nonStaleInQueue - 1)
    }

    let propagateFlags = currentFlags
    if (currentFlags === BOTH) {
      results.add(item.oid)
      propagateFlags = BOTH | STALE
    }

    const meta = metaMap.get(item.oid)
    if (!meta || meta.parents.length === 0) continue

    const parentMetas = await Promise.all(
      meta.parents.map(async (parentOid) => {
        const existingMeta = metaMap.get(parentOid)
        if (existingMeta) return existingMeta
        const existingFlags = flags.get(parentOid) ?? 0
        // Already marked stale and visited: skip loading if we cannot add any useful non-stale lineage.
        if ((existingFlags & STALE) !== 0 && (existingFlags & propagateFlags) === propagateFlags) return null
        return readCommitMeta(ctx, parentOid, shallows)
      })
    )

    for (const parentMeta of parentMetas) {
      if (!parentMeta) continue
      // Once nonStaleInQueue hits 0, only drain STALE onto commits that are already candidates in `results`.
      if (nonStaleInQueue === 0 && (propagateFlags & STALE) !== 0 && !results.has(parentMeta.oid)) {
        const pFlags = flags.get(parentMeta.oid) ?? 0
        if ((pFlags & BOTH) !== BOTH) continue
      }
      enqueue(parentMeta.oid, parentMeta, propagateFlags)
    }
  }

  return [...results].filter((oid) => ((flags.get(oid) ?? 0) & STALE) === 0)
}
