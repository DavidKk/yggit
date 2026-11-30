interface RateBucket {
  lastAttemptAt: number
  windowStartAt: number
  attemptsInWindow: number
}

const RATE_BUCKETS = new Map<string, RateBucket>()
const DEFAULT_MIN_INTERVAL_MS = 1000
const DEFAULT_WINDOW_MS = 60_000
const DEFAULT_MAX_ATTEMPTS = 10

export interface AuthRateLimitResult {
  allowed: boolean
  retryAfterSeconds: number
}

function getClientKey(request: Request, scope: string): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const realIp = request.headers.get('x-real-ip')?.trim()
  const clientIp = forwarded || realIp || 'local'
  return `${scope}:${clientIp}`
}

/** Enforce per-client cooldown (`>= 1s` between attempts) and burst cap to prevent automated risk-control triggers. */
export function enforceAuthRateLimit(key: string, options?: { minIntervalMs?: number; windowMs?: number; maxAttempts?: number; now?: number }): AuthRateLimitResult {
  const now = options?.now ?? Date.now()
  const minIntervalMs = options?.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS
  const windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS
  const maxAttempts = options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS

  if (RATE_BUCKETS.size > 5000) {
    for (const [bucketKey, bucket] of RATE_BUCKETS.entries()) {
      if (now - bucket.windowStartAt > windowMs) {
        RATE_BUCKETS.delete(bucketKey)
      }
    }
  }

  const existing = RATE_BUCKETS.get(key)
  if (!existing || now - existing.windowStartAt >= windowMs) {
    RATE_BUCKETS.set(key, { lastAttemptAt: now, windowStartAt: now, attemptsInWindow: 1 })
    return { allowed: true, retryAfterSeconds: 0 }
  }

  const sinceLast = now - existing.lastAttemptAt
  if (sinceLast < minIntervalMs) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((minIntervalMs - sinceLast) / 1000)) }
  }

  if (existing.attemptsInWindow >= maxAttempts) {
    const remainingMs = windowMs - (now - existing.windowStartAt)
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) }
  }

  existing.lastAttemptAt = now
  existing.attemptsInWindow += 1
  return { allowed: true, retryAfterSeconds: 0 }
}

export function checkRequestAuthRateLimit(request: Request, scope: 'login' | 'signet-start'): AuthRateLimitResult {
  if (process.env.NODE_ENV === 'test') {
    return { allowed: true, retryAfterSeconds: 0 }
  }
  return enforceAuthRateLimit(getClientKey(request, scope))
}

export function resetAuthRateLimitForTests(): void {
  RATE_BUCKETS.clear()
}
