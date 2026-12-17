import type { TeamAuthAndConfigStore } from './auth-store'
import { normalizeEmbeddingDimension } from './db'

export interface TeamChatCompletionInput {
  modelId?: string
  purpose?: 'chat' | 'specialist'
  messages: Array<Record<string, unknown>>
  tools?: Array<Record<string, unknown>>
  temperature?: number
  maxTokens?: number
}

/**
 * Forwards chat/tool completion requests through the Team Server's sealed LLM gateway.
 * Upstream API keys remain encrypted at rest and never leave the Team Server.
 */
export async function proxyTeamChatCompletion(authStore: TeamAuthAndConfigStore, input: TeamChatCompletionInput): Promise<Record<string, unknown>> {
  const purpose = input.purpose === 'specialist' ? 'specialist' : 'chat'
  const target = await authStore.resolveUnsealedLlmModel(purpose, input.modelId)
  if (!target) {
    throw new Error(`No enabled Team "${purpose}" LLM model is configured in /admin -> Models Gateway.`)
  }

  const baseUrl = (target.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')
  const endpoint = `${baseUrl}/chat/completions`
  const parsedUrl = new URL(endpoint)

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (parsedUrl.hostname.endsWith('anthropic.com')) {
    if (target.apiKey) {
      headers['x-api-key'] = target.apiKey
      headers['anthropic-version'] = '2023-06-01'
    }
  } else if (target.apiKey) {
    headers['Authorization'] = `Bearer ${target.apiKey}`
  }

  const bodyPayload: Record<string, unknown> = {
    model: target.model,
    messages: input.messages,
    temperature: typeof input.temperature === 'number' ? input.temperature : 0.2,
    stream: false,
    ...(typeof input.maxTokens === 'number' && input.maxTokens > 0 ? { max_tokens: input.maxTokens } : {}),
    ...(Array.isArray(input.tools) && input.tools.length > 0 ? { tools: input.tools, tool_choice: 'auto' } : {}),
  }

  const response = await fetch(parsedUrl.toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify(bodyPayload),
    signal: AbortSignal.timeout(120_000),
  })

  if (!response.ok) {
    const errJson = (await response.json().catch(() => null)) as { error?: { message?: string } | string } | null
    const errMsg = typeof errJson?.error === 'string' ? errJson.error : errJson?.error?.message || `Upstream LLM gateway error (${response.status})`
    throw new Error(errMsg)
  }

  return (await response.json()) as Record<string, unknown>
}

/**
 * Generates an embedding vector via the Team Server's configured `/v1/embeddings` model.
 * Returns `null` when no embedding model is configured so callers gracefully fall back to PostgreSQL FTS.
 */
export async function computeTeamEmbedding(authStore: TeamAuthAndConfigStore, text: string, expectedDim?: number): Promise<number[] | null> {
  const trimmed = text.trim()
  if (!trimmed) return null

  const target = await authStore.resolveUnsealedLlmModel('embedding')
  if (!target) return null

  const dim = normalizeEmbeddingDimension(target.embeddingDimensions || expectedDim)
  const baseUrl = (target.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')
  const endpoint = `${baseUrl}/embeddings`

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (target.apiKey) {
    headers['Authorization'] = `Bearer ${target.apiKey}`
  }

  const payload: Record<string, unknown> = {
    model: target.model,
    input: trimmed.slice(0, 8000),
    ...(target.embeddingDimensions ? { dimensions: dim } : {}),
  }

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) return null
    const json = (await response.json()) as { data?: Array<{ embedding?: number[] }> }
    const vec = json.data?.[0]?.embedding
    if (!Array.isArray(vec) || vec.length === 0) return null
    return vec
  } catch {
    return null
  }
}
