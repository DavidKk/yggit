import { NextResponse } from 'next/server'

import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown, apiOk } from '@/initializer/response'
import {
  bootstrapAndConnectTeamServer,
  connectTeamServerWithToken,
  disconnectTeamServer,
  getClientTeamBindingStatus,
  loginAndConnectTeamServer,
  loginTeamWithWebAuthn,
  logoutTeamProfile,
  logoutTeamSession,
  pauseTeamBinding,
  probeConfiguredTeamProfiles,
  probeTeamServerHealth,
  removeTeamProfile,
  renameTeamProfile,
  requestTeamWebAuthnOptions,
  resumeTeamBinding,
  switchTeamProfile,
  syncTeamBindingSnapshot,
  TeamAuthRequiredError,
  TeamServerUnreachableError,
  TeamTwoFactorRequiredError,
} from '@/services/team/client-binding'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/team/client', async ({ request }) => {
  const url = new URL(request.url)
  if (url.searchParams.get('probeProfiles') === '1') {
    const reachability = await probeConfiguredTeamProfiles()
    return apiOk({ ...reachability, data: reachability })
  }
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
        label: typeof body?.label === 'string' ? body.label : undefined,
        profileId: typeof body?.profileId === 'string' ? body.profileId : undefined,
      })
      return apiOk({ status, data: { status } })
    }

    if (action === 'login') {
      const status = await loginAndConnectTeamServer({
        serverOrigin: typeof body?.serverOrigin === 'string' ? body.serverOrigin : '',
        username: typeof body?.username === 'string' ? body.username : '',
        password: typeof body?.password === 'string' ? body.password : '',
        totpCode: typeof body?.totpCode === 'string' ? body.totpCode : undefined,
        clientLabel: typeof body?.clientLabel === 'string' ? body.clientLabel : undefined,
        label: typeof body?.label === 'string' ? body.label : undefined,
        profileId: typeof body?.profileId === 'string' ? body.profileId : undefined,
      })
      return apiOk({ status, data: { status } })
    }

    if (action === 'webauthn-options') {
      const data = await requestTeamWebAuthnOptions({
        serverOrigin: typeof body?.serverOrigin === 'string' ? body.serverOrigin : '',
        rpId: typeof body?.rpId === 'string' ? body.rpId : new URL(request.url).hostname,
        username: typeof body?.username === 'string' ? body.username : undefined,
      })
      return apiOk({ ...data, data })
    }

    if (action === 'webauthn-login') {
      const status = await loginTeamWithWebAuthn({
        serverOrigin: typeof body?.serverOrigin === 'string' ? body.serverOrigin : '',
        challengeId: typeof body?.challengeId === 'string' ? body.challengeId : '',
        response: body?.response,
        expectedOrigin: typeof body?.expectedOrigin === 'string' ? body.expectedOrigin : '',
        expectedRPID: typeof body?.expectedRPID === 'string' ? body.expectedRPID : undefined,
        clientLabel: typeof body?.clientLabel === 'string' ? body.clientLabel : undefined,
        label: typeof body?.label === 'string' ? body.label : undefined,
        profileId: typeof body?.profileId === 'string' ? body.profileId : undefined,
      })
      return apiOk({ status, data: { status } })
    }

    if (action === 'token') {
      const status = await connectTeamServerWithToken({
        serverOrigin: typeof body?.serverOrigin === 'string' ? body.serverOrigin : '',
        token: typeof body?.token === 'string' ? body.token : '',
        label: typeof body?.label === 'string' ? body.label : undefined,
        profileId: typeof body?.profileId === 'string' ? body.profileId : undefined,
      })
      return apiOk({ status, data: { status } })
    }

    if (action === 'switch') {
      const targetProfileId = typeof body?.targetProfileId === 'string' ? body.targetProfileId.trim() : ''
      if (!targetProfileId) {
        return apiBadRequest('targetProfileId is required')
      }
      const status = await switchTeamProfile(targetProfileId)
      return apiOk({ status, data: { status } })
    }

    if (action === 'rename-profile') {
      const profileId = typeof body?.profileId === 'string' ? body.profileId.trim() : ''
      const label = typeof body?.label === 'string' ? body.label : ''
      if (!profileId || !label.trim()) {
        return apiBadRequest('profileId and label are required')
      }
      const status = renameTeamProfile(profileId, label)
      return apiOk({ status, data: { status } })
    }

    if (action === 'logout-profile') {
      const profileId = typeof body?.profileId === 'string' ? body.profileId.trim() : ''
      if (!profileId) {
        return apiBadRequest('profileId is required')
      }
      const status = logoutTeamProfile(profileId)
      return apiOk({ status, data: { status } })
    }

    if (action === 'remove-profile') {
      const profileId = typeof body?.profileId === 'string' ? body.profileId.trim() : ''
      if (!profileId) {
        return apiBadRequest('profileId is required')
      }
      const status = removeTeamProfile(profileId)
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

    return apiBadRequest(
      'Unsupported action. Expected "bootstrap" | "login" | "token" | "switch" | "rename-profile" | "logout-profile" | "remove-profile" | "sync" | "pause" | "resume" | "logout".'
    )
  } catch (error) {
    if (error instanceof TeamTwoFactorRequiredError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
          },
          data: {
            requiresTwoFactor: true,
            serverOrigin: error.serverOrigin,
          },
        },
        { status: 401 }
      )
    }
    if (error instanceof TeamAuthRequiredError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
          },
          data: {
            profileId: error.profileId,
            serverOrigin: error.serverOrigin,
            status: getClientTeamBindingStatus(),
          },
        },
        { status: 401 }
      )
    }
    if (error instanceof TeamServerUnreachableError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
          },
          data: {
            profileId: error.profileId,
            serverOrigin: error.serverOrigin,
          },
        },
        { status: 502 }
      )
    }
    return apiErrorFromThrown(error, 'Failed to connect Team Server')
  }
})

export const DELETE = defineApiRoute('delete:/api/team/client', async ({ request }) => {
  const url = new URL(request.url)
  const profileId = url.searchParams.get('profileId')?.trim() || undefined
  const status = disconnectTeamServer(undefined, profileId)
  return apiOk({ status, data: { status } })
})
