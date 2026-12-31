import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { resolveExpectedOrigin } from '@/lib/security/same-origin'
import { startPlatformOAuth } from '@/services/git/platform-oauth'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/mr/oauth/start', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    provider?: unknown
    origin?: unknown
    host?: unknown
    mode?: unknown
    clientId?: unknown
    clientSecret?: unknown
    clearSavedSecret?: unknown
    writeAccess?: unknown
    teamDelegated?: unknown
    returnTo?: unknown
  } | null

  const provider: PlatformProvider | null = body?.provider === 'github' || body?.provider === 'gitlab' ? body.provider : null
  if (!provider) return apiBadRequest('Unsupported OAuth provider')
  const origin = typeof body?.origin === 'string' ? body.origin.trim() : ''
  const host = typeof body?.host === 'string' ? body.host.trim() : ''
  const mode = body?.mode === 'edge' ? 'edge' : 'local'
  if (!origin || !host) return apiBadRequest('Missing platform origin or host')

  try {
    const started = startPlatformOAuth({
      provider,
      origin,
      host,
      mode,
      requestOrigin: resolveExpectedOrigin(request),
      clientId: typeof body?.clientId === 'string' ? body.clientId : undefined,
      clientSecret: typeof body?.clientSecret === 'string' ? body.clientSecret : undefined,
      clearSavedSecret: body?.clearSavedSecret === true,
      writeAccess: body?.writeAccess === true,
      teamDelegated: body?.teamDelegated === true,
      returnTo: typeof body?.returnTo === 'string' ? body.returnTo : undefined,
    })
    return apiOk({ ...started })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to start OAuth')
  }
})
