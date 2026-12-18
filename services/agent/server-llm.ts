import { runCliCompletion } from '@/lib/agent/cli-runner'
import { withBrowserToolInstructions } from '@/lib/agent/openapi-client'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig } from '@/lib/agent/permissions'
import { RedactionEngine } from '@/lib/agent/redact/engine'
import { StreamingUnmasker, unmaskText, unmaskToolArguments } from '@/lib/agent/redact/unmask'
import { AGENT_PRESETS, type AgentChatMessage, type AgentCompletionResponse, type AgentToolCall, type AgentToolDefinition, type EphemeralAgentConfig } from '@/lib/agent/types'
import { executePinnedOutboundResponse, sanitizeOutboundHeaders } from '@/lib/security/outbound-http'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from '@/services/team/client-binding'
import { resolveScopedStoredApiKey } from '@/services/team/scoped-profile-store'

export interface ServerLlmStepOptions {
  config: EphemeralAgentConfig
  profileId?: string
  messages: AgentChatMessage[]
  tools?: AgentToolDefinition[]
  redactionEngine?: RedactionEngine
  onDelta?: (delta: string) => void
  signal?: AbortSignal
  cwd?: string
  permissionMode?: AgentPermissionMode
  permissionConfig?: AgentRuntimePermissionConfig
}

/**
 * Execute one LLM completion step inside the Node.js runtime (used by detached LOCAL background runs).
 * Honors Zero-Storage by resolving API keys from credential-vault when only `profileId` is given.
 */
export async function callServerLlmStep(options: ServerLlmStepOptions): Promise<AgentCompletionResponse> {
  const { config, profileId, messages, tools, redactionEngine, onDelta, signal, cwd, permissionMode, permissionConfig } = options
  const start = performance.now()
  const isCli = AGENT_PRESETS[config.provider]?.isCli

  const resolvedApiKey =
    typeof config.apiKey === 'string' && config.apiKey.trim()
      ? config.apiKey.trim()
      : typeof profileId === 'string' && profileId.trim()
        ? await resolveScopedStoredApiKey(profileId.trim())
        : undefined

  const sanitizedMessages = (isCli ? withBrowserToolInstructions(messages, tools) : messages).map((m) => {
    let content = m.content
    if (redactionEngine && content) {
      content = redactionEngine.mask(content).sanitizedText
    }
    return {
      role: m.role,
      content,
      name: m.name,
      tool_calls: m.tool_calls,
      tool_call_id: m.tool_call_id,
    }
  })

  if (isCli) {
    const cliRes = await runCliCompletion({
      provider: config.provider,
      model: config.model,
      cliCommand: config.cliCommand || config.baseUrl,
      apiKey: resolvedApiKey,
      messages: sanitizedMessages as AgentChatMessage[],
      cwd,
      permissionMode,
      permissionConfig,
    })
    let content = cliRes.content || ''
    if (redactionEngine && content) {
      content = unmaskText(content, redactionEngine.getSession())
    }
    if (content && onDelta) onDelta(content)
    return {
      id: `cli_${Date.now()}`,
      content,
      latencyMs: cliRes.latencyMs ?? Math.round(performance.now() - start),
    }
  }

  const shouldStream = Boolean(config.stream && onDelta)
  const payload: Record<string, unknown> = {
    model: config.model,
    messages: sanitizedMessages,
    temperature: config.temperature ?? 0.2,
    stream: shouldStream,
    ...(config.maxTokens ? { max_tokens: config.maxTokens } : {}),
    ...(tools && tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
  }

  if (signal?.aborted) {
    throw new Error('Run cancelled by user')
  }

  const teamStatus = getClientTeamBindingStatus()
  const isTeamProfile = typeof profileId === 'string' && profileId.startsWith('team:')
  let response: Response
  if (teamStatus.connected && (isTeamProfile || teamStatus.governance?.lockPersonalModels !== false)) {
    const teamModelId = isTeamProfile ? profileId.slice('team:'.length) : undefined
    response = await forwardAuthenticatedTeamRequest('/api/team/llm/completions', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        ...(teamModelId ? { model: teamModelId } : {}),
      }),
      signal,
    })
  } else {
    const endpoint = config.baseUrl ? `${config.baseUrl.replace(/\/$/, '')}/chat/completions` : 'https://ai-gateway.vercel.sh/v1/chat/completions'
    const parsedUrl = await assertSafeOutboundUrl(endpoint)
    const headers = sanitizeOutboundHeaders({ 'Content-Type': 'application/json' })

    if (parsedUrl.hostname.endsWith('anthropic.com')) {
      if (resolvedApiKey) {
        headers['x-api-key'] = resolvedApiKey
        headers['anthropic-version'] = '2023-06-01'
      }
    } else if (resolvedApiKey) {
      headers['Authorization'] = `Bearer ${resolvedApiKey}`
    }

    response = await executePinnedOutboundResponse(parsedUrl.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      timeoutMs: 120_000,
      fetchImpl: signal ? (input, init) => fetch(input, { ...init, signal }) : undefined,
    })
  }

  if (!response.ok) {
    const errJson = await response.json().catch(() => null)
    const msg = errJson?.error?.message || errJson?.error || `Gateway error (${response.status})`
    throw new Error(msg)
  }

  const session = redactionEngine ? redactionEngine.getSession() : undefined
  const contentType = response.headers.get('content-type') || ''
  if (shouldStream && contentType.includes('text/event-stream') && response.body) {
    return consumeServerStream({ response, session, onDelta, start, messages })
  }

  const json = (await response.json().catch(() => ({}))) as {
    id?: string
    choices?: Array<{ message?: { content?: string; tool_calls?: AgentToolCall[] } }>
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  }
  const choice = json.choices?.[0]
  let rawContent = choice?.message?.content || ''
  let toolCalls = choice?.message?.tool_calls

  if (session) {
    rawContent = unmaskText(rawContent, session)
    if (toolCalls?.length) {
      toolCalls = toolCalls.map((tc) => unmaskToolCall(tc, session))
    }
  }

  const latencyMs = Math.round(performance.now() - start)
  const promptTokens = json.usage?.prompt_tokens ?? Math.max(1, Math.round(messages.reduce((acc, m) => acc + (m.content?.length || 0), 0) / 4))
  const completionTokens = json.usage?.completion_tokens ?? Math.max(1, Math.round(rawContent.length / 4))
  return {
    id: json.id || `resp_${Date.now()}`,
    content: rawContent,
    toolCalls,
    usage: { promptTokens, completionTokens, totalTokens: json.usage?.total_tokens ?? promptTokens + completionTokens },
    latencyMs,
  }
}

function unmaskToolCall(tc: AgentToolCall, session: ReturnType<RedactionEngine['getSession']>): AgentToolCall {
  try {
    const parsedArgs = JSON.parse(tc.function.arguments)
    const unmasked = unmaskToolArguments(parsedArgs, session)
    return { ...tc, function: { ...tc.function, arguments: JSON.stringify(unmasked) } }
  } catch {
    return tc
  }
}

async function consumeServerStream(params: {
  response: Response
  session?: ReturnType<RedactionEngine['getSession']>
  onDelta?: (delta: string) => void
  start: number
  messages: AgentChatMessage[]
}): Promise<AgentCompletionResponse> {
  const { response, session, onDelta, start, messages } = params
  const unmasker = session ? new StreamingUnmasker(session) : undefined
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let accumulatedContent = ''
  let responseId = `stream_${Date.now()}`
  let usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined
  const toolCallsByIndex: Record<number, { id: string; name: string; arguments: string }> = {}

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const dataStr = trimmed.slice(5).trim()
        if (!dataStr || dataStr === '[DONE]') continue
        try {
          const parsed = JSON.parse(dataStr)
          if (parsed.id) responseId = parsed.id
          if (parsed.usage) usage = parsed.usage
          const delta = parsed.choices?.[0]?.delta
          if (!delta) continue
          if (delta.content) {
            accumulatedContent += delta.content
            if (onDelta) {
              const out = unmasker ? unmasker.feed(delta.content) : delta.content
              if (out) onDelta(out)
            }
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0
              if (!toolCallsByIndex[idx]) toolCallsByIndex[idx] = { id: tc.id || '', name: tc.function?.name || '', arguments: '' }
              if (tc.id) toolCallsByIndex[idx].id = tc.id
              if (tc.function?.name) toolCallsByIndex[idx].name = tc.function.name
              if (tc.function?.arguments) toolCallsByIndex[idx].arguments += tc.function.arguments
            }
          }
        } catch {
          // Ignore malformed SSE JSON line
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  if (unmasker && onDelta) {
    const trailing = unmasker.flush()
    if (trailing) onDelta(trailing)
  }
  if (session) {
    accumulatedContent = unmaskText(accumulatedContent, session)
  }

  const indices = Object.keys(toolCallsByIndex)
  const toolCalls: AgentToolCall[] | undefined = indices.length
    ? indices.map((idx) => {
        const raw = toolCallsByIndex[Number(idx)]
        const call: AgentToolCall = {
          id: raw.id || `call_${idx}`,
          type: 'function',
          function: { name: raw.name, arguments: raw.arguments },
        }
        return session ? unmaskToolCall(call, session) : call
      })
    : undefined

  const promptTokens = usage?.prompt_tokens ?? Math.max(1, Math.round(messages.reduce((acc, m) => acc + (m.content?.length || 0), 0) / 4))
  const completionTokens = usage?.completion_tokens ?? Math.max(1, Math.round(accumulatedContent.length / 4))
  return {
    id: responseId,
    content: accumulatedContent,
    toolCalls,
    usage: { promptTokens, completionTokens, totalTokens: usage?.total_tokens ?? promptTokens + completionTokens },
    latencyMs: Math.round(performance.now() - start),
  }
}
