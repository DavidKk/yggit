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
      pilotLimit?: unknown
      stream?: unknown
      repoIds?: unknown
      itemIds?: unknown
      items?: unknown
      locale?: unknown
    }
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    if (!taskId) {
      return apiError(400, 'BAD_REQUEST', 'taskId is required')
    }

    const commonInput = {
      taskId,
      concurrency: typeof body.concurrency === 'number' ? body.concurrency : undefined,
      staggerMs: typeof body.staggerMs === 'number' ? body.staggerMs : undefined,
      dryRun: body.dryRun === true,
      pilotLimit: typeof body.pilotLimit === 'number' && body.pilotLimit > 0 ? Math.trunc(body.pilotLimit) : undefined,
      repoIds: Array.isArray(body.repoIds) ? body.repoIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : undefined,
      itemIds: Array.isArray(body.itemIds) ? body.itemIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : undefined,
      items: Array.isArray(body.items) ? (body.items as WorkdeskBatchTargetItem[]) : undefined,
      locale: typeof body.locale === 'string' ? body.locale : undefined,
      signal: request.signal,
    }

    if (body.stream === true) {
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const sendLine = (payload: Record<string, unknown>) => {
            try {
              controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`))
            } catch {
              // Ignore closed stream writes on client abort
            }
          }
          void executeWorkdeskBatchTask({
            ...commonInput,
            onProgress: (progress) => sendLine({ type: 'progress', progress }),
          })
            .then((report) => {
              sendLine({ type: 'done', report })
              controller.close()
            })
            .catch((err) => {
              sendLine({ type: 'error', error: err instanceof Error ? err.message : 'Batch execution failed' })
              controller.close()
            })
        },
      })
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
        },
      })
    }

    const report = await executeWorkdeskBatchTask(commonInput)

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
