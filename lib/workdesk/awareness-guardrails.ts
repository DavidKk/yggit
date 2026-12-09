'use client'

/**
 * Zero-interference guardrails for proactive Workdesk delta probes and briefing generation.
 * Ensures background tabs remain idle, multiple tabs do not multiply requests, probes run
 * serially (concurrency = 1), and rate limits / errors trigger quiet exponential backoff.
 */

export const DEFAULT_AWARENESS_COOLDOWN_MS = 3 * 60 * 1000
export const MAX_AWARENESS_BACKOFF_MS = 30 * 60 * 1000
const LEASE_STORAGE_KEY = 'yggit.awareness.probe.state.v1'
const WEB_LOCK_NAME = 'yggit:awareness-probe'

export interface RepoProbeLeaseState {
  lastCheckedAt: number
  lastSignature?: string
  consecutiveFailures: number
  backoffUntil: number
}

const memoryLeaseMap = new Map<string, RepoProbeLeaseState>()
let activeQueueTail: Promise<void> = Promise.resolve()
let activeAbortController: AbortController | null = null

export function isAwarenessTabVisible(): boolean {
  if (typeof document === 'undefined') return true
  return document.visibilityState !== 'hidden'
}

function readLeaseStore(): Record<string, RepoProbeLeaseState> {
  const result: Record<string, RepoProbeLeaseState> = {}
  for (const [k, v] of memoryLeaseMap.entries()) {
    result[k] = v
  }
  if (typeof window === 'undefined') return result
  try {
    const raw = window.localStorage.getItem(LEASE_STORAGE_KEY)
    if (!raw) return result
    const parsed = JSON.parse(raw) as Record<string, RepoProbeLeaseState>
    if (parsed && typeof parsed === 'object') {
      return { ...parsed, ...result }
    }
  } catch {
    // Ignore storage quota or disabled localStorage
  }
  return result
}

function writeLeaseEntry(repoKey: string, state: RepoProbeLeaseState): void {
  memoryLeaseMap.set(repoKey, state)
  if (typeof window === 'undefined') return
  try {
    const all = readLeaseStore()
    all[repoKey] = state
    // Keep stored keys bounded
    const keys = Object.keys(all)
    if (keys.length > 40) {
      keys.sort((a, b) => (all[a]?.lastCheckedAt || 0) - (all[b]?.lastCheckedAt || 0))
      for (const stale of keys.slice(0, keys.length - 40)) {
        delete all[stale]
      }
    }
    window.localStorage.setItem(LEASE_STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Ignore storage quota errors
  }
}

export function getRepoProbeLease(repoKey: string): RepoProbeLeaseState | null {
  const all = readLeaseStore()
  return all[repoKey] || null
}

export function canRunRepoAwarenessProbe(repoKey: string, options?: { cooldownMs?: number; now?: number; force?: boolean }): boolean {
  if (!isAwarenessTabVisible()) return false
  if (options?.force) return true
  const now = options?.now ?? Date.now()
  const cooldownMs = options?.cooldownMs ?? DEFAULT_AWARENESS_COOLDOWN_MS
  const lease = getRepoProbeLease(repoKey)
  if (!lease) return true
  if (lease.backoffUntil > now) return false
  if (now - lease.lastCheckedAt < cooldownMs) return false
  return true
}

export function recordRepoProbeSuccess(repoKey: string, signature?: string, now: number = Date.now()): void {
  writeLeaseEntry(repoKey, {
    lastCheckedAt: now,
    ...(signature ? { lastSignature: signature } : {}),
    consecutiveFailures: 0,
    backoffUntil: 0,
  })
}

export function recordRepoProbeFailure(repoKey: string, cooldownMs: number = DEFAULT_AWARENESS_COOLDOWN_MS, now: number = Date.now()): number {
  const prev = getRepoProbeLease(repoKey)
  const failures = (prev?.consecutiveFailures ?? 0) + 1
  const backoffDelay = Math.min(MAX_AWARENESS_BACKOFF_MS, cooldownMs * Math.pow(2, failures - 1))
  writeLeaseEntry(repoKey, {
    lastCheckedAt: now,
    ...(prev?.lastSignature ? { lastSignature: prev.lastSignature } : {}),
    consecutiveFailures: failures,
    backoffUntil: now + backoffDelay,
  })
  return backoffDelay
}

export function abortActiveAwarenessProbe(): void {
  if (activeAbortController) {
    activeAbortController.abort()
    activeAbortController = null
  }
}

async function withSingleTabWebLock<T>(task: () => Promise<T>): Promise<{ acquired: boolean; value?: T }> {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { locks?: { request: <R>(name: string, options: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<R>) => Promise<R> } })
      : null
  if (!nav?.locks?.request) {
    return { acquired: true, value: await task() }
  }

  return await nav.locks.request(WEB_LOCK_NAME, { ifAvailable: true }, async (lock) => {
    if (!lock) {
      return { acquired: false }
    }
    return { acquired: true, value: await task() }
  })
}

/**
 * Executes a single serialized awareness probe with:
 * - hidden-tab early exit
 * - cooldown & exponential backoff check
 * - Web Lock single-tab deduplication
 * - AbortController preemption
 */
export async function runGuardedAwarenessProbe<T>(
  repoKey: string,
  task: (signal: AbortSignal) => Promise<{ result: T; signature?: string }>,
  options?: { cooldownMs?: number; force?: boolean }
): Promise<{ skipped: true; reason: 'hidden' | 'cooldown_or_backoff' | 'lock_busy' } | { skipped: false; result: T }> {
  if (!isAwarenessTabVisible()) {
    return { skipped: true, reason: 'hidden' }
  }
  if (!canRunRepoAwarenessProbe(repoKey, options)) {
    return { skipped: true, reason: 'cooldown_or_backoff' }
  }

  let outcome: { skipped: true; reason: 'hidden' | 'cooldown_or_backoff' | 'lock_busy' } | { skipped: false; result: T } = {
    skipped: true,
    reason: 'lock_busy',
  }

  const runPromise = activeQueueTail.then(async () => {
    if (!isAwarenessTabVisible()) {
      outcome = { skipped: true, reason: 'hidden' }
      return
    }
    if (!canRunRepoAwarenessProbe(repoKey, options)) {
      outcome = { skipped: true, reason: 'cooldown_or_backoff' }
      return
    }

    const lockResult = await withSingleTabWebLock(async () => {
      abortActiveAwarenessProbe()
      const controller = new AbortController()
      activeAbortController = controller
      try {
        const { result, signature } = await task(controller.signal)
        recordRepoProbeSuccess(repoKey, signature)
        return result
      } catch (err) {
        if (!controller.signal.aborted) {
          recordRepoProbeFailure(repoKey, options?.cooldownMs)
        }
        throw err
      } finally {
        if (activeAbortController === controller) {
          activeAbortController = null
        }
      }
    })

    if (!lockResult.acquired) {
      outcome = { skipped: true, reason: 'lock_busy' }
      return
    }
    outcome = { skipped: false, result: lockResult.value as T }
  })

  // Keep queue healthy even if an individual probe fails
  activeQueueTail = runPromise.catch(() => {})
  await runPromise
  return outcome
}

export function resetAwarenessGuardrailsForTest(): void {
  memoryLeaseMap.clear()
  abortActiveAwarenessProbe()
  activeQueueTail = Promise.resolve()
}
