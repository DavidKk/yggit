import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError } from '@/initializer/response'
import { executePinnedOutboundRequest } from '@/lib/security/outbound-http'

export const runtime = 'nodejs'

interface ProxyRequestBody {
  action?: 'fetch'
  targetUrl?: string
  method?: string
  headers?: Record<string, string>
  body?: string
}

export const POST = defineApiRoute('post:/api/mcp/oauth/token', async ({ request }) => {
  try {
    const payload = (await request.json()) as ProxyRequestBody
    const targetUrl = payload.targetUrl?.trim()
    if (!targetUrl) {
      return apiBadRequest('targetUrl is required')
    }

    const incomingHost = request.headers.get('x-forwarded-host') || request.headers.get('host')
    const method = payload.method === 'POST' ? 'POST' : 'GET'

    const upstream = await executePinnedOutboundRequest(targetUrl, {
      method,
      headers: {
        Accept: 'application/json',
        ...(payload.headers || {}),
      },
      body: method === 'POST' ? payload.body : undefined,
      incomingHost,
      failClosedDns: true,
      allowLan: false,
      allowLoopback: false,
      timeoutMs: 10_000,
      maxResponseBytes: 1024 * 1024,
    })

    const text = new TextDecoder().decode(upstream.body)
    try {
      const json = JSON.parse(text) as Record<string, unknown>
      return new Response(JSON.stringify(json), {
        status: upstream.status,
        headers: { 'content-type': 'application/json' },
      })
    } catch {
      return new Response(JSON.stringify({ error: text.slice(0, 400) || `Upstream HTTP ${upstream.status}` }), {
        status: upstream.status,
        headers: { 'content-type': 'application/json' },
      })
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OAuth proxy request failed'
    const isBlocked = /blocked|disallowed|not allowed|cannot target|protocol|embedded credentials|private or reserved/i.test(message)
    return apiError(isBlocked ? 403 : 400, isBlocked ? 'SSRF_BLOCKED' : 'BAD_REQUEST', message)
  }
})
