import git from 'isomorphic-git'

export interface RawCommitItem {
  oid: string
  commit: {
    parent: string[]
    tree?: string
    author?: { name?: string; email?: string; timestamp?: number; timezoneOffset?: number }
    committer?: { name?: string; email?: string; timestamp?: number; timezoneOffset?: number }
    message?: string
  }
}

const YIELD_INTERVAL_STEPS = 120
const YIELD_INTERVAL_MS = 12

function abortError(): Error {
  return typeof DOMException !== 'undefined' ? new DOMException('Aborted', 'AbortError') : new Error('Aborted')
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw abortError()
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function commitTimestamp(item: RawCommitItem): number {
  return item.commit.committer?.timestamp || item.commit.author?.timestamp || 0
}

function matchesHashNeedle(oid: string, cleanNeedle: string): boolean {
  const lower = oid.toLowerCase()
  return lower === cleanNeedle || (cleanNeedle.length >= 7 && lower.startsWith(cleanNeedle))
}

/**
 * Resumable, cancellable multi-branch commit walker that yields periodically to keep the UI responsive
 * and reuses in-memory traversal state across pagination and locate jumps.
 */
export interface EdgeLogWalkerPerf {
  tipsInitMs?: number
  tipsCount?: number
  sessionReused?: boolean
}

export class MultiBranchLogSession {
  readonly commits: RawCommitItem[] = []
  private readonly commitMap = new Map<string, RawCommitItem>()
  private readonly visited = new Set<string>()
  private readonly queued = new Set<string>()
  private readonly queue: RawCommitItem[] = []
  private readonly readyBuffer: RawCommitItem[] = []
  // Tracks how many currently queued commits reference each OID as a direct parent so parents never emit before children.
  private readonly parentRefCount = new Map<string, number>()
  private initialized = false
  private exhausted = false
  readonly lastPerf: EdgeLogWalkerPerf = {}
  private readonly tips: string[]
  private readonly fs: any
  private readonly cache?: any
  private readonly dir: string

  constructor({ fs, cache, dir = '/', tips }: { fs: any; cache?: any; dir?: string; tips: string[] }) {
    this.fs = fs
    this.cache = cache
    this.dir = dir
    this.tips = tips
  }

  private async getCommit(oid: string): Promise<RawCommitItem | null> {
    if (!oid) return null
    const cleanOid = oid.trim().toLowerCase()
    const cached = this.commitMap.get(cleanOid)
    if (cached) return cached
    try {
      const c = (await git.readCommit({ fs: this.fs, cache: this.cache, dir: this.dir, oid: cleanOid })) as RawCommitItem
      this.commitMap.set(cleanOid, c)
      return c
    } catch {
      return null
    }
  }

  private async ensureInitialized(signal?: AbortSignal): Promise<void> {
    if (this.initialized) {
      this.lastPerf.sessionReused = true
      this.lastPerf.tipsInitMs = 0
      return
    }
    this.lastPerf.sessionReused = false
    const tInitStart = performance.now()
    throwIfAborted(signal)
    const uniqueOids: string[] = []
    for (const rawOid of this.tips) {
      if (!rawOid) continue
      const oid = rawOid.trim().toLowerCase()
      if (!oid || this.queued.has(oid)) continue
      this.queued.add(oid)
      uniqueOids.push(oid)
    }
    this.lastPerf.tipsCount = uniqueOids.length

    // Load tip commits in bounded concurrent batches instead of awaiting each one serially.
    const batchSize = 12
    let lastYield = Date.now()
    for (let i = 0; i < uniqueOids.length; i += batchSize) {
      throwIfAborted(signal)
      const batch = uniqueOids.slice(i, i + batchSize)
      const loaded = await Promise.all(batch.map((oid) => this.getCommit(oid)))
      for (const c of loaded) {
        if (c) {
          this.queue.push(c)
          this.trackParents(c, 1)
        }
      }
      if (Date.now() - lastYield >= YIELD_INTERVAL_MS) {
        await yieldToEventLoop()
        lastYield = Date.now()
      }
    }
    this.queue.sort((a, b) => commitTimestamp(b) - commitTimestamp(a))
    this.initialized = true
    this.lastPerf.tipsInitMs = Math.round(performance.now() - tInitStart)
    if (this.queue.length === 0) {
      this.exhausted = true
    }
  }

  private trackParents(item: RawCommitItem, delta: 1 | -1): void {
    for (const pOid of item.commit.parent || []) {
      const pClean = pOid.trim().toLowerCase()
      if (!pClean) continue
      const next = (this.parentRefCount.get(pClean) || 0) + delta
      if (next <= 0) this.parentRefCount.delete(pClean)
      else this.parentRefCount.set(pClean, next)
    }
  }

  private pickNextQueueIndex(): number {
    for (let i = 0; i < this.queue.length; i += 1) {
      const oid = this.queue[i].oid.trim().toLowerCase()
      if (!this.parentRefCount.has(oid)) return i
    }
    return 0
  }

  private topoSortEqualTsBatch(batch: RawCommitItem[]): RawCommitItem[] {
    if (batch.length <= 1) return batch
    const batchMap = new Map<string, RawCommitItem>(batch.map((c) => [c.oid.trim().toLowerCase(), c]))
    const indegree = new Map<string, number>()
    const orderIdx = new Map<string, number>()
    batch.forEach((c, i) => {
      const oid = c.oid.trim().toLowerCase()
      indegree.set(oid, 0)
      orderIdx.set(oid, i)
    })
    const children = new Map<string, string[]>()
    for (const c of batch) {
      const childOid = c.oid.trim().toLowerCase()
      for (const pRaw of c.commit.parent || []) {
        const pOid = pRaw.trim().toLowerCase()
        if (!batchMap.has(pOid)) continue
        indegree.set(pOid, (indegree.get(pOid) || 0) + 1)
        const list = children.get(childOid) || []
        list.push(pOid)
        children.set(childOid, list)
      }
    }
    const zero: string[] = []
    for (const [oid, deg] of indegree.entries()) {
      if (deg === 0) zero.push(oid)
    }
    const result: RawCommitItem[] = []
    while (zero.length > 0) {
      zero.sort((a, b) => (orderIdx.get(a) ?? 0) - (orderIdx.get(b) ?? 0))
      const nextOid = zero.shift()!
      const item = batchMap.get(nextOid)
      if (item) result.push(item)
      for (const pOid of children.get(nextOid) || []) {
        const nextDeg = (indegree.get(pOid) || 0) - 1
        indegree.set(pOid, nextDeg)
        if (nextDeg === 0) zero.push(pOid)
      }
    }
    if (result.length < batch.length) {
      const emitted = new Set(result.map((c) => c.oid.trim().toLowerCase()))
      for (const item of batch) {
        if (!emitted.has(item.oid.trim().toLowerCase())) result.push(item)
      }
    }
    return result
  }

  private async popOneFromQueue(): Promise<RawCommitItem | null> {
    while (this.queue.length > 0) {
      const nextIdx = this.pickNextQueueIndex()
      const [top] = this.queue.splice(nextIdx, 1)
      this.trackParents(top, -1)
      if (this.visited.has(top.oid)) continue
      this.visited.add(top.oid)

      for (const pOid of top.commit.parent || []) {
        const pClean = pOid.trim().toLowerCase()
        if (!this.visited.has(pClean) && !this.queued.has(pClean)) {
          this.queued.add(pClean)
          const parentCommit = await this.getCommit(pClean)
          if (parentCommit) {
            const ts = commitTimestamp(parentCommit)
            let low = 0
            let high = this.queue.length
            while (low < high) {
              const mid = (low + high) >>> 1
              if (commitTimestamp(this.queue[mid]) >= ts) {
                low = mid + 1
              } else {
                high = mid
              }
            }
            this.queue.splice(low, 0, parentCommit)
            this.trackParents(parentCommit, 1)
          }
        }
      }
      return top
    }
    return null
  }

  private async stepNext(): Promise<RawCommitItem | null> {
    if (this.readyBuffer.length > 0) {
      const next = this.readyBuffer.shift()!
      this.commits.push(next)
      return next
    }
    const first = await this.popOneFromQueue()
    if (!first) {
      this.exhausted = true
      return null
    }
    const batchTs = commitTimestamp(first)
    const batch: RawCommitItem[] = [first]
    // Drain all commits sharing the exact same second and topologically sort them so parents never precede children.
    while (this.queue.length > 0 && batch.length < 500 && commitTimestamp(this.queue[0]) >= batchTs) {
      const item = await this.popOneFromQueue()
      if (!item) break
      batch.push(item)
    }
    const sorted = this.topoSortEqualTsBatch(batch)
    this.readyBuffer.push(...sorted)
    const head = this.readyBuffer.shift()!
    this.commits.push(head)
    return head
  }

  async ensureCount(targetCount: number, signal?: AbortSignal): Promise<RawCommitItem[]> {
    await this.ensureInitialized(signal)
    let steps = 0
    let lastYield = Date.now()
    while (!this.exhausted && this.commits.length < targetCount) {
      throwIfAborted(signal)
      const next = await this.stepNext()
      if (!next) break
      steps++
      if (steps % YIELD_INTERVAL_STEPS === 0 || Date.now() - lastYield >= YIELD_INTERVAL_MS) {
        await yieldToEventLoop()
        lastYield = Date.now()
      }
    }
    return this.commits
  }

  async locate(hash: string, tailBuffer: number, maxWalk = 20000, signal?: AbortSignal): Promise<{ commits: RawCommitItem[]; locatedIndex: number }> {
    const clean = hash.trim().toLowerCase()
    if (!clean) {
      return { commits: await this.ensureCount(tailBuffer, signal), locatedIndex: -1 }
    }

    const cachedIdx = this.commits.findIndex((c) => matchesHashNeedle(c.oid, clean))
    if (cachedIdx >= 0) {
      await this.ensureCount(cachedIdx + tailBuffer + 1, signal)
      return { commits: this.commits, locatedIndex: cachedIdx }
    }

    await this.ensureInitialized(signal)
    let steps = 0
    let lastYield = Date.now()
    let locatedIndex = -1

    while (!this.exhausted && this.commits.length < maxWalk) {
      throwIfAborted(signal)
      const item = await this.stepNext()
      if (!item) break
      if (matchesHashNeedle(item.oid, clean)) {
        locatedIndex = this.commits.length - 1
        break
      }
      steps++
      if (steps % YIELD_INTERVAL_STEPS === 0 || Date.now() - lastYield >= YIELD_INTERVAL_MS) {
        await yieldToEventLoop()
        lastYield = Date.now()
      }
    }

    if (locatedIndex >= 0) {
      await this.ensureCount(locatedIndex + tailBuffer + 1, signal)
    }

    return { commits: this.commits, locatedIndex }
  }
}

/**
 * Traverse commits across multiple branch tips simultaneously in descending committer timestamp order,
 * matching standard Git log behavior (git log --branches --tags --remotes HEAD).
 */
export async function walkMultiBranchLog({
  fs,
  cache,
  dir = '/',
  tips,
  limit,
  skip = 0,
  signal,
}: {
  fs: any
  cache?: any
  dir?: string
  tips: string[]
  limit: number
  skip?: number
  signal?: AbortSignal
}): Promise<RawCommitItem[]> {
  const session = new MultiBranchLogSession({ fs, cache, dir, tips })
  return await session.ensureCount(skip + limit + 1, signal)
}

/**
 * Fast ancestor search to compute ahead and behind commit counts between a local branch tip and its remote tracking tip.
 */
export async function computeBranchAheadBehind(
  fs: any,
  cache: any,
  dir: string,
  localTip: string,
  remoteTip: string,
  maxHops = 100
): Promise<{ ahead: number; behind: number } | null> {
  if (!localTip || !remoteTip) return null
  if (localTip === remoteTip) return { ahead: 0, behind: 0 }

  try {
    const localAncestors = new Set<string>()
    const localQueue = [localTip]
    let aheadCount = 0
    let foundRemoteInLocal = false

    while (localQueue.length > 0 && localAncestors.size < maxHops) {
      const cur = localQueue.shift()!
      if (cur === remoteTip) {
        foundRemoteInLocal = true
        break
      }
      if (localAncestors.has(cur)) continue
      localAncestors.add(cur)
      aheadCount++
      const c = await git.readCommit({ fs, cache, dir, oid: cur }).catch(() => null)
      if (c?.commit?.parent) {
        for (const p of c.commit.parent) {
          if (!localAncestors.has(p)) localQueue.push(p)
        }
      }
    }

    if (foundRemoteInLocal) {
      return { ahead: aheadCount, behind: 0 }
    }

    const remoteAncestors = new Set<string>()
    const remoteQueue = [remoteTip]
    let behindCount = 0
    let foundLocalInRemote = false

    while (remoteQueue.length > 0 && remoteAncestors.size < maxHops) {
      const cur = remoteQueue.shift()!
      if (cur === localTip) {
        foundLocalInRemote = true
        break
      }
      if (remoteAncestors.has(cur)) continue
      remoteAncestors.add(cur)
      behindCount++
      const c = await git.readCommit({ fs, cache, dir, oid: cur }).catch(() => null)
      if (c?.commit?.parent) {
        for (const p of c.commit.parent) {
          if (!remoteAncestors.has(p)) remoteQueue.push(p)
        }
      }
    }

    if (foundLocalInRemote) {
      return { ahead: 0, behind: behindCount }
    }

    return { ahead: aheadCount, behind: behindCount }
  } catch {
    return null
  }
}
