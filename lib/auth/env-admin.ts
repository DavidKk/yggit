import { createHash, timingSafeEqual } from 'node:crypto'

import { type AuthUser, ROLE_PERMISSIONS } from './types'

export interface EnvAdminConfig {
  /** Lowercase identifiers (username, email, or Signet sub) promoted to administrator via environment variables. */
  adminIdentifiers: Set<string>
  /** Primary username used for environment-configured credential login. */
  username: string
  displayName: string
  hasPassword: boolean
  password: string
}

function timingSafeEqualText(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a, 'utf8').digest()
  const digestB = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(digestA, digestB)
}

function addIdentifiers(target: Set<string>, raw: string | undefined): void {
  if (!raw) return
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim().toLowerCase()
    if (clean) target.add(clean)
  }
}

/** Resolve administrator identity allowlist and optional static credentials from environment variables (stateless Edge deployments). */
export function resolveEnvAdminConfig(): EnvAdminConfig {
  const adminIdentifiers = new Set<string>()
  addIdentifiers(adminIdentifiers, process.env.YGGIT_ADMIN_USERS)
  addIdentifiers(adminIdentifiers, process.env.YGGIT_ADMIN_USERNAME || process.env.ACCESS_USERNAME)
  addIdentifiers(adminIdentifiers, process.env.YGGIT_ADMIN_EMAIL || process.env.ACCESS_EMAIL)

  const password = process.env.YGGIT_ADMIN_PASSWORD || process.env.ACCESS_PASSWORD || ''
  const hasPassword = password.length > 0
  const username = (process.env.YGGIT_ADMIN_USERNAME || process.env.ACCESS_USERNAME || 'admin').trim().toLowerCase() || 'admin'
  const displayName = (process.env.YGGIT_ADMIN_DISPLAY_NAME || process.env.YGGIT_ADMIN_USERNAME || process.env.ACCESS_USERNAME || 'Administrator').trim() || username

  if (hasPassword) {
    adminIdentifiers.add(username)
  }

  return {
    adminIdentifiers,
    username,
    displayName,
    hasPassword,
    password,
  }
}

export function isEnvAdminConfigured(): boolean {
  const cfg = resolveEnvAdminConfig()
  return cfg.hasPassword || cfg.adminIdentifiers.size > 0
}

export function hasEnvAdminPassword(): boolean {
  return resolveEnvAdminConfig().hasPassword
}

export function isEnvAdminIdentifier(...candidates: Array<string | null | undefined>): boolean {
  const { adminIdentifiers } = resolveEnvAdminConfig()
  if (adminIdentifiers.size === 0) return false
  for (const candidate of candidates) {
    const clean = candidate?.trim().toLowerCase()
    if (clean && adminIdentifiers.has(clean)) return true
  }
  return false
}

function buildEnvAdminUser(username: string, displayName: string): AuthUser {
  return {
    id: `env:${username}`,
    username,
    displayName,
    role: 'admin',
    permissions: [...ROLE_PERMISSIONS.admin],
    disabled: false,
    source: 'env',
    createdAt: 0,
    updatedAt: 0,
  }
}

/** Verify username & password against `YGGIT_ADMIN_USERNAME`/`YGGIT_ADMIN_PASSWORD` (or `ACCESS_USERNAME`/`ACCESS_PASSWORD`). */
export function verifyEnvAdminCredentials(username: string, password: string): AuthUser | null {
  const cfg = resolveEnvAdminConfig()
  if (!cfg.hasPassword) return null
  const normalizedInput = username.trim().toLowerCase()
  if (!normalizedInput || !password) return null
  if (!timingSafeEqualText(normalizedInput, cfg.username) || !timingSafeEqualText(password, cfg.password)) {
    return null
  }
  return buildEnvAdminUser(cfg.username, cfg.displayName)
}

/** Re-validate a stateless `'env'` session cookie against active environment variables. */
export function resolveEnvAdminSessionUser(username: string): AuthUser | null {
  const cfg = resolveEnvAdminConfig()
  if (!cfg.hasPassword) return null
  if (!timingSafeEqualText(username.trim().toLowerCase(), cfg.username)) {
    return null
  }
  return buildEnvAdminUser(cfg.username, cfg.displayName)
}
