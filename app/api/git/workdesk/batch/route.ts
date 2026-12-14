import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import type { WorkdeskBatchTargetItem } from '@/lib/workdesk/batch-queue-types'
import { executeWorkdeskBatchTask } from '@/services/git/workdesk-batch-executor'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/workdesk/batch', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  try {
    const body = (await request.json()) as {
      taskId?: unknown
      concurrency?: unknown
      staggerMs?: unknown
      dryRun?: unknown
      repoIds?: unknown
      items?: unknown
      locale?: unknown
    }
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    if (!taskId) {
      return apiError(400, 'BAD_REQUEST', 'taskId is required')
    }

    const report = await executeWorkdeskBatchTask({
      taskId,
      concurrency: typeof body.concurrency === 'number' ? body.concurrency : undefined,
      staggerMs: typeof body.staggerMs === 'number' ? body.staggerMs : undefined,
      dryRun: body.dryRun === true,
      repoIds: Array.isArray(body.repoIds) ? body.repoIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : undefined,
      items: Array.isArray(body.items) ? (body.items as WorkdeskBatchTargetItem[]) : undefined,
      locale: typeof body.locale === 'string' ? body.locale : undefined,
      signal: request.signal,
    })

    if (report.unresolvedItems.some((item) => item.reasonCode === 'unsupported_task')) {
      return apiError(400, 'UNSUPPORTED_TASK', report.unresolvedItems[0]?.reasonMessage || `Unsupported task: ${taskId}`, {
        details: report as unknown as Record<string, unknown>,
      })
    }

    return apiOk(report as unknown as Record<string, unknown>)
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to execute Workdesk batch task')
  }
})
