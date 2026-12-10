import { NextResponse } from 'next/server'

import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { AgentPermissionMode, AgentRuntimePermissionConfig } from '@/lib/agent/permissions'
import type { RedactionOptions } from '@/lib/agent/redact/types'
import type { AgentChatMessage, EphemeralAgentConfig } from '@/lib/agent/types'
import { isLocale, LOCALE_COOKIE_KEY } from '@/lib/i18n/locales'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import {
  type GlobalActiveAgentRun,
  type GlobalRunFinishedEvent,
  listGlobalActiveRuns,
  subscribeGlobalActiveRuns,
  subscribeGlobalRunFinished,
} from '@/services/agent/active-runs-registry'
import { startServerAgentRun } from '@/services/agent/run-manager'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/agent/runs', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  const url = new URL(request.url)
  if (url.searchParams.get('stream') !== '1') {
    return apiOk({ runs: listGlobalActiveRuns() })
  }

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

      const sendSnapshot = (runs: GlobalActiveAgentRun[]) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'runs', runs })}\n\n`))
        } catch {
          close()
        }
      }

      const sendFinished = (event: GlobalRunFinishedEvent) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'run_finished', event })}\n\n`))
        } catch {
          close()
        }
      }

      const unsubscribe = subscribeGlobalActiveRuns((runs) => {
        sendSnapshot(runs)
      })
      const unsubscribeFinished = subscribeGlobalRunFinished((event) => {
        sendFinished(event)
      })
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
        unsubscribeFinished()
        request.signal.removeEventListener('abort', onAbort)
      }

      sendSnapshot(listGlobalActiveRuns())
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

export const POST = defineApiRoute('post:/api/git/agent/runs', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  try {
    const body = (await request.json()) as {
      projectKey?: string
      messages?: AgentChatMessage[]
      assistantMsgId?: string
      config?: EphemeralAgentConfig
      profileId?: string
      repo?: string
      branch?: string
      redactionOptions?: RedactionOptions
      extraSystemPrompt?: string
      permissionMode?: AgentPermissionMode
      permissionConfig?: AgentRuntimePermissionConfig
      sessionId?: string
      runId?: string
      steer?: boolean
    }

    const projectKey = typeof body.projectKey === 'string' ? body.projectKey.trim() : ''
    if (!projectKey || !Array.isArray(body.messages) || !body.assistantMsgId || !body.config) {
      return apiBadRequest('projectKey, messages, assistantMsgId, and config are required')
    }

    const cookieHeader = request.headers.get('cookie') || ''
    const cookieLocaleMatch = cookieHeader.match(new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE_KEY.replace('.', '\\.')}=([^;]+)`))
    const cookieLocale = cookieLocaleMatch ? decodeURIComponent(cookieLocaleMatch[1]) : undefined
    const resolvedLocale = cookieLocale && isLocale(cookieLocale) ? cookieLocale : undefined

    const { runId, thread } = startServerAgentRun({
      projectKey,
      messages: body.messages,
      assistantMsgId: body.assistantMsgId,
      config: body.config,
      profileId: body.profileId,
      repo: body.repo,
      branch: body.branch,
      redactionOptions: body.redactionOptions,
      extraSystemPrompt: body.extraSystemPrompt,
      permissionMode: body.permissionMode,
      permissionConfig: body.permissionConfig,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      runId: typeof body.runId === 'string' ? body.runId : undefined,
      steer: body.steer === true,
      locale: resolvedLocale,
    })

    return apiOk({ runId, thread })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to start background run'
    if (msg.includes('already active')) {
      return NextResponse.json({ ok: false, error: { code: 'CONFLICT', message: msg } }, { status: 409 })
    }
    return apiBadRequest(msg)
  }
})
