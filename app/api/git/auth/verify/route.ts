import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { verifyPlatformTokenUser } from '@/services/git/platform-device-oauth'

export const runtime = 'nodejs'

/**
 * Stateless connectivity & username probe for Web Edge mode when self-hosted GitLab/GHE blocks browser CORS.
 * Strictly zero server-side persistence: token is validated in memory and discarded immediately.
 */
export const POST = defineApiRoute('post:/api/git/auth/verify', async ({ request }) => {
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
    const verified = await verifyPlatformTokenUser({
      provider,
      origin: rawOrigin,
      token,
    })
    return apiOk(verified)
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Token verification failed')
  }
})
