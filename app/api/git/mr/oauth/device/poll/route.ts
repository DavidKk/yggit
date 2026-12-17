import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { pollPlatformDeviceFlow } from '@/services/git/platform-device-oauth'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/mr/oauth/device/poll', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    sessionId?: unknown
  } | null

  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
  if (!sessionId) return apiBadRequest('Missing device authorization sessionId')

  try {
    const result = await pollPlatformDeviceFlow(sessionId)
    return apiOk({ ...result })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to poll Device Flow')
  }
})
