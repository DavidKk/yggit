import { type GitDriverMode } from '@/lib/git/driver'

export interface ModelCatalogItem {
  id: string
  name: string
}

export interface ModelCatalogProbeRequest {
  baseUrl: string
  apiKey?: string
  provider?: string
  modelsEndpoint?: string
}

export interface ModelCatalogProbePlan {
  cleanBaseUrl: string
  headers: Record<string, string>
  publicHeaders: Record<string, string>
  primaryUrl: string
  v1FallbackUrl: string | null
  ollamaTagsUrl: string | null
}

export interface ModelCatalogResult {
  models: ModelCatalogItem[]
  status: number | null
  message?: string
}

export type ModelCatalogJsonFetcher = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<{ status: number; ok: boolean; json: unknown }>

/**
 * Parses diverse model catalogue payloads from OpenAI, Anthropic, Magpie, Ollama, LiteLLM, vLLM, etc.
 */
export function extractModelsFromResponse(json: unknown): ModelCatalogItem[] {
  if (!json) return []
  const results: ModelCatalogItem[] = []
  const seen = new Set<string>()

  function addModel(rawId: unknown, rawName?: unknown) {
    if (typeof rawId !== 'string') return
    let id = rawId.trim()
    if (!id) return
    // Clean Gemini 'models/' prefix if present
    if (id.startsWith('models/')) {
      id = id.slice(7)
    }
    if (seen.has(id)) return
    seen.add(id)
    const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : id
    results.push({ id, name })
  }

  function processItem(item: unknown) {
    if (typeof item === 'string') {
      addModel(item)
      return
    }
    if (typeof item === 'object' && item !== null) {
      const obj = item as Record<string, unknown>
      const id = obj.id ?? obj.slug ?? obj.model ?? obj.model_name ?? obj.modelId ?? obj.name
      const name = obj.display_name ?? obj.name ?? obj.model_name ?? obj.slug ?? obj.id ?? obj.model
      if (id) {
        addModel(id, name)
      } else if (obj.provider && obj.model) {
        addModel(`${obj.provider}/${obj.model}`)
      }
    }
  }

  if (Array.isArray(json)) {
    for (const item of json) processItem(item)
  } else if (typeof json === 'object') {
    const obj = json as Record<string, unknown>
    const candidates = [obj.data, obj.models, obj.result, obj.list, obj.items]
    for (const cand of candidates) {
      if (Array.isArray(cand)) {
        for (const item of cand) processItem(item)
      }
    }
    if (results.length === 0 && Array.isArray(obj.routing_groups)) {
      for (const rg of obj.routing_groups) {
        processItem(rg)
      }
    }
  }

  return results
}

function describeHttpErrorStatus(status: number): string {
  if (status === 401) return 'API Key 未填写或无效 (HTTP 401 Unauthorized)'
  if (status === 403) return '端点拒绝访问或缺少权限 (HTTP 403 Forbidden)'
  if (status === 404) return '端点未提供 /models 模型目录 (HTTP 404)'
  if (status === 429) return '请求频次受限或账户额度不足 (HTTP 429)'
  return `服务端返回异常状态 (HTTP ${status})`
}

function describeFetchError(err: unknown): string | null {
  if (!(err instanceof Error)) return null
  if (err.name === 'TimeoutError' || err.message.includes('timeout')) {
    return '连接超时，无法访问上游服务 (请检查网络或代理)'
  }
  if (err.message.includes('fetch failed') || err.message.includes('ECONNREFUSED')) {
    return '网络连接失败，无法连接到端点 (请检查地址或网络代理)'
  }
  return err.message
}

/** Validate input and build endpoint URLs + headers for fetching a provider model catalogue. */
export function buildModelCatalogProbePlan(input: ModelCatalogProbeRequest): ModelCatalogProbePlan {
  const cleanBaseUrl = input.baseUrl.trim().replace(/\/+$/, '')
  const parsed = new URL(cleanBaseUrl)
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Invalid protocol')
  }

  const resolvedApiKey = input.apiKey?.trim() || undefined
  const publicHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  }
  const headers: Record<string, string> = { ...publicHeaders }

  const isAnthropic = cleanBaseUrl.includes('anthropic.com') || input.provider === 'claude'
  const isGemini = cleanBaseUrl.includes('googleapis.com') || input.provider === 'gemini'
  const isVercelGateway = cleanBaseUrl.includes('ai-gateway.vercel.sh') || input.provider === 'vercel-free'

  if (isAnthropic) {
    if (resolvedApiKey) {
      headers['x-api-key'] = resolvedApiKey
      headers['anthropic-version'] = '2023-06-01'
    }
  } else if (isGemini) {
    if (resolvedApiKey) {
      headers['x-goog-api-key'] = resolvedApiKey
    }
  } else if (isVercelGateway) {
    if (resolvedApiKey) {
      headers['x-ai-gateway-api-key'] = resolvedApiKey
      headers['Authorization'] = `Bearer ${resolvedApiKey}`
    }
  } else if (resolvedApiKey) {
    headers['Authorization'] = `Bearer ${resolvedApiKey}`
  }

  const ep = typeof input.modelsEndpoint === 'string' ? input.modelsEndpoint.trim() : ''
  let primaryUrl: string
  if (ep) {
    if (ep.startsWith('http://') || ep.startsWith('https://')) {
      primaryUrl = ep
    } else if (ep.startsWith('/')) {
      primaryUrl = `${parsed.origin}${ep}`
    } else {
      primaryUrl = `${cleanBaseUrl}/${ep}`
    }
  } else if (isGemini) {
    primaryUrl = `${cleanBaseUrl}/models${resolvedApiKey ? `?key=${encodeURIComponent(resolvedApiKey)}` : ''}`
  } else {
    primaryUrl = `${cleanBaseUrl}/models`
  }

  const v1Candidate = cleanBaseUrl.endsWith('/v1') ? `${cleanBaseUrl}/models` : `${cleanBaseUrl}/v1/models`
  const v1FallbackUrl = !ep && v1Candidate !== primaryUrl ? v1Candidate : null
  const isOllama = input.provider === 'ollama' || cleanBaseUrl.includes(':11434')
  const ollamaTagsUrl = isOllama ? `${cleanBaseUrl.replace(/\/v1$/, '')}/api/tags` : null

  return {
    cleanBaseUrl,
    headers,
    publicHeaders,
    primaryUrl,
    v1FallbackUrl,
    ollamaTagsUrl,
  }
}

/** Shared probing workflow used by both server-side LOCAL API and client-side EDGE direct requests. */
export async function probeModelCatalogWith(plan: ModelCatalogProbePlan, fetcher: ModelCatalogJsonFetcher, options?: { allowUnauthRetry?: boolean }): Promise<ModelCatalogResult> {
  let models: ModelCatalogItem[] = []
  let lastError: string | null = null
  let lastStatus: number | null = null

  try {
    const response = await fetcher(plan.primaryUrl, plan.headers, 6000)
    if (response.ok) {
      models = extractModelsFromResponse(response.json)
    } else {
      lastStatus = response.status
      lastError = describeHttpErrorStatus(response.status)
    }
  } catch (err) {
    lastError = describeFetchError(err)
  }

  if (models.length === 0 && options?.allowUnauthRetry) {
    try {
      const publicRes = await fetcher(plan.primaryUrl, plan.publicHeaders, 4000)
      if (publicRes.ok) {
        models = extractModelsFromResponse(publicRes.json)
      }
    } catch {
      // Fallback below
    }
  }

  if (models.length === 0 && plan.v1FallbackUrl) {
    try {
      const res = await fetcher(plan.v1FallbackUrl, plan.headers, 4000)
      if (res.ok) {
        models = extractModelsFromResponse(res.json)
      } else if (res.status === 401 || res.status === 403) {
        const noAuthRes = await fetcher(plan.v1FallbackUrl, plan.publicHeaders, 4000)
        if (noAuthRes.ok) {
          models = extractModelsFromResponse(noAuthRes.json)
        }
      }
    } catch {
      // Ignore fallback error
    }
  }

  if (models.length === 0 && plan.ollamaTagsUrl) {
    try {
      const ollamaRes = await fetcher(plan.ollamaTagsUrl, plan.headers, 4000)
      if (ollamaRes.ok) {
        models = extractModelsFromResponse(ollamaRes.json)
      }
    } catch {
      // Ignore fallback error
    }
  }

  return {
    models,
    status: lastStatus,
    message: models.length === 0 ? lastError || '未能读取到模型列表，请使用预设清单或检查 CORS/端点' : undefined,
  }
}

/**
 * Browser entry point for loading remote models:
 * - In `local` mode, delegates to `/api/git/agent/models` (supports stored vault keys & CORS bypass).
 * - In `edge` mode, probes the model endpoint directly from the browser without touching local server APIs.
 */
export async function fetchModelsCatalogForMode(
  mode: GitDriverMode,
  input: ModelCatalogProbeRequest & { profileId?: string }
): Promise<{ ok: boolean; models: ModelCatalogItem[]; message?: string }> {
  if (mode === 'local') {
    const res = await fetch('/api/git/agent/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
        ...(input.profileId ? { profileId: input.profileId } : {}),
        provider: input.provider,
        modelsEndpoint: input.modelsEndpoint,
      }),
    })
    const data = (await res.json().catch(() => null)) as { models?: ModelCatalogItem[]; message?: string } | null
    return {
      ok: res.ok && Array.isArray(data?.models) && data.models.length > 0,
      models: Array.isArray(data?.models) ? data.models : [],
      message: data?.message,
    }
  }

  const parsed = new URL(input.baseUrl.trim())
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Use an HTTP(S) model endpoint without URL credentials.')
  }

  const plan = buildModelCatalogProbePlan(input)
  const directFetcher: ModelCatalogJsonFetcher = async (url, headers, timeoutMs) => {
    const target = new URL(url)
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
      throw new Error('Use an HTTP(S) model endpoint without URL credentials.')
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(target.toString(), {
        method: 'GET',
        headers,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      })
      const json = await res.json().catch(() => null)
      return { status: res.status, ok: res.ok, json }
    } finally {
      clearTimeout(timer)
    }
  }

  const result = await probeModelCatalogWith(plan, directFetcher, { allowUnauthRetry: Boolean(input.apiKey) })
  return {
    ok: result.models.length > 0,
    models: result.models,
    message: result.message,
  }
}
