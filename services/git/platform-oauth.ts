import crypto from 'node:crypto'

import { isGitProxyPrivateAllowed } from '@/lib/git/cors-proxy'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { canUseDisk } from '@/lib/service-mode'
import { deleteLocalOAuthAppConfig, findLocalOAuthAppConfig, saveLocalOAuthAppConfig } from '@/services/git/oauth-app-store'
import { authorizeGitHostCredentialOnly, findLocalHostCredential } from '@/services/git/projects'

interface PendingOAuthSession {
  state: string
  provider: PlatformProvider
  origin: string
  host: string
  mode: 'local' | 'edge'
  clientId: string
  clientSecret?: string
  teamDelegated?: boolean
  returnTo?: string
  codeVerifier: string
  redirectUri: string
  createdAt: number
}

export interface PlatformOAuthStartResult {
  authorizeUrl: string
  callbackUrl: string
  state: string
}

export interface PlatformOAuthCallbackResult {
  ok: boolean
  mode: 'local' | 'edge'
  provider?: PlatformProvider
  host?: string
  origin?: string
  /** Populated only for `mode === 'edge'` so browser stores PAT in WebCrypto Vault (zero server persistence). */
  accessToken?: string
  username?: string
  teamDelegated?: boolean
  code?: string
  redirectUri?: string
  codeVerifier?: string
  returnTo?: string
  error?: string
}

const SESSION_TTL_MS = 5 * 60 * 1000
const MAX_PENDING_SESSIONS = 100
const pendingSessions = new Map<string, PendingOAuthSession>()

function cleanupExpiredSessions(now = Date.now()): void {
  for (const [key, item] of pendingSessions.entries()) {
    if (now - item.createdAt > SESSION_TTL_MS) {
      pendingSessions.delete(key)
    }
  }
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function createPkceChallenge(verifier: string): string {
  return base64Url(crypto.createHash('sha256').update(verifier).digest())
}

function assertSafeOAuthOrigin(rawOrigin: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawOrigin.trim())
  } catch {
    throw new Error('Invalid platform origin URL')
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
    throw new Error('Unsupported OAuth origin protocol or embedded credentials')
  }
  const hostname = parsed.hostname.toLowerCase()
  if (hostname === '169.254.169.254' || hostname === '100.100.100.200') {
    throw new Error('Metadata host is blocked for OAuth')
  }
  return parsed
}

export function resolveEnvOAuthDefaults(provider: PlatformProvider): { clientId?: string; clientSecret?: string } {
  if (provider === 'github') {
    return {
      clientId: process.env.YGGIT_GITHUB_OAUTH_CLIENT_ID?.trim() || undefined,
      clientSecret: process.env.YGGIT_GITHUB_OAUTH_CLIENT_SECRET?.trim() || undefined,
    }
  }
  return {
    clientId: process.env.YGGIT_GITLAB_OAUTH_CLIENT_ID?.trim() || undefined,
    clientSecret: process.env.YGGIT_GITLAB_OAUTH_CLIENT_SECRET?.trim() || undefined,
  }
}

export function getPlatformOAuthConfigInfo(params: { provider: PlatformProvider; requestOrigin: string; origin?: string; mode?: 'local' | 'edge' }): {
  provider: PlatformProvider
  clientIdConfigured: boolean
  defaultClientId?: string
  hasSavedClientSecret: boolean
  callbackUrl: string
} {
  const defaults = resolveEnvOAuthDefaults(params.provider)
  const cleanRequestOrigin = assertSafeOAuthOrigin(params.requestOrigin).origin
  const allowLocalApps = params.mode === 'local' && canUseDisk() && Boolean(params.origin)
  const saved = allowLocalApps && params.origin ? findLocalOAuthAppConfig(params.provider, assertSafeOAuthOrigin(params.origin).origin) : null
  const resolvedClientId = saved?.clientId || defaults.clientId
  return {
    provider: params.provider,
    clientIdConfigured: Boolean(resolvedClientId),
    defaultClientId: resolvedClientId,
    hasSavedClientSecret: Boolean((allowLocalApps && saved?.clientSecret) || defaults.clientSecret),
    callbackUrl: `${cleanRequestOrigin}/api/git/mr/oauth/callback`,
  }
}

export function clearPlatformOAuthAppConfig(params: { provider: PlatformProvider; origin: string; mode?: 'local' | 'edge' }): { cleared: boolean } {
  const safeTarget = assertSafeOAuthOrigin(params.origin)
  if (params.mode === 'local' && canUseDisk()) {
    return { cleared: deleteLocalOAuthAppConfig(params.provider, safeTarget.origin) }
  }
  return { cleared: false }
}

export function startPlatformOAuth(params: {
  provider: PlatformProvider
  origin: string
  host: string
  mode: 'local' | 'edge'
  requestOrigin: string
  clientId?: string
  clientSecret?: string
  clearSavedSecret?: boolean
  writeAccess?: boolean
  teamDelegated?: boolean
  returnTo?: string
}): PlatformOAuthStartResult {
  cleanupExpiredSessions()
  const safeTarget = assertSafeOAuthOrigin(params.origin)
  const safeCallbackOrigin = assertSafeOAuthOrigin(params.requestOrigin).origin
  const envDefaults = resolveEnvOAuthDefaults(params.provider)
  const localDiskAllowed = params.mode === 'local' && canUseDisk()
  const saved = localDiskAllowed ? findLocalOAuthAppConfig(params.provider, safeTarget.origin) : null
  const clientId = (params.clientId || saved?.clientId || envDefaults.clientId || '').trim()
  if (!clientId) {
    throw new Error('OAuth Client ID is required')
  }
  const clientSecret = params.clearSavedSecret ? undefined : (params.clientSecret || saved?.clientSecret || envDefaults.clientSecret || '').trim() || undefined
  if (localDiskAllowed) {
    saveLocalOAuthAppConfig({
      provider: params.provider,
      origin: safeTarget.origin,
      clientId,
      clientSecret: params.clientSecret?.trim() || undefined,
      clearSecret: Boolean(params.clearSavedSecret),
    })
  }

  const state = base64Url(crypto.randomBytes(24))
  const codeVerifier = base64Url(crypto.randomBytes(32))
  const codeChallenge = createPkceChallenge(codeVerifier)
  const callbackUrl = `${safeCallbackOrigin}/api/git/mr/oauth/callback`

  if (pendingSessions.size >= MAX_PENDING_SESSIONS) {
    const oldest = pendingSessions.keys().next().value
    if (oldest) pendingSessions.delete(oldest)
  }

  const safeReturnTo = typeof params.returnTo === 'string' && params.returnTo.startsWith('/') && !params.returnTo.startsWith('//') ? params.returnTo : undefined

  pendingSessions.set(state, {
    state,
    provider: params.provider,
    origin: safeTarget.origin,
    host: params.host,
    mode: params.mode,
    clientId,
    clientSecret,
    teamDelegated: Boolean(params.teamDelegated),
    ...(safeReturnTo ? { returnTo: safeReturnTo } : {}),
    codeVerifier,
    redirectUri: callbackUrl,
    createdAt: Date.now(),
  })

  if (params.provider === 'gitlab') {
    const authUrl = new URL(`${safeTarget.origin}/oauth/authorize`)
    authUrl.searchParams.set('client_id', clientId)
    authUrl.searchParams.set('redirect_uri', callbackUrl)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('scope', params.writeAccess ? 'api' : 'read_api')
    authUrl.searchParams.set('state', state)
    authUrl.searchParams.set('code_challenge', codeChallenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
    return { authorizeUrl: authUrl.toString(), callbackUrl, state }
  }

  const githubWebOrigin = safeTarget.hostname === 'github.com' ? 'https://github.com' : safeTarget.origin
  const authUrl = new URL(`${githubWebOrigin}/login/oauth/authorize`)
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', callbackUrl)
  authUrl.searchParams.set('scope', 'repo')
  authUrl.searchParams.set('state', state)
  authUrl.searchParams.set('code_challenge', codeChallenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  return { authorizeUrl: authUrl.toString(), callbackUrl, state }
}

export async function completePlatformOAuthCallback(params: { code?: string; state?: string; error?: string }): Promise<PlatformOAuthCallbackResult> {
  cleanupExpiredSessions()
  const rawState = (params.state || '').trim()
  const session = rawState ? pendingSessions.get(rawState) : undefined
  if (rawState) pendingSessions.delete(rawState)

  if (!session) {
    return { ok: false, mode: 'local', error: 'OAuth session expired or invalid state' }
  }
  if (params.error) {
    return {
      ok: false,
      mode: session.mode,
      provider: session.provider,
      host: session.host,
      origin: session.origin,
      returnTo: session.returnTo,
      error: params.error,
    }
  }
  const code = (params.code || '').trim()
  if (!code) {
    return {
      ok: false,
      mode: session.mode,
      provider: session.provider,
      host: session.host,
      origin: session.origin,
      returnTo: session.returnTo,
      error: 'Missing authorization code',
    }
  }

  if (session.teamDelegated) {
    return {
      ok: true,
      teamDelegated: true,
      mode: session.mode,
      provider: session.provider,
      host: session.host,
      origin: session.origin,
      code,
      redirectUri: session.redirectUri,
      codeVerifier: session.codeVerifier,
      returnTo: session.returnTo,
    }
  }

  const tokenEndpoint =
    session.provider === 'gitlab'
      ? `${session.origin}/oauth/token`
      : session.origin === 'https://github.com'
        ? 'https://github.com/login/oauth/access_token'
        : `${session.origin}/login/oauth/access_token`

  const form = new URLSearchParams({
    client_id: session.clientId,
    code,
    redirect_uri: session.redirectUri,
    code_verifier: session.codeVerifier,
  })
  if (session.provider === 'gitlab') {
    form.set('grant_type', 'authorization_code')
  }
  if (session.clientSecret) {
    form.set('client_secret', session.clientSecret)
  }

  let tokenRes: Response
  try {
    const safeTokenUrl = await assertSafeOutboundUrl(tokenEndpoint, { allowLan: isGitProxyPrivateAllowed() })
    tokenRes = await fetch(safeTokenUrl.toString(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    return {
      ok: false,
      mode: session.mode,
      provider: session.provider,
      host: session.host,
      origin: session.origin,
      returnTo: session.returnTo,
      error: err instanceof Error ? err.message : 'Token exchange request failed',
    }
  }
  const tokenJson = (await tokenRes.json().catch(() => null)) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    error?: string
    error_description?: string
  } | null
  const accessToken = tokenJson?.access_token?.trim()
  const refreshToken = tokenJson?.refresh_token?.trim()
  const expiresAt = typeof tokenJson?.expires_in === 'number' && tokenJson.expires_in > 0 ? Date.now() + tokenJson.expires_in * 1000 : undefined
  if (!tokenRes.ok || !accessToken) {
    return {
      ok: false,
      mode: session.mode,
      provider: session.provider,
      host: session.host,
      origin: session.origin,
      returnTo: session.returnTo,
      error: tokenJson?.error_description || tokenJson?.error || `Token exchange failed (${tokenRes.status})`,
    }
  }

  if (session.mode === 'local') {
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
      ok: true,
      mode: 'local',
      provider: session.provider,
      host: session.host,
      origin: session.origin,
      username: saved.label,
      returnTo: session.returnTo,
    }
  }

  return {
    ok: true,
    mode: 'edge',
    provider: session.provider,
    host: session.host,
    origin: session.origin,
    accessToken,
    returnTo: session.returnTo,
  }
}

const inFlightGitLabRefresh = new Map<string, Promise<string | null>>()

/** Refresh an expired GitLab OAuth access token using the stored `refresh_token`, deduplicated per origin. */
export async function refreshGitLabOAuthCredential(originUrl: string): Promise<string | null> {
  const origin = originUrl.trim().replace(/\/$/, '')
  const existingTask = inFlightGitLabRefresh.get(origin)
  if (existingTask) return await existingTask

  const task = (async (): Promise<string | null> => {
    const cred = findLocalHostCredential('gitlab', origin)
    const refreshToken = cred?.refreshToken?.trim()
    const defaults = resolveEnvOAuthDefaults('gitlab')
    const saved = canUseDisk() ? findLocalOAuthAppConfig('gitlab', origin) : null
    const clientId = saved?.clientId || defaults.clientId
    const clientSecret = saved?.clientSecret || defaults.clientSecret
    if (!refreshToken || !clientId) return null

    const form = new URLSearchParams({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    })
    if (clientSecret) {
      form.set('client_secret', clientSecret)
    }

    try {
      const safeTokenUrl = await assertSafeOutboundUrl(`${origin}/oauth/token`, { allowLan: isGitProxyPrivateAllowed() })
      const res = await fetch(safeTokenUrl.toString(), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      const json = (await res.json().catch(() => null)) as {
        access_token?: string
        refresh_token?: string
        expires_in?: number
      } | null
      const nextAccess = json?.access_token?.trim()
      if (!res.ok || !nextAccess) return null
      const nextRefresh = json?.refresh_token?.trim() || refreshToken
      const nextExpiresAt = typeof json?.expires_in === 'number' && json.expires_in > 0 ? Date.now() + json.expires_in * 1000 : undefined
      await authorizeGitHostCredentialOnly({
        host: 'gitlab',
        baseUrl: origin,
        token: nextAccess,
        refreshToken: nextRefresh,
        expiresAt: nextExpiresAt,
        authMethod: 'oauth',
      })
      clearPlatformApiCache(`${origin}::`)
      return nextAccess
    } catch {
      return null
    }
  })().finally(() => {
    inFlightGitLabRefresh.delete(origin)
  })

  inFlightGitLabRefresh.set(origin, task)
  return await task
}
