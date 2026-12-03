import { defineApiRoute } from '@/initializer/controller'
import { apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { cancelServerAgentRun } from '@/services/agent/run-manager'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/agent/runs/[runId]/cancel', async ({ request, context }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  const resolvedParams = await (context as { params?: Promise<{ runId?: string }> | { runId?: string } }).params
  const runId = typeof resolvedParams?.runId === 'string' ? resolvedParams.runId : ''
  const cancelled = runId ? cancelServerAgentRun(runId) : false
  return apiOk({ cancelled })
})
