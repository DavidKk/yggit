import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown, apiOk } from '@/initializer/response'
import {
  bootstrapAndConnectTeamServer,
  connectTeamServerWithToken,
  disconnectTeamServer,
  getClientTeamBindingStatus,
  loginAndConnectTeamServer,
  logoutTeamSession,
  pauseTeamBinding,
  probeTeamServerHealth,
  resumeTeamBinding,
  syncTeamBindingSnapshot,
} from '@/services/team/client-binding'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/team/client', async ({ request }) => {
  const url = new URL(request.url)
  const probeOrigin = url.searchParams.get('probeOrigin')?.trim()
  if (probeOrigin) {
    try {
      const probed = await probeTeamServerHealth(probeOrigin)
      return apiOk({ ...probed, data: probed })
    } catch (error) {
      return apiErrorFromThrown(error, 'Failed to reach Team Server')
    }
  }

  const shouldRefresh = url.searchParams.get('refresh') === '1'
  const status = shouldRefresh ? await syncTeamBindingSnapshot() : getClientTeamBindingStatus()
  return apiOk({ status, data: { status } })
})

export const POST = defineApiRoute('post:/api/team/client', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const action = typeof body?.action === 'string' ? body.action.trim() : ''

  try {
    if (action === 'bootstrap') {
      const status = await bootstrapAndConnectTeamServer({
        serverOrigin: typeof body?.serverOrigin === 'string' ? body.serverOrigin : '',
        setupToken: typeof body?.setupToken === 'string' ? body.setupToken : '',
        username: typeof body?.username === 'string' ? body.username : '',
        displayName: typeof body?.displayName === 'string' ? body.displayName : undefined,
        password: typeof body?.password === 'string' ? body.password : '',
      })
      return apiOk({ status, data: { status } })
    }

    if (action === 'login') {
      const status = await loginAndConnectTeamServer({
        serverOrigin: typeof body?.serverOrigin === 'string' ? body.serverOrigin : '',
        username: typeof body?.username === 'string' ? body.username : '',
        password: typeof body?.password === 'string' ? body.password : '',
      })
      return apiOk({ status, data: { status } })
    }

    if (action === 'token') {
      const status = await connectTeamServerWithToken({
        serverOrigin: typeof body?.serverOrigin === 'string' ? body.serverOrigin : '',
        token: typeof body?.token === 'string' ? body.token : '',
      })
      return apiOk({ status, data: { status } })
    }

    if (action === 'sync') {
      const status = await syncTeamBindingSnapshot()
      return apiOk({ status, data: { status } })
    }

    if (action === 'pause') {
      const status = pauseTeamBinding()
      return apiOk({ status, data: { status } })
    }

    if (action === 'resume') {
      const status = await resumeTeamBinding()
      return apiOk({ status, data: { status } })
    }

    if (action === 'logout') {
      const status = logoutTeamSession()
      return apiOk({ status, data: { status } })
    }

    return apiBadRequest('Unsupported action. Expected "bootstrap" | "login" | "token" | "sync" | "pause" | "resume" | "logout".')
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to connect Team Server')
  }
})

export const DELETE = defineApiRoute('delete:/api/team/client', async () => {
  const status = disconnectTeamServer()
  return apiOk({ status, data: { status } })
})
