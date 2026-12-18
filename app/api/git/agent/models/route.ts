import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { buildModelCatalogProbePlan, type ModelCatalogJsonFetcher, probeModelCatalogWith } from '@/lib/agent/models-catalog'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { executePinnedOutboundRequest } from '@/lib/security/outbound-http'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { resolveScopedStoredApiKey } from '@/services/team/scoped-profile-store'

export const runtime = 'nodejs'

/**
 * Server-side route to fetch available models from an upstream LLM endpoint in LOCAL mode.
 * Protects client from CORS boundaries and resolves server-vault API keys without exposing them.
 */
export const POST = defineApiRoute('post:/api/git/agent/models', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  try {
    const payload = await request.json()
    const { baseUrl, apiKey, profileId, provider, modelsEndpoint } = payload
    const resolvedApiKey =
      typeof apiKey === 'string' && apiKey.trim()
        ? apiKey.trim()
        : typeof profileId === 'string' && profileId.trim()
          ? await resolveScopedStoredApiKey(profileId.trim())
          : undefined

    if (!baseUrl || typeof baseUrl !== 'string') {
      return apiBadRequest('Missing baseUrl')
    }

    const plan = buildModelCatalogProbePlan({
      baseUrl,
      apiKey: resolvedApiKey,
      provider: typeof provider === 'string' ? provider : undefined,
      modelsEndpoint: typeof modelsEndpoint === 'string' ? modelsEndpoint : undefined,
    })

    const incomingHost = request.headers.get('x-forwarded-host') || request.headers.get('host')
    await assertSafeOutboundUrl(plan.primaryUrl, { incomingHost })

    const pinnedFetcher: ModelCatalogJsonFetcher = async (urlStr, reqHeaders, timeoutMs) => {
      const res = await executePinnedOutboundRequest(urlStr, {
        method: 'GET',
        headers: reqHeaders,
        incomingHost,
        timeoutMs,
        maxResponseBytes: 4 * 1024 * 1024,
      })
      const json = (() => {
        try {
          return JSON.parse(new TextDecoder().decode(res.body)) as unknown
        } catch {
          return null
        }
      })()
      return { status: res.status, ok: res.status >= 200 && res.status < 300, json }
    }

    const result = await probeModelCatalogWith(plan, pinnedFetcher, {
      allowUnauthRetry: Boolean(apiKey),
    })

    return apiOk({
      models: result.models,
      total: result.models.length,
      status: result.status,
      message: result.models.length === 0 ? result.message || '未能从服务端读取到模型列表，使用预设清单' : undefined,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to retrieve models'
    return apiBadRequest(message)
  }
})
