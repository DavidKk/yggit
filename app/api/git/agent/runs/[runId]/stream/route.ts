import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { getServerAgentThread, subscribeServerAgentThread } from '@/services/agent/run-manager'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/agent/runs/[runId]/stream', async ({ request, context }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  const url = new URL(request.url)
  const projectKey = url.searchParams.get('projectKey')?.trim() || ''
  if (!projectKey) {
    return apiBadRequest('projectKey is required')
  }
  const sessionId = url.searchParams.get('sessionId')?.trim() || undefined

  const resolvedParams = await (context as { params?: Promise<{ runId?: string }> | { runId?: string } }).params
  const runId = typeof resolvedParams?.runId === 'string' ? resolvedParams.runId : ''
  const encoder = new TextEncoder()

  let cleanup: (() => void) | null = null

  const stream = new ReadableStream({
    start(controller) {
      let closed = false
      const close = () => {
        if (closed) return
        closed = true
        cleanup?.()
        cleanup = null
        try {
          controller.close()
        } catch {
          // Ignore double close
        }
      }

      const sendSnapshot = (thread: ReturnType<typeof getServerAgentThread>) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'thread', thread })}\n\n`))
        } catch {
          close()
          return
        }
        const run = thread.activeRuns?.[runId] ?? (thread.activeRun?.runId === runId ? thread.activeRun : undefined)
        const terminalForThisRun = !run || (run.status !== 'running' && run.status !== 'awaiting_approval')
        if (terminalForThisRun) {
          close()
        }
      }

      const unsubscribe = subscribeServerAgentThread(
        projectKey,
        (thread) => {
          sendSnapshot(thread)
        },
        { sessionId }
      )
      const keepAlive = setInterval(() => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'))
        } catch {
          close()
        }
      }, 15_000)

      const onAbort = () => close()
      request.signal.addEventListener('abort', onAbort, { once: true })

      cleanup = () => {
        clearInterval(keepAlive)
        unsubscribe()
        request.signal.removeEventListener('abort', onAbort)
      }

      // Flush latest persisted thread immediately on connect
      const initial = getServerAgentThread(projectKey, { sessionId })
      sendSnapshot(initial)
    },
    cancel() {
      cleanup?.()
      cleanup = null
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  })
})
