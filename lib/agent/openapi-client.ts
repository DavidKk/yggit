import { getDriverMode, type GitDriverMode } from '@/lib/git/driver'
import { forwardEdgeAuthenticatedTeamRequest, getEdgeTeamBindingStatus } from '@/lib/team/edge-client-binding'

import { ensureBrowserAiSession, runBrowserAiCompletion } from './browser-ai'
import { ensureBrowserLocalModel, runBrowserLocalCompletion } from './browser-local'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig } from './permissions'
import { RedactionEngine } from './redact/engine'
import { StreamingUnmasker, unmaskText, unmaskToolArguments } from './redact/unmask'
import { AGENT_PRESETS, type AgentChatMessage, type AgentCompletionResponse, type AgentToolCall, type AgentToolDefinition, type EphemeralAgentConfig } from './types'

export interface CompletionOptions {
  config: EphemeralAgentConfig
  profileId?: string
  messages: AgentChatMessage[]
  tools?: AgentToolDefinition[]
  redactionEngine?: RedactionEngine
  onDelta?: (delta: string) => void
  signal?: AbortSignal
  purpose?: 'chat' | 'diagnostic' | 'git_action' | 'task'
  taskId?: string
  cwd?: string
  permissionMode?: AgentPermissionMode
  permissionConfig?: AgentRuntimePermissionConfig
}

function formatBrowserToolSignature(tool: AgentToolDefinition['function']): string {
  const props = tool.parameters?.properties || {}
  const requiredSet = new Set(Array.isArray(tool.parameters?.required) ? tool.parameters.required : [])
  const keys = Object.keys(props)
  const params = keys
    .map((key) => {
      const label = requiredSet.has(key) ? key : `${key}?`
      const schema = props[key] as { enum?: unknown[] } | undefined
      return Array.isArray(schema?.enum) && schema.enum.length > 0 ? `${label}: ${schema.enum.join('|')}` : label
    })
    .join(', ')
  return `${tool.name}(${params})`
}

export function withBrowserToolInstructions(messages: AgentChatMessage[], tools: AgentToolDefinition[] | undefined): AgentChatMessage[] {
  if (!tools?.length) return messages
  const signatures = tools.map(({ function: tool }) => formatBrowserToolSignature(tool))
  const names = new Set(tools.map(({ function: tool }) => tool.name))
  const hints: string[] = []
  if (names.has('get_merged_branches')) {
    hints.push('Use get_merged_branches for single-target merge queries. For a local-only follow-up to that tool, re-query with the same target and includeRemote=false.')
  }
  if (names.has('sync_branch')) {
    hints.push('Use sync_branch(branch="master") to pull/fast-forward sync a local branch with remote.')
  }
  if (names.has('yggit_focus_branch')) {
    hints.push('Use yggit_focus_branch(kind="local"|"remote", name="...") ONLY to jump/highlight in the UI (never to pull/sync).')
  }
  if (names.has('yggit_read_git_diff')) {
    hints.push('Use yggit_read_git_diff(hash="<sha>") to inspect a commit\'s changed files and code diff.')
  }
  if (names.has('yggit_get_history_state')) {
    hints.push('Use yggit_get_history_state(commitHash="<sha>") to inspect a commit\'s metadata and its previous/parent commits.')
  }
  if (names.has('yggit_audit_stashes')) {
    hints.push(
      names.has('yggit_inspect_stashes_files')
        ? 'For stash (暂存) inspection or filtering: use yggit_audit_stashes(...) with offset/limit pagination and optional filters (month, dateFrom/dateTo, branch, query, minAgeDays, onlyOrphanBranch), or yggit_inspect_stashes_files(offset, limit, minFiles/maxFiles) when changed file counts or paths matter.'
        : 'For stash (暂存) inspection or filtering: use yggit_audit_stashes(...) with offset/limit pagination and optional filters (month, dateFrom/dateTo, branch, query, minAgeDays, onlyOrphanBranch).'
    )
  }
  if (names.has('yggit_cleanup_stale_stashes')) {
    hints.push(
      'For batch stash deletion by month, branch, query, date range, minAgeDays, or arbitrary filtered ids=[...], call yggit_cleanup_stale_stashes(...) instead of yggit_drop_stash.'
    )
  }
  if (names.has('yggit_audit_branches')) {
    hints.push(
      'For multi-filter branch queries, call yggit_audit_branches with the actual kind, author, prefix, mergedInto and/or notMergedInto. Example: yggit_audit_branches(kind="all", mergedInto="test", notMergedInto="master"). For a scope-only follow-up to that audit, call it again with the requested kind and reusePreviousFilters=true.'
    )
  }
  if (names.has('yggit_cleanup_branches')) {
    hints.push('For deleting multiple matching or named local/remote branches, call yggit_cleanup_branches(...) instead of calling yggit_delete_branch repeatedly.')
  }
  if (names.has('yggit_inspect_delta_snapshot')) {
    hints.push(
      'Use yggit_inspect_delta_snapshot(snapshotId, view="commits"|"files"|"authors"|"evidence") ONLY when the L0 delta skeleton flags an anomaly or hotspot requiring exact authors or file paths.'
    )
  }
  if (names.has('propose_follow_up_actions')) {
    hints.push(
      'Use propose_follow_up_actions(title, reason, actions) to attach an optional interactive follow-up card when active Skills advise next steps based on verified tool results.'
    )
  }
  if (names.has('analyze_project_groups')) {
    hints.push(
      'For project stacking or grouping organization requests, immediately emit a fenced tool_code block calling analyze_project_groups (e.g. analyze_project_groups()) — NEVER ask the user for project IDs, descriptions, or priorities first.'
    )
  }
  if (names.has('run_git_command')) {
    hints.push('In LOCAL mode, run_git_command(args=[...]) is always available as a fallback for any Git/stash query or action not covered by specialized tools.')
  }
  const instructions: AgentChatMessage = {
    id: 'available_tools',
    role: 'system',
    content: `Available tools: ${signatures.join(', ')}.\nCall a tool inside a fenced tool_code block using {"name": "...", "arguments": {...}} or tool_name(key="value"). Batch independent calls only.${hints.length ? ` ${hints.join(' ')}` : ''}`,
    createdAt: 0,
  }
  return [...messages.filter(({ role }) => role === 'system'), instructions, ...messages.filter(({ role }) => role !== 'system')]
}

async function requestModel(mode: GitDriverMode, config: EphemeralAgentConfig, profileId: string | undefined, payload: Record<string, unknown>, signal?: AbortSignal) {
  const endpoint = config.baseUrl ? `${config.baseUrl.replace(/\/$/, '')}/chat/completions` : 'https://ai-gateway.vercel.sh/v1/chat/completions'
  const headers = { 'Content-Type': 'application/json' }
  if (mode === 'local') {
    return fetch('/api/git/agent/gateway', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, endpoint, apiKey: config.apiKey, profileId }),
      signal,
    })
  }

  const edgeTeamStatus = getEdgeTeamBindingStatus()
  const isTeamProfile = typeof profileId === 'string' && profileId.startsWith('team:')
  if (edgeTeamStatus.connected && (isTeamProfile || edgeTeamStatus.governance?.lockPersonalModels !== false)) {
    const teamModelId = isTeamProfile ? profileId.slice('team:'.length) : undefined
    return forwardEdgeAuthenticatedTeamRequest('/api/team/llm/completions', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        ...(teamModelId ? { model: teamModelId } : {}),
      }),
      signal,
    })
  }

  const url = new URL(endpoint)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) model endpoint without URL credentials.')
  try {
    return await fetch(url.toString(), {
      method: 'POST',
      headers: { ...headers, ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
      body: JSON.stringify(payload),
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('The browser could not contact the model endpoint. Check the endpoint URL and browser CORS permissions.', { cause: error })
  }
}

/**
 * Ephemeral OpenAPI / LLM Client.
 * Adheres strictly to Zero-Storage: credentials are read directly from memory parameters or resolved server-side by profileId.
 */
export async function testAgentConnection(config: EphemeralAgentConfig, profileId?: string): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = performance.now()
  try {
    if (config.provider === 'browser-ai') {
      const session = await ensureBrowserAiSession({ openProgressPopover: true })
      session.destroy?.()
      return { ok: true, latencyMs: Math.round(performance.now() - start) }
    }

    if (config.provider === 'browser-local') {
      await ensureBrowserLocalModel(config.model, { openProgressPopover: true })
      return { ok: true, latencyMs: Math.round(performance.now() - start) }
    }

    if (AGENT_PRESETS[config.provider]?.isCli) {
      if (getDriverMode() !== 'local') return { ok: false, latencyMs: 0, error: 'CLI providers require the local runtime.' }
      const res = await fetch('/api/git/agent/cli', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          provider: config.provider,
          cliCommand: config.cliCommand || config.baseUrl,
          model: config.model,
        }),
      })
      const latencyMs = Math.round(performance.now() - start)
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        return { ok: false, latencyMs, error: data?.error?.message || data?.error || `HTTP ${res.status}` }
      }
      return { ok: true, latencyMs }
    }

    const res = await requestModel(getDriverMode(), config, profileId, {
      model: config.model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 2,
      stream: false,
    })

    const latencyMs = Math.round(performance.now() - start)
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      const errorMsg = data?.error?.message || data?.error || `HTTP ${res.status}`
      return { ok: false, latencyMs, error: errorMsg }
    }

    return { ok: true, latencyMs }
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start)
    const errorMsg = err instanceof Error ? err.message : 'Connection failed'
    return { ok: false, latencyMs, error: errorMsg }
  }
}

/**
 * Send completion request to AI Gateway with integrated context desensitization
 * and real-time streaming unmasking.
 */
export async function sendAgentCompletion(options: CompletionOptions): Promise<AgentCompletionResponse> {
  const { config, profileId, messages, tools, redactionEngine, onDelta, signal, cwd, permissionMode, permissionConfig } = options
  const start = performance.now()
  const mode = getDriverMode()
  const isCli = AGENT_PRESETS[config.provider]?.isCli
  const needsTextTools = isCli || config.provider === 'browser-ai' || config.provider === 'browser-local'

  // Mask outgoing messages if a redaction engine is provided
  const sanitizedMessages = (needsTextTools ? withBrowserToolInstructions(messages, tools) : messages).map((m) => {
    let content = m.content
    if (redactionEngine && content) {
      const { sanitizedText } = redactionEngine.mask(content)
      content = sanitizedText
    }
    return {
      role: m.role,
      content,
      name: m.name,
      tool_calls: m.tool_calls,
      tool_call_id: m.tool_call_id,
      ...(m.quotedMessage ? { quotedMessage: m.quotedMessage } : {}),
    }
  })

  if (config.provider === 'browser-ai') {
    return runBrowserAiCompletion({
      messages: sanitizedMessages,
      temperature: config.temperature,
      redactionEngine,
      onDelta,
      signal,
    })
  }

  if (config.provider === 'browser-local') {
    return runBrowserLocalCompletion({
      modelId: config.model,
      messages: sanitizedMessages,
      redactionEngine,
      onDelta,
      signal,
    })
  }

  if (isCli) {
    if (mode !== 'local') throw new Error('CLI providers require the local runtime.')
    const response = await fetch('/api/git/agent/cli', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'chat',
        provider: config.provider,
        cliCommand: config.cliCommand || config.baseUrl,
        model: config.model,
        apiKey: config.apiKey,
        ...(profileId ? { profileId } : {}),
        messages: sanitizedMessages,
        cwd,
        ...(permissionMode ? { permissionMode } : {}),
        ...(permissionConfig ? { permissionConfig } : {}),
      }),
      signal,
    })

    if (!response.ok) {
      const errorJson = await response.json().catch(() => null)
      const msg = errorJson?.error?.message || errorJson?.error || `CLI error (${response.status})`
      throw new Error(msg)
    }

    const json = (await response.json()) as { content?: string; latencyMs?: number }
    let content = json.content || ''
    if (redactionEngine && content) {
      content = unmaskText(content, redactionEngine.getSession())
    }
    if (onDelta && content) {
      onDelta(content)
    }
    return {
      id: `cli-${Date.now()}`,
      content,
      latencyMs: json.latencyMs ?? Math.round(performance.now() - start),
    }
  }

  const shouldStream = Boolean(config.stream && onDelta)

  const payload: Record<string, unknown> = {
    model: config.model,
    messages: sanitizedMessages,
    temperature: config.temperature ?? 0.2,
    stream: shouldStream,
  }

  if (config.maxTokens) {
    payload.max_tokens = config.maxTokens
  }

  if (tools && tools.length > 0) {
    payload.tools = tools
    payload.tool_choice = 'auto'
  }

  const response = await requestModel(mode, config, profileId, payload, signal)

  if (!response.ok) {
    const errorJson = await response.json().catch(() => null)
    const msg = errorJson?.error?.message || errorJson?.error || `Gateway error (${response.status})`
    throw new Error(msg)
  }

  // Handle SSE streaming
  if (shouldStream && response.body) {
    return handleStreamingResponse({
      response,
      redactionEngine,
      onDelta,
      start,
      options,
    })
  }

  // Handle JSON response
  const json = await response.json()
  const choice = json.choices?.[0]
  let rawContent = choice?.message?.content || ''
  let toolCalls: AgentToolCall[] | undefined = choice?.message?.tool_calls

  // Unmask content and tool calls
  if (redactionEngine) {
    const session = redactionEngine.getSession()
    rawContent = unmaskText(rawContent, session)
    if (toolCalls && toolCalls.length > 0) {
      toolCalls = toolCalls.map((tc) => {
        try {
          const parsedArgs = JSON.parse(tc.function.arguments)
          const unmaskedArgs = unmaskToolArguments(parsedArgs, session)
          return {
            ...tc,
            function: {
              ...tc.function,
              arguments: JSON.stringify(unmaskedArgs),
            },
          }
        } catch {
          return tc
        }
      })
    }
  }

  const latencyMs = Math.round(performance.now() - start)
  const promptTokens = json.usage?.prompt_tokens ?? Math.max(1, Math.round(messages.reduce((acc, m) => acc + (m.content?.length || 0), 0) / 4))
  const completionTokens = json.usage?.completion_tokens ?? Math.max(1, Math.round(rawContent.length / 4))
  const totalTokens = json.usage?.total_tokens ?? promptTokens + completionTokens

  return {
    id: json.id || `resp_${Date.now()}`,
    content: rawContent,
    toolCalls,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
    },
    latencyMs,
  }
}

async function handleStreamingResponse(params: {
  response: Response
  redactionEngine?: RedactionEngine
  onDelta?: (delta: string) => void
  start: number
  options: CompletionOptions
}): Promise<AgentCompletionResponse> {
  const { response, redactionEngine, onDelta, start, options } = params
  const { messages } = options
  const session = redactionEngine ? redactionEngine.getSession() : undefined
  const unmasker = session ? new StreamingUnmasker(session) : undefined

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let accumulatedContent = ''
  let responseId = `stream_${Date.now()}`
  let streamUsage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | undefined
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
        if (!trimmed || !trimmed.startsWith('data:')) continue
        const dataStr = trimmed.slice(5).trim()
        if (dataStr === '[DONE]') continue

        try {
          const parsed = JSON.parse(dataStr)
          if (parsed.id) responseId = parsed.id
          if (parsed.usage) streamUsage = parsed.usage

          const delta = parsed.choices?.[0]?.delta
          if (!delta) continue

          if (delta.content) {
            const rawChunk = delta.content
            accumulatedContent += rawChunk

            if (onDelta) {
              if (unmasker) {
                const unmaskedChunk = unmasker.feed(rawChunk)
                if (unmaskedChunk) onDelta(unmaskedChunk)
              } else {
                onDelta(rawChunk)
              }
            }
          }

          if (delta.tool_calls && Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0
              if (!toolCallsByIndex[idx]) {
                toolCallsByIndex[idx] = {
                  id: tc.id || '',
                  name: tc.function?.name || '',
                  arguments: '',
                }
              }
              if (tc.id) toolCallsByIndex[idx].id = tc.id
              if (tc.function?.name) toolCallsByIndex[idx].name = tc.function.name
              if (tc.function?.arguments) {
                toolCallsByIndex[idx].arguments += tc.function.arguments
              }
            }
          }
        } catch {
          // Ignore JSON parse error in individual SSE message
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  // Flush remaining buffer in unmasker
  if (unmasker && onDelta) {
    const trailing = unmasker.flush()
    if (trailing) onDelta(trailing)
  }

  // Final unmask of entire content to guarantee completeness
  if (session) {
    accumulatedContent = unmaskText(accumulatedContent, session)
  }

  // Format tool calls
  let toolCalls: AgentToolCall[] | undefined
  const accumulatedIndices = Object.keys(toolCallsByIndex)
  if (accumulatedIndices.length > 0) {
    toolCalls = accumulatedIndices.map((idxKey) => {
      const raw = toolCallsByIndex[Number(idxKey)]
      let finalArgs = raw.arguments
      if (session) {
        try {
          const parsed = JSON.parse(raw.arguments)
          const unmasked = unmaskToolArguments(parsed, session)
          finalArgs = JSON.stringify(unmasked)
        } catch {
          // keep as is if malformed
        }
      }
      return {
        id: raw.id || `call_${idxKey}`,
        type: 'function',
        function: {
          name: raw.name,
          arguments: finalArgs,
        },
      }
    })
  }

  const latencyMs = Math.round(performance.now() - start)
  const promptTokens = streamUsage?.prompt_tokens ?? Math.max(1, Math.round(messages.reduce((acc, m) => acc + (m.content?.length || 0), 0) / 4))
  const completionTokens = streamUsage?.completion_tokens ?? Math.max(1, Math.round(accumulatedContent.length / 4))
  const totalTokens = streamUsage?.total_tokens ?? promptTokens + completionTokens

  return {
    id: responseId,
    content: accumulatedContent,
    toolCalls,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
    },
    latencyMs,
  }
}
