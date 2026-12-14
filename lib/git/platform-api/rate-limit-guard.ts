export class PlatformApiError extends Error {
  readonly code: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'RATE_LIMITED' | 'NOT_FOUND' | 'HTTP_ERROR' | 'NETWORK_ERROR'
  readonly status: number
  readonly retryAfterSec?: number
  readonly resetAt?: number

  constructor(
    message: string,
    options: {
      code: PlatformApiError['code']
      status?: number
      retryAfterSec?: number
      resetAt?: number
    }
  ) {
    super(message)
    this.name = 'PlatformApiError'
    this.code = options.code
    this.status = options.status ?? 0
    this.retryAfterSec = options.retryAfterSec
    this.resetAt = options.resetAt
  }
}

interface CachedResponseEntry<T = unknown> {
  etag?: string
  data: T
  expiresAt: number
}

const DEFAULT_CACHE_TTL_MS = 3 * 60_000
const MAX_CACHE_ENTRIES = 250
const DEFAULT_COOLDOWN_SEC = 60

const responseCache = new Map<string, CachedResponseEntry>()
const inFlightRequests = new Map<string, Promise<unknown>>()
const cooldownUntilByOrigin = new Map<string, number>()

export function scrubPlatformSecrets(message: string, secrets: Array<string | undefined>): string {
  let clean = message
  for (const secret of secrets) {
    const trimmed = secret?.trim()
    if (trimmed) {
      clean = clean.split(trimmed).join('[REDACTED]')
    }
  }
  return clean.replace(/(Bearer|PRIVATE-TOKEN)\s+[^\s,;]+/gi, '$1 [REDACTED]')
}

function parseCooldownSeconds(headers: Headers): number {
  const retryAfter = headers.get('retry-after')
  if (retryAfter) {
    const numeric = Number(retryAfter)
    if (Number.isFinite(numeric) && numeric > 0) return Math.min(Math.ceil(numeric), 3600)
    const dateMs = Date.parse(retryAfter)
    if (Number.isFinite(dateMs)) {
      const diffSec = Math.ceil((dateMs - Date.now()) / 1000)
      if (diffSec > 0) return Math.min(diffSec, 3600)
    }
  }
  const resetHeader = headers.get('x-ratelimit-reset')
  if (resetHeader) {
    const resetSec = Number(resetHeader)
    if (Number.isFinite(resetSec) && resetSec > 0) {
      const diffSec = Math.ceil(resetSec - Date.now() / 1000)
      if (diffSec > 0) return Math.min(diffSec, 3600)
    }
  }
  return DEFAULT_COOLDOWN_SEC
}

function setCachedEntry<T>(key: string, entry: CachedResponseEntry<T>): void {
  if (responseCache.has(key)) responseCache.delete(key)
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value
    if (oldestKey) responseCache.delete(oldestKey)
  }
  responseCache.set(key, entry)
}

export function getOriginCooldownRemainingSec(origin: string): number {
  const until = cooldownUntilByOrigin.get(origin)
  if (!until) return 0
  const remaining = Math.ceil((until - Date.now()) / 1000)
  if (remaining <= 0) {
    cooldownUntilByOrigin.delete(origin)
    return 0
  }
  return remaining
}

/**
 * Record an active rate-limit cooldown window (in seconds) for a remote origin host.
 */
export function setOriginCooldown(origin: string, seconds = DEFAULT_COOLDOWN_SEC): void {
  const normalized = origin.trim().toLowerCase()
  if (!normalized || normalized === 'local') return
  const boundedSec = Math.max(1, Math.min(Math.ceil(seconds), 3600))
  const nextUntil = Date.now() + boundedSec * 1000
  const prevUntil = cooldownUntilByOrigin.get(normalized) ?? 0
  if (nextUntil > prevUntil) {
    cooldownUntilByOrigin.set(normalized, nextUntil)
  }
}

export function clearPlatformApiCache(prefix?: string): void {
  if (!prefix) {
    responseCache.clear()
    inFlightRequests.clear()
    cooldownUntilByOrigin.clear()
    return
  }
  for (const key of responseCache.keys()) {
    if (key.startsWith(prefix)) responseCache.delete(key)
  }
}

async function throwForFailedResponse(params: { response: Response; origin: string; secretsToScrub: Array<string | undefined>; onUnauthorized?: () => void }): Promise<never> {
  const { response, origin, secretsToScrub, onUnauthorized } = params

  if (response.status === 401) {
    clearPlatformApiCache(`${origin}::`)
    onUnauthorized?.()
    throw new PlatformApiError('Platform API authentication rejected (401)', { code: 'UNAUTHENTICATED', status: 401 })
  }

  const rateRemaining = response.headers.get('x-ratelimit-remaining')
  if (response.status === 429 || (response.status === 403 && rateRemaining === '0')) {
    const retryAfterSec = parseCooldownSeconds(response.headers)
    const resetAt = Date.now() + retryAfterSec * 1000
    cooldownUntilByOrigin.set(origin, resetAt)
    throw new PlatformApiError(`Platform API rate limit exceeded (${response.status}), cooling down for ${retryAfterSec}s`, {
      code: 'RATE_LIMITED',
      status: response.status,
      retryAfterSec,
      resetAt,
    })
  }

  const rawText = await response.text().catch(() => '')
  const cleanText = scrubPlatformSecrets(rawText.slice(0, 240), secretsToScrub)

  if (response.status === 403) {
    const isScope = /insufficient_scope|scope|read_api|write|permission/i.test(cleanText)
    throw new PlatformApiError(isScope ? 'INSUFFICIENT_WRITE_SCOPE' : 'Platform API access forbidden (403)', {
      code: 'FORBIDDEN',
      status: 403,
    })
  }

  if (response.status === 404) {
    throw new PlatformApiError('Platform API resource not found (404)', { code: 'NOT_FOUND', status: 404 })
  }

  throw new PlatformApiError(`Platform API request failed (${response.status})${cleanText ? `: ${cleanText}` : ''}`, {
    code: 'HTTP_ERROR',
    status: response.status,
  })
}

export interface GuardedFetchOptions {
  origin: string
  url: string
  cacheKey: string
  headers?: Record<string, string>
  ttlMs?: number
  forceRefresh?: boolean
  secretsToScrub?: Array<string | undefined>
  onUnauthorized?: () => void
  timeoutMs?: number
}

/**
 * Perform guarded GET request with ETag conditional caching, 3m TTL reuse,
 * singleflight deduplication, and automatic Retry-After circuit breaking.
 */
export async function guardedPlatformGet<T>(options: GuardedFetchOptions): Promise<T> {
  const { origin, url, cacheKey, headers = {}, ttlMs = DEFAULT_CACHE_TTL_MS, forceRefresh = false, secretsToScrub = [], onUnauthorized, timeoutMs = 15_000 } = options

  const remainingCooldown = getOriginCooldownRemainingSec(origin)
  if (remainingCooldown > 0) {
    throw new PlatformApiError(`Platform API cooldown active for ${origin} (${remainingCooldown}s remaining)`, {
      code: 'RATE_LIMITED',
      status: 429,
      retryAfterSec: remainingCooldown,
      resetAt: Date.now() + remainingCooldown * 1000,
    })
  }

  const cached = responseCache.get(cacheKey) as CachedResponseEntry<T> | undefined
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data
  }

  const existingInFlight = inFlightRequests.get(cacheKey) as Promise<T> | undefined
  if (existingInFlight) return existingInFlight

  const requestTask = (async () => {
    const reqHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...headers,
    }
    if (cached?.etag) {
      reqHeaders['If-None-Match'] = cached.etag
    }

    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: reqHeaders,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      const msg = scrubPlatformSecrets(error instanceof Error ? error.message : 'Network error', secretsToScrub)
      throw new PlatformApiError(msg, { code: 'NETWORK_ERROR' })
    }

    if (response.status === 304 && cached) {
      const renewed: CachedResponseEntry<T> = {
        etag: response.headers.get('etag') || cached.etag,
        data: cached.data,
        expiresAt: Date.now() + ttlMs,
      }
      setCachedEntry(cacheKey, renewed)
      return cached.data
    }

    if (!response.ok) {
      return throwForFailedResponse({ response, origin, secretsToScrub, onUnauthorized })
    }

    const data = (await response.json()) as T
    const etag = response.headers.get('etag') || undefined
    setCachedEntry(cacheKey, {
      etag,
      data,
      expiresAt: Date.now() + ttlMs,
    })
    return data
  })().finally(() => {
    inFlightRequests.delete(cacheKey)
  })

  inFlightRequests.set(cacheKey, requestTask)
  return requestTask
}

/** Perform guarded write request (POST/PUT/PATCH/DELETE) respecting active origin cooldowns and secret redaction. */
export async function guardedPlatformMutate<T>(options: {
  origin: string
  url: string
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers?: Record<string, string>
  body?: unknown
  secretsToScrub?: Array<string | undefined>
  onUnauthorized?: () => void
  timeoutMs?: number
}): Promise<T> {
  const { origin, url, method, headers = {}, body, secretsToScrub = [], onUnauthorized, timeoutMs = 15_000 } = options

  const remainingCooldown = getOriginCooldownRemainingSec(origin)
  if (remainingCooldown > 0) {
    throw new PlatformApiError(`Platform API cooldown active for ${origin} (${remainingCooldown}s remaining)`, {
      code: 'RATE_LIMITED',
      status: 429,
      retryAfterSec: remainingCooldown,
      resetAt: Date.now() + remainingCooldown * 1000,
    })
  }

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const msg = scrubPlatformSecrets(error instanceof Error ? error.message : 'Network error', secretsToScrub)
    throw new PlatformApiError(msg, { code: 'NETWORK_ERROR' })
  }

  if (!response.ok) {
    return throwForFailedResponse({ response, origin, secretsToScrub, onUnauthorized })
  }

  if (response.status === 204) {
    return undefined as T
  }
  if (typeof response.text === 'function') {
    const text = await response.text()
    return (text ? JSON.parse(text) : undefined) as T
  }
  return (await response.json()) as T
}
