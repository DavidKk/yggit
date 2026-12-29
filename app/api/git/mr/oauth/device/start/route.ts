import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { startPlatformDeviceFlow } from '@/services/git/platform-device-oauth'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/mr/oauth/device/start', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    provider?: unknown
    origin?: unknown
    mode?: unknown
    clientId?: unknown
    oauthFlow?: unknown
  } | null

  const provider: PlatformProvider | null = body?.provider === 'github' || body?.provider === 'gitlab' ? body.provider : null
  if (!provider) return apiBadRequest('Unsupported OAuth provider')
  const origin = typeof body?.origin === 'string' ? body.origin.trim() : ''
  const mode = body?.mode === 'edge' ? 'edge' : 'local'
  const clientId = typeof body?.clientId === 'string' ? body.clientId.trim() : undefined
  const oauthFlow = body?.oauthFlow === 'device' || body?.oauthFlow === 'pkce' || body?.oauthFlow === 'auto' ? body.oauthFlow : undefined

  try {
    const result = await startPlatformDeviceFlow({
      provider,
      origin,
      mode,
      clientId,
      oauthFlow,
    })
    return apiOk({ ...result })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to start Device Flow')
  }
})
