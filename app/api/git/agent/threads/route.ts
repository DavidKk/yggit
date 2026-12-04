import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { clearServerAgentThread, getServerAgentThread } from '@/services/agent/run-manager'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/agent/threads', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  const url = new URL(request.url)
  const projectKey = url.searchParams.get('projectKey')?.trim() || ''
  if (!projectKey) {
    return apiBadRequest('projectKey is required')
  }
  const sessionId = url.searchParams.get('sessionId')?.trim() || undefined
  const thread = getServerAgentThread(projectKey, { sessionId })
  return apiOk({ thread })
})

export const DELETE = defineApiRoute('delete:/api/git/agent/threads', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  const url = new URL(request.url)
  const projectKey = url.searchParams.get('projectKey')?.trim() || ''
  if (!projectKey) {
    return apiBadRequest('projectKey is required')
  }
  const sessionId = url.searchParams.get('sessionId')?.trim() || undefined
  const thread = clearServerAgentThread(projectKey, { sessionId })
  return apiOk({ thread })
})
