import type { AuthPermission } from './types'

export type ApiAccessScope = 'shared' | 'local-only'

/**
 * Explicitly allowlisted API policy IDs that may be invoked from Edge-mode pages
 * as well as Local mode. Every other policy ID defaults to `'local-only'` (fail-closed).
 */
const SHARED_POLICY_IDS = new Set<string>([
  'public:auth-session',
  'public:auth-login',
  'public:auth-logout',
  'public:auth-setup',
  'public:auth-signet-start',
  'public:auth-signet-callback',
  'get:/api/auth/users',
  'post:/api/auth/users',
  'patch:/api/auth/users',
  'delete:/api/auth/users',
  'get:/api/auth/config',
  'post:/api/auth/config',
  'proxy:git',
  'post:/api/mcp/oauth/token',
  'get:/api/git/mr/oauth/config',
  'delete:/api/git/mr/oauth/config',
  'post:/api/git/mr/oauth/start',
  'get:/api/git/mr/oauth/callback',
])

const POLICY_PERMISSION_MAP: Record<string, AuthPermission | null> = {
  'get:/api/git/log': 'repo:read',
  'get:/api/git/blob': 'repo:read',
  'get:/api/git/blame': 'repo:read',
  'get:/api/git/file-history': 'repo:read',
  'get:/api/git/remote-check': 'repo:read',
  'get:/api/git/projects': 'repo:read',
  'get:/api/git/repo-manifest': 'repo:read',
  'get:/api/git/remote': 'repo:read',
  'get:/api/git/conflicts': 'repo:read',
  'get:/api/git/commit': 'repo:read',
  'get:/api/git/credentials': 'repo:read',
  'get:/api/git/mr/status': 'repo:read',
  'get:/api/git/mr/ci': 'repo:read',
  'get:/api/git/mr/governance': 'repo:read',
  'get:/api/git/mr/list': 'repo:read',
  'get:/api/git/mr/detail': 'repo:read',
  'get:/api/git/mr/comments': 'repo:read',
  'get:/api/git/mr/create': 'repo:read',
  'post:/api/git/mr/create': 'repo:write',
  'post:/api/git/mr/specialist': 'repo:write',
  'post:/api/git/mr/approve': 'repo:write',
  'post:/api/git/mr/comments': 'repo:write',
  'patch:/api/git/mr/comments': 'repo:write',
  'delete:/api/git/mr/comments': 'repo:write',
  'get:/api/git/mr/oauth/config': 'repo:read',
  'delete:/api/git/mr/oauth/config': 'repo:write',
  'post:/api/git/mr/oauth/start': 'repo:write',
  'get:/api/git/mr/oauth/callback': 'repo:read',
  'get:/api/git/workdesk': 'repo:read',
  'get:/api/git/watch': 'repo:read',
  'get:/api/storage': 'repo:read',
  'get:/api/git/agent/profiles': 'repo:read',

  'post:/api/git/commit': 'repo:write',
  'post:/api/git/branch': 'repo:write',
  'post:/api/git/sync': 'repo:write',
  'post:/api/git/clone': 'repo:write',
  'post:/api/git/remote': 'repo:write',
  'post:/api/git/worktree': 'repo:write',
  'post:/api/git/conflicts': 'repo:write',
  'post:/api/git/credentials': 'repo:write',
  'delete:/api/git/credentials': 'repo:write',
  'post:/api/git/local-credentials': 'repo:write',
  'post:/api/git/projects': 'repo:write',
  'put:/api/git/marks': 'repo:write',
  'post:/api/storage': 'repo:write',
  'post:/api/pick': 'repo:write',
  'post:/api/reveal': 'repo:write',
  'post:/api/host/privacy-settings': 'repo:write',

  'post:/api/git/agent/gateway': 'agent:use',
  'post:/api/git/agent/tools': 'agent:use',
  'post:/api/git/agent/models': 'agent:use',
  'post:/api/git/agent/cli': 'agent:use',
  'post:/api/git/agent/profiles': 'agent:use',
  'delete:/api/git/agent/profiles': 'agent:use',
  'post:/api/git/agent/runs': 'agent:use',
  'get:/api/git/agent/runs': 'agent:use',
  'get:/api/git/agent/runs/[runId]/stream': 'agent:use',
  'post:/api/git/agent/runs/[runId]/approve': 'agent:use',
  'post:/api/git/agent/runs/[runId]/cancel': 'agent:use',
  'get:/api/git/agent/threads': 'agent:use',
  'delete:/api/git/agent/threads': 'agent:use',
  'post:/api/git/workdesk': 'agent:use',
  'delete:/api/git/workdesk': 'agent:use',
  'post:/api/git/workdesk/probe': 'agent:use',
  'post:/api/mcp': 'repo:read',
  'get:/api/mcp/distribute': 'repo:read',
  'post:/api/mcp/distribute': 'repo:write',
  'delete:/api/mcp/distribute': 'repo:write',
  'post:/api/mcp/oauth/token': 'agent:use',
  'get:/api/team/client': null,
  'post:/api/team/client': null,
  'delete:/api/team/client': null,
  'post:/api/team/radar': 'repo:read',
  'post:/api/team/workspace-contracts': 'repo:read',
  'get:/api/team/proxy': 'settings:read',
  'post:/api/team/proxy': 'settings:read',
  'put:/api/team/proxy': 'settings:read',
  'patch:/api/team/proxy': 'settings:read',
  'delete:/api/team/proxy': 'settings:read',

  'proxy:git': 'proxy:use',

  'get:/api/auth/users': 'users:manage',
  'post:/api/auth/users': 'users:manage',
  'patch:/api/auth/users': 'users:manage',
  'delete:/api/auth/users': 'users:manage',
  'get:/api/auth/config': 'users:manage',
  'post:/api/auth/config': 'users:manage',
}

/** Resolve runtime availability scope for a route policy ID. Unlisted routes fail closed as `'local-only'`. */
export function resolveApiAccessScope(policyId: string): ApiAccessScope {
  return SHARED_POLICY_IDS.has(policyId) ? 'shared' : 'local-only'
}

/** Resolve required RBAC permission for a route policy ID. Returns `null` only for explicitly public endpoints. */
export function resolveRequiredPermissionForPolicy(policyId: string): AuthPermission | null {
  if (policyId.startsWith('public:')) return null
  if (policyId in POLICY_PERMISSION_MAP) {
    return POLICY_PERMISSION_MAP[policyId]
  }
  if (policyId.startsWith('get:')) return 'repo:read'
  return 'repo:write'
}
