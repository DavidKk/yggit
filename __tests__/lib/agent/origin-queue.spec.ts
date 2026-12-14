import { executeOriginAwareQueue } from '@/lib/agent/origin-queue'

describe('executeOriginAwareQueue', () => {
  it('caps per-origin active concurrency and interleaves distinct origins', async () => {
    const items = [
      { id: 'a1', origin: 'git.a.com' },
      { id: 'a2', origin: 'git.a.com' },
      { id: 'a3', origin: 'git.a.com' },
      { id: 'b1', origin: 'git.b.com' },
      { id: 'b2', origin: 'git.b.com' },
    ]

    let activeTotal = 0
    let maxActiveTotal = 0
    const activeByOrigin = new Map<string, number>()
    const maxByOrigin = new Map<string, number>()
    const launchOrder: string[] = []

    const outcomes = await executeOriginAwareQueue({
      items,
      concurrency: 4,
      perOriginConcurrency: 2,
      staggerMs: 0,
      runItem: async (item) => {
        launchOrder.push(item.id)
        activeTotal += 1
        maxActiveTotal = Math.max(maxActiveTotal, activeTotal)
        const nextOrigin = (activeByOrigin.get(item.origin) ?? 0) + 1
        activeByOrigin.set(item.origin, nextOrigin)
        maxByOrigin.set(item.origin, Math.max(maxByOrigin.get(item.origin) ?? 0, nextOrigin))
        await new Promise((r) => setTimeout(r, 20))
        activeTotal -= 1
        activeByOrigin.set(item.origin, (activeByOrigin.get(item.origin) ?? 1) - 1)
        return { ok: true, result: item.id }
      },
    })

    expect(outcomes).toHaveLength(5)
    expect(outcomes.every((o) => o.ok)).toBe(true)
    expect(maxActiveTotal).toBeLessThanOrEqual(4)
    expect(maxByOrigin.get('git.a.com')).toBeLessThanOrEqual(2)
    expect(maxByOrigin.get('git.b.com')).toBeLessThanOrEqual(2)
    // Round-robin interleaving ensures git.b.com launches early instead of starving behind all git.a.com items
    expect(launchOrder.slice(0, 3)).toContain('b1')
  })

  it('serializes items sharing the same physical repoKey', async () => {
    const order: string[] = []
    let concurrentOnSameRepo = 0
    let maxConcurrentOnSameRepo = 0

    await executeOriginAwareQueue({
      items: [
        { id: 'wt-main', origin: 'git.a.com', repoKey: 'local:/repo' },
        { id: 'wt-feature', origin: 'git.a.com', repoKey: 'local:/repo' },
      ],
      concurrency: 3,
      staggerMs: 0,
      runItem: async (item) => {
        concurrentOnSameRepo += 1
        maxConcurrentOnSameRepo = Math.max(maxConcurrentOnSameRepo, concurrentOnSameRepo)
        order.push(`start:${item.id}`)
        await new Promise((r) => setTimeout(r, 15))
        order.push(`end:${item.id}`)
        concurrentOnSameRepo -= 1
        return { ok: true, result: item.id }
      },
    })

    expect(maxConcurrentOnSameRepo).toBe(1)
    expect(order).toEqual(['start:wt-main', 'end:wt-main', 'start:wt-feature', 'end:wt-feature'])
  })

  it('yields remaining items for a rate-limited origin while allowing other origins to finish', async () => {
    const executedIds: string[] = []
    const outcomes = await executeOriginAwareQueue({
      items: [
        { id: 'a1', origin: 'git.a.com' },
        { id: 'a2', origin: 'git.a.com' },
        { id: 'a3', origin: 'git.a.com' },
        { id: 'b1', origin: 'git.b.com' },
      ],
      concurrency: 3,
      perOriginConcurrency: 1,
      staggerMs: 0,
      onRateLimitedResult: (item, remainingSec) => `rate_limited:${item.id}:${remainingSec}`,
      runItem: async (item) => {
        executedIds.push(item.id)
        if (item.id === 'a1') {
          return { ok: false, rateLimited: true, cooldownRemainingSec: 45, result: '429' }
        }
        return { ok: true, result: `ok:${item.id}` }
      },
    })

    expect(executedIds).not.toContain('a2')
    expect(executedIds).not.toContain('a3')
    expect(executedIds).toContain('b1')
    expect(outcomes.find((o) => o.id === 'a2')?.result).toBe('rate_limited:a2:45')
    expect(outcomes.find((o) => o.id === 'b1')?.ok).toBe(true)
  })
})
