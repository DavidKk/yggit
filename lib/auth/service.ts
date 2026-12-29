import { timingSafeEqual } from 'node:crypto'

import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { canUseDisk } from '@/lib/service-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

import { hasEnvAdminPassword, isEnvAdminConfigured, isEnvAdminIdentifier, resolveEnvAdminSessionUser, verifyEnvAdminCredentials } from './env-admin'
import { resolveRequiredPermissionForPolicy } from './policy'
import { AUTH_COOKIE_NAME, DEFAULT_SESSION_TTL_MS, parseCookieValue, signSessionToken, verifySessionToken } from './session-cookie'
import {
  createAuthSessionRecord,
  createBuiltinUser,
  deleteBuiltinUser,
  findOrCreateSignetUser,
  getAuthRuntimeConfig,
  getBuiltinUserById,
  getOrCreateSessionSecret,
  getValidSessionUser,
  hasAnyBuiltinUsers,
  isAuthStorageAvailable,
  listBuiltinUsers,
  revokeAuthSession,
  updateAuthRuntimeConfig,
  updateBuiltinUser,
  verifyBuiltinCredentials,
} from './sqlite-store'
import {
  type AuthMode,
  type AuthRole,
  type AuthRuntimeConfig,
  type AuthSessionStatus,
  type AuthUser,
  type ExternalHeaderConfig,
  normalizeAuthRole,
  resolveEffectivePermissions,
  ROLE_PERMISSIONS,
} from './types'

export class AuthHttpError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: Record<string, unknown>

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'AuthHttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function safeEqualStrings(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

async function resolveExternalHeaderUser(request: Request, config: AuthRuntimeConfig): Promise<AuthUser | null> {
  const expectedSecret = process.env.YGGIT_AUTH_TRUSTED_SECRET?.trim()
  if (expectedSecret) {
    const incomingSecret = request.headers.get(config.externalHeaders.secretHeader)?.trim() || ''
    if (!incomingSecret || !safeEqualStrings(incomingSecret, expectedSecret)) {
      return null
    }
  } else {
    // Reject external header trust unless an explicit shared secret is configured in non-test environments
    return null
  }

  const rawUser = request.headers.get(config.externalHeaders.userHeader)?.trim()
  if (!rawUser) return null
  const displayName = request.headers.get(config.externalHeaders.displayNameHeader)?.trim() || rawUser
  const rawRoles = request.headers.get(config.externalHeaders.rolesHeader)?.trim() || ''
  const roleParts = rawRoles
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const role: AuthRole = roleParts.some((r) => normalizeAuthRole(r) === 'admin')
    ? 'admin'
    : roleParts.some((r) => normalizeAuthRole(r) === 'viewer') && !roleParts.some((r) => normalizeAuthRole(r) === 'developer')
      ? 'viewer'
      : 'developer'
  const now = Date.now()
  return {
    id: `ext:${rawUser}`,
    username: rawUser,
    displayName,
    role,
    permissions: resolveEffectivePermissions(role),
    disabled: false,
    source: 'external',
    createdAt: now,
    updatedAt: now,
  }
}

async function resolveExternalWebhookUser(request: Request, config: AuthRuntimeConfig): Promise<AuthUser | null> {
  if (!config.externalWebhookUrl) return null
  const safeUrl = await assertSafeOutboundUrl(config.externalWebhookUrl, { failClosedDns: true })

  const forwardHeaders = new Headers({ accept: 'application/json' })
  const cookie = request.headers.get('cookie')
  const auth = request.headers.get('authorization')
  if (cookie) forwardHeaders.set('cookie', cookie)
  if (auth) forwardHeaders.set('authorization', auth)

  const res = await fetch(safeUrl.toString(), {
    method: 'GET',
    headers: forwardHeaders,
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) return null

  const data = (await res.json()) as {
    ok?: boolean
    id?: string
    username?: string
    displayName?: string
    role?: string
    permissions?: string[]
    disabled?: boolean
  }
  if (!data || data.ok === false || data.disabled || !data.username) return null
  const role = normalizeAuthRole(data.role)
  const now = Date.now()
  return {
    id: data.id || `ext:${data.username}`,
    username: data.username,
    displayName: data.displayName || data.username,
    role,
    permissions: resolveEffectivePermissions(role, data.permissions),
    disabled: false,
    source: 'external',
    createdAt: now,
    updatedAt: now,
  }
}

export async function resolveRequestAuthUser(request: Request): Promise<AuthUser | null> {
  const config = getAuthRuntimeConfig()

  if (config.authMode === 'external-headers') {
    const ext = await resolveExternalHeaderUser(request, config)
    if (ext) return ext
  } else if (config.authMode === 'external-webhook') {
    const ext = await resolveExternalWebhookUser(request, config).catch(() => null)
    if (ext) return ext
  }

  const rawToken = parseCookieValue(request.headers.get('cookie'), AUTH_COOKIE_NAME)
  if (!rawToken) {
    if (canUseDisk() && process.env.YGGIT_AUTH_DB_PATH !== ':memory:') {
      const teamBinding = getClientTeamBindingStatus()
      const teamUser = teamBinding.connected ? teamBinding.user : null
      if (teamUser && !teamUser.disabled) {
        const now = Date.now()
        return {
          id: teamUser.id,
          username: teamUser.username,
          displayName: teamUser.displayName || teamUser.username,
          role: teamUser.role,
          permissions: resolveEffectivePermissions(teamUser.role, teamUser.permissions),
          disabled: false,
          source: teamUser.source,
          createdAt: now,
          updatedAt: now,
        }
      }
    }
    return null
  }

  const payload = await verifySessionToken(rawToken, getOrCreateSessionSecret())
  if (!payload) return null

  if (payload.src === 'env') {
    return resolveEnvAdminSessionUser(payload.username)
  }

  if (payload.src === 'signet') {
    if (isAuthStorageAvailable()) {
      const dbUser = getBuiltinUserById(payload.uid)
      if (dbUser) {
        return dbUser.disabled ? null : dbUser
      }
    }
    const now = Date.now()
    const isAdminFromEnv = isEnvAdminIdentifier(payload.username, payload.uid.replace(/^signet:/, ''), payload.name)
    const role: AuthRole = isAdminFromEnv ? 'admin' : payload.role
    return {
      id: payload.uid,
      username: payload.username,
      displayName: payload.name || payload.username,
      role,
      permissions: isAdminFromEnv ? [...ROLE_PERMISSIONS.admin] : payload.perms,
      disabled: false,
      source: 'signet',
      createdAt: now,
      updatedAt: now,
    }
  }

  return getValidSessionUser(payload.sid)
}

function isTeamServerBound(): boolean {
  try {
    const status = getClientTeamBindingStatus()
    return Boolean(status.serverOrigin && !status.paused)
  } catch {
    return false
  }
}

function shouldBypassLocalAuthForPersonalClient(request: Request, policyId: string): boolean {
  if (process.env.YGGIT_AUTH_REQUIRED === '1') return false
  if (policyId.includes('/api/auth/')) return false
  if (isUnprotectedEdgeClientRequest(request)) return true
  return !isTeamServerBound()
}

/**
 * Determine whether the current request is a standalone personal/Edge request that
 * should not be blocked by a local login wall (still resolving `user` when signed in).
 */
export async function getAuthSessionStatus(request?: Request): Promise<AuthSessionStatus> {
  const config = getAuthRuntimeConfig()
  const isEdgeBypass = process.env.YGGIT_AUTH_REQUIRED !== '1' && Boolean(request && isUnprotectedEdgeClientRequest(request))
  const isPersonalBypass = process.env.YGGIT_AUTH_REQUIRED !== '1' && !isTeamServerBound()
  const authEnabled = isEdgeBypass || isPersonalBypass ? false : config.authEnabled
  const needsSetup = !isEdgeBypass && config.storageAvailable && config.authMode === 'builtin' && !hasAnyBuiltinUsers() && !isEnvAdminConfigured()
  const user = request ? await resolveRequestAuthUser(request) : null

  return {
    authEnabled,
    envLocked: config.envLocked,
    authMode: config.authMode,
    signetEnabled: config.signetEnabled,
    needsSetup,
    storageAvailable: config.storageAvailable,
    passwordLoginAvailable: config.storageAvailable || hasEnvAdminPassword(),
    envAdminConfigured: isEnvAdminConfigured(),
    user,
  }
}

function isUnprotectedEdgeWorkspacePathname(pathname: string): boolean {
  if (!pathname || pathname === '/api' || pathname.startsWith('/api/')) return false
  const logical = stripLocalPrefix(pathname)
  if (logical.startsWith('/admin') || logical === '/login' || logical === '/setup') return false
  return driverModeFromPathname(pathname) === 'edge'
}

function isUnprotectedEdgeClientRequest(request: Request): boolean {
  try {
    if (isUnprotectedEdgeWorkspacePathname(new URL(request.url).pathname)) return true
  } catch {
    // Ignore malformed synthetic URLs
  }
  const referer = request.headers.get('referer')?.trim()
  if (!referer) return false
  try {
    return isUnprotectedEdgeWorkspacePathname(new URL(referer).pathname)
  } catch {
    return false
  }
}

/** Enforce login and RBAC permission check when authentication is enabled (Team / explicit override). */
export async function assertAuthorizedRequest(request: Request, policyId: string): Promise<AuthUser | null> {
  const config = getAuthRuntimeConfig()
  if (!config.authEnabled) return null
  // Pure personal local and unconnected Edge routes never require login; keep resolving signed-in user identity.
  if (shouldBypassLocalAuthForPersonalClient(request, policyId)) {
    return await resolveRequestAuthUser(request)
  }

  const requiredPerm = resolveRequiredPermissionForPolicy(policyId)
  if (!requiredPerm) return null

  const user = await resolveRequestAuthUser(request)
  if (!user) {
    throw new AuthHttpError(401, 'UNAUTHORIZED', 'Authentication required', { reason: 'login_required' })
  }
  if (!user.permissions.includes(requiredPerm)) {
    throw new AuthHttpError(403, 'FORBIDDEN', `Permission "${requiredPerm}" is required`, {
      reason: 'permission_denied',
      requiredPermission: requiredPerm,
    })
  }
  return user
}

function isHttpsRequest(request?: Request): boolean {
  if (!request) return false
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  if (forwarded) return forwarded === 'https'
  return request.url.startsWith('https://')
}

export async function issueSessionCookieForUser(user: AuthUser, request?: Request, options?: { rememberMe?: boolean }): Promise<{ cookieHeader: string; expiresAt: number }> {
  const rememberMe = options?.rememberMe !== false
  const ttlMs = rememberMe ? DEFAULT_SESSION_TTL_MS : 24 * 60 * 60 * 1000
  const src: 'builtin' | 'signet' | 'env' = user.source === 'env' ? 'env' : user.source === 'signet' ? 'signet' : 'builtin'
  const session = src === 'builtin' ? createAuthSessionRecord(user.id, ttlMs) : { id: `${src}:${user.id}`, expiresAt: Date.now() + ttlMs }

  const token = await signSessionToken(
    {
      sid: session.id,
      uid: user.id,
      username: user.username,
      name: user.displayName,
      src,
      role: user.role,
      perms: user.permissions,
      exp: session.expiresAt,
    },
    getOrCreateSessionSecret()
  )
  const maxAgePart = rememberMe ? `; Max-Age=${Math.floor(ttlMs / 1000)}` : ''
  const securePart = isHttpsRequest(request) ? '; Secure' : ''
  return {
    cookieHeader: `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${maxAgePart}${securePart}`,
    expiresAt: session.expiresAt,
  }
}

export function clearSessionCookieHeader(): string {
  return `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export async function loginWithBuiltinCredentials(username: string, password: string, request?: Request, rememberMe = true): Promise<{ user: AuthUser; cookieHeader: string }> {
  const dbUser = isAuthStorageAvailable() ? verifyBuiltinCredentials(username, password) : null
  const user = dbUser ?? verifyEnvAdminCredentials(username, password)
  if (!user) {
    throw new AuthHttpError(401, 'INVALID_CREDENTIALS', 'Invalid username or password')
  }
  const { cookieHeader } = await issueSessionCookieForUser(user, request, { rememberMe })
  return { user, cookieHeader }
}

export async function completeSignetLogin(
  identity: { sub: string; username: string; displayName: string; email?: string },
  request?: Request,
  rememberMe = true
): Promise<{ user: AuthUser; cookieHeader: string }> {
  const config = getAuthRuntimeConfig()
  const now = Date.now()
  const matchedEnvAdmin = isEnvAdminIdentifier(identity.username, identity.displayName, identity.email, identity.sub)
  let user: AuthUser

  if (isAuthStorageAvailable()) {
    user = findOrCreateSignetUser({
      username: identity.username,
      displayName: identity.displayName,
      defaultRole: matchedEnvAdmin ? 'admin' : config.signetDefaultRole,
    })
    if (user.disabled) {
      throw new AuthHttpError(403, 'USER_DISABLED', 'User account is disabled')
    }
    if (matchedEnvAdmin && user.role !== 'admin') {
      user = updateBuiltinUser(user.id, { role: 'admin' })
    }
  } else {
    const resolvedRole: AuthRole = matchedEnvAdmin ? 'admin' : config.signetDefaultRole
    user = {
      id: `signet:${identity.sub}`,
      username: identity.username,
      displayName: identity.displayName,
      role: resolvedRole,
      permissions: resolveEffectivePermissions(resolvedRole),
      disabled: false,
      source: 'signet',
      createdAt: now,
      updatedAt: now,
    }
  }

  const { cookieHeader } = await issueSessionCookieForUser(user, request, { rememberMe })
  return { user, cookieHeader }
}

export async function setupInitialAdministrator(
  input: {
    username: string
    displayName?: string
    password: string
    enableAuth?: boolean
  },
  request?: Request
): Promise<{ user: AuthUser; cookieHeader: string; config: AuthRuntimeConfig }> {
  if (hasAnyBuiltinUsers()) {
    throw new AuthHttpError(409, 'ALREADY_INITIALIZED', 'Administrator account has already been initialized')
  }
  const user = createBuiltinUser({
    username: input.username,
    displayName: input.displayName,
    password: input.password,
    role: 'admin',
  })
  const config = updateAuthRuntimeConfig({
    authEnabled: input.enableAuth ?? true,
    authMode: 'builtin',
  })
  const { cookieHeader } = await issueSessionCookieForUser(user, request)
  return { user, cookieHeader, config }
}

export async function logoutFromRequest(request: Request): Promise<string> {
  const rawToken = parseCookieValue(request.headers.get('cookie'), AUTH_COOKIE_NAME)
  if (rawToken) {
    const payload = await verifySessionToken(rawToken, getOrCreateSessionSecret())
    if (payload) {
      revokeAuthSession(payload.sid)
    }
  }
  return clearSessionCookieHeader()
}

export function getManagedAuthOverview(): {
  config: AuthRuntimeConfig
  users: AuthUser[]
  needsSetup: boolean
  envAdminConfigured: boolean
  passwordLoginAvailable: boolean
} {
  const config = getAuthRuntimeConfig()
  return {
    config,
    users: listBuiltinUsers(),
    needsSetup: config.storageAvailable && !hasAnyBuiltinUsers(),
    envAdminConfigured: isEnvAdminConfigured(),
    passwordLoginAvailable: config.storageAvailable || hasEnvAdminPassword(),
  }
}

export function updateManagedAuthConfig(patch: {
  authEnabled?: boolean
  authMode?: AuthMode
  signetEnabled?: boolean
  signetOrigin?: string
  signetAudience?: string
  signetDefaultRole?: AuthRole
  externalHeaders?: Partial<ExternalHeaderConfig>
  externalWebhookUrl?: string
}): AuthRuntimeConfig {
  const current = getAuthRuntimeConfig()
  if (current.envLocked && typeof patch.authEnabled === 'boolean' && patch.authEnabled !== current.authEnabled) {
    throw new AuthHttpError(400, 'ENV_LOCKED', 'Authentication state is locked by YGGIT_AUTH_REQUIRED environment variable')
  }
  const nextSignetEnabled = typeof patch.signetEnabled === 'boolean' ? patch.signetEnabled : current.signetEnabled
  if (patch.authEnabled === true && (patch.authMode ?? current.authMode) === 'builtin' && !nextSignetEnabled && !hasAnyBuiltinUsers()) {
    throw new AuthHttpError(400, 'SETUP_REQUIRED', 'Create an administrator user or enable Signet before enabling authentication')
  }
  if (typeof patch.signetOrigin === 'string' && patch.signetOrigin.trim()) {
    let parsedSignet: URL
    try {
      parsedSignet = new URL(patch.signetOrigin.trim())
    } catch {
      throw new AuthHttpError(400, 'INVALID_SIGNET_ORIGIN', 'Signet origin must be a valid HTTP or HTTPS URL')
    }
    if (parsedSignet.protocol !== 'http:' && parsedSignet.protocol !== 'https:') {
      throw new AuthHttpError(400, 'INVALID_SIGNET_ORIGIN', 'Signet origin must use http:// or https://')
    }
  }
  if (typeof patch.externalWebhookUrl === 'string' && patch.externalWebhookUrl.trim()) {
    let parsed: URL
    try {
      parsed = new URL(patch.externalWebhookUrl.trim())
    } catch {
      throw new AuthHttpError(400, 'INVALID_WEBHOOK_URL', 'Webhook URL must be a valid HTTP or HTTPS URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AuthHttpError(400, 'INVALID_WEBHOOK_URL', 'Webhook URL must use http:// or https://')
    }
  }
  return updateAuthRuntimeConfig(patch)
}

export { createBuiltinUser, deleteBuiltinUser, updateBuiltinUser }
