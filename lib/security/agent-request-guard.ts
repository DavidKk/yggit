import type { NextResponse } from 'next/server'

import { isAllowedAgentPath } from '@/lib/security/agent-paths'
import { assertStrictSameOriginWorkspaceRequest } from '@/lib/security/same-origin'

/**
 * Enforces strict same-origin and allowed workspace Referer path checks on Agent endpoints.
 * Rejects cross-origin requests, direct non-same-origin requests, and calls from disallowed pages (e.g. homepage "/").
 */
export function assertAgentRequestAllowed(request: Request, mode?: 'local'): NextResponse | null {
  return assertStrictSameOriginWorkspaceRequest(request, {
    label: 'Agent request',
    requireLocalMode: mode === 'local',
    checkAllowedPath: (pathname) => (isAllowedAgentPath(pathname) ? null : `Agent access is not permitted from path "${pathname}"`),
  })
}
