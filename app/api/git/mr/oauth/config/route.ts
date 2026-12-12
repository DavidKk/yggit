import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { resolveExpectedOrigin } from '@/lib/security/same-origin'
import { clearPlatformOAuthAppConfig, getPlatformOAuthConfigInfo } from '@/services/git/platform-oauth'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/oauth/config', async ({ request }) => {
  const url = new URL(request.url)
  const providerParam = url.searchParams.get('provider')
  const provider: PlatformProvider | null = providerParam === 'github' || providerParam === 'gitlab' ? providerParam : null
  if (!provider) return apiBadRequest('Unsupported provider')
  const origin = url.searchParams.get('origin') || undefined
  const mode = url.searchParams.get('mode') === 'local' ? 'local' : 'edge'

  try {
    const info = getPlatformOAuthConfigInfo({
      provider,
      origin,
      mode,
      requestOrigin: resolveExpectedOrigin(request),
    })
    return apiOk(info)
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to load OAuth config')
  }
})

export const DELETE = defineApiRoute('delete:/api/git/mr/oauth/config', async ({ request }) => {
  const url = new URL(request.url)
  const providerParam = url.searchParams.get('provider')
  const provider: PlatformProvider | null = providerParam === 'github' || providerParam === 'gitlab' ? providerParam : null
  if (!provider) return apiBadRequest('Unsupported provider')
  const origin = url.searchParams.get('origin') || ''
  if (!origin.trim()) return apiBadRequest('Missing platform origin')
  const mode = url.searchParams.get('mode') === 'local' ? 'local' : 'edge'

  try {
    return apiOk(clearPlatformOAuthAppConfig({ provider, origin, mode }))
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to clear OAuth config')
  }
})
