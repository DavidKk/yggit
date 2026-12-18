import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'

import type { TeamUserSummary } from '@/lib/team/types'

import type { TeamAuthAndConfigStore } from './auth-store'
import type { TeamDbClient } from './db'
import {
  beginTotpSetup,
  beginWebAuthnAuthentication,
  beginWebAuthnRegistration,
  confirmTotpSetup,
  deleteWebAuthnCredential,
  disableTotpFactor,
  getUserSecurityOverview,
  regenerateTotpRecoveryCodes,
  revokeDeviceSession,
  verifyWebAuthnAuthentication,
  verifyWebAuthnRegistration,
} from './security-factors'

type JsonResponder = (status: number, body: unknown, extraHeaders?: Record<string, string>) => Response

export async function handlePublicSecurityAuthRoutes(params: {
  pathname: string
  method: string
  request: Request
  db: TeamDbClient
  authStore: TeamAuthAndConfigStore
  jsonRes: JsonResponder
}): Promise<Response | null> {
  const { pathname, method, request, db, authStore, jsonRes } = params

  if (method === 'POST' && pathname === '/api/team/auth/webauthn/options') {
    const body = (await request.json().catch(() => null)) as { rpId?: string; username?: string } | null
    try {
      const rpId = typeof body?.rpId === 'string' && body.rpId.trim() ? body.rpId : new URL(request.url).hostname
      const data = await beginWebAuthnAuthentication(db, {
        rpId,
        username: typeof body?.username === 'string' ? body.username : undefined,
      })
      return jsonRes(200, { ok: true, data })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : 'Failed to prepare WebAuthn login' })
    }
  }

  if (method === 'POST' && pathname === '/api/team/auth/webauthn/login') {
    const body = (await request.json().catch(() => null)) as {
      challengeId?: string
      response?: AuthenticationResponseJSON
      expectedOrigin?: string
      expectedRPID?: string
      clientLabel?: string
    } | null
    try {
      if (!body?.challengeId || !body?.response || !body?.expectedOrigin) {
        return jsonRes(400, { ok: false, error: 'challengeId, response, and expectedOrigin are required' })
      }
      const userRow = await verifyWebAuthnAuthentication(db, {
        challengeId: body.challengeId,
        response: body.response,
        expectedOrigin: body.expectedOrigin,
        expectedRPID: body.expectedRPID,
      })
      const issued = await authStore.issueClientSessionForRow(
        userRow,
        typeof body.clientLabel === 'string' && body.clientLabel.trim() ? body.clientLabel.trim() : 'Yggit Client (Passkey)'
      )
      return jsonRes(200, { ok: true, data: issued })
    } catch (err) {
      return jsonRes(401, { ok: false, error: err instanceof Error ? err.message : 'Device passkey verification failed' })
    }
  }

  return null
}

export async function handleAuthenticatedSecurityRoutes(params: {
  pathname: string
  method: string
  url: URL
  request: Request
  db: TeamDbClient
  authStore: TeamAuthAndConfigStore
  caller: TeamUserSummary
  currentTokenId: string
  jsonRes: JsonResponder
}): Promise<Response | null> {
  const { pathname, method, url, request, db, authStore, caller, currentTokenId, jsonRes } = params

  if (method === 'GET' && pathname === '/api/team/security/overview') {
    const overview = await getUserSecurityOverview(db, caller.id, currentTokenId)
    return jsonRes(200, { ok: true, data: overview })
  }

  if (method === 'POST' && pathname === '/api/team/security/totp/setup') {
    try {
      const gov = await authStore.getGovernanceBundle().catch(() => null)
      const issuer = gov?.teamName?.trim() ? `Yggit (${gov.teamName.trim()})` : 'Yggit Team'
      const data = await beginTotpSetup(db, caller, issuer)
      return jsonRes(200, { ok: true, data })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  if (method === 'POST' && pathname === '/api/team/security/totp/verify') {
    const body = (await request.json().catch(() => null)) as { code?: string } | null
    try {
      const data = await confirmTotpSetup(db, caller.id, typeof body?.code === 'string' ? body.code : '')
      return jsonRes(200, { ok: true, data })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  if (method === 'POST' && pathname === '/api/team/security/totp/recovery-codes') {
    const body = (await request.json().catch(() => null)) as { code?: string } | null
    try {
      const data = await regenerateTotpRecoveryCodes(db, caller.id, typeof body?.code === 'string' ? body.code : '')
      return jsonRes(200, { ok: true, data })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  if (method === 'POST' && pathname === '/api/team/security/totp/disable') {
    const body = (await request.json().catch(() => null)) as { password?: string; code?: string } | null
    try {
      await disableTotpFactor(db, caller.id, {
        password: typeof body?.password === 'string' ? body.password : undefined,
        code: typeof body?.code === 'string' ? body.code : undefined,
      })
      return jsonRes(200, { ok: true, data: { enabled: false } })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  if (method === 'POST' && pathname === '/api/team/security/webauthn/register/options') {
    const body = (await request.json().catch(() => null)) as { rpId?: string; rpName?: string } | null
    try {
      const rpId = typeof body?.rpId === 'string' && body.rpId.trim() ? body.rpId : new URL(request.url).hostname
      const gov = await authStore.getGovernanceBundle().catch(() => null)
      const rpName = typeof body?.rpName === 'string' && body.rpName.trim() ? body.rpName : gov?.teamName?.trim() || 'Yggit Team'
      const data = await beginWebAuthnRegistration(db, caller, { rpId, rpName })
      return jsonRes(200, { ok: true, data })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  if (method === 'POST' && pathname === '/api/team/security/webauthn/register/verify') {
    const body = (await request.json().catch(() => null)) as {
      challengeId?: string
      deviceName?: string
      response?: RegistrationResponseJSON
      expectedOrigin?: string
    } | null
    try {
      if (!body?.challengeId || !body?.response || !body?.expectedOrigin) {
        return jsonRes(400, { ok: false, error: 'challengeId, response, and expectedOrigin are required' })
      }
      const credential = await verifyWebAuthnRegistration(db, caller.id, {
        challengeId: body.challengeId,
        deviceName: body.deviceName,
        response: body.response,
        expectedOrigin: body.expectedOrigin,
      })
      return jsonRes(200, { ok: true, data: { credential } })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  if (method === 'DELETE' && pathname === '/api/team/security/webauthn') {
    const id = url.searchParams.get('id')?.trim() || ''
    if (!id) return jsonRes(400, { ok: false, error: 'Passkey `id` query parameter is required' })
    await deleteWebAuthnCredential(db, caller.id, id)
    return jsonRes(200, { ok: true, data: { deleted: true } })
  }

  if (method === 'DELETE' && pathname === '/api/team/security/devices') {
    const id = url.searchParams.get('id')?.trim() || ''
    if (!id) return jsonRes(400, { ok: false, error: 'Device session `id` query parameter is required' })
    try {
      await revokeDeviceSession(db, caller.id, id, currentTokenId)
      return jsonRes(200, { ok: true, data: { deleted: true } })
    } catch (err) {
      return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  return null
}
