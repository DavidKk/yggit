import { clampBatchConcurrency, DEFAULT_PER_ORIGIN_CONCURRENCY, DEFAULT_QUEUE_STAGGER_MS } from '@/lib/workdesk/batch-queue-types'

export interface OriginQueueItemInput {
  id: string
  origin: string
  repoKey?: string
}

export interface OriginQueueProgress {
  completed: number
  total: number
  activeIds: string[]
  coolingOrigins: Array<{ origin: string; remainingSec: number }>
}

export interface OriginQueueItemOutcome<TResult> {
  id: string
  origin: string
  ok: boolean
  rateLimited?: boolean
  cooldownRemainingSec?: number
  result: TResult
}

export interface OriginQueueOptions<TItem extends OriginQueueItemInput, TResult> {
  items: readonly TItem[]
  concurrency?: number
  perOriginConcurrency?: number
  staggerMs?: number
  signal?: AbortSignal
  isOriginCoolingDown?: (origin: string) => number
  runItem: (item: TItem, index: number) => Promise<{ ok: boolean; rateLimited?: boolean; cooldownRemainingSec?: number; result: TResult }>
  onRateLimitedResult?: (item: TItem, remainingSec: number) => TResult
  onAbortedResult?: (item: TItem) => TResult
  onProgress?: (progress: OriginQueueProgress) => void
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Execute work items through an origin-balanced staggered concurrent queue.
 * - Global concurrency is clamped to [2, 4] (default 3).
 * - Per-origin active workers stay capped (default <= 2) and distinct origins interleave round-robin.
 * - Distinct physical repos serialize when sharing repoKey, and cooled-down origins pause remaining items cleanly.
 */
export async function executeOriginAwareQueue<TItem extends OriginQueueItemInput, TResult>(
  options: OriginQueueOptions<TItem, TResult>
): Promise<Array<OriginQueueItemOutcome<TResult>>> {
  const { items, signal, isOriginCoolingDown, runItem, onRateLimitedResult, onAbortedResult, onProgress } = options
  if (items.length === 0) return []

  const globalLimit = clampBatchConcurrency(options.concurrency)
  const perOriginLimit = Math.max(1, Math.min(globalLimit, options.perOriginConcurrency ?? DEFAULT_PER_ORIGIN_CONCURRENCY))
  const staggerMs = typeof options.staggerMs === 'number' && options.staggerMs >= 0 ? options.staggerMs : DEFAULT_QUEUE_STAGGER_MS

  // Build origin-indexed FIFO buckets in first-seen origin order for clean round-robin fairness.
  const buckets = new Map<string, Array<{ item: TItem; index: number }>>()
  items.forEach((item, index) => {
    const origin = item.origin || 'local'
    const bucket = buckets.get(origin)
    if (bucket) bucket.push({ item, index })
    else buckets.set(origin, [{ item, index }])
  })

  const originOrder = Array.from(buckets.keys())
  const outcomes: Array<OriginQueueItemOutcome<TResult> | undefined> = new Array(items.length)
  const activeIds = new Set<string>()
  const activeByOrigin = new Map<string, number>()
  const activeRepoKeys = new Set<string>()
  const frozenOrigins = new Map<string, number>()

  let completed = 0
  let cursor = 0
  let nextLaunchAt = 0

  const emitProgress = () => {
    if (!onProgress) return
    const coolingOrigins = Array.from(frozenOrigins.entries()).map(([origin, remainingSec]) => ({ origin, remainingSec }))
    onProgress({
      completed,
      total: items.length,
      activeIds: Array.from(activeIds),
      coolingOrigins,
    })
  }

  const countRemainingPending = (): number => {
    let total = 0
    for (const bucket of buckets.values()) total += bucket.length
    return total
  }

  const flushCooledBucket = (origin: string, remainingSec: number) => {
    if (!onRateLimitedResult) return
    frozenOrigins.set(origin, remainingSec)
    const bucket = buckets.get(origin)
    if (!bucket || bucket.length === 0) return
    while (bucket.length > 0) {
      const next = bucket.shift()!
      outcomes[next.index] = {
        id: next.item.id,
        origin,
        ok: false,
        rateLimited: true,
        cooldownRemainingSec: remainingSec,
        result: onRateLimitedResult(next.item, remainingSec),
      }
      completed += 1
    }
    emitProgress()
  }

  const popNextReadyTask = (): { item: TItem; index: number; origin: string } | null => {
    if (originOrder.length === 0) return null
    for (let step = 0; step < originOrder.length; step += 1) {
      const originIdx = (cursor + step) % originOrder.length
      const origin = originOrder[originIdx]
      const bucket = buckets.get(origin)
      if (!bucket || bucket.length === 0) continue

      const cooldown = frozenOrigins.get(origin) ?? isOriginCoolingDown?.(origin) ?? 0
      if (cooldown > 0) {
        if (onRateLimitedResult) {
          flushCooledBucket(origin, cooldown)
        }
        continue
      }

      const activeForOrigin = activeByOrigin.get(origin) ?? 0
      if (activeForOrigin >= perOriginLimit) continue

      const candidateIdx = bucket.findIndex(({ item }) => !item.repoKey || !activeRepoKeys.has(item.repoKey))
      if (candidateIdx === -1) continue

      const [picked] = bucket.splice(candidateIdx, 1)
      cursor = (originIdx + 1) % originOrder.length
      return { item: picked.item, index: picked.index, origin }
    }
    return null
  }

  const inFlight = new Set<Promise<void>>()

  const launchTask = async (task: { item: TItem; index: number; origin: string }) => {
    const { item, index, origin } = task
    activeIds.add(item.id)
    activeByOrigin.set(origin, (activeByOrigin.get(origin) ?? 0) + 1)
    if (item.repoKey) activeRepoKeys.add(item.repoKey)
    emitProgress()

    try {
      const out = await runItem(item, index)
      outcomes[index] = {
        id: item.id,
        origin,
        ok: out.ok,
        rateLimited: out.rateLimited,
        cooldownRemainingSec: out.cooldownRemainingSec,
        result: out.result,
      }
      if (out.rateLimited) {
        const cooldownSec = out.cooldownRemainingSec && out.cooldownRemainingSec > 0 ? out.cooldownRemainingSec : 60
        flushCooledBucket(origin, cooldownSec)
      }
    } finally {
      activeIds.delete(item.id)
      const nextOriginCount = (activeByOrigin.get(origin) ?? 1) - 1
      if (nextOriginCount <= 0) activeByOrigin.delete(origin)
      else activeByOrigin.set(origin, nextOriginCount)
      if (item.repoKey) activeRepoKeys.delete(item.repoKey)
      completed += 1
      emitProgress()
    }
  }

  while (!signal?.aborted) {
    while (inFlight.size < globalLimit && !signal?.aborted) {
      const next = popNextReadyTask()
      if (!next) break

      if (staggerMs > 0) {
        const waitMs = nextLaunchAt - Date.now()
        if (waitMs > 0) {
          await sleep(waitMs, signal)
          if (signal?.aborted) {
            buckets.get(next.origin)?.unshift({ item: next.item, index: next.index })
            break
          }
        }
        nextLaunchAt = Date.now() + staggerMs
      }

      const promise = launchTask(next).finally(() => {
        inFlight.delete(promise)
      })
      inFlight.add(promise)
    }

    if (inFlight.size > 0) {
      await Promise.race(inFlight)
      continue
    }

    if (countRemainingPending() === 0) break

    // Flush remaining tasks blocked only by frozen origin cooldowns if handler did not already flush them.
    let drainedAny = false
    for (const [origin, bucket] of buckets.entries()) {
      const cd = frozenOrigins.get(origin) ?? isOriginCoolingDown?.(origin) ?? 0
      if (bucket.length > 0 && cd > 0 && onRateLimitedResult) {
        flushCooledBucket(origin, cd)
        drainedAny = true
      }
    }
    if (!drainedAny) break
  }

  if (inFlight.size > 0) {
    await Promise.allSettled(inFlight)
  }

  if (signal?.aborted && onAbortedResult) {
    for (const [origin, bucket] of buckets.entries()) {
      while (bucket.length > 0) {
        const next = bucket.shift()!
        outcomes[next.index] = {
          id: next.item.id,
          origin,
          ok: false,
          result: onAbortedResult(next.item),
        }
      }
    }
  }

  return outcomes.filter((entry): entry is OriginQueueItemOutcome<TResult> => Boolean(entry))
}
