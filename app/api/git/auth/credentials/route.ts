import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import { normalizePlatformOriginInput, resolveManagedOAuthProviders } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { canUseDisk } from '@/lib/service-mode'
import { deleteRequestUserPlatformCredential, upsertRequestUserPlatformCredential } from '@/services/auth/user-platform-credentials'
import { listLocalPlatformCredentials, revokeLocalPlatformAuthorization } from '@/services/git/platform-device-oauth'
import { authorizeGitHostCredentialOnly } from '@/services/git/projects'
import { resolveEffectiveManagedOAuthProviders } from '@/services/team/client-binding'
import { hydrateScopedTeamCredentials, syncTeamCredentialDelete } from '@/services/team/scoped-credentials'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/auth/credentials', async () => {
  if (canUseDisk()) {
    await hydrateScopedTeamCredentials()
  }
  return apiOk({
    definitions: canUseDisk() ? resolveEffectiveManagedOAuthProviders() : resolveManagedOAuthProviders(),
    credentials: canUseDisk() ? listLocalPlatformCredentials() : [],
  })
})

export const POST = defineApiRoute('post:/api/git/auth/credentials', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'FORBIDDEN', 'Server disk storage is disabled in Edge mode')
  }
  const body = (await request.json().catch(() => null)) as {
    provider?: unknown
    origin?: unknown
    token?: unknown
  } | null

  const provider: PlatformProvider | null = body?.provider === 'github' || body?.provider === 'gitlab' ? body.provider : null
  if (!provider) return apiBadRequest('Unsupported Git platform provider')
  const rawOrigin = typeof body?.origin === 'string' ? body.origin : ''
  const token = typeof body?.token === 'string' ? body.token.trim() : ''
  if (!token) return apiBadRequest('Personal Access Token is required')

  try {
    const { origin } = normalizePlatformOriginInput(rawOrigin, provider)
    const saved = await authorizeGitHostCredentialOnly({
      host: provider,
      baseUrl: origin,
      token,
      authMethod: 'pat',
    })
    await upsertRequestUserPlatformCredential(request, {
      origin,
      provider,
      username: saved.label,
      authMethod: 'pat',
      token,
    }).catch(() => false)
    clearPlatformApiCache(`${origin}::`)
    return apiOk({
      provider,
      origin,
      username: saved.label,
      credentials: listLocalPlatformCredentials(),
    })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to verify or save credential')
  }
})

export const DELETE = defineApiRoute('delete:/api/git/auth/credentials', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'FORBIDDEN', 'Server disk storage is disabled in Edge mode')
  }
  const url = new URL(request.url)
  const rawOrigin = url.searchParams.get('origin') || ''
  const rawProvider = url.searchParams.get('provider')
  const provider: PlatformProvider | undefined = rawProvider === 'github' || rawProvider === 'gitlab' ? rawProvider : undefined

  if (!rawOrigin.trim()) {
    return apiBadRequest('Missing platform origin')
  }

  try {
    const res = revokeLocalPlatformAuthorization({ provider, origin: rawOrigin })
    await syncTeamCredentialDelete(rawOrigin)
    await deleteRequestUserPlatformCredential(request, rawOrigin).catch(() => false)
    return apiOk({
      removed: res.removed,
      credentials: listLocalPlatformCredentials(),
    })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to revoke credential')
  }
})
