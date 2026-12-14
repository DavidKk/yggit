import { extractRepoSlugFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'

import { BRANCH_AUDIT_TOOL_NAME } from './branch-audit-capability'
import type { AgentToolDefinition } from './types'

export type AgentWorkspaceScope = 'workdesk' | 'repo' | 'global'

/**
 * Browser/page tools tightly bound to an open single-repository Git view.
 * Excluded automatically in multi-repository Workdesk scope when no single repository is targeted
 * so the model routes cleanly to Workdesk batch/cross-repo tools without prompt hacks.
 */
export const SINGLE_REPO_PAGE_TOOLS = new Set<string>([BRANCH_AUDIT_TOOL_NAME, 'yggit_cleanup_branches', 'yggit_read_branch_audit_refs', 'focus_branch'])

/** Return true when the active pathname is a multi-repository Workdesk overview/task page (excluding `/items/[itemId]`). */
export function isWorkdeskMultiRepoPathname(pathname?: string | null): boolean {
  const logical = stripLocalPrefix((pathname || '').trim())
  if (!logical) return false
  if (logical !== '/workdesk' && !logical.startsWith('/workdesk/')) return false
  return !logical.includes('/items/')
}

/** Determine canonical workspace scope (`workdesk` | `repo` | `global`) from pathname, projectKey, and repo. */
export function resolveWorkspaceScope(params: { explicitScope?: AgentWorkspaceScope; pathname?: string | null; projectKey?: string; repo?: string }): AgentWorkspaceScope {
  if (params.explicitScope) return params.explicitScope
  if (isWorkdeskMultiRepoPathname(params.pathname) && !params.repo?.trim()) return 'workdesk'
  if (params.projectKey?.endsWith(':workdesk') && !params.repo?.trim()) return 'workdesk'
  if (params.repo?.trim() || params.projectKey?.includes(':repo:')) return 'repo'
  if (isWorkdeskMultiRepoPathname(params.pathname)) return 'workdesk'
  return 'global'
}

/** Filter active tool definitions deterministically by workspace scope (independent of user phrasing). */
export function filterToolsForWorkspaceScope(tools: AgentToolDefinition[], options: { workspaceScope?: AgentWorkspaceScope; repo?: string }): AgentToolDefinition[] {
  if (options.workspaceScope !== 'workdesk' || Boolean(options.repo?.trim())) {
    return tools
  }
  return tools.filter((tool) => !SINGLE_REPO_PAGE_TOOLS.has(tool.function.name))
}

/**
 * Resolve the effective repository target for an interactive client Agent turn.
 * Multi-repo Workdesk views never inherit stale previously-visited repos or item #1 (`admin`).
 */
export function resolveScopedAgentRepoTarget(params: {
  explicitRepo?: string
  pathname?: string | null
  activeProjectRepo?: string
  currentRepo?: string
  workdeskRepoIdentity?: string
}): string {
  if (params.explicitRepo) return params.explicitRepo
  if (isWorkdeskMultiRepoPathname(params.pathname)) return ''
  return params.activeProjectRepo || params.currentRepo || params.workdeskRepoIdentity || (params.pathname ? extractRepoSlugFromPathname(params.pathname) : '')
}
