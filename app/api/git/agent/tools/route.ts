import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import { assessAgentToolCall, normalizeAgentPermissionMode, shouldRequireAgentApproval } from '@/lib/agent/permissions'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { executeLocalServerGitTool } from '@/services/agent/server-tools'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/agent/tools', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  try {
    const payload = (await request.json()) as {
      tool?: string
      args?: Record<string, unknown>
      repo?: string
      permissionMode?: unknown
      approved?: boolean
    }
    const tool = typeof payload.tool === 'string' ? payload.tool : ''
    const args = payload.args && typeof payload.args === 'object' ? payload.args : {}
    const repo = typeof payload.repo === 'string' ? payload.repo : undefined

    const assessment = assessAgentToolCall(tool, args)
    if (assessment.risk === 'blocked') {
      return apiError(403, 'FORBIDDEN', assessment.summary || 'This command is blocked for security reasons.')
    }
    const permissionMode = normalizeAgentPermissionMode(payload.permissionMode)
    if (shouldRequireAgentApproval(permissionMode, assessment.risk) && payload.approved !== true) {
      return apiError(403, 'APPROVAL_REQUIRED', 'User approval is required before executing this operation.')
    }

    const result = await executeLocalServerGitTool(tool, args, repo)
    if (!result.ok) {
      return apiBadRequest(result.error || 'Tool execution failed')
    }
    return apiOk(result.data || {})
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Tool execution failed'
    return apiBadRequest(msg)
  }
})
