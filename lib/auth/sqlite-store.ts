import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite'

import { canUseDisk } from '@/lib/service-mode'

import {
  type AuthMode,
  type AuthPermission,
  type AuthRole,
  type AuthRuntimeConfig,
  type AuthUser,
  type ExternalHeaderConfig,
  normalizeAuthRole,
  resolveEffectivePermissions,
} from './types'

interface SqliteModule {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabase
}

interface RawUserRow {
  id: string
  username: string
  display_name: string
  password_hash: string
  role: string
  source?: string
  custom_permissions: string | null
  disabled: number
  created_at: number
  updated_at: number
}

interface RawSessionRow {
  id: string
  user_id: string
  expires_at: number
}

const DEFAULT_EXTERNAL_HEADERS: ExternalHeaderConfig = {
  userHeader: 'x-auth-user',
  displayNameHeader: 'x-auth-name',
  rolesHeader: 'x-auth-roles',
  secretHeader: 'x-yggit-proxy-secret',
}

let cachedDb: { path: string; instance: SqliteDatabase } | null = null

export function resolveAuthDbPath(): string {
  const explicitPath = process.env.YGGIT_AUTH_DB_PATH?.trim()
  if (explicitPath) return explicitPath

  const explicitDataDir = (process.env.YGGIT_DATA_DIR || process.env.CHAYA_DATA_DIR)?.trim()
  if (explicitDataDir) {
    return path.join(path.resolve(explicitDataDir), 'auth', 'auth.db')
  }
  if (process.platform === 'darwin' && process.env.HOME) {
    return path.join(process.env.HOME, 'Library', 'Application Support', 'Yggit', 'data', 'auth', 'auth.db')
  }
  return path.resolve(process.cwd(), 'data', 'auth', 'auth.db')
}

function getSqliteModule(): SqliteModule {
  const mod = process.getBuiltinModule?.('node:sqlite') as SqliteModule | undefined
  if (!mod?.DatabaseSync) {
    throw new Error('Built-in node:sqlite module is unavailable in this Node runtime')
  }
  return mod
}

function ensureAuthDb(): SqliteDatabase {
  const targetPath = resolveAuthDbPath()
  if (cachedDb && cachedDb.path === targetPath) {
    return cachedDb.instance
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 })
  }

  const { DatabaseSync } = getSqliteModule()
  const db = new DatabaseSync(targetPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS auth_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'builtin',
      custom_permissions TEXT,
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
  `)

  // Safe schema migration for existing dev databases missing the `source` column
  try {
    db.exec(`ALTER TABLE users ADD COLUMN source TEXT NOT NULL DEFAULT 'builtin'`)
  } catch {
    // Column already exists
  }

  if (cachedDb && cachedDb.path !== targetPath) {
    cachedDb.instance.close()
  }
  cachedDb = { path: targetPath, instance: db }
  return db
}

export function resetAuthDbForTests(): void {
  if (cachedDb) {
    cachedDb.instance.close()
    cachedDb = null
  }
}

export function isAuthStorageAvailable(): boolean {
  if (process.env.YGGIT_AUTH_DB_PATH?.trim()) return true
  if (process.env.NODE_ENV === 'test') return false
  return canUseDisk()
}

function isAuthDbInitializedOnDisk(): boolean {
  const targetPath = resolveAuthDbPath()
  if (targetPath === ':memory:') return cachedDb?.path === ':memory:'
  return fs.existsSync(targetPath)
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${derived}`
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':')
  if (!salt || !expectedHex) return false
  const derived = scryptSync(password, salt, 64)
  const expected = Buffer.from(expectedHex, 'hex')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

function rowToAuthUser(row: RawUserRow): AuthUser {
  const role = normalizeAuthRole(row.role)
  let customPerms: string[] | null = null
  if (row.custom_permissions) {
    try {
      const parsed = JSON.parse(row.custom_permissions)
      if (Array.isArray(parsed)) customPerms = parsed
    } catch {
      customPerms = null
    }
  }
  const source = row.source === 'signet' ? 'signet' : row.source === 'external' ? 'external' : 'builtin'
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role,
    permissions: resolveEffectivePermissions(role, customPerms),
    disabled: Boolean(row.disabled),
    source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const DEFAULT_SIGNET_ORIGIN = 'https://vercel-2fa.vercel.app'

function resolveDefaultSignetOrigin(): string {
  const sdkUrl = (process.env.SIGNET_SDK_URL || process.env.NEXT_PUBLIC_SIGNET_SDK_URL)?.trim()
  let fromSdk = ''
  if (sdkUrl) {
    try {
      fromSdk = new URL(sdkUrl).origin
    } catch {
      fromSdk = ''
    }
  }
  const raw = process.env.SIGNET_ORIGIN?.trim() || process.env.SIGNET_AUTH_ORIGIN?.trim() || process.env.NEXT_PUBLIC_SIGNET_ORIGIN?.trim() || fromSdk || DEFAULT_SIGNET_ORIGIN
  return raw.replace(/\/+$/, '')
}

function getConfigValue(db: SqliteDatabase, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM auth_config WHERE key = ?').get(key) as { value?: string } | undefined
  return row?.value
}

function setConfigValue(db: SqliteDatabase, key: string, value: string): void {
  db.prepare('INSERT INTO auth_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

export function getOrCreateSessionSecret(): string {
  const envSecret = (process.env.YGGIT_AUTH_SECRET || process.env.YGGIT_AUTH_TOKEN)?.trim()
  if (envSecret) return envSecret

  if (!isAuthStorageAvailable()) {
    return 'yggit-ephemeral-dev-secret-change-in-production'
  }

  const db = ensureAuthDb()
  const existing = getConfigValue(db, 'session_secret')
  if (existing) return existing
  const generated = randomBytes(32).toString('hex')
  setConfigValue(db, 'session_secret', generated)
  return generated
}

export function getAuthRuntimeConfig(): AuthRuntimeConfig {
  const envRequired = process.env.YGGIT_AUTH_REQUIRED?.trim()
  const envLocked = envRequired === '1' || envRequired === '0'
  const storageAvailable = isAuthStorageAvailable()

  let dbEnabled = false
  let dbMode: AuthMode = 'builtin'
  let dbSignetEnabled: boolean | undefined
  let dbSignetOrigin = ''
  let dbSignetAudience = ''
  let dbSignetDefaultRole: AuthRole | undefined
  let externalHeaders: ExternalHeaderConfig = { ...DEFAULT_EXTERNAL_HEADERS }
  let externalWebhookUrl = ''

  if (storageAvailable && isAuthDbInitializedOnDisk()) {
    const db = ensureAuthDb()
    dbEnabled = getConfigValue(db, 'auth_enabled') === '1'
    const rawMode = getConfigValue(db, 'auth_mode')
    if (rawMode === 'builtin' || rawMode === 'external-headers' || rawMode === 'external-webhook') {
      dbMode = rawMode
    }
    const rawSignet = getConfigValue(db, 'signet_enabled')
    if (rawSignet === '1' || rawSignet === '0') {
      dbSignetEnabled = rawSignet === '1'
    }
    dbSignetOrigin = getConfigValue(db, 'signet_origin') || ''
    dbSignetAudience = getConfigValue(db, 'signet_audience') || ''
    const rawSignetRole = getConfigValue(db, 'signet_default_role')
    if (rawSignetRole) {
      dbSignetDefaultRole = normalizeAuthRole(rawSignetRole)
    }
    const rawHeaders = getConfigValue(db, 'external_headers')
    if (rawHeaders) {
      try {
        externalHeaders = { ...DEFAULT_EXTERNAL_HEADERS, ...(JSON.parse(rawHeaders) as Partial<ExternalHeaderConfig>) }
      } catch {
        externalHeaders = { ...DEFAULT_EXTERNAL_HEADERS }
      }
    }
    externalWebhookUrl = getConfigValue(db, 'external_webhook_url') || ''
  }

  const envMode = process.env.YGGIT_AUTH_MODE?.trim()
  const resolvedMode: AuthMode = envMode === 'builtin' || envMode === 'external-headers' || envMode === 'external-webhook' ? envMode : dbMode
  const authEnabled = envRequired === '1' ? true : envRequired === '0' ? false : dbEnabled

  const envEnableSignet = process.env.ENABLE_SIGNET_LOGIN?.trim()
  const hasExplicitSignetEnv = Boolean(process.env.SIGNET_ORIGIN || process.env.SIGNET_AUTH_ORIGIN || process.env.SIGNET_SDK_URL)
  const signetEnabled = envEnableSignet === '0' ? false : envEnableSignet === '1' ? true : dbSignetEnabled !== undefined ? dbSignetEnabled : hasExplicitSignetEnv

  return {
    authEnabled,
    envLocked,
    authMode: resolvedMode,
    signetEnabled,
    signetOrigin: (dbSignetOrigin || resolveDefaultSignetOrigin()).replace(/\/+$/, ''),
    signetAudience: process.env.SIGNET_AUDIENCE?.trim() || dbSignetAudience || 'yggit',
    signetDefaultRole: process.env.SIGNET_DEFAULT_ROLE?.trim() ? normalizeAuthRole(process.env.SIGNET_DEFAULT_ROLE) : dbSignetDefaultRole || 'developer',
    externalHeaders: {
      userHeader: process.env.YGGIT_AUTH_HEADER_USER?.trim().toLowerCase() || externalHeaders.userHeader,
      displayNameHeader: process.env.YGGIT_AUTH_HEADER_NAME?.trim().toLowerCase() || externalHeaders.displayNameHeader,
      rolesHeader: process.env.YGGIT_AUTH_HEADER_ROLES?.trim().toLowerCase() || externalHeaders.rolesHeader,
      secretHeader: process.env.YGGIT_AUTH_HEADER_SECRET?.trim().toLowerCase() || externalHeaders.secretHeader,
    },
    externalWebhookUrl: process.env.YGGIT_AUTH_WEBHOOK_URL?.trim() || externalWebhookUrl,
    storageAvailable,
  }
}

export function updateAuthRuntimeConfig(patch: {
  authEnabled?: boolean
  authMode?: AuthMode
  signetEnabled?: boolean
  signetOrigin?: string
  signetAudience?: string
  signetDefaultRole?: AuthRole
  externalHeaders?: Partial<ExternalHeaderConfig>
  externalWebhookUrl?: string
}): AuthRuntimeConfig {
  if (!isAuthStorageAvailable()) {
    throw new Error('Persistent auth configuration requires disk storage (self-hosted/server mode)')
  }
  const db = ensureAuthDb()
  if (typeof patch.authEnabled === 'boolean') {
    setConfigValue(db, 'auth_enabled', patch.authEnabled ? '1' : '0')
  }
  if (patch.authMode) {
    setConfigValue(db, 'auth_mode', patch.authMode)
  }
  if (typeof patch.signetEnabled === 'boolean') {
    setConfigValue(db, 'signet_enabled', patch.signetEnabled ? '1' : '0')
  }
  if (typeof patch.signetOrigin === 'string' && patch.signetOrigin.trim()) {
    setConfigValue(db, 'signet_origin', patch.signetOrigin.trim().replace(/\/+$/, ''))
  }
  if (typeof patch.signetAudience === 'string' && patch.signetAudience.trim()) {
    setConfigValue(db, 'signet_audience', patch.signetAudience.trim())
  }
  if (patch.signetDefaultRole) {
    setConfigValue(db, 'signet_default_role', patch.signetDefaultRole)
  }
  if (patch.externalHeaders) {
    const current = getAuthRuntimeConfig().externalHeaders
    setConfigValue(db, 'external_headers', JSON.stringify({ ...current, ...patch.externalHeaders }))
  }
  if (typeof patch.externalWebhookUrl === 'string') {
    setConfigValue(db, 'external_webhook_url', patch.externalWebhookUrl.trim())
  }
  return getAuthRuntimeConfig()
}

export function hasAnyBuiltinUsers(): boolean {
  if (!isAuthStorageAvailable() || !isAuthDbInitializedOnDisk()) return false
  const db = ensureAuthDb()
  const row = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count?: number } | undefined
  return (row?.count ?? 0) > 0
}

export function listBuiltinUsers(): AuthUser[] {
  if (!isAuthStorageAvailable()) return []
  const db = ensureAuthDb()
  const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as RawUserRow[]
  return rows.map(rowToAuthUser)
}

export function getBuiltinUserById(userId: string): AuthUser | null {
  if (!isAuthStorageAvailable()) return null
  const db = ensureAuthDb()
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as RawUserRow | undefined
  return row ? rowToAuthUser(row) : null
}

export function createBuiltinUser(input: { username: string; displayName?: string; password: string; role: AuthRole; customPermissions?: AuthPermission[] }): AuthUser {
  if (!isAuthStorageAvailable()) {
    throw new Error('User store requires disk storage (self-hosted/server mode)')
  }
  const username = input.username.trim().toLowerCase()
  if (!/^[a-z0-9._-]{2,64}$/.test(username)) {
    throw new Error('Username must be 2-64 characters of lowercase letters, digits, ".", "_" or "-"')
  }
  if (input.password.length < 6) {
    throw new Error('Password must be at least 6 characters')
  }

  const db = ensureAuthDb()
  const now = Date.now()
  const id = randomUUID()
  const displayName = (input.displayName || '').trim() || username
  const customPermsJson = input.customPermissions?.length ? JSON.stringify(input.customPermissions) : null

  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, custom_permissions, disabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(id, username, displayName, hashPassword(input.password), input.role, customPermsJson, now, now)

  return getBuiltinUserById(id)!
}

export function getBuiltinUserByUsername(username: string): AuthUser | null {
  if (!isAuthStorageAvailable()) return null
  const db = ensureAuthDb()
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim().toLowerCase()) as RawUserRow | undefined
  return row ? rowToAuthUser(row) : null
}

/** Find or auto-provision a federated Signet (vercel-2fa) user in the built-in RBAC table. */
export function findOrCreateSignetUser(input: { username: string; displayName?: string; defaultRole: AuthRole }): AuthUser {
  const cleanUsername = input.username.trim().toLowerCase()
  const existing = getBuiltinUserByUsername(cleanUsername)
  if (existing) {
    return existing
  }

  const db = ensureAuthDb()
  const now = Date.now()
  const id = randomUUID()
  const displayName = (input.displayName || '').trim() || cleanUsername

  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, source, custom_permissions, disabled, created_at, updated_at)
     VALUES (?, ?, ?, '', ?, 'signet', NULL, 0, ?, ?)`
  ).run(id, cleanUsername, displayName, input.defaultRole, now, now)

  return getBuiltinUserById(id)!
}

export function verifyBuiltinCredentials(username: string, password: string): AuthUser | null {
  if (!isAuthStorageAvailable()) return null
  const db = ensureAuthDb()
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim().toLowerCase()) as RawUserRow | undefined
  if (!row || row.disabled || !row.password_hash.includes(':')) return null
  if (!verifyPassword(password, row.password_hash)) return null
  return rowToAuthUser(row)
}

export function updateBuiltinUser(
  userId: string,
  patch: {
    displayName?: string
    password?: string
    role?: AuthRole
    customPermissions?: AuthPermission[] | null
    disabled?: boolean
  }
): AuthUser {
  if (!isAuthStorageAvailable()) {
    throw new Error('User store requires disk storage')
  }
  const db = ensureAuthDb()
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as RawUserRow | undefined
  if (!existing) throw new Error('User not found')

  const nextRole = patch.role ?? normalizeAuthRole(existing.role)
  const nextDisabled = typeof patch.disabled === 'boolean' ? patch.disabled : Boolean(existing.disabled)

  if (existing.role === 'admin' && (nextRole !== 'admin' || nextDisabled)) {
    const activeAdmins = db.prepare(`SELECT COUNT(*) as count FROM users WHERE role = 'admin' AND disabled = 0 AND id != ?`).get(userId) as {
      count?: number
    }
    if ((activeAdmins?.count ?? 0) === 0) {
      throw new Error('Cannot remove or disable the last active administrator')
    }
  }

  if (patch.password !== undefined && patch.password.length > 0 && patch.password.length < 6) {
    throw new Error('Password must be at least 6 characters')
  }

  const nextDisplayName = patch.displayName?.trim() || existing.display_name
  const nextPasswordHash = patch.password ? hashPassword(patch.password) : existing.password_hash
  const nextPermsJson =
    patch.customPermissions === null
      ? null
      : Array.isArray(patch.customPermissions)
        ? patch.customPermissions.length > 0
          ? JSON.stringify(patch.customPermissions)
          : null
        : existing.custom_permissions
  const now = Date.now()

  db.prepare(`UPDATE users SET display_name = ?, password_hash = ?, role = ?, custom_permissions = ?, disabled = ?, updated_at = ? WHERE id = ?`).run(
    nextDisplayName,
    nextPasswordHash,
    nextRole,
    nextPermsJson,
    nextDisabled ? 1 : 0,
    now,
    userId
  )

  if (nextDisabled || patch.password) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
  }

  return getBuiltinUserById(userId)!
}

export function deleteBuiltinUser(userId: string): void {
  if (!isAuthStorageAvailable()) {
    throw new Error('User store requires disk storage')
  }
  const db = ensureAuthDb()
  const existing = db.prepare('SELECT role, disabled FROM users WHERE id = ?').get(userId) as { role: string; disabled: number } | undefined
  if (!existing) throw new Error('User not found')

  if (existing.role === 'admin' && !existing.disabled) {
    const activeAdmins = db.prepare(`SELECT COUNT(*) as count FROM users WHERE role = 'admin' AND disabled = 0 AND id != ?`).get(userId) as {
      count?: number
    }
    if ((activeAdmins?.count ?? 0) === 0) {
      throw new Error('Cannot delete the last active administrator')
    }
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(userId)
}

export function createAuthSessionRecord(userId: string, ttlMs: number): { id: string; expiresAt: number } {
  const id = randomUUID()
  const now = Date.now()
  const expiresAt = now + ttlMs
  if (isAuthStorageAvailable()) {
    const db = ensureAuthDb()
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
    db.prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(id, userId, expiresAt, now)
  }
  return { id, expiresAt }
}

export function getValidSessionUser(sessionId: string): AuthUser | null {
  if (!isAuthStorageAvailable()) return null
  const db = ensureAuthDb()
  const now = Date.now()
  const session = db.prepare('SELECT id, user_id, expires_at FROM sessions WHERE id = ?').get(sessionId) as RawSessionRow | undefined
  if (!session || session.expires_at <= now) {
    if (session) db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId)
    return null
  }
  const user = getBuiltinUserById(session.user_id)
  if (!user || user.disabled) return null
  return user
}

export function revokeAuthSession(sessionId: string): void {
  if (!isAuthStorageAvailable()) return
  const db = ensureAuthDb()
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId)
}
