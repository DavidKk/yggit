import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { executeLocalServerGitTool } from '@/services/agent/server-tools'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/agent/tools', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  try {
    const payload = await request.json()
    const { tool, args = {}, repo } = payload
    const result = await executeLocalServerGitTool(typeof tool === 'string' ? tool : '', args, repo)
    if (!result.ok) {
      return apiBadRequest(result.error || 'Tool execution failed')
    }
    return apiOk(result.data || {})
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Tool execution failed'
    return apiBadRequest(msg)
  }
})
