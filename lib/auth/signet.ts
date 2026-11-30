import crypto from 'node:crypto'

import { assertSafeOutboundUrl } from '@/lib/security/ssrf'

import { getOrCreateSessionSecret } from './sqlite-store'

export const SIGNET_STATE_COOKIE_NAME = 'yggit_signet_state'
const SIGNET_STATE_MAX_AGE_SECONDS = 10 * 60

export interface SignetStatePayload {
  state: string
  returnTo: string
  rememberMe: boolean
  exp: number
}

export interface SignetVerifyData {
  access_token?: string
  user?: {
    sub?: string
    username?: string
    preferred_username?: string
    email?: string
    authenticated?: boolean
  }
  claims?: Record<string, unknown>
}

export function sanitizeLocalRedirect(value: string | null | undefined, fallback = '/git'): string {
  if (!value) return fallback
  try {
    const decoded = decodeURIComponent(value)
    if (!decoded.startsWith('/') || decoded.startsWith('//')) return fallback
    if (decoded === '/login' || decoded === '/setup') return fallback
    return decoded
  } catch {
    return fallback
  }
}

function signStateData(encoded: string): string {
  const hmac = crypto.createHmac('sha256', getOrCreateSessionSecret())
  hmac.update(encoded)
  return hmac.digest('base64url')
}

export function encodeSignedSignetState(payload: Omit<SignetStatePayload, 'exp'>): string {
  const full: SignetStatePayload = {
    ...payload,
    returnTo: sanitizeLocalRedirect(payload.returnTo),
    exp: Date.now() + SIGNET_STATE_MAX_AGE_SECONDS * 1000,
  }
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url')
  const sig = signStateData(encoded)
  return `${encoded}.${sig}`
}

export function decodeSignedSignetState(raw: string | undefined): SignetStatePayload | null {
  if (!raw) return null
  const [encoded, sig] = raw.split('.')
  if (!encoded || !sig) return null

  const expectedSig = signStateData(encoded)
  const a = Buffer.from(sig)
  const b = Buffer.from(expectedSig)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SignetStatePayload>
    if (typeof parsed.state !== 'string' || typeof parsed.returnTo !== 'string' || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null
    }
    return {
      state: parsed.state,
      returnTo: sanitizeLocalRedirect(parsed.returnTo),
      rememberMe: Boolean(parsed.rememberMe),
      exp: parsed.exp,
    }
  } catch {
    return null
  }
}

export function createSignetStateCookieHeader(payload: Omit<SignetStatePayload, 'exp'>, isHttps: boolean): string {
  const value = encodeSignedSignetState(payload)
  const securePart = isHttps ? '; Secure' : ''
  return `${SIGNET_STATE_COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SIGNET_STATE_MAX_AGE_SECONDS}${securePart}`
}

export function clearSignetStateCookieHeader(): string {
  return `${SIGNET_STATE_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export async function buildSignetAuthorizeUrl(params: { signetOrigin: string; callbackUrl: string; state: string }): Promise<string> {
  const safeOrigin = await assertSafeOutboundUrl(params.signetOrigin)
  const url = new URL('/login', safeOrigin.origin)
  url.searchParams.set('redirectUrl', params.callbackUrl)
  url.searchParams.set('state', params.state)
  return url.toString()
}

export function parseSignetCallbackQuery(urlString: string): { token: string | null; state: string | null } {
  try {
    const u = new URL(urlString, 'http://localhost')
    return {
      token: u.searchParams.get('token')?.trim() || null,
      state: u.searchParams.get('state')?.trim() || null,
    }
  } catch {
    return { token: null, state: null }
  }
}

/** Verify a short-lived Signet callback token directly via `POST <signetOrigin>/api/auth/verify`. */
export async function verifySignetTokenAtCenter(params: {
  signetOrigin: string
  token: string
  audience: string
  fetchImpl?: typeof fetch
}): Promise<{ sub: string; username: string; displayName: string; email?: string; raw: SignetVerifyData }> {
  const safeOrigin = await assertSafeOutboundUrl(params.signetOrigin, {
    failClosedDns: !params.fetchImpl,
  })
  const verifyUrl = new URL('/api/auth/verify', safeOrigin.origin).toString()
  const fetchFn = params.fetchImpl ?? fetch

  const res = await fetchFn(verifyUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      token: params.token,
      audience: params.audience || 'yggit',
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })

  if (!res.ok) {
    throw new Error(`Signet verification HTTP error (${res.status})`)
  }

  const envelope = (await res.json()) as {
    code?: number
    message?: string
    data?: SignetVerifyData
  }
  if (!envelope || envelope.code !== 0 || !envelope.data) {
    throw new Error(envelope?.message || 'Signet token verification failed')
  }

  const user = envelope.data.user
  const claims = envelope.data.claims
  const usernameCandidate =
    (typeof user?.preferred_username === 'string' && user.preferred_username.trim()) ||
    (typeof user?.username === 'string' && user.username.trim()) ||
    (typeof claims?.preferred_username === 'string' && claims.preferred_username.trim()) ||
    (typeof claims?.username === 'string' && claims.username.trim()) ||
    (typeof user?.email === 'string' && user.email.trim()) ||
    (typeof claims?.email === 'string' && claims.email.trim()) ||
    (typeof user?.sub === 'string' && user.sub.trim()) ||
    'signet-user'

  const email = (typeof user?.email === 'string' && user.email.trim()) || (typeof claims?.email === 'string' && claims.email.trim()) || undefined
  const cleanUsername = usernameCandidate
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '_')
    .slice(0, 64)
  const sub = (typeof user?.sub === 'string' && user.sub.trim()) || cleanUsername

  return {
    sub,
    username: cleanUsername.length >= 2 ? cleanUsername : `u_${cleanUsername}`,
    displayName: usernameCandidate,
    ...(email ? { email } : {}),
    raw: envelope.data,
  }
}
