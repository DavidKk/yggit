import crypto from 'node:crypto'

import type { ManagedOAuthProviderDefinition } from '@/lib/git/platform-auth-registry'
import type { TeamBootstrapPayload, TeamHealthResponse, TeamMemoryKind, TeamTokenScope, TeamUserSummary } from '@/lib/team/types'

import { handleTeamBranchActivityRoute, handleTeamDirectoryRoute } from './activity-routes'
import type { TeamAuthAndConfigStore } from './auth-store'
import { type SealedTeamSecret, sealTeamSecret, unsealTeamSecret } from './crypto-vault'
import { ensureVectorDimension, normalizeEmbeddingDimension, type TeamDbClient } from './db'
import { computeTeamEmbedding, proxyTeamChatCompletion } from './llm-gateway'
import { handleTeamMcpJsonRpc } from './mcp-handler'
import { handleTeamOAuthExchangeRoute } from './oauth-exchange'
import { handleTeamPulseSnapshotsRoute } from './pulse-snapshot-routes'
import { TwoFactorRequiredError } from './security-factors'
import { handleAuthenticatedSecurityRoutes, handlePublicSecurityAuthRoutes } from './security-routes'
import { deleteUserConfig, getUserConfig, isValidUserConfigKey, listUserConfigs, upsertUserConfig } from './user-configs'
import { splitMarkdownIntoKnowledgeChunks, type TeamVectorKnowledgeStore } from './vector-store'
import { handleTeamWorkspaceRoute } from './workspace-routes'

export interface TeamServerContext {
  db: TeamDbClient
  authStore: TeamAuthAndConfigStore
  vectorStore: TeamVectorKnowledgeStore
  version?: string
  pgvectorAvailable?: boolean
  embeddingDim?: number
}

function jsonRes(status: number, body: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization')?.trim() || ''
  if (!header.toLowerCase().startsWith('bearer ')) return null
  const token = header.slice(7).trim()
  return token || null
}

function buildStaticSsoCallbackHtml(redirectUrl: string, exchangeCode: string): string {
  const escapedUrl = redirectUrl.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch)
  const escapedCode = exchangeCode.replace(/[^A-Za-z0-9_-]/g, '')
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Yggit Team Login</title>',
    `<meta http-equiv="refresh" content="0;url=${escapedUrl}">`,
    '<style>body{font-family:system-ui,sans-serif;padding:40px;max-width:480px;margin:0 auto;color:#1f2937}code{display:block;padding:10px;background:#f3f4f6;border-radius:6px;margin-top:12px;word-break:break-all}</style>',
    '</head><body><h3>Authenticated with Yggit Team Server</h3>',
    `<p>Returning to Yggit Client… <a href="${escapedUrl}">Click here if not redirected automatically</a>.</p>`,
    `<p>One-time exchange code:</p><code>${escapedCode}</code></body></html>`,
  ].join('')
}

function withTeamCorsHeaders(request: Request, response: Response): Response {
  const origin = request.headers.get('origin') || '*'
  const headers = new Headers(response.headers)
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Team-Profile-Id')
  if (origin !== '*') {
    const existingVary = headers.get('Vary')
    if (!existingVary) {
      headers.set('Vary', 'Origin')
    } else if (!existingVary.toLowerCase().includes('origin')) {
      headers.set('Vary', `${existingVary}, Origin`)
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * Pure Fetch-standard request router for the Headless Team Server (~0 frontend dependencies).
 */
export function createTeamFetchHandler(ctx: TeamServerContext): (request: Request) => Promise<Response> {
  const ssoExchangeCodes = new Map<string, { userId: string; expiresAt: number }>()

  async function routeRequest(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const pathname = url.pathname.replace(/\/+$/, '') || '/'
    const method = request.method.toUpperCase()

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Max-Age': '86400',
        },
      })
    }

    // 1. Public Health & Day-0 Bootstrap Endpoints
    if (method === 'GET' && (pathname === '/' || pathname === '/api/team/health')) {
      const [needsSetup, governance] = await Promise.all([ctx.authStore.needsSetup(), ctx.authStore.getGovernanceBundle().catch(() => null)])
      const payload: TeamHealthResponse = {
        ok: true,
        service: 'yggit-team-server',
        version: ctx.version || '0.1.0',
        ...(governance?.teamName ? { teamName: governance.teamName } : {}),
        needsSetup,
        authModes: ['password', 'webauthn', 'sso-handoff'],
        embeddingDim: normalizeEmbeddingDimension(ctx.embeddingDim),
      }
      return jsonRes(200, payload)
    }

    if (method === 'POST' && pathname === '/api/team/bootstrap-admin') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      try {
        const result = await ctx.authStore.bootstrapFirstAdmin({
          setupToken: typeof body?.setupToken === 'string' ? body.setupToken : '',
          username: typeof body?.username === 'string' ? body.username : '',
          displayName: typeof body?.displayName === 'string' ? body.displayName : undefined,
          password: typeof body?.password === 'string' ? body.password : '',
        })
        return jsonRes(200, { ok: true, data: result })
      } catch (err) {
        return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }

    if (method === 'POST' && pathname === '/api/team/auth/login') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      try {
        const result = await ctx.authStore.authenticatePassword(
          typeof body?.username === 'string' ? body.username : '',
          typeof body?.password === 'string' ? body.password : '',
          typeof body?.clientLabel === 'string' ? body.clientLabel : 'Yggit Client',
          typeof body?.totpCode === 'string' ? body.totpCode : undefined
        )
        return jsonRes(200, { ok: true, data: result })
      } catch (err) {
        if (err instanceof TwoFactorRequiredError) {
          return jsonRes(401, { ok: false, code: err.code, error: err.message })
        }
        return jsonRes(401, { ok: false, error: err instanceof Error ? err.message : 'Authentication failed' })
      }
    }

    const publicSecurityRes = await handlePublicSecurityAuthRoutes({
      pathname,
      method,
      request,
      db: ctx.db,
      authStore: ctx.authStore,
      jsonRes,
    })
    if (publicSecurityRes) return publicSecurityRes

    // Minimal 20-line static HTML SSO callback handoff (zero React/Next.js)
    if (method === 'GET' && pathname === '/api/team/auth/sso/callback') {
      const callbackPort = Number(url.searchParams.get('callbackPort') || '0')
      const state = url.searchParams.get('state') || ''
      const exchangeCode = `sso_${crypto.randomBytes(16).toString('base64url')}`
      const targetUrl =
        callbackPort > 0 && callbackPort <= 65535
          ? `http://127.0.0.1:${callbackPort}/api/team/client/sso-complete?code=${encodeURIComponent(exchangeCode)}&state=${encodeURIComponent(state)}`
          : `yggit://team-sso?code=${encodeURIComponent(exchangeCode)}&state=${encodeURIComponent(state)}`
      return new Response(buildStaticSsoCallbackHtml(targetUrl, exchangeCode), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        },
      })
    }

    if (method === 'POST' && pathname === '/api/team/auth/sso/exchange') {
      const body = (await request.json().catch(() => null)) as { code?: string } | null
      const code = typeof body?.code === 'string' ? body.code.trim() : ''
      const record = ssoExchangeCodes.get(code)
      ssoExchangeCodes.delete(code)
      if (!record || record.expiresAt < Date.now()) {
        return jsonRes(401, { ok: false, error: 'Invalid or expired SSO exchange code' })
      }
      const issued = await ctx.authStore.issuePersonalAccessToken({
        userId: record.userId,
        name: 'SSO Client Binding',
        scopes: ['client:bind', 'mcp:read', 'mcp:specialist'],
      })
      return jsonRes(200, { ok: true, data: issued })
    }

    // 2. Authenticate Bearer yggit_pat_* Token for all Protected Team, MCP & /admin Endpoints
    const rawBearer = extractBearerToken(request)
    if (!rawBearer) {
      return jsonRes(401, { ok: false, error: 'Missing Authorization: Bearer yggit_pat_* token' })
    }
    const authCtx = await ctx.authStore.verifyBearerToken(rawBearer)
    if (!authCtx) {
      return jsonRes(401, { ok: false, error: 'Invalid, expired, or revoked Personal Access Token' })
    }
    const caller: TeamUserSummary = authCtx.user
    const scopes = new Set<TeamTokenScope>(authCtx.scopes)

    // 3. Remote Team Brain MCP Endpoint (POST /api/mcp)
    if (pathname === '/api/mcp') {
      if (method !== 'POST') {
        return new Response('Stateless Team MCP endpoint accepts POST JSON-RPC only.', { status: 405, headers: { Allow: 'POST' } })
      }
      if (!scopes.has('mcp:read') && !scopes.has('client:bind')) {
        return jsonRes(403, { ok: false, error: 'Token lacks mcp:read scope' })
      }
      const payload = await request.json().catch(() => null)
      if (payload === null) {
        return jsonRes(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      }
      const mcpOut = await handleTeamMcpJsonRpc({
        payload,
        user: caller,
        authStore: ctx.authStore,
        vectorStore: ctx.vectorStore,
        db: ctx.db,
      })
      return mcpOut.body === null ? new Response(null, { status: mcpOut.status }) : jsonRes(mcpOut.status, mcpOut.body)
    }

    // 4. Member Bootstrap, Self-Service PATs, Per-User Threads & Per-User Platform Credentials
    if (method === 'GET' && pathname === '/api/team/bootstrap') {
      const [llmGateway, adminOAuth, governance, userConfigs] = await Promise.all([
        ctx.authStore.getPublicLlmGatewayConfig(),
        ctx.authStore.listAdminOAuthProviders(),
        ctx.authStore.getEffectiveGovernanceBundle(caller),
        listUserConfigs(ctx.db, caller.id, { includeSecrets: false }),
      ])
      const oauthProviders: ManagedOAuthProviderDefinition[] = adminOAuth
        .filter((p) => p.enabled && p.clientId)
        .map((p) => ({
          id: p.id,
          source: 'team',
          provider: p.provider,
          origin: p.origin,
          host: p.host,
          displayName: p.displayName,
          clientId: p.clientId,
          oauthFlow: p.oauthFlow,
        }))
      const payload: TeamBootstrapPayload = {
        user: caller,
        llmGateway,
        oauthProviders,
        governance,
        userConfigs,
      }
      return jsonRes(200, { ok: true, data: payload })
    }

    if (method === 'POST' && pathname === '/api/team/auth/change-password') {
      const body = (await request.json().catch(() => null)) as { currentPassword?: string; newPassword?: string } | null
      try {
        const updatedUser = await ctx.authStore.changeOwnPassword(
          caller.id,
          typeof body?.currentPassword === 'string' ? body.currentPassword : '',
          typeof body?.newPassword === 'string' ? body.newPassword : ''
        )
        return jsonRes(200, { ok: true, data: { user: updatedUser } })
      } catch (err) {
        return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : 'Failed to change password' })
      }
    }

    const authSecurityRes = await handleAuthenticatedSecurityRoutes({
      pathname,
      method,
      url,
      request,
      db: ctx.db,
      authStore: ctx.authStore,
      caller,
      currentTokenId: authCtx.tokenId,
      jsonRes,
    })
    if (authSecurityRes) return authSecurityRes

    if (pathname === '/api/team/tokens') {
      if (method === 'GET') {
        const includeClientSessions = url.searchParams.get('includeClientSessions') === '1'
        const allTokens = await ctx.authStore.listPersonalAccessTokens(caller.id)
        const tokens = includeClientSessions ? allTokens : allTokens.filter((tok) => !tok.scopes.includes('client:bind'))
        return jsonRes(200, { ok: true, data: { tokens } })
      }
      if (method === 'POST') {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
        const requestedScopes = Array.isArray(body?.scopes) ? body.scopes.filter((s): s is 'mcp:read' | 'mcp:specialist' => s === 'mcp:read' || s === 'mcp:specialist') : undefined
        const issued = await ctx.authStore.issuePersonalAccessToken({
          userId: caller.id,
          name: typeof body?.name === 'string' ? body.name : 'External Agent Token',
          scopes: requestedScopes && requestedScopes.length > 0 ? requestedScopes : undefined,
          expiresInDays: typeof body?.expiresInDays === 'number' || body?.expiresInDays === null ? body.expiresInDays : undefined,
          expiresAt: typeof body?.expiresAt === 'string' || body?.expiresAt === null ? body.expiresAt : undefined,
        })
        return jsonRes(200, { ok: true, data: issued })
      }
      if (method === 'PATCH') {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
        const tokenId = (typeof body?.id === 'string' ? body.id.trim() : '') || url.searchParams.get('id')?.trim() || ''
        if (!tokenId) return jsonRes(400, { ok: false, error: 'Token `id` is required' })
        try {
          const requestedScopes = Array.isArray(body?.scopes) ? body.scopes.filter((s): s is TeamTokenScope => s === 'mcp:read' || s === 'mcp:specialist') : undefined
          const summary = await ctx.authStore.updatePersonalAccessToken(caller.id, tokenId, {
            name: typeof body?.name === 'string' ? body.name : undefined,
            scopes: requestedScopes,
            expiresInDays: typeof body?.expiresInDays === 'number' || body?.expiresInDays === null ? body.expiresInDays : undefined,
            expiresAt: typeof body?.expiresAt === 'string' || body?.expiresAt === null ? body.expiresAt : undefined,
          })
          return jsonRes(200, { ok: true, data: { summary } })
        } catch (err) {
          return jsonRes(404, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
      }
      if (method === 'DELETE') {
        const tokenId = url.searchParams.get('id') || ''
        if (!tokenId) return jsonRes(400, { ok: false, error: 'Token `id` query parameter is required' })
        if (tokenId === authCtx.tokenId) {
          return jsonRes(400, { ok: false, error: 'Cannot revoke the active client session token; sign out instead.' })
        }
        const deleted = await ctx.authStore.revokePersonalAccessToken(caller.id, tokenId)
        return jsonRes(200, { ok: true, data: { deleted } })
      }
    }

    // Strict user_id-isolated conversation threads
    if (pathname === '/api/team/threads') {
      const projectKey = url.searchParams.get('projectKey') || 'default'
      if (method === 'GET') {
        const res = await ctx.db.query(
          'SELECT project_key, thread_id, title, messages, updated_at FROM user_agent_threads WHERE user_id = $1 AND project_key = $2 ORDER BY updated_at DESC',
          [caller.id, projectKey]
        )
        return jsonRes(200, { ok: true, data: { threads: res.rows } })
      }
      if (method === 'POST') {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
        const threadId = typeof body?.threadId === 'string' && body.threadId.trim() ? body.threadId.trim() : `thr_${crypto.randomBytes(6).toString('hex')}`
        const pKey = typeof body?.projectKey === 'string' && body.projectKey.trim() ? body.projectKey.trim() : projectKey
        const title = typeof body?.title === 'string' ? body.title.slice(0, 200) : ''
        const messages = Array.isArray(body?.messages) ? body.messages : []
        await ctx.db.query(
          `INSERT INTO user_agent_threads (user_id, project_key, thread_id, title, messages, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
           ON CONFLICT (user_id, project_key, thread_id)
           DO UPDATE SET title = EXCLUDED.title, messages = EXCLUDED.messages, updated_at = NOW()`,
          [caller.id, pKey, threadId, title, JSON.stringify(messages)]
        )
        return jsonRes(200, { ok: true, data: { threadId, projectKey: pKey } })
      }
      if (method === 'DELETE') {
        const threadId = url.searchParams.get('threadId') || ''
        await ctx.db.query('DELETE FROM user_agent_threads WHERE user_id = $1 AND project_key = $2 AND thread_id = $3', [caller.id, projectKey, threadId])
        return jsonRes(200, { ok: true, data: { deleted: true } })
      }
    }

    if (method === 'POST' && pathname === '/api/team/oauth/exchange') {
      return handleTeamOAuthExchangeRoute({ request, caller, db: ctx.db, authStore: ctx.authStore, jsonRes })
    }

    // Strict user_id-isolated encrypted personal Git platform credentials
    if (pathname === '/api/team/credentials') {
      if (method === 'GET') {
        const originFilter = url.searchParams.get('origin')?.trim()
        if (originFilter) {
          const res = await ctx.db.query('SELECT * FROM user_platform_credentials WHERE user_id = $1 AND origin = $2', [caller.id, originFilter])
          const row = res.rows[0]
          if (!row) return jsonRes(200, { ok: true, data: { credential: null } })
          const secret = unsealTeamSecret(row.sealed_secret as SealedTeamSecret, `yggit:user-cred:${caller.id}:${originFilter}`)
          return jsonRes(200, {
            ok: true,
            data: {
              credential: {
                origin: String(row.origin),
                provider: String(row.provider),
                username: String(row.username),
                authMethod: String(row.auth_method),
                token: secret,
              },
            },
          })
        }
        const res = await ctx.db.query(
          'SELECT origin, provider, username, auth_method, expires_at, updated_at FROM user_platform_credentials WHERE user_id = $1 ORDER BY updated_at DESC',
          [caller.id]
        )
        return jsonRes(200, { ok: true, data: { credentials: res.rows } })
      }
      if (method === 'POST') {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
        const origin = typeof body?.origin === 'string' ? body.origin.trim().replace(/\/+$/, '') : ''
        const token = typeof body?.token === 'string' ? body.token.trim() : ''
        if (!origin || !token) return jsonRes(400, { ok: false, error: 'origin and token are required' })
        const sealed = sealTeamSecret(token, `yggit:user-cred:${caller.id}:${origin}`)
        await ctx.db.query(
          `INSERT INTO user_platform_credentials (user_id, origin, provider, username, auth_method, sealed_secret, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
           ON CONFLICT (user_id, origin)
           DO UPDATE SET provider = EXCLUDED.provider, username = EXCLUDED.username, auth_method = EXCLUDED.auth_method, sealed_secret = EXCLUDED.sealed_secret, updated_at = NOW()`,
          [
            caller.id,
            origin,
            typeof body?.provider === 'string' ? body.provider : 'gitlab',
            typeof body?.username === 'string' ? body.username : caller.username,
            typeof body?.authMethod === 'string' ? body.authMethod : 'oauth',
            JSON.stringify(sealed),
          ]
        )
        return jsonRes(200, { ok: true, data: { saved: true, origin } })
      }
      if (method === 'DELETE') {
        const origin = url.searchParams.get('origin')?.trim() || ''
        await ctx.db.query('DELETE FROM user_platform_credentials WHERE user_id = $1 AND origin = $2', [caller.id, origin])
        return jsonRes(200, { ok: true, data: { deleted: true } })
      }
    }

    // Per-user persistent configuration store (isolated per team user & distinct from local device prefs)
    if (pathname === '/api/team/user-configs' || pathname.startsWith('/api/team/user-configs/')) {
      const pathKey = pathname.startsWith('/api/team/user-configs/') ? decodeURIComponent(pathname.slice('/api/team/user-configs/'.length)).trim() : ''
      const includeSecrets = url.searchParams.get('includeSecrets') === '1'

      if (method === 'GET') {
        if (pathKey) {
          if (!isValidUserConfigKey(pathKey)) {
            return jsonRes(400, { ok: false, error: `Unsupported config key: ${pathKey}` })
          }
          const entry = await getUserConfig(ctx.db, caller.id, pathKey, { includeSecrets })
          return jsonRes(200, { ok: true, data: { entry } })
        }
        const rawSingleKey = url.searchParams.get('key')?.trim()
        if (rawSingleKey) {
          if (!isValidUserConfigKey(rawSingleKey)) {
            return jsonRes(400, { ok: false, error: `Unsupported config key: ${rawSingleKey}` })
          }
          const entry = await getUserConfig(ctx.db, caller.id, rawSingleKey, { includeSecrets })
          return jsonRes(200, { ok: true, data: { entry } })
        }
        const rawKeys = url.searchParams.get('keys')?.trim()
        const keys = rawKeys
          ? rawKeys
              .split(',')
              .map((k) => k.trim())
              .filter(isValidUserConfigKey)
          : undefined
        const configs = await listUserConfigs(ctx.db, caller.id, { keys, includeSecrets })
        return jsonRes(200, { ok: true, data: { configs } })
      }

      if (method === 'PUT' || method === 'POST') {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
        const targetKey = pathKey || (typeof body?.configKey === 'string' ? body.configKey.trim() : '')
        if (!targetKey || !isValidUserConfigKey(targetKey)) {
          return jsonRes(400, { ok: false, error: `Unsupported or missing config key: ${targetKey || '(empty)'}` })
        }
        const payloadValue = body && 'payload' in body ? body.payload : body
        const expectedVersion = typeof body?.expectedVersion === 'number' && Number.isInteger(body.expectedVersion) ? body.expectedVersion : undefined
        const result = await upsertUserConfig(ctx.db, {
          userId: caller.id,
          configKey: targetKey,
          payload: payloadValue,
          expectedVersion,
        })
        if (result.conflict) {
          return jsonRes(409, { ok: false, conflict: true, error: 'Config version conflict', data: { entry: result.entry } })
        }
        return jsonRes(200, { ok: true, data: { entry: result.entry } })
      }

      if (method === 'DELETE') {
        const targetKey = pathKey || url.searchParams.get('key')?.trim() || ''
        if (!targetKey || !isValidUserConfigKey(targetKey)) {
          return jsonRes(400, { ok: false, error: `Unsupported config key: ${targetKey || '(empty)'}` })
        }
        const deleted = await deleteUserConfig(ctx.db, caller.id, targetKey)
        return jsonRes(200, { ok: true, data: { deleted } })
      }
    }

    // 5. Team LLM Gateway & Hybrid pgvector Memory Endpoints
    if (method === 'POST' && pathname === '/api/team/llm/completions') {
      if (caller.role === 'viewer') return jsonRes(403, { ok: false, error: 'Viewer role cannot invoke LLM completions' })
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      try {
        const completion = await proxyTeamChatCompletion(ctx.authStore, {
          modelId: typeof body?.model === 'string' ? body.model : undefined,
          purpose: body?.purpose === 'specialist' ? 'specialist' : 'chat',
          messages: Array.isArray(body?.messages) ? (body.messages as Array<Record<string, unknown>>) : [],
          tools: Array.isArray(body?.tools) ? (body.tools as Array<Record<string, unknown>>) : undefined,
          temperature: typeof body?.temperature === 'number' ? body.temperature : undefined,
          maxTokens: typeof body?.max_tokens === 'number' ? body.max_tokens : undefined,
        })
        return jsonRes(200, completion)
      } catch (err) {
        return jsonRes(502, { ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }

    if (method === 'POST' && pathname === '/api/team/memory/query') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      const repoIdentity = typeof body?.repoIdentity === 'string' ? body.repoIdentity.trim() : ''
      const query = typeof body?.query === 'string' ? body.query.trim() : ''
      const touchedPaths = Array.isArray(body?.touchedPaths) ? body.touchedPaths.filter((x): x is string => typeof x === 'string') : []
      const limit = typeof body?.limit === 'number' ? body.limit : 5
      const embedding = await computeTeamEmbedding(ctx.authStore, query, ctx.embeddingDim)
      const [memories, mrKnowledge, specChunks] = await Promise.all([
        ctx.vectorStore.searchEpisodicMemories({ repoIdentity, queryText: query, touchedPaths, queryEmbedding: embedding, limit }),
        ctx.vectorStore.searchMrKnowledge({ repoIdentity, queryText: query, queryEmbedding: embedding, limit }),
        ctx.vectorStore.searchKnowledgeChunks({ repoIdentity, queryText: query, queryEmbedding: embedding, limit }),
      ])
      return jsonRes(200, { ok: true, data: { usedVectorEmbedding: Boolean(embedding), memories, mrKnowledge, specChunks } })
    }

    if (pathname === '/api/team/branch-activity') {
      return handleTeamBranchActivityRoute({ method, url, request, caller, vectorStore: ctx.vectorStore })
    }

    if (pathname === '/api/team/pulse-snapshots') {
      return handleTeamPulseSnapshotsRoute({ method, url, request, caller, db: ctx.db })
    }

    if (pathname === '/api/team/directory') {
      return handleTeamDirectoryRoute({ method, authStore: ctx.authStore })
    }

    if (pathname === '/api/team/workspaces') {
      return handleTeamWorkspaceRoute({ method, pathname, url, request, caller, db: ctx.db })
    }

    if (method === 'POST' && pathname === '/api/team/memory/record') {
      if (caller.role === 'viewer') return jsonRes(403, { ok: false, error: 'Viewer role cannot write team memories' })
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      const repoIdentity = typeof body?.repoIdentity === 'string' ? body.repoIdentity.trim() : ''
      const title = typeof body?.title === 'string' ? body.title.trim() : ''
      const summary = typeof body?.summary === 'string' ? body.summary.trim() : ''
      if (!repoIdentity || !title || !summary) return jsonRes(400, { ok: false, error: 'repoIdentity, title, and summary are required' })
      const rawKind = typeof body?.kind === 'string' ? body.kind : 'conflict_resolution'
      const kind: TeamMemoryKind = rawKind === 'rollback_lesson' || rawKind === 'troubleshooting' ? rawKind : 'conflict_resolution'
      const touchedPaths = Array.isArray(body?.touchedPaths) ? body.touchedPaths.filter((x): x is string => typeof x === 'string') : []
      const embedding = await computeTeamEmbedding(ctx.authStore, `${title}\n${summary}`, ctx.embeddingDim)
      const item = await ctx.vectorStore.recordEpisodicMemory({
        repoIdentity,
        kind,
        title,
        summary,
        touchedPaths,
        authorUserId: caller.id,
        embedding,
      })
      return jsonRes(200, { ok: true, data: { item, embedded: Boolean(embedding) } })
    }

    // 6. Strict Admin-Only Governance APIs (/api/admin/*)
    if (pathname.startsWith('/api/admin/')) {
      if (caller.role !== 'admin') {
        return jsonRes(403, { ok: false, error: 'Administrator role required for /api/admin/* endpoints' })
      }

      if (pathname === '/api/admin/users') {
        if (method === 'GET') {
          return jsonRes(200, { ok: true, data: { users: await ctx.authStore.listUsers() } })
        }
        if (method === 'POST') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          try {
            const groupIds = Array.isArray(body?.groupIds) ? body.groupIds.filter((x): x is string => typeof x === 'string') : undefined
            const created = await ctx.authStore.createUser({
              username: typeof body?.username === 'string' ? body.username : '',
              displayName: typeof body?.displayName === 'string' ? body.displayName : undefined,
              password: typeof body?.password === 'string' ? body.password : undefined,
              role: typeof body?.role === 'string' ? body.role : 'developer',
              groupIds,
            })
            return jsonRes(200, { ok: true, data: { user: created } })
          } catch (err) {
            return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        }
        if (method === 'PATCH') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          const id = typeof body?.id === 'string' ? body.id : ''
          if (!id) return jsonRes(400, { ok: false, error: 'User `id` is required' })
          try {
            const groupIds = Array.isArray(body?.groupIds) ? body.groupIds.filter((x): x is string => typeof x === 'string') : undefined
            const updated = await ctx.authStore.updateUser(id, {
              displayName: typeof body?.displayName === 'string' ? body.displayName : undefined,
              role: typeof body?.role === 'string' ? body.role : undefined,
              disabled: typeof body?.disabled === 'boolean' ? body.disabled : undefined,
              password: typeof body?.password === 'string' ? body.password : undefined,
              groupIds,
            })
            return jsonRes(200, { ok: true, data: { user: updated } })
          } catch (err) {
            return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        }
        if (method === 'DELETE') {
          const id = url.searchParams.get('id') || ''
          if (!id || id === caller.id) return jsonRes(400, { ok: false, error: 'Valid non-self user `id` is required' })
          await ctx.authStore.deleteUser(id)
          return jsonRes(200, { ok: true, data: { deleted: true } })
        }
      }

      if (pathname === '/api/admin/groups') {
        if (method === 'GET') {
          return jsonRes(200, { ok: true, data: { groups: await ctx.authStore.listGroups() } })
        }
        if (method === 'POST') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          try {
            const memberIds = Array.isArray(body?.memberIds) ? body.memberIds.filter((x): x is string => typeof x === 'string') : undefined
            const created = await ctx.authStore.createGroup({
              name: typeof body?.name === 'string' ? body.name : '',
              description: typeof body?.description === 'string' ? body.description : undefined,
              memberIds,
            })
            return jsonRes(200, { ok: true, data: { group: created } })
          } catch (err) {
            return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        }
        if (method === 'PATCH') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          const id = typeof body?.id === 'string' ? body.id : ''
          if (!id) return jsonRes(400, { ok: false, error: 'Group `id` is required' })
          try {
            const memberIds = Array.isArray(body?.memberIds) ? body.memberIds.filter((x): x is string => typeof x === 'string') : undefined
            const updated = await ctx.authStore.updateGroup(id, {
              name: typeof body?.name === 'string' ? body.name : undefined,
              description: typeof body?.description === 'string' ? body.description : undefined,
              memberIds,
            })
            return jsonRes(200, { ok: true, data: { group: updated } })
          } catch (err) {
            return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        }
        if (method === 'DELETE') {
          const id = url.searchParams.get('id') || ''
          if (!id) return jsonRes(400, { ok: false, error: 'Group `id` query parameter is required' })
          await ctx.authStore.deleteGroup(id)
          return jsonRes(200, { ok: true, data: { deleted: true } })
        }
      }

      if (pathname === '/api/admin/models') {
        if (method === 'GET') {
          return jsonRes(200, { ok: true, data: await ctx.authStore.getPublicLlmGatewayConfig() })
        }
        if (method === 'POST') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          const modelName = typeof body?.model === 'string' ? body.model.trim() : ''
          if (!modelName) return jsonRes(400, { ok: false, error: '`model` identifier is required' })
          const purpose = body?.purpose === 'specialist' || body?.purpose === 'embedding' ? body.purpose : 'chat'
          const embDim = typeof body?.embeddingDimensions === 'number' ? normalizeEmbeddingDimension(body.embeddingDimensions) : undefined
          const config = await ctx.authStore.upsertLlmGatewayModel(
            {
              id: typeof body?.id === 'string' ? body.id : '',
              name: typeof body?.name === 'string' ? body.name : modelName,
              provider: typeof body?.provider === 'string' ? body.provider : 'openai',
              baseUrl: typeof body?.baseUrl === 'string' ? body.baseUrl : 'https://api.openai.com/v1',
              model: modelName,
              purpose,
              enabled: body?.enabled !== false,
              isDefault: body?.isDefault === true,
              embeddingDimensions: embDim,
              apiKey: typeof body?.apiKey === 'string' ? body.apiKey : undefined,
            },
            caller.username
          )
          if (purpose === 'embedding' && embDim && ctx.pgvectorAvailable !== false) {
            await ensureVectorDimension(ctx.db, embDim).catch(() => null)
            ctx.embeddingDim = embDim
          }
          return jsonRes(200, { ok: true, data: config })
        }
        if (method === 'DELETE') {
          const id = url.searchParams.get('id') || ''
          return jsonRes(200, { ok: true, data: await ctx.authStore.deleteLlmGatewayModel(id, caller.username) })
        }
      }

      if (pathname === '/api/admin/oauth-providers') {
        if (method === 'GET') {
          return jsonRes(200, { ok: true, data: { providers: await ctx.authStore.listAdminOAuthProviders() } })
        }
        if (method === 'POST') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          const clientId = typeof body?.clientId === 'string' ? body.clientId.trim() : ''
          if (!clientId) return jsonRes(400, { ok: false, error: '`clientId` is required' })
          try {
            const providers = await ctx.authStore.upsertAdminOAuthProvider(
              {
                id: typeof body?.id === 'string' ? body.id : undefined,
                provider: body?.provider === 'github' ? 'github' : 'gitlab',
                origin: typeof body?.origin === 'string' ? body.origin : '',
                displayName: typeof body?.displayName === 'string' ? body.displayName : undefined,
                clientId,
                clientSecret: typeof body?.clientSecret === 'string' ? body.clientSecret : undefined,
                oauthFlow: body?.oauthFlow === 'device' || body?.oauthFlow === 'pkce' ? body.oauthFlow : 'auto',
                enabled: body?.enabled !== false,
              },
              caller.username
            )
            return jsonRes(200, { ok: true, data: { providers } })
          } catch (err) {
            return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        }
        if (method === 'DELETE') {
          const id = url.searchParams.get('id') || ''
          return jsonRes(200, { ok: true, data: { providers: await ctx.authStore.deleteAdminOAuthProvider(id, caller.username) } })
        }
      }

      if (pathname === '/api/admin/skills') {
        if (method === 'GET') {
          const gov = await ctx.authStore.getGovernanceBundle()
          return jsonRes(200, { ok: true, data: { skills: gov.teamSkills } })
        }
        if (method === 'POST') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          const rawItems = Array.isArray(body?.skills) ? body.skills : body ? [body] : []
          const validItems = rawItems.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          if (validItems.length === 0) return jsonRes(400, { ok: false, error: 'Skill payload is required' })
          const skills = await ctx.authStore.upsertTeamSkills(validItems, caller.username)
          return jsonRes(200, { ok: true, data: { skills } })
        }
        if (method === 'DELETE') {
          const id = url.searchParams.get('id') || ''
          if (!id) return jsonRes(400, { ok: false, error: 'Skill `id` query parameter is required' })
          const skills = await ctx.authStore.deleteTeamSkill(id, caller.username)
          return jsonRes(200, { ok: true, data: { skills } })
        }
      }

      if (pathname === '/api/admin/governance') {
        if (method === 'GET') {
          return jsonRes(200, { ok: true, data: await ctx.authStore.getGovernanceBundle() })
        }
        if (method === 'POST') {
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
          const updated = await ctx.authStore.updateGovernanceBundle(body || {}, caller.username)
          return jsonRes(200, { ok: true, data: updated })
        }
      }

      if (pathname === '/api/admin/workspaces') {
        return handleTeamWorkspaceRoute({ method, pathname, url, request, caller, db: ctx.db })
      }

      if (method === 'POST' && pathname === '/api/admin/knowledge') {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
        const docId = typeof body?.docId === 'string' ? body.docId.trim() : ''
        const markdown = typeof body?.markdown === 'string' ? body.markdown.trim() : ''
        if (!docId || !markdown) return jsonRes(400, { ok: false, error: '`docId` and `markdown` are required' })
        const rawChunks = splitMarkdownIntoKnowledgeChunks(markdown)
        const embeddedChunks = await Promise.all(
          rawChunks.map(async (chunk) => ({
            ...chunk,
            embedding: await computeTeamEmbedding(ctx.authStore, `${chunk.heading}\n${chunk.content}`, ctx.embeddingDim),
          }))
        )
        const count = await ctx.vectorStore.replaceKnowledgeDocumentChunks({
          docId,
          repoScope: typeof body?.repoScope === 'string' ? body.repoScope : '*',
          chunks: embeddedChunks,
        })
        return jsonRes(200, { ok: true, data: { docId, chunkCount: count } })
      }
    }

    return jsonRes(404, { ok: false, error: `Route not found on Headless Team Server: ${method} ${pathname}` })
  }

  return async function handleRequest(request: Request): Promise<Response> {
    return withTeamCorsHeaders(request, await routeRequest(request))
  }
}
