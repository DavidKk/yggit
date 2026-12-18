import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { executePinnedOutboundResponse, sanitizeOutboundHeaders } from '@/lib/security/outbound-http'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from '@/services/team/client-binding'
import { resolveScopedStoredApiKey } from '@/services/team/scoped-profile-store'

export const runtime = 'nodejs'

/**
 * Lightweight Next.js proxy route to bypass browser CORS restrictions
 * when interacting with AI Gateways (e.g., Vercel AI Gateway) or external LLMs.
 */
export const POST = defineApiRoute('post:/api/git/agent/gateway', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  try {
    const payload = await request.json()
    const { endpoint, apiKey, profileId, headers: customHeaders = {}, ...chatBody } = payload

    const teamStatus = getClientTeamBindingStatus()
    const isTeamProfile = typeof profileId === 'string' && profileId.startsWith('team:')
    if (teamStatus.connected && (isTeamProfile || teamStatus.governance?.lockPersonalModels !== false)) {
      const teamModelId = isTeamProfile ? profileId.slice('team:'.length) : undefined
      const teamRes = await forwardAuthenticatedTeamRequest('/api/team/llm/completions', {
        method: 'POST',
        body: JSON.stringify({
          ...chatBody,
          ...(teamModelId ? { model: teamModelId } : {}),
        }),
      })
      const teamData = await teamRes.json().catch(() => null)
      if (!teamRes.ok) {
        return apiBadRequest(teamData?.error || `Team LLM Gateway returned ${teamRes.status}`)
      }
      return teamData
    }

    const resolvedApiKey =
      typeof apiKey === 'string' && apiKey.trim()
        ? apiKey.trim()
        : typeof profileId === 'string' && profileId.trim()
          ? await resolveScopedStoredApiKey(profileId.trim())
          : undefined

    const targetUrl = endpoint || 'https://ai-gateway.vercel.sh/v1/chat/completions'
    const incomingHost = request.headers.get('x-forwarded-host') || request.headers.get('host')

    // Validate destination against SSRF across remote, local, and desktop modes
    const parsedUrl = await assertSafeOutboundUrl(targetUrl, { incomingHost })

    const headers = sanitizeOutboundHeaders({
      'Content-Type': 'application/json',
      ...(customHeaders && typeof customHeaders === 'object' ? customHeaders : {}),
    })

    if (parsedUrl.hostname.endsWith('anthropic.com')) {
      if (resolvedApiKey) {
        headers['x-api-key'] = resolvedApiKey
        headers['anthropic-version'] = '2023-06-01'
      }
    } else if (resolvedApiKey) {
      headers['Authorization'] = `Bearer ${resolvedApiKey}`
    }

    const upstreamResponse = await executePinnedOutboundResponse(parsedUrl.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(chatBody),
      incomingHost,
      timeoutMs: 60_000,
    })

    const contentType = upstreamResponse.headers.get('content-type') || ''

    // Pass through SSE stream
    if (contentType.includes('text/event-stream') && upstreamResponse.body) {
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      })
    }

    const data = await upstreamResponse.json().catch(() => null)
    if (!upstreamResponse.ok) {
      const errorMsg = data?.error?.message || data?.message || `Upstream returned ${upstreamResponse.status}`
      return apiBadRequest(errorMsg)
    }

    return data
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown gateway forwarding error'
    return apiBadRequest(message)
  }
})
