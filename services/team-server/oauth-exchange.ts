import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import type { TeamUserSummary } from '@/lib/team/types'

import type { TeamAuthAndConfigStore } from './auth-store'
import { sealTeamSecret } from './crypto-vault'
import type { TeamDbClient } from './db'

interface HandleTeamOAuthExchangeParams {
  request: Request
  caller: TeamUserSummary
  db: TeamDbClient
  authStore: TeamAuthAndConfigStore
  jsonRes: (status: number, body: unknown) => Response
}

/**
 * Confidential / PKCE OAuth authorization-code exchange on Headless Team Server (`POST /api/team/oauth/exchange`).
 * Keeps `clientSecret` sealed on the Team Server (never sent to browsers or Edge Web servers) and
 * automatically stores the resulting per-user OAuth token in `user_platform_credentials`.
 */
export async function handleTeamOAuthExchangeRoute({ request, caller, db, authStore, jsonRes }: HandleTeamOAuthExchangeParams): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    origin?: unknown
    code?: unknown
    redirectUri?: unknown
    codeVerifier?: unknown
  } | null

  const rawOrigin = typeof body?.origin === 'string' ? body.origin.trim() : ''
  const code = typeof body?.code === 'string' ? body.code.trim() : ''
  const redirectUri = typeof body?.redirectUri === 'string' ? body.redirectUri.trim() : ''
  const codeVerifier = typeof body?.codeVerifier === 'string' ? body.codeVerifier.trim() : ''

  if (!rawOrigin || !code || !redirectUri) {
    return jsonRes(400, { ok: false, error: 'origin, code, and redirectUri are required' })
  }

  let providerConfig: Awaited<ReturnType<TeamAuthAndConfigStore['resolveUnsealedOAuthProvider']>>
  try {
    providerConfig = await authStore.resolveUnsealedOAuthProvider(rawOrigin)
  } catch (err) {
    return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : 'Invalid platform origin' })
  }

  if (!providerConfig || !providerConfig.clientId) {
    return jsonRes(404, { ok: false, error: `No enabled Team OAuth provider configured for ${rawOrigin}` })
  }

  const { provider, origin, host, clientId, clientSecret } = providerConfig
  const tokenEndpoint =
    provider === 'gitlab' ? `${origin}/oauth/token` : origin === 'https://github.com' ? 'https://github.com/login/oauth/access_token' : `${origin}/login/oauth/access_token`

  const form = new URLSearchParams({
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
  })
  if (codeVerifier) {
    form.set('code_verifier', codeVerifier)
  }
  if (provider === 'gitlab') {
    form.set('grant_type', 'authorization_code')
  }
  if (clientSecret) {
    form.set('client_secret', clientSecret)
  }

  let accessToken = ''
  try {
    // Admin-provisioned Team OAuth providers frequently reside on enterprise private/intranet networks (e.g. 10.x / 172.16.x)
    const safeTokenUrl = await assertSafeOutboundUrl(tokenEndpoint, { allowLan: true })
    const tokenRes = await fetch(safeTokenUrl.toString(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
    const tokenJson = (await tokenRes.json().catch(() => null)) as {
      access_token?: string
      error?: string
      error_description?: string
    } | null
    accessToken = tokenJson?.access_token?.trim() || ''
    if (!tokenRes.ok || !accessToken) {
      return jsonRes(400, {
        ok: false,
        error: tokenJson?.error_description || tokenJson?.error || `OAuth token exchange failed (${tokenRes.status})`,
      })
    }
  } catch (err) {
    return jsonRes(502, { ok: false, error: err instanceof Error ? err.message : 'OAuth token exchange failed' })
  }

  // Probe authenticated Git username so UI & roaming records show the accurate handle
  let gitUsername = caller.username
  try {
    const userEndpoint = provider === 'gitlab' ? `${origin}/api/v4/user` : origin === 'https://github.com' ? 'https://api.github.com/user' : `${origin}/api/v3/user`
    const safeUserUrl = await assertSafeOutboundUrl(userEndpoint, { allowLan: true })
    const userRes = await fetch(safeUserUrl.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: provider === 'gitlab' ? 'application/json' : 'application/vnd.github+json',
        'User-Agent': 'yggdrasil',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    if (userRes.ok) {
      const userJson = (await userRes.json().catch(() => null)) as { login?: string; username?: string } | null
      const resolvedLogin = (userJson?.login || userJson?.username || '').trim()
      if (resolvedLogin) gitUsername = resolvedLogin
    }
  } catch {
    // Keep caller.username fallback if user profile probe fails
  }

  const sealed = sealTeamSecret(accessToken, `yggit:user-cred:${caller.id}:${origin}`)
  await db.query(
    `INSERT INTO user_platform_credentials (user_id, origin, provider, username, auth_method, sealed_secret, updated_at)
     VALUES ($1, $2, $3, $4, 'oauth', $5::jsonb, NOW())
     ON CONFLICT (user_id, origin)
     DO UPDATE SET provider = EXCLUDED.provider, username = EXCLUDED.username, auth_method = 'oauth', sealed_secret = EXCLUDED.sealed_secret, updated_at = NOW()`,
    [caller.id, origin, provider, gitUsername, JSON.stringify(sealed)]
  )

  return jsonRes(200, {
    ok: true,
    data: {
      provider,
      origin,
      host,
      username: gitUsername,
      accessToken,
    },
  })
}
