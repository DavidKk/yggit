import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite'

import { getAuthSessionStatus } from '@/lib/auth/service'
import { getOrCreateSessionSecret, resolveAuthDbPath } from '@/lib/auth/sqlite-store'
import { classifyCredentialSource, type PersonalAuthMethod, type PersonalPlatformCredentialSummary, resolveManagedOAuthProviders } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { canUseDisk } from '@/lib/service-mode'
import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from '@/services/team/client-binding'

export interface UserPlatformCredentialRecord {
  origin: string
  host: string
  provider: PlatformProvider
  username: string
  authMethod: PersonalAuthMethod
  token: string
  updatedAt: number
}

interface SealedPayload {
  iv: string
  tag: string
  ct: string
}

interface SqliteModule {
  DatabaseSync: new (dbPath: string) => SqliteDatabase
}

let cachedCredDb: { path: string; instance: SqliteDatabase } | null = null

function normalizeOrigin(raw: string): { origin: string; host: string } | null {
  const trimmed = (raw || '').trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    return {
      origin: parsed.origin.toLowerCase(),
      host: parsed.host.toLowerCase(),
    }
  } catch {
    return null
  }
}

function ensureUserCredDb(): SqliteDatabase | null {
  if (!canUseDisk()) return null
  const mod = process.getBuiltinModule?.('node:sqlite') as SqliteModule | undefined
  if (!mod?.DatabaseSync) return null

  const targetPath = resolveAuthDbPath()
  if (cachedCredDb && cachedCredDb.path === targetPath) {
    return cachedCredDb.instance
  }
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 })
  }
  const db = new mod.DatabaseSync(targetPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS user_platform_credentials (
      user_id TEXT NOT NULL,
      origin TEXT NOT NULL,
      provider TEXT NOT NULL,
      username TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      sealed_secret TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, origin)
    );
  `)
  cachedCredDb = { path: targetPath, instance: db }
  return db
}

function deriveUserKey(userId: string): Buffer {
  return createHmac('sha256', getOrCreateSessionSecret()).update(`yggit:user-platform-cred-key:${userId}`).digest()
}

function sealForUser(userId: string, origin: string, plainToken: string): string {
  const key = deriveUserKey(userId)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(`yggit:user-cred:${userId}:${origin}`, 'utf8'))
  const encrypted = Buffer.concat([cipher.update(plainToken, 'utf8'), cipher.final()])
  const payload: SealedPayload = {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: encrypted.toString('base64'),
  }
  return JSON.stringify(payload)
}

function unsealForUser(userId: string, origin: string, rawSealed: string): string | null {
  try {
    const parsed = JSON.parse(rawSealed) as Partial<SealedPayload>
    if (!parsed.iv || !parsed.tag || !parsed.ct) return null
    const key = deriveUserKey(userId)
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'))
    decipher.setAAD(Buffer.from(`yggit:user-cred:${userId}:${origin}`, 'utf8'))
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
    const decrypted = Buffer.concat([decipher.update(Buffer.from(parsed.ct, 'base64')), decipher.final()])
    return decrypted.toString('utf8')
  } catch {
    return null
  }
}

async function resolveActiveTeamUserId(request: Request): Promise<{ mode: 'team-server'; userId: string } | { mode: 'local-auth'; userId: string } | null> {
  const binding = getClientTeamBindingStatus()
  if (binding.connected && !binding.paused && binding.user?.id) {
    return { mode: 'team-server', userId: binding.user.id }
  }
  const session = await getAuthSessionStatus(request)
  if (session.authEnabled && session.user?.id) {
    return { mode: 'local-auth', userId: session.user.id }
  }
  return null
}

/** Resolve the authenticated Team user's own encrypted platform token for `originOrRepoUrl` (strictly per-user; never admin/env tokens). */
export async function resolveRequestUserPlatformCredential(request: Request, originOrRepoUrl: string): Promise<UserPlatformCredentialRecord | null> {
  const norm = normalizeOrigin(originOrRepoUrl)
  if (!norm) return null
  const identity = await resolveActiveTeamUserId(request)
  if (!identity) return null

  if (identity.mode === 'team-server') {
    try {
      const res = await forwardAuthenticatedTeamRequest(`/api/team/credentials?origin=${encodeURIComponent(norm.origin)}`)
      if (!res.ok) return null
      const json = (await res.json().catch(() => null)) as {
        data?: {
          credential?: { origin?: string; provider?: string; username?: string; authMethod?: string; token?: string } | null
        }
      } | null
      const cred = json?.data?.credential
      if (cred?.token && (cred.provider === 'github' || cred.provider === 'gitlab')) {
        return {
          origin: norm.origin,
          host: norm.host,
          provider: cred.provider,
          username: cred.username || 'member',
          authMethod: cred.authMethod === 'oauth' ? 'oauth' : 'pat',
          token: cred.token,
          updatedAt: Date.now(),
        }
      }
    } catch {
      // Fall through to local per-user sqlite cache if available
    }
  }

  const db = ensureUserCredDb()
  if (!db) return null
  const row = db
    .prepare('SELECT origin, provider, username, auth_method, sealed_secret, updated_at FROM user_platform_credentials WHERE user_id = ? AND origin = ?')
    .get(identity.userId, norm.origin) as { origin: string; provider: string; username: string; auth_method: string; sealed_secret: string; updated_at: number } | undefined
  if (!row) return null
  const token = unsealForUser(identity.userId, norm.origin, row.sealed_secret)
  if (!token) return null

  return {
    origin: norm.origin,
    host: norm.host,
    provider: row.provider === 'github' ? 'github' : 'gitlab',
    username: row.username,
    authMethod: row.auth_method === 'oauth' ? 'oauth' : 'pat',
    token,
    updatedAt: row.updated_at,
  }
}

export async function hasRequestUserPlatformCredential(request: Request, hostOrOrigin: string): Promise<boolean> {
  const cred = await resolveRequestUserPlatformCredential(request, hostOrOrigin)
  return Boolean(cred?.token)
}

export async function listRequestUserPlatformCredentials(request: Request): Promise<PersonalPlatformCredentialSummary[]> {
  const identity = await resolveActiveTeamUserId(request)
  if (!identity) return []
  const definitions = resolveManagedOAuthProviders()

  if (identity.mode === 'team-server') {
    try {
      const res = await forwardAuthenticatedTeamRequest('/api/team/credentials')
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          data?: {
            credentials?: Array<{ origin?: string; provider?: string; username?: string; auth_method?: string; updated_at?: string | number }>
          }
        } | null
        const rows = json?.data?.credentials
        if (Array.isArray(rows)) {
          return rows.flatMap((row): PersonalPlatformCredentialSummary[] => {
            const norm = normalizeOrigin(row.origin || '')
            if (!norm) return []
            const provider: PlatformProvider = row.provider === 'github' ? 'github' : 'gitlab'
            return [
              {
                provider,
                origin: norm.origin,
                host: norm.host,
                username: row.username || norm.host,
                authMethod: row.auth_method === 'oauth' ? 'oauth' : 'pat',
                source: classifyCredentialSource(norm.origin, definitions),
                updatedAt: typeof row.updated_at === 'number' ? row.updated_at : Date.parse(String(row.updated_at || '')) || Date.now(),
              },
            ]
          })
        }
      }
    } catch {
      // Fall through to local per-user sqlite store
    }
  }

  const db = ensureUserCredDb()
  if (!db) return []
  const rows = db
    .prepare('SELECT origin, provider, username, auth_method, updated_at FROM user_platform_credentials WHERE user_id = ? ORDER BY updated_at DESC')
    .all(identity.userId) as Array<{ origin: string; provider: string; username: string; auth_method: string; updated_at: number }>

  return rows.flatMap((row): PersonalPlatformCredentialSummary[] => {
    const norm = normalizeOrigin(row.origin)
    if (!norm) return []
    const provider: PlatformProvider = row.provider === 'github' ? 'github' : 'gitlab'
    return [
      {
        provider,
        origin: norm.origin,
        host: norm.host,
        username: row.username || norm.host,
        authMethod: row.auth_method === 'oauth' ? 'oauth' : 'pat',
        source: classifyCredentialSource(norm.origin, definitions),
        updatedAt: row.updated_at,
      },
    ]
  })
}

export function upsertLocalAuthUserPlatformCredential(
  userId: string,
  input: { origin: string; provider: PlatformProvider; username: string; authMethod: PersonalAuthMethod; token: string }
): boolean {
  const norm = normalizeOrigin(input.origin)
  const cleanToken = input.token.trim()
  if (!userId || !norm || !cleanToken) return false
  const db = ensureUserCredDb()
  if (!db) return false
  const sealed = sealForUser(userId, norm.origin, cleanToken)
  db.prepare(
    `INSERT INTO user_platform_credentials (user_id, origin, provider, username, auth_method, sealed_secret, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, origin) DO UPDATE SET
       provider = excluded.provider,
       username = excluded.username,
       auth_method = excluded.auth_method,
       sealed_secret = excluded.sealed_secret,
       updated_at = excluded.updated_at`
  ).run(userId, norm.origin, input.provider, input.username.trim() || norm.host, input.authMethod, sealed, Date.now())
  return true
}

export function deleteLocalAuthUserPlatformCredential(userId: string, originUrl: string): boolean {
  const norm = normalizeOrigin(originUrl)
  if (!userId || !norm) return false
  const db = ensureUserCredDb()
  if (!db) return false
  const res = db.prepare('DELETE FROM user_platform_credentials WHERE user_id = ? AND origin = ?').run(userId, norm.origin)
  return Number(res.changes ?? 0) > 0
}

export async function upsertRequestUserPlatformCredential(
  request: Request,
  input: { origin: string; provider: PlatformProvider; username: string; authMethod: PersonalAuthMethod; token: string }
): Promise<boolean> {
  const norm = normalizeOrigin(input.origin)
  const cleanToken = input.token.trim()
  if (!norm || !cleanToken) return false
  const identity = await resolveActiveTeamUserId(request)
  if (!identity) return false

  if (identity.mode === 'team-server') {
    try {
      const res = await forwardAuthenticatedTeamRequest('/api/team/credentials', {
        method: 'POST',
        body: JSON.stringify({
          origin: norm.origin,
          provider: input.provider,
          username: input.username.trim() || norm.host,
          authMethod: input.authMethod,
          token: cleanToken,
        }),
      })
      if (res.ok) return true
    } catch {
      // Fall through
    }
  }

  return upsertLocalAuthUserPlatformCredential(identity.userId, { ...input, origin: norm.origin, token: cleanToken })
}

export async function deleteRequestUserPlatformCredential(request: Request, originUrl: string): Promise<boolean> {
  const norm = normalizeOrigin(originUrl)
  if (!norm) return false
  const identity = await resolveActiveTeamUserId(request)
  if (!identity) return false

  let deleted = false
  if (identity.mode === 'team-server') {
    try {
      const res = await forwardAuthenticatedTeamRequest(`/api/team/credentials?origin=${encodeURIComponent(norm.origin)}`, {
        method: 'DELETE',
      })
      deleted = res.ok
    } catch {
      // Fall through
    }
  }
  const localDeleted = deleteLocalAuthUserPlatformCredential(identity.userId, norm.origin)
  return deleted || localDeleted
}
