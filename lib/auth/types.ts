export type AuthRole = 'admin' | 'developer' | 'viewer'

export type AuthPermission = 'repo:read' | 'repo:write' | 'proxy:use' | 'agent:use' | 'settings:read' | 'users:manage'

export type AuthMode = 'builtin' | 'external-headers' | 'external-webhook'

export const ALL_AUTH_PERMISSIONS: readonly AuthPermission[] = ['repo:read', 'repo:write', 'proxy:use', 'agent:use', 'settings:read', 'users:manage'] as const

export const ROLE_PERMISSIONS: Record<AuthRole, readonly AuthPermission[]> = {
  admin: ALL_AUTH_PERMISSIONS,
  developer: ['repo:read', 'repo:write', 'proxy:use', 'agent:use', 'settings:read'],
  viewer: ['repo:read', 'settings:read'],
}

export interface AuthUser {
  id: string
  username: string
  displayName: string
  role: AuthRole
  permissions: AuthPermission[]
  disabled: boolean
  source: 'builtin' | 'external' | 'signet' | 'env'
  createdAt: number
  updatedAt: number
}

export interface ExternalHeaderConfig {
  userHeader: string
  displayNameHeader: string
  rolesHeader: string
  secretHeader: string
}

export interface AuthRuntimeConfig {
  authEnabled: boolean
  envLocked: boolean
  authMode: AuthMode
  signetEnabled: boolean
  signetOrigin: string
  signetAudience: string
  signetDefaultRole: AuthRole
  externalHeaders: ExternalHeaderConfig
  externalWebhookUrl: string
  storageAvailable: boolean
}

export interface AuthSessionStatus {
  authEnabled: boolean
  envLocked: boolean
  authMode: AuthMode
  signetEnabled: boolean
  needsSetup: boolean
  storageAvailable: boolean
  passwordLoginAvailable: boolean
  envAdminConfigured: boolean
  user: AuthUser | null
}

export interface SessionTokenPayload {
  sid: string
  uid: string
  username: string
  name?: string
  src?: 'builtin' | 'signet' | 'env'
  role: AuthRole
  perms: AuthPermission[]
  exp: number
}

export function normalizeAuthRole(raw: unknown): AuthRole {
  const lower = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (lower === 'admin' || lower === 'administrator' || lower === 'owner') return 'admin'
  if (lower === 'viewer' || lower === 'readonly' || lower === 'guest') return 'viewer'
  return 'developer'
}

export function resolveEffectivePermissions(role: AuthRole, customPermissions?: string[] | null): AuthPermission[] {
  if (Array.isArray(customPermissions) && customPermissions.length > 0) {
    const valid = customPermissions.filter((p): p is AuthPermission => (ALL_AUTH_PERMISSIONS as readonly string[]).includes(p))
    if (valid.length > 0) return [...new Set(valid)]
  }
  return [...ROLE_PERMISSIONS[role]]
}

/**
 * Returns true when the current session may view and open Users & Access admin settings:
 * - Authenticated users require administrator role and `users:manage` permission.
 * - Unauthenticated requests are allowed only before global login protection is enabled
 *   (initial setup bootstrap), and hidden/blocked once `authEnabled` is active.
 */
export function canAccessAdminUsersSettings(session: Pick<AuthSessionStatus, 'authEnabled' | 'user'> | null | undefined): boolean {
  if (!session) return false
  if (session.user) {
    return session.user.role === 'admin' && Boolean(session.user.permissions?.includes('users:manage'))
  }
  return !session.authEnabled
}
