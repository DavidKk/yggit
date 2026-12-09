/** @jest-environment jsdom */

import {
  DEFAULT_AWARENESS_COOLDOWN_MS,
  getRepoProbeLease,
  recordRepoProbeFailure,
  resetAwarenessGuardrailsForTest,
  runGuardedAwarenessProbe,
} from '@/lib/workdesk/awareness-guardrails'
import { buildDeltaBriefingPrompt, buildEdgeLightweightDelta, shouldSuppressProactiveBriefing } from '@/lib/workdesk/briefing-synthesis'
import { inspectClientDeltaSnapshot } from '@/lib/workdesk/delta-query'
import type { DeltaSkeletonL0 } from '@/lib/workdesk/delta-types'

describe('awareness-guardrails and briefing synthesis', () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')

  beforeEach(() => {
    window.localStorage.clear()
    resetAwarenessGuardrailsForTest()
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
  })

  afterEach(() => {
    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor)
    }
    resetAwarenessGuardrailsForTest()
  })

  it('skips probes cleanly when the browser tab is hidden', async () => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    const spy = jest.fn()
    const res = await runGuardedAwarenessProbe('edge:repo-1', spy)
    expect(res).toEqual({ skipped: true, reason: 'hidden' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('enforces cooldown after success and exponential backoff after failures', async () => {
    const ok = await runGuardedAwarenessProbe('local:repo-a', async () => ({
      result: 'done',
      signature: 'sig-1',
    }))
    expect(ok).toEqual({ skipped: false, result: 'done' })

    const second = await runGuardedAwarenessProbe('local:repo-a', async () => ({
      result: 'again',
    }))
    expect(second).toEqual({ skipped: true, reason: 'cooldown_or_backoff' })

    const delay1 = recordRepoProbeFailure('local:repo-b', DEFAULT_AWARENESS_COOLDOWN_MS, 1000)
    const delay2 = recordRepoProbeFailure('local:repo-b', DEFAULT_AWARENESS_COOLDOWN_MS, 2000)
    expect(delay2).toBe(delay1 * 2)
    expect(getRepoProbeLease('local:repo-b')?.consecutiveFailures).toBe(2)
  })

  it('respects Web Lock exclusivity across multiple open tabs', async () => {
    const originalLocks = (navigator as Navigator & { locks?: unknown }).locks
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: jest.fn(async (_name: string, _opts: unknown, cb: (lock: unknown) => Promise<unknown>) => cb(null)),
      },
    })

    const spy = jest.fn()
    const outcome = await runGuardedAwarenessProbe('edge:repo-lock', spy)
    expect(outcome).toEqual({ skipped: true, reason: 'lock_busy' })
    expect(spy).not.toHaveBeenCalled()

    Object.defineProperty(navigator, 'locks', { configurable: true, value: originalLocks })
  })

  it('handles EDGE lightweight snapshots cleanly and suppresses trivial briefing noise', () => {
    const bundle = buildEdgeLightweightDelta({
      repoKey: 'edge:demo',
      repoAlias: 'demo',
      workdeskHeadlines: [
        {
          itemId: 'item_sync_1',
          cardId: 'sync-default-branches',
          severity: 'warning',
          kind: 'sync',
          headline: 'main is behind upstream by 2 commits',
        },
      ],
      branches: [{ name: 'main', behind: 2, ahead: 0, tip: 'a1b2c3d4e5' }],
    })

    expect(shouldSuppressProactiveBriefing(bundle.skeleton)).toBe(false)

    // Deep commit/author queries in EDGE must explicitly state limitation instead of fabricating data
    const commitQuery = inspectClientDeltaSnapshot({
      snapshotId: bundle.skeleton.snapshotId,
      view: 'commits',
    })
    expect(commitQuery.ok).toBe(true)
    expect(commitQuery.unsupportedInEdge).toBe(true)

    const evidenceQuery = inspectClientDeltaSnapshot({
      snapshotId: bundle.skeleton.snapshotId,
      view: 'evidence',
      refOrFindingId: 'item_sync_1',
    })
    expect(evidenceQuery.ok).toBe(true)
    expect(evidenceQuery.total).toBe(1)

    const prompt = buildDeltaBriefingPrompt(bundle.skeleton, ['Always mention release blockers first.'])
    expect(prompt).toContain('yggit_inspect_delta_snapshot')
    expect(prompt).toContain('STRICTLY 1 to 2 short')
    expect(prompt).toContain('Always mention release blockers first.')

    const quietSkeleton: DeltaSkeletonL0 = {
      ...bundle.skeleton,
      isBaselineInit: false,
      totalCommits: 1,
      workdeskHeadlines: [],
      anomalies: [],
      groups: [],
    }
    expect(shouldSuppressProactiveBriefing(quietSkeleton)).toBe(true)
  })
})
