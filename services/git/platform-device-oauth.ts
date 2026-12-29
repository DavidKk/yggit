import crypto from 'node:crypto'

import { isGitProxyPrivateAllowed } from '@/lib/git/cors-proxy'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import { classifyCredentialSource, findManagedOAuthProvider, normalizePlatformOriginInput, type PersonalPlatformCredentialSummary } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { canUseDisk } from '@/lib/service-mode'
import { deleteLocalOAuthAppConfig, findLocalOAuthAppConfig } from '@/services/git/oauth-app-store'
import { resolveEnvOAuthDefaults } from '@/services/git/platform-oauth'
import { authorizeGitHostCredentialOnly, listStoredCredentialMetadata, revokeGitHostCredential } from '@/services/git/projects'
import { resolveEffectiveManagedOAuthProviders } from '@/services/team/client-binding'

interface PendingDeviceSession {
  sessionId: string
  provider: PlatformProvider
  origin: string
  host: string
  mode: 'local' | 'edge'
  clientId: string
  deviceCode: string
  intervalSec: number
  nextPollAt: number
  expiresAt: number
}

export type StartDeviceFlowResult =
  | {
      kind: 'device'
      sessionId: string
      userCode: string
      verificationUri: string
      verificationUriComplete?: string
      expiresIn: number
      interval: number
    }
  | {
      kind: 'fallback_pkce'
      clientId: string
    }

export type PollDeviceFlowResult =
  | { status: 'pending'; interval: number }
  | { status: 'expired' }
  | { status: 'denied' }
  | {
      status: 'authorized'
      mode: 'local' | 'edge'
      provider: PlatformProvider
      origin: string
      host: string
      username: string
      /** Populated ONLY when `mode === 'edge'` so the browser seals the token into WebCrypto Vault with zero server persistence. */
      accessToken?: string
    }

const MAX_DEVICE_SESSIONS = 100
const MAX_DEVICE_TTL_MS = 15 * 60 * 1000
const pendingDeviceSessions = new Map<string, PendingDeviceSession>()

function cleanupExpiredDeviceSessions(now = Date.now()): void {
  for (const [id, session] of pendingDeviceSessions.entries()) {
    if (now >= session.expiresAt) {
      pendingDeviceSessions.delete(id)
    }
  }
}

/** Return sanitized personal platform credentials for `/settings/auth` (never exposes `token` or `refreshToken`). */
export function listLocalPlatformCredentials(): PersonalPlatformCredentialSummary[] {
  if (!canUseDisk()) return []
  const definitions = resolveEffectiveManagedOAuthProviders()
  return listStoredCredentialMetadata().map((item): PersonalPlatformCredentialSummary => {
    let host = item.baseUrl
    try {
      host = new URL(item.baseUrl).host.toLowerCase()
    } catch {
      // Fallback to raw baseUrl
    }
    return {
      provider: item.host,
      origin: item.baseUrl,
      host,
      username: item.username,
      authMethod: item.authMethod,
      source: classifyCredentialSource(item.baseUrl, definitions),
      updatedAt: item.updatedAt,
      expiresAt: item.expiresAt,
      hasRefreshToken: item.hasRefreshToken,
    }
  })
}

/** Revoke a personal platform credential and clear remembered OAuth app cache + OpenAPI caches for an origin. */
export function revokeLocalPlatformAuthorization(params: { provider?: PlatformProvider; origin: string }): { ok: true; removed: boolean } {
  const { origin } = normalizePlatformOriginInput(params.origin, params.provider)
  const res = revokeGitHostCredential({ host: params.provider, baseUrl: origin })
  if (params.provider) {
    deleteLocalOAuthAppConfig(params.provider, origin)
  } else {
    deleteLocalOAuthAppConfig('github', origin)
    deleteLocalOAuthAppConfig('gitlab', origin)
  }
  clearPlatformApiCache(`${origin}::`)
  return res
}

/** Probe `/user` or `/api/v4/user` to verify a token and return the authenticated username without persisting to disk. */
export async function verifyPlatformTokenUser(params: { provider: PlatformProvider; origin: string; token: string }): Promise<{ origin: string; host: string; username: string }> {
  const cleanToken = params.token.trim()
  if (!cleanToken) throw new Error('Access Token is required')
  const { origin, host } = normalizePlatformOriginInput(params.origin, params.provider)

  const probeEndpoint = params.provider === 'gitlab' ? `${origin}/api/v4/user` : origin === 'https://github.com' ? 'https://api.github.com/user' : `${origin}/api/v3/user`

  const safeUrl = await assertSafeOutboundUrl(probeEndpoint, { allowLan: isGitProxyPrivateAllowed() })
  const headers: Record<string, string> =
    params.provider === 'gitlab'
      ? {
          Authorization: `Bearer ${cleanToken}`,
          Accept: 'application/json',
          'User-Agent': 'yggdrasil',
        }
      : {
          Authorization: `Bearer ${cleanToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'yggdrasil',
        }

  const res = await fetch(safeUrl.toString(), {
    method: 'GET',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error('Authentication rejected by platform (401/403). Verify Access Token and scopes.')
    }
    throw new Error(`Platform verification failed (${res.status})`)
  }

  const json = (await res.json().catch(() => null)) as { login?: string; username?: string } | null
  const username = (json?.login || json?.username || '').trim()
  if (!username) {
    throw new Error('Platform response did not include an authenticated username')
  }
  return { origin, host, username }
}

function resolveEffectiveClientId(params: {
  provider: PlatformProvider
  origin: string
  mode: 'local' | 'edge'
  explicitClientId?: string
  explicitOAuthFlow?: 'device' | 'pkce' | 'auto'
}): {
  clientId: string
  oauthFlow: 'device' | 'pkce' | 'auto'
} {
  const definitions = canUseDisk() ? resolveEffectiveManagedOAuthProviders() : undefined
  const managed = findManagedOAuthProvider(params.origin, definitions)
  const envDefaults = resolveEnvOAuthDefaults(params.provider)
  const localSaved = params.mode === 'local' && canUseDisk() ? findLocalOAuthAppConfig(params.provider, params.origin) : null
  const clientId = (params.explicitClientId?.trim() || managed?.clientId || localSaved?.clientId || (managed?.source === 'builtin' ? envDefaults.clientId : undefined) || '').trim()

  if (!clientId) {
    throw new Error(`OAuth Client ID is not configured for ${params.origin}`)
  }
  return { clientId, oauthFlow: params.explicitOAuthFlow || managed?.oauthFlow || 'device' }
}

/** Initiate an RFC 8628 OAuth 2.0 Device Authorization flow for GitHub or GitLab (auto-falling back to PKCE on GitLab <17.2). */
export async function startPlatformDeviceFlow(params: {
  provider: PlatformProvider
  origin: string
  mode: 'local' | 'edge'
  clientId?: string
  oauthFlow?: 'device' | 'pkce' | 'auto'
}): Promise<StartDeviceFlowResult> {
  cleanupExpiredDeviceSessions()
  const { origin, host } = normalizePlatformOriginInput(params.origin, params.provider)
  const { clientId, oauthFlow } = resolveEffectiveClientId({
    provider: params.provider,
    origin,
    mode: params.mode,
    explicitClientId: params.clientId,
    explicitOAuthFlow: params.oauthFlow,
  })

  if (oauthFlow === 'pkce') {
    return { kind: 'fallback_pkce', clientId }
  }

  const endpoint =
    params.provider === 'gitlab' ? `${origin}/oauth/authorize_device` : origin === 'https://github.com' ? 'https://github.com/login/device/code' : `${origin}/login/device/code`

  const scope = params.provider === 'gitlab' ? 'api write_repository' : 'repo read:user'
  const safeEndpoint = await assertSafeOutboundUrl(endpoint, { allowLan: isGitProxyPrivateAllowed() })
  const form = new URLSearchParams({ client_id: clientId, scope })

  const res = await fetch(safeEndpoint.toString(), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'yggdrasil',
    },
    body: form.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string; error_description?: string } | null
    // Self-hosted GitLab < 17.2 does not expose `/oauth/authorize_device`; fall back to secretless S256 PKCE seamlessly.
    if (params.provider === 'gitlab' && (res.status === 404 || res.status === 405 || errBody?.error === 'unsupported_grant_type')) {
      return { kind: 'fallback_pkce', clientId }
    }
    throw new Error(errBody?.error_description || errBody?.error || `Device flow initiation failed (${res.status})`)
  }

  const data = (await res.json().catch(() => null)) as {
    device_code?: string
    user_code?: string
    verification_uri?: string
    verification_url?: string
    verification_uri_complete?: string
    expires_in?: number
    interval?: number
    error?: string
    error_description?: string
  } | null

  if (data?.error) {
    if (params.provider === 'gitlab' && data.error === 'unsupported_grant_type') {
      return { kind: 'fallback_pkce', clientId }
    }
    throw new Error(data.error_description || data.error)
  }

  const deviceCode = data?.device_code?.trim() || ''
  const userCode = data?.user_code?.trim() || ''
  const verificationUri = (data?.verification_uri || data?.verification_url || '').trim()
  if (!deviceCode || !userCode || !verificationUri) {
    throw new Error('Invalid device authorization response from platform')
  }

  const expiresIn = Math.max(60, Math.min(Number(data?.expires_in) || 900, MAX_DEVICE_TTL_MS / 1000))
  const intervalSec = Math.max(3, Math.min(Number(data?.interval) || 5, 30))
  const sessionId = crypto.randomBytes(24).toString('hex')
  const now = Date.now()

  if (pendingDeviceSessions.size >= MAX_DEVICE_SESSIONS) {
    const oldestKey = pendingDeviceSessions.keys().next().value
    if (oldestKey) pendingDeviceSessions.delete(oldestKey)
  }

  pendingDeviceSessions.set(sessionId, {
    sessionId,
    provider: params.provider,
    origin,
    host,
    mode: params.mode,
    clientId,
    deviceCode,
    intervalSec,
    nextPollAt: now + intervalSec * 1000,
    expiresAt: now + expiresIn * 1000,
  })

  return {
    kind: 'device',
    sessionId,
    userCode,
    verificationUri,
    verificationUriComplete: data?.verification_uri_complete?.trim() || undefined,
    expiresIn,
    interval: intervalSec,
  }
}

/** Poll an active RFC 8628 Device Flow session and persist/return the resulting credential upon user approval. */
export async function pollPlatformDeviceFlow(sessionId: string): Promise<PollDeviceFlowResult> {
  cleanupExpiredDeviceSessions()
  const cleanId = sessionId.trim()
  const session = cleanId ? pendingDeviceSessions.get(cleanId) : undefined
  if (!session) {
    return { status: 'expired' }
  }

  const now = Date.now()
  if (now < session.nextPollAt - 500) {
    return { status: 'pending', interval: session.intervalSec }
  }
  session.nextPollAt = now + session.intervalSec * 1000

  const tokenEndpoint =
    session.provider === 'gitlab'
      ? `${session.origin}/oauth/token`
      : session.origin === 'https://github.com'
        ? 'https://github.com/login/oauth/access_token'
        : `${session.origin}/login/oauth/access_token`

  const safeTokenUrl = await assertSafeOutboundUrl(tokenEndpoint)
  const form = new URLSearchParams({
    client_id: session.clientId,
    device_code: session.deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  })

  const res = await fetch(safeTokenUrl.toString(), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'yggdrasil',
    },
    body: form.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })

  const body = (await res.json().catch(() => null)) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    error?: string
    error_description?: string
  } | null

  const errCode = body?.error?.trim() || ''
  if (errCode === 'authorization_pending') {
    return { status: 'pending', interval: session.intervalSec }
  }
  if (errCode === 'slow_down') {
    session.intervalSec = Math.min(session.intervalSec + 5, 60)
    session.nextPollAt = Date.now() + session.intervalSec * 1000
    return { status: 'pending', interval: session.intervalSec }
  }
  if (errCode === 'expired_token') {
    pendingDeviceSessions.delete(cleanId)
    return { status: 'expired' }
  }
  if (errCode === 'access_denied') {
    pendingDeviceSessions.delete(cleanId)
    return { status: 'denied' }
  }

  const accessToken = body?.access_token?.trim() || ''
  if (!res.ok || !accessToken) {
    pendingDeviceSessions.delete(cleanId)
    throw new Error(body?.error_description || errCode || `Device token poll failed (${res.status})`)
  }

  pendingDeviceSessions.delete(cleanId)
  const refreshToken = body?.refresh_token?.trim() || undefined
  const expiresAt = typeof body?.expires_in === 'number' && body.expires_in > 0 ? Date.now() + body.expires_in * 1000 : undefined

  if (session.mode === 'local' && canUseDisk()) {
    const saved = await authorizeGitHostCredentialOnly({
      host: session.provider,
      baseUrl: session.origin,
      token: accessToken,
      refreshToken,
      expiresAt,
      authMethod: 'oauth',
    })
    clearPlatformApiCache(`${session.origin}::`)
    return {
      status: 'authorized',
      mode: 'local',
      provider: session.provider,
      origin: session.origin,
      host: session.host,
      username: saved.label,
    }
  }

  const verified = await verifyPlatformTokenUser({
    provider: session.provider,
    origin: session.origin,
    token: accessToken,
  })
  return {
    status: 'authorized',
    mode: 'edge',
    provider: session.provider,
    origin: session.origin,
    host: session.host,
    username: verified.username,
    accessToken,
  }
}
