import crypto from 'node:crypto'

import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'

import type { TeamDeviceSessionSummary, TeamSecurityOverview, TeamTokenScope, TeamTotpSetupPayload, TeamUserSummary, TeamWebAuthnCredentialSummary } from '@/lib/team/types'

import { type SealedTeamSecret, sealTeamSecret, sha256Hex, unsealTeamSecret, verifyTeamPassword } from './crypto-vault'
import type { TeamDbClient } from './db'
import { buildOtpAuthUri, generateRecoveryCodes, generateTotpSecret, normalizeRecoveryCode, verifyTotpCode } from './totp'

const CHALLENGE_TTL_MS = 3 * 60 * 1000

interface PendingWebAuthnChallenge {
  challenge: string
  rpId: string
  purpose: 'register' | 'authenticate'
  userId?: string
  expiresAt: number
}

const pendingChallenges = new Map<string, PendingWebAuthnChallenge>()

function pruneExpiredChallenges(): void {
  const now = Date.now()
  for (const [id, rec] of pendingChallenges.entries()) {
    if (rec.expiresAt <= now) {
      pendingChallenges.delete(id)
    }
  }
}

function storeChallenge(entry: Omit<PendingWebAuthnChallenge, 'expiresAt'>): string {
  pruneExpiredChallenges()
  const id = `ch_${crypto.randomBytes(16).toString('base64url')}`
  pendingChallenges.set(id, { ...entry, expiresAt: Date.now() + CHALLENGE_TTL_MS })
  return id
}

function consumeChallenge(challengeId: string, purpose: 'register' | 'authenticate', userId?: string): PendingWebAuthnChallenge {
  pruneExpiredChallenges()
  const rec = pendingChallenges.get(challengeId)
  pendingChallenges.delete(challengeId)
  if (!rec || rec.expiresAt <= Date.now() || rec.purpose !== purpose) {
    throw new Error('Authentication challenge expired or invalid; please try again')
  }
  if (purpose === 'register' && rec.userId !== userId) {
    throw new Error('Challenge does not belong to current user')
  }
  return rec
}

export class TwoFactorRequiredError extends Error {
  readonly code = 'TOTP_REQUIRED'

  constructor(message = 'Two-factor authentication code is required') {
    super(message)
    this.name = 'TwoFactorRequiredError'
  }
}

function totpSealAad(userId: string): string {
  return `yggit:user-totp:${userId}`
}

function parseTransports(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function normalizeRpId(rawRpId: string): string {
  const cleaned = rawRpId
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]!
    .split(':')[0]!
  if (!cleaned) {
    throw new Error('Invalid WebAuthn rpId')
  }
  return cleaned
}

function parseIso(val: unknown): string | null {
  if (!val) return null
  return val instanceof Date ? val.toISOString() : String(val)
}

export async function checkOrConsumeUserTotpFactor(db: TeamDbClient, userId: string, rawCode?: string): Promise<void> {
  const res = await db.query('SELECT * FROM user_totp_factors WHERE user_id = $1 AND enabled = TRUE', [userId])
  const row = res.rows[0]
  if (!row) return

  const trimmed = (rawCode || '').trim()
  if (!trimmed) {
    throw new TwoFactorRequiredError()
  }

  const secret = unsealTeamSecret(row.sealed_secret as SealedTeamSecret, totpSealAad(userId))
  if (verifyTotpCode({ secret, code: trimmed })) {
    return
  }

  // Fallback: check one-time backup recovery codes
  const normalizedRecovery = normalizeRecoveryCode(trimmed)
  const recoveryHashes = Array.isArray(row.recovery_hashes) ? (row.recovery_hashes as string[]) : []
  if (normalizedRecovery.length >= 6 && recoveryHashes.length > 0) {
    const candidateHash = sha256Hex(normalizedRecovery)
    const matchIndex = recoveryHashes.indexOf(candidateHash)
    if (matchIndex !== -1) {
      const remaining = recoveryHashes.filter((_, idx) => idx !== matchIndex)
      await db.query('UPDATE user_totp_factors SET recovery_hashes = $2::jsonb, updated_at = NOW() WHERE user_id = $1', [userId, JSON.stringify(remaining)])
      return
    }
  }

  throw new Error('Invalid two-factor authentication or recovery code')
}

export async function getUserSecurityOverview(db: TeamDbClient, userId: string, currentTokenId: string): Promise<TeamSecurityOverview> {
  const [totpRes, passkeysRes, tokensRes] = await Promise.all([
    db.query('SELECT enabled, verified_at, recovery_hashes FROM user_totp_factors WHERE user_id = $1', [userId]),
    db.query(
      'SELECT id, credential_id, device_name, rp_id, device_type, backed_up, transports, last_used_at, created_at FROM user_webauthn_credentials WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    ),
    db.query('SELECT id, name, token_prefix, scopes, last_used_at, expires_at, created_at FROM personal_access_tokens WHERE user_id = $1 ORDER BY created_at DESC', [userId]),
  ])

  const totpRow = totpRes.rows[0]
  const recoveryCount = totpRow && Array.isArray(totpRow.recovery_hashes) ? totpRow.recovery_hashes.length : 0

  const passkeys: TeamWebAuthnCredentialSummary[] = passkeysRes.rows.map((row) => ({
    id: String(row.id),
    credentialId: String(row.credential_id),
    deviceName: String(row.device_name || 'Device Passkey'),
    rpId: String(row.rp_id),
    deviceType: String(row.device_type || 'multiDevice'),
    backedUp: Boolean(row.backed_up),
    transports: parseTransports(row.transports),
    lastUsedAt: parseIso(row.last_used_at),
    createdAt: parseIso(row.created_at) || new Date().toISOString(),
  }))

  const nowMs = Date.now()
  const devices: TeamDeviceSessionSummary[] = tokensRes.rows
    .filter((row) => {
      const scopes = Array.isArray(row.scopes) ? (row.scopes as TeamTokenScope[]) : []
      if (!scopes.includes('client:bind')) return false
      if (row.expires_at && new Date(String(row.expires_at)).getTime() <= nowMs) return false
      return true
    })
    .map((row) => ({
      id: String(row.id),
      name: String(row.name || 'Yggit Client'),
      tokenPrefix: String(row.token_prefix),
      lastUsedAt: parseIso(row.last_used_at),
      expiresAt: parseIso(row.expires_at),
      createdAt: parseIso(row.created_at) || new Date().toISOString(),
      isCurrent: String(row.id) === currentTokenId,
    }))

  return {
    totp: {
      enabled: Boolean(totpRow?.enabled),
      verifiedAt: totpRow?.enabled ? parseIso(totpRow.verified_at) : null,
      remainingRecoveryCodes: totpRow?.enabled ? recoveryCount : 0,
    },
    passkeys,
    devices,
  }
}

export async function beginTotpSetup(db: TeamDbClient, user: TeamUserSummary, issuer = 'Yggit Team'): Promise<TeamTotpSetupPayload> {
  const existingRes = await db.query('SELECT enabled FROM user_totp_factors WHERE user_id = $1', [user.id])
  if (existingRes.rows[0]?.enabled) {
    throw new Error('Two-factor authentication is already enabled on this account')
  }
  const secret = generateTotpSecret(20)
  const sealed = sealTeamSecret(secret, totpSealAad(user.id))
  const cleanIssuer = issuer.trim() || 'Yggit Team'
  await db.query(
    `INSERT INTO user_totp_factors (user_id, sealed_secret, recovery_hashes, enabled, verified_at, updated_at)
     VALUES ($1, $2::jsonb, '[]'::jsonb, FALSE, NULL, NOW())
     ON CONFLICT (user_id) DO UPDATE
     SET sealed_secret = $2::jsonb, recovery_hashes = '[]'::jsonb, enabled = FALSE, verified_at = NULL, updated_at = NOW()`,
    [user.id, JSON.stringify(sealed)]
  )
  return {
    secret,
    otpauthUrl: buildOtpAuthUri({ secret, username: user.username, issuer: cleanIssuer }),
    issuer: cleanIssuer,
  }
}

export async function confirmTotpSetup(db: TeamDbClient, userId: string, code: string): Promise<{ enabled: true; recoveryCodes: string[] }> {
  const res = await db.query('SELECT * FROM user_totp_factors WHERE user_id = $1', [userId])
  const row = res.rows[0]
  if (!row) {
    throw new Error('Start 2FA setup before verifying a code')
  }
  if (row.enabled) {
    throw new Error('Two-factor authentication is already enabled')
  }
  const secret = unsealTeamSecret(row.sealed_secret as SealedTeamSecret, totpSealAad(userId))
  if (!verifyTotpCode({ secret, code })) {
    throw new Error('Invalid 6-digit verification code')
  }
  const recoveryCodes = generateRecoveryCodes(8)
  const recoveryHashes = recoveryCodes.map((c) => sha256Hex(normalizeRecoveryCode(c)))
  await db.query(
    `UPDATE user_totp_factors
     SET enabled = TRUE, verified_at = NOW(), recovery_hashes = $2::jsonb, updated_at = NOW()
     WHERE user_id = $1`,
    [userId, JSON.stringify(recoveryHashes)]
  )
  return { enabled: true, recoveryCodes }
}

export async function regenerateTotpRecoveryCodes(db: TeamDbClient, userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
  const res = await db.query('SELECT * FROM user_totp_factors WHERE user_id = $1 AND enabled = TRUE', [userId])
  const row = res.rows[0]
  if (!row) {
    throw new Error('Two-factor authentication is not enabled')
  }
  const secret = unsealTeamSecret(row.sealed_secret as SealedTeamSecret, totpSealAad(userId))
  if (!verifyTotpCode({ secret, code })) {
    throw new Error('Invalid 6-digit verification code')
  }
  const recoveryCodes = generateRecoveryCodes(8)
  const recoveryHashes = recoveryCodes.map((c) => sha256Hex(normalizeRecoveryCode(c)))
  await db.query('UPDATE user_totp_factors SET recovery_hashes = $2::jsonb, updated_at = NOW() WHERE user_id = $1', [userId, JSON.stringify(recoveryHashes)])
  return { recoveryCodes }
}

export async function disableTotpFactor(db: TeamDbClient, userId: string, params: { password?: string; code?: string }): Promise<void> {
  const [userRes, totpRes] = await Promise.all([
    db.query('SELECT * FROM team_users WHERE id = $1', [userId]),
    db.query('SELECT * FROM user_totp_factors WHERE user_id = $1 AND enabled = TRUE', [userId]),
  ])
  if (!totpRes.rows[0]) {
    throw new Error('Two-factor authentication is not enabled')
  }
  const userRow = userRes.rows[0]
  const passwordValid = Boolean(params.password && userRow?.password_hash && verifyTeamPassword(params.password, String(userRow.password_hash)))
  let codeValid = false
  if (params.code) {
    const secret = unsealTeamSecret(totpRes.rows[0].sealed_secret as SealedTeamSecret, totpSealAad(userId))
    codeValid = verifyTotpCode({ secret, code: params.code })
  }
  if (!passwordValid && !codeValid) {
    throw new Error('Provide a valid current password or 6-digit 2FA code to disable 2FA')
  }
  await db.query('DELETE FROM user_totp_factors WHERE user_id = $1', [userId])
}

export async function beginWebAuthnRegistration(db: TeamDbClient, user: TeamUserSummary, params: { rpId: string; rpName?: string }) {
  const cleanRpId = normalizeRpId(params.rpId)
  const existingRes = await db.query('SELECT credential_id, transports FROM user_webauthn_credentials WHERE user_id = $1', [user.id])
  const excludeCredentials = existingRes.rows.map((row) => ({
    id: String(row.credential_id),
    transports: parseTransports(row.transports) as unknown as ('ble' | 'cable' | 'hybrid' | 'internal' | 'nfc' | 'smart-card' | 'usb')[],
  }))

  const options = await generateRegistrationOptions({
    rpName: (params.rpName || 'Yggit Team').trim() || 'Yggit Team',
    rpID: cleanRpId,
    userID: new TextEncoder().encode(user.id),
    userName: user.username,
    userDisplayName: user.displayName || user.username,
    attestationType: 'none',
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
    excludeCredentials,
    timeout: 60_000,
  })

  const challengeId = storeChallenge({
    challenge: options.challenge,
    rpId: cleanRpId,
    purpose: 'register',
    userId: user.id,
  })
  return { challengeId, options }
}

export async function verifyWebAuthnRegistration(
  db: TeamDbClient,
  userId: string,
  params: { challengeId: string; deviceName?: string; response: RegistrationResponseJSON; expectedOrigin: string }
): Promise<TeamWebAuthnCredentialSummary> {
  const rec = consumeChallenge(params.challengeId, 'register', userId)
  const verification = await verifyRegistrationResponse({
    response: params.response,
    expectedChallenge: rec.challenge,
    expectedOrigin: params.expectedOrigin,
    expectedRPID: rec.rpId,
    requireUserVerification: false,
  })
  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('Passkey registration verification failed')
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo
  const id = `wak_${crypto.randomBytes(10).toString('hex')}`
  const deviceName = (params.deviceName || 'Device Passkey').trim().slice(0, 64) || 'Device Passkey'
  const publicKeyB64 = Buffer.from(credential.publicKey).toString('base64')
  const transports = parseTransports(credential.transports)

  const insertRes = await db.query(
    `INSERT INTO user_webauthn_credentials
      (id, user_id, credential_id, public_key_b64, counter, rp_id, device_name, device_type, backed_up, transports)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
     RETURNING *`,
    [id, userId, credential.id, publicKeyB64, credential.counter, rec.rpId, deviceName, credentialDeviceType, credentialBackedUp, JSON.stringify(transports)]
  )
  const row = insertRes.rows[0]!
  return {
    id: String(row.id),
    credentialId: String(row.credential_id),
    deviceName: String(row.device_name),
    rpId: String(row.rp_id),
    deviceType: String(row.device_type),
    backedUp: Boolean(row.backed_up),
    transports,
    lastUsedAt: null,
    createdAt: parseIso(row.created_at) || new Date().toISOString(),
  }
}

export async function deleteWebAuthnCredential(db: TeamDbClient, userId: string, credentialRowId: string): Promise<void> {
  await db.query('DELETE FROM user_webauthn_credentials WHERE id = $1 AND user_id = $2', [credentialRowId, userId])
}

export async function beginWebAuthnAuthentication(db: TeamDbClient, params: { rpId: string; username?: string }) {
  const cleanRpId = normalizeRpId(params.rpId)
  let credRows: Record<string, unknown>[] = []
  const username = params.username?.trim().toLowerCase()

  if (username) {
    const userRes = await db.query('SELECT id, disabled FROM team_users WHERE username = $1', [username])
    const userRow = userRes.rows[0]
    if (!userRow || Boolean(userRow.disabled)) {
      throw new Error('User not found or disabled')
    }
    const credsRes = await db.query('SELECT credential_id, transports FROM user_webauthn_credentials WHERE user_id = $1 AND rp_id = $2', [String(userRow.id), cleanRpId])
    credRows = credsRes.rows
    if (credRows.length === 0) {
      throw new Error('No registered passkey found for this account on the current host')
    }
  } else {
    const anyForHost = await db.query('SELECT COUNT(*)::text AS count FROM user_webauthn_credentials WHERE rp_id = $1', [cleanRpId])
    if (Number(anyForHost.rows[0]?.count || '0') === 0) {
      throw new Error('No device passkeys registered for this host yet')
    }
  }

  const allowCredentials =
    credRows.length > 0
      ? credRows.map((row) => ({
          id: String(row.credential_id),
          transports: parseTransports(row.transports) as unknown as ('ble' | 'cable' | 'hybrid' | 'internal' | 'nfc' | 'smart-card' | 'usb')[],
        }))
      : undefined

  const options = await generateAuthenticationOptions({
    rpID: cleanRpId,
    userVerification: 'preferred',
    timeout: 60_000,
    ...(allowCredentials ? { allowCredentials } : {}),
  })

  const challengeId = storeChallenge({
    challenge: options.challenge,
    rpId: cleanRpId,
    purpose: 'authenticate',
  })
  return { challengeId, options }
}

export async function verifyWebAuthnAuthentication(
  db: TeamDbClient,
  params: { challengeId: string; response: AuthenticationResponseJSON; expectedOrigin: string; expectedRPID?: string }
): Promise<Record<string, unknown>> {
  const rec = consumeChallenge(params.challengeId, 'authenticate')
  const credRes = await db.query(
    `SELECT c.*, u.disabled AS user_disabled
     FROM user_webauthn_credentials c
     JOIN team_users u ON u.id = c.user_id
     WHERE c.credential_id = $1`,
    [params.response.id]
  )
  const credRow = credRes.rows[0]
  if (!credRow || Boolean(credRow.user_disabled)) {
    throw new Error('Registered device passkey not found or account disabled')
  }

  const verification = await verifyAuthenticationResponse({
    response: params.response,
    expectedChallenge: rec.challenge,
    expectedOrigin: params.expectedOrigin,
    expectedRPID: params.expectedRPID ? normalizeRpId(params.expectedRPID) : rec.rpId,
    requireUserVerification: false,
    credential: {
      id: String(credRow.credential_id),
      publicKey: new Uint8Array(Buffer.from(String(credRow.public_key_b64), 'base64')),
      counter: Number(credRow.counter || 0),
      transports: parseTransports(credRow.transports) as unknown as ('ble' | 'cable' | 'hybrid' | 'internal' | 'nfc' | 'smart-card' | 'usb')[],
    },
  })
  if (!verification.verified) {
    throw new Error('Device passkey verification failed')
  }

  await db.query('UPDATE user_webauthn_credentials SET counter = $2, last_used_at = NOW() WHERE id = $1', [String(credRow.id), verification.authenticationInfo.newCounter])

  const userRes = await db.query('SELECT * FROM team_users WHERE id = $1', [String(credRow.user_id)])
  const userRow = userRes.rows[0]
  if (!userRow || Boolean(userRow.disabled)) {
    throw new Error('Account not found or disabled')
  }
  return userRow
}

export async function revokeDeviceSession(db: TeamDbClient, userId: string, sessionId: string, currentTokenId: string): Promise<void> {
  if (!sessionId || sessionId === currentTokenId) {
    throw new Error('Cannot revoke the active current device session; use Sign Out instead')
  }
  await db.query('DELETE FROM personal_access_tokens WHERE id = $1 AND user_id = $2', [sessionId, userId])
}
