import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiNotFound, apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { resolveServerAgentApproval } from '@/services/agent/run-manager'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/agent/runs/[runId]/approve', async ({ request, context }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  const resolvedParams = await (context as { params?: Promise<{ runId?: string }> | { runId?: string } }).params
  const runId = typeof resolvedParams?.runId === 'string' ? resolvedParams.runId : ''
  if (!runId) return apiBadRequest('runId is required')

  const body = (await request.json().catch(() => ({}))) as { approvalId?: string; approved?: boolean }
  const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : ''
  if (typeof body.approved !== 'boolean') {
    return apiBadRequest('approved boolean is required')
  }

  const resolved = resolveServerAgentApproval(runId, approvalId, body.approved)
  if (!resolved) {
    return apiNotFound('Pending approval was not found or already resolved')
  }

  return apiOk({ resolved: true, approved: body.approved })
})
