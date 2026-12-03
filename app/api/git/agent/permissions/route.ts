import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { readServerAgentPermissions, writeServerAgentPermissions } from '@/services/agent/permission-store'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/agent/permissions', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  return apiOk({ config: readServerAgentPermissions() })
})

export const PUT = defineApiRoute('put:/api/git/agent/permissions', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  try {
    const body = (await request.json()) as { config?: unknown }
    const saved = writeServerAgentPermissions(body?.config ?? body)
    return apiOk({ config: saved })
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Invalid permission configuration')
  }
})
