import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { TeamAuthAndConfigStore } from '@/services/team-server/auth-store'
import type { TeamDbClient, TeamDbQueryResult } from '@/services/team-server/db'
import { createTeamFetchHandler } from '@/services/team-server/router'
import { computeHotpCode } from '@/services/team-server/totp'
import { TeamVectorKnowledgeStore } from '@/services/team-server/vector-store'

function createSecurityMemoryDb(): TeamDbClient {
  const users = new Map<string, Record<string, unknown>>()
  const pats = new Map<string, Record<string, unknown>>()
  const kv = new Map<string, { payload: unknown; updated_by?: string; updated_at: string }>()
  const totp = new Map<string, Record<string, unknown>>()
  const webauthn = new Map<string, Record<string, unknown>>()

  return {
    async close() {},
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<TeamDbQueryResult<T>> {
      const norm = sql.replace(/\s+/g, ' ').trim()

      if (norm.startsWith('SELECT COUNT(*)::text AS count FROM team_users')) {
        return { rows: [{ count: String(users.size) } as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('SELECT payload FROM team_kv_configs WHERE config_key =')) {
        const key = norm.includes("'vault_key_check'") ? 'vault_key_check' : String(params[0])
        const hit = kv.get(key)
        return { rows: hit ? ([{ payload: hit.payload, updated_at: hit.updated_at }] as unknown as T[]) : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('SELECT payload, updated_at FROM team_kv_configs WHERE config_key =')) {
        const hit = kv.get(String(params[0]))
        return { rows: hit ? ([{ payload: hit.payload, updated_at: hit.updated_at }] as unknown as T[]) : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('INSERT INTO team_kv_configs')) {
        const key = norm.includes("'vault_key_check'") ? 'vault_key_check' : String(params[0])
        const rawJson = norm.includes("'vault_key_check'") ? String(params[0]) : String(params[1])
        if (norm.includes('DO NOTHING') && kv.has(key)) return { rows: [], rowCount: 0 }
        kv.set(key, { payload: JSON.parse(rawJson), updated_by: String(params[2] || ''), updated_at: new Date().toISOString() })
        return { rows: [], rowCount: 1 }
      }
      if (norm.startsWith('INSERT INTO team_users')) {
        const [id, username, displayName, passwordHash, role, permsJson, source] = params
        const row = {
          id: String(id),
          username: String(username),
          display_name: String(displayName),
          password_hash: passwordHash ? String(passwordHash) : null,
          role: String(role),
          permissions: JSON.parse(String(permsJson)),
          disabled: false,
          source: String(source),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        users.set(row.id, row)
        return { rows: [row as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('SELECT * FROM team_users WHERE id =')) {
        const hit = users.get(String(params[0]))
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('SELECT id, disabled FROM team_users WHERE username =')) {
        const hit = [...users.values()].find((u) => u.username === params[0])
        return { rows: hit ? [{ id: hit.id, disabled: hit.disabled } as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('SELECT * FROM team_users WHERE username =')) {
        const hit = [...users.values()].find((u) => u.username === params[0])
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('INSERT INTO personal_access_tokens')) {
        const [id, userId, name, prefix, hash, scopesJson, expiresAt] = params
        const row = {
          id: String(id),
          user_id: String(userId),
          name: String(name),
          token_prefix: String(prefix),
          token_sha256: String(hash),
          scopes: JSON.parse(String(scopesJson)),
          expires_at: expiresAt || null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        }
        pats.set(row.id, row)
        return { rows: [row as unknown as T], rowCount: 1 }
      }
      if (norm.includes('FROM personal_access_tokens p JOIN team_users u')) {
        const hash = String(params[0])
        const pat = [...pats.values()].find((p) => p.token_sha256 === hash)
        if (!pat) return { rows: [], rowCount: 0 }
        const user = users.get(String(pat.user_id))
        if (!user) return { rows: [], rowCount: 0 }
        return {
          rows: [{ ...user, pat_id: pat.id, pat_scopes: pat.scopes, pat_expires_at: pat.expires_at } as unknown as T],
          rowCount: 1,
        }
      }
      if (norm.startsWith('SELECT id, name, token_prefix, scopes, last_used_at, expires_at, created_at FROM personal_access_tokens WHERE user_id = $1')) {
        const matched = [...pats.values()].filter((p) => p.user_id === params[0])
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }
      if (norm.startsWith('DELETE FROM personal_access_tokens WHERE id = $1 AND user_id = $2')) {
        const hit = pats.get(String(params[0]))
        if (!hit || hit.user_id !== params[1]) return { rows: [], rowCount: 0 }
        pats.delete(String(params[0]))
        return { rows: [], rowCount: 1 }
      }

      if (norm.startsWith('SELECT enabled FROM user_totp_factors WHERE user_id = $1') || norm.startsWith('SELECT * FROM user_totp_factors WHERE user_id = $1')) {
        const hit = totp.get(String(params[0]))
        if (!hit) return { rows: [], rowCount: 0 }
        if (norm.includes('AND enabled = TRUE') && !hit.enabled) return { rows: [], rowCount: 0 }
        return { rows: [hit as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('SELECT enabled, verified_at, recovery_hashes FROM user_totp_factors WHERE user_id = $1')) {
        const hit = totp.get(String(params[0]))
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('INSERT INTO user_totp_factors')) {
        const [userId, sealedRaw] = params
        const row = {
          user_id: String(userId),
          sealed_secret: JSON.parse(String(sealedRaw)),
          recovery_hashes: [],
          enabled: false,
          verified_at: null,
          updated_at: new Date().toISOString(),
        }
        totp.set(String(userId), row)
        return { rows: [row as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('UPDATE user_totp_factors SET enabled = TRUE')) {
        const [userId, hashesRaw] = params
        const hit = totp.get(String(userId))
        if (hit) {
          hit.enabled = true
          hit.verified_at = new Date().toISOString()
          hit.recovery_hashes = JSON.parse(String(hashesRaw))
        }
        return { rows: [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('UPDATE user_totp_factors SET recovery_hashes = $2::jsonb')) {
        const [userId, hashesRaw] = params
        const hit = totp.get(String(userId))
        if (hit) hit.recovery_hashes = JSON.parse(String(hashesRaw))
        return { rows: [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('DELETE FROM user_totp_factors WHERE user_id = $1')) {
        const deleted = totp.delete(String(params[0]))
        return { rows: [], rowCount: deleted ? 1 : 0 }
      }

      if (norm.startsWith('SELECT id, credential_id, device_name')) {
        const matched = [...webauthn.values()].filter((w) => w.user_id === params[0])
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }
      if (norm.startsWith('SELECT credential_id, transports FROM user_webauthn_credentials WHERE user_id = $1 AND rp_id = $2')) {
        const matched = [...webauthn.values()].filter((w) => w.user_id === params[0] && w.rp_id === params[1])
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }
      if (norm.startsWith('SELECT credential_id, transports FROM user_webauthn_credentials WHERE user_id = $1')) {
        const matched = [...webauthn.values()].filter((w) => w.user_id === params[0])
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }
      if (norm.startsWith('INSERT INTO user_webauthn_credentials')) {
        const [id, userId, credentialId, publicKeyB64, counter, rpId, deviceName, deviceType, backedUp, transportsJson] = params
        const row = {
          id: String(id),
          user_id: String(userId),
          credential_id: String(credentialId),
          public_key_b64: String(publicKeyB64),
          counter: Number(counter),
          rp_id: String(rpId),
          device_name: String(deviceName),
          device_type: String(deviceType),
          backed_up: Boolean(backedUp),
          transports: JSON.parse(String(transportsJson)),
          last_used_at: null,
          created_at: new Date().toISOString(),
        }
        webauthn.set(row.id, row)
        return { rows: [row as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('DELETE FROM user_webauthn_credentials WHERE id = $1 AND user_id = $2')) {
        const hit = webauthn.get(String(params[0]))
        if (!hit || hit.user_id !== params[1]) return { rows: [], rowCount: 0 }
        webauthn.delete(String(params[0]))
        return { rows: [], rowCount: 1 }
      }
      if (norm.startsWith('SELECT COUNT(*)::text AS count FROM user_webauthn_credentials WHERE rp_id = $1')) {
        const count = [...webauthn.values()].filter((w) => w.rp_id === params[0]).length
        return { rows: [{ count: String(count) } as unknown as T], rowCount: 1 }
      }

      return { rows: [], rowCount: 0 }
    },
  }
}

describe('Team Server 2FA (TOTP + recovery codes), WebAuthn registration options & Device session management', () => {
  let prevDataDir: string | undefined
  let tmpDir: string

  beforeEach(() => {
    prevDataDir = process.env.YGGIT_DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-sec-2fa-'))
    process.env.YGGIT_DATA_DIR = tmpDir
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    if (prevDataDir === undefined) delete process.env.YGGIT_DATA_DIR
    else process.env.YGGIT_DATA_DIR = prevDataDir
  })

  it('enforces TOTP 2FA on login, supports single-use recovery codes, exposes device sessions, and generates WebAuthn options', async () => {
    const db = createSecurityMemoryDb()
    const authStore = new TeamAuthAndConfigStore(db, tmpDir)
    const boot = await authStore.initializeOnBoot()
    const vectorStore = new TeamVectorKnowledgeStore(db, false)
    const handler = createTeamFetchHandler({ db, authStore, vectorStore, version: 'test', pgvectorAvailable: false, embeddingDim: 1536 })

    const bootRes = await handler(
      new Request('http://team.test/api/team/bootstrap-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupToken: boot.generatedSetupToken!, username: 'alice', displayName: 'Alice', password: 'password-1234' }),
      })
    )
    const aliceSession1 = ((await bootRes.json()) as { data: { rawToken: string; tokenSummary: { id: string } } }).data

    // Sign in from a second client device so devices list shows 2 sessions
    const device2Res = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'password-1234', clientLabel: 'Work Laptop' }),
      })
    )
    const aliceSession2 = ((await device2Res.json()) as { data: { rawToken: string; tokenSummary: { id: string } } }).data

    // Setup TOTP 2FA
    const setupRes = await handler(
      new Request('http://team.test/api/team/security/totp/setup', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}` },
      })
    )
    expect(setupRes.status).toBe(200)
    const setupData = ((await setupRes.json()) as { data: { secret: string; otpauthUrl: string } }).data
    expect(setupData.otpauthUrl).toContain('otpauth://totp/')
    expect(setupData.secret.length).toBeGreaterThanOrEqual(16)

    // Wrong 6-digit code cannot activate 2FA
    const badConfirm = await handler(
      new Request('http://team.test/api/team/security/totp/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: '000000' }),
      })
    )
    expect(badConfirm.status).toBe(400)

    // Valid TOTP code enables 2FA and returns 8 recovery codes
    const step = Math.floor(Date.now() / 1000 / 30)
    const liveTotp = computeHotpCode(setupData.secret, step)
    const goodConfirm = await handler(
      new Request('http://team.test/api/team/security/totp/verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: liveTotp }),
      })
    )
    expect(goodConfirm.status).toBe(200)
    const recoveryCodes = ((await goodConfirm.json()) as { data: { recoveryCodes: string[] } }).data.recoveryCodes
    expect(recoveryCodes).toHaveLength(8)

    // Login without TOTP code triggers TOTP_REQUIRED
    const noTotpLogin = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'password-1234' }),
      })
    )
    expect(noTotpLogin.status).toBe(401)
    expect(await noTotpLogin.json()).toMatchObject({ ok: false, code: 'TOTP_REQUIRED' })

    // Login with valid TOTP code succeeds
    const totpLogin = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'password-1234', totpCode: liveTotp }),
      })
    )
    expect(totpLogin.status).toBe(200)

    // Single-use recovery code works once and fails on reuse
    const recoveryCode = recoveryCodes[0]!
    const recLogin1 = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'password-1234', totpCode: recoveryCode }),
      })
    )
    expect(recLogin1.status).toBe(200)

    const recLoginReuse = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'password-1234', totpCode: recoveryCode }),
      })
    )
    expect(recLoginReuse.status).toBe(401)

    // Security overview shows TOTP enabled, remaining recovery codes = 7, and active devices
    const overviewRes = await handler(
      new Request('http://team.test/api/team/security/overview', {
        method: 'GET',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}` },
      })
    )
    expect(overviewRes.status).toBe(200)
    const overview = ((await overviewRes.json()) as { data: { totp: { enabled: boolean; remainingRecoveryCodes: number }; devices: Array<{ id: string; isCurrent: boolean }> } })
      .data
    expect(overview.totp.enabled).toBe(true)
    expect(overview.totp.remainingRecoveryCodes).toBe(7)
    expect(overview.devices.find((d) => d.id === aliceSession1.tokenSummary.id)?.isCurrent).toBe(true)

    // Cannot revoke current session; can revoke remote session
    const revokeSelf = await handler(
      new Request(`http://team.test/api/team/security/devices?id=${encodeURIComponent(aliceSession1.tokenSummary.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}` },
      })
    )
    expect(revokeSelf.status).toBe(400)

    const revokeRemote = await handler(
      new Request(`http://team.test/api/team/security/devices?id=${encodeURIComponent(aliceSession2.tokenSummary.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}` },
      })
    )
    expect(revokeRemote.status).toBe(200)

    // WebAuthn registration options succeed
    const regOptRes = await handler(
      new Request('http://team.test/api/team/security/webauthn/register/options', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rpId: 'localhost' }),
      })
    )
    expect(regOptRes.status).toBe(200)
    const regOptJson = (await regOptRes.json()) as { data: { challengeId: string; options: { rp: { id: string } } } }
    expect(regOptJson.data.options.rp.id).toBe('localhost')

    // Disable 2FA with current password
    const disableRes = await handler(
      new Request('http://team.test/api/team/security/totp/disable', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceSession1.rawToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'password-1234' }),
      })
    )
    expect(disableRes.status).toBe(200)

    const postDisableLogin = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'password-1234' }),
      })
    )
    expect(postDisableLogin.status).toBe(200)
  })
})
