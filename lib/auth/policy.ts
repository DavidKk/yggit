import type { AuthPermission } from './types'

const POLICY_PERMISSION_MAP: Record<string, AuthPermission | null> = {
  'get:/api/git/log': 'repo:read',
  'get:/api/git/blob': 'repo:read',
  'get:/api/git/blame': 'repo:read',
  'get:/api/git/file-history': 'repo:read',
  'get:/api/git/remote-check': 'repo:read',
  'get:/api/git/projects': 'repo:read',
  'get:/api/git/remote': 'repo:read',
  'get:/api/git/conflicts': 'repo:read',
  'get:/api/git/commit': 'repo:read',
  'get:/api/git/workdesk': 'repo:read',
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
  'post:/api/git/projects': 'repo:write',
  'put:/api/git/marks': 'repo:write',
  'post:/api/storage': 'repo:write',
  'post:/api/pick': 'repo:write',
  'post:/api/reveal': 'repo:write',

  'post:/api/git/agent/gateway': 'agent:use',
  'post:/api/git/agent/tools': 'agent:use',
  'post:/api/git/agent/models': 'agent:use',
  'post:/api/git/agent/cli': 'agent:use',
  'post:/api/git/agent/profiles': 'agent:use',
  'delete:/api/git/agent/profiles': 'agent:use',
  'post:/api/git/workdesk': 'agent:use',
  'delete:/api/git/workdesk': 'agent:use',
  'post:/api/git/workdesk/probe': 'agent:use',
  'post:/api/mcp/oauth/token': 'agent:use',

  'proxy:git': 'proxy:use',

  'get:/api/auth/users': 'users:manage',
  'post:/api/auth/users': 'users:manage',
  'patch:/api/auth/users': 'users:manage',
  'delete:/api/auth/users': 'users:manage',
  'get:/api/auth/config': 'users:manage',
  'post:/api/auth/config': 'users:manage',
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
