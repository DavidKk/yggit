import { localizeAgentError, resolveFallbackAssistantContent, translateForLocale } from './agent-reply-fallback'
import { compactHistoryForModel, resolveModelBudgetTier } from './context-compaction'
import { deleteEdgeIdbThread, type EdgeStoredAgentThread, readEdgeIdbThread, writeEdgeIdbThread } from './edge-idb'
import { createRedactionSession, RedactionEngine } from './redact/engine'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from './redact/types'
import { StreamingUnmasker, unmaskText } from './redact/unmask'
import { AGENT_RUN_TIMEOUT_MS, createRunDeadlineController } from './run-runtime-policy'
import { shouldAllowAutoCompactPromptDowngrade, withSystemPrompt } from './system-prompt'
import { applyCompactPromptIfNeeded } from './tool-pruning'
import type { AgentChatMessage, EphemeralAgentConfig } from './types'

export interface WorkerPortLike {
  postMessage: (message: unknown) => void
  addEventListener: (type: string, listener: (event: MessageEvent<unknown>) => void) => void
  start?: () => void
}

export type EdgeWorkerClientMessage =
  | { type: 'subscribe'; projectKey: string }
  | { type: 'start_run'; requestId: string; payload: EdgeWorkerStartRunPayload }
  | { type: 'cancel_run'; runId: string }
  | { type: 'clear_thread'; projectKey: string }

export interface EdgeWorkerStartRunPayload {
  projectKey: string
  messages: AgentChatMessage[]
  assistantMsgId: string
  config: EphemeralAgentConfig
  repo?: string
  branch?: string
  redactionOptions?: RedactionOptions
  extraSystemPrompt?: string
  sessionId?: string
  runId?: string
  steer?: boolean
  locale?: string
}

export type EdgeWorkerServerMessage =
  { type: 'thread'; thread: EdgeStoredAgentThread } | { type: 'start_ack'; requestId: string; ok: boolean; conflict?: boolean; thread?: EdgeStoredAgentThread }

interface ActiveEdgeRun {
  runId: string
  projectKey: string
  controller: AbortController
}

export interface EdgeSharedWorkerHostDeps {
  fetchFn?: typeof fetch
  readThread?: (projectKey: string) => Promise<EdgeStoredAgentThread | null>
  writeThread?: (thread: EdgeStoredAgentThread) => Promise<void>
  deleteThread?: (projectKey: string) => Promise<void>
}

const STREAM_FLUSH_MS = 100

function emptyEdgeThread(projectKey: string): EdgeStoredAgentThread {
  return {
    version: 1,
    projectKey,
    updatedAt: 0,
    seq: 0,
    messages: [],
    activeResultSummary: null,
    activeRun: null,
  }
}

function finalizeMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  return messages.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
}

function buildMessagesForEdgeWorker(history: AgentChatMessage[], repo?: string, branch?: string, extraSystemPrompt?: string, config?: EphemeralAgentConfig): AgentChatMessage[] {
  const base = withSystemPrompt(history, config)
  const extraParts: string[] = []
  if (repo || branch) {
    extraParts.push(`[Active Repository Context]\n- Repository: ${repo || ''}\n- Active Branch: ${branch || ''}`)
  }
  if (extraSystemPrompt) {
    extraParts.push(extraSystemPrompt)
  }
  if (extraParts.length > 0 && base[0]) {
    return [{ ...base[0], content: `${base[0].content}\n\n${extraParts.join('\n\n')}` }, ...base.slice(1)]
  }
  return base
}

/**
 * Create a self-contained SharedWorker host coordinating EDGE OpenAPI chat runs across browser tabs.
 * Execution survives closing the originating tab as long as at least one connected/same-origin page remains open.
 */
export function createEdgeSharedWorkerHost(deps: EdgeSharedWorkerHostDeps = {}) {
  const fetchImpl = deps.fetchFn ?? fetch
  const readThread = deps.readThread ?? readEdgeIdbThread
  const writeThread = deps.writeThread ?? writeEdgeIdbThread
  const deleteThread = deps.deleteThread ?? deleteEdgeIdbThread

  const ports = new Set<WorkerPortLike>()
  const memoryThreads = new Map<string, EdgeStoredAgentThread>()
  const activeRuns = new Map<string, ActiveEdgeRun>()

  function getActiveRunForProject(projectKey: string): ActiveEdgeRun | undefined {
    for (const run of activeRuns.values()) {
      if (run.projectKey === projectKey) return run
    }
    return undefined
  }

  function broadcastToPorts(message: EdgeWorkerServerMessage): void {
    for (const port of Array.from(ports)) {
      try {
        port.postMessage(message)
      } catch {
        ports.delete(port)
      }
    }
  }

  async function ensureThread(projectKey: string): Promise<EdgeStoredAgentThread> {
    const cached = memoryThreads.get(projectKey)
    if (cached) return cached
    const stored = await readThread(projectKey)
    if (stored) {
      const reconciled: EdgeStoredAgentThread =
        stored.activeRun?.status === 'running' && !activeRuns.has(stored.activeRun.runId)
          ? {
              ...stored,
              messages: finalizeMessages(stored.messages),
              activeRun: { ...stored.activeRun, status: 'failed', updatedAt: Date.now(), error: 'Worker terminated while running' },
            }
          : stored
      memoryThreads.set(projectKey, reconciled)
      return reconciled
    }
    const fresh = emptyEdgeThread(projectKey)
    memoryThreads.set(projectKey, fresh)
    return fresh
  }

  async function executeEdgeWorkerRun(
    payload: EdgeWorkerStartRunPayload,
    seedThread: EdgeStoredAgentThread,
    runHandle: { runId: string; projectKey: string; controller: AbortController }
  ): Promise<void> {
    const { projectKey, assistantMsgId, config, repo, branch, redactionOptions, extraSystemPrompt } = payload
    const signal = runHandle.controller.signal
    const isSuperseded = () => activeRuns.get(assistantMsgId) !== runHandle
    let current = seedThread
    let lastFlushAt = Date.now()

    const commit = (updater: (prev: EdgeStoredAgentThread) => EdgeStoredAgentThread, forcePersist = false) => {
      if (isSuperseded()) return
      const next = updater(current)
      current = {
        ...next,
        updatedAt: Date.now(),
        seq: current.seq + 1,
      }
      memoryThreads.set(projectKey, current)
      broadcastToPorts({ type: 'thread', thread: current })
      const now = Date.now()
      if (forcePersist || now - lastFlushAt >= STREAM_FLUSH_MS) {
        lastFlushAt = now
        void writeThread(current)
      }
    }

    const deadline = createRunDeadlineController(AGENT_RUN_TIMEOUT_MS, signal)

    try {
      const endpoint = config.baseUrl ? `${config.baseUrl.replace(/\/$/, '')}/chat/completions` : 'https://ai-gateway.vercel.sh/v1/chat/completions'
      const url = new URL(endpoint)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Use an HTTP(S) model endpoint without URL credentials.')
      }

      const redactionOpts = redactionOptions ?? DEFAULT_REDACTION_OPTIONS
      const redactionEngine = redactionOpts.enabled ? new RedactionEngine(redactionOpts, createRedactionSession()) : undefined
      const session = redactionEngine ? redactionEngine.getSession() : undefined
      const history = current.messages.slice(0, -1)
      const budgetTier = resolveModelBudgetTier(config)
      const baseHistory = buildMessagesForEdgeWorker(history, repo, branch, extraSystemPrompt, config)
      const withCompactIfAllowed = shouldAllowAutoCompactPromptDowngrade(config) ? applyCompactPromptIfNeeded(baseHistory, budgetTier) : baseHistory
      const shapedHistory = compactHistoryForModel(withCompactIfAllowed, budgetTier)
      const llmMessages = shapedHistory.map((m) => ({
        role: m.role,
        content: redactionEngine && m.content ? redactionEngine.mask(m.content).sanitizedText : m.content,
        name: m.name,
        tool_calls: m.tool_calls,
        tool_call_id: m.tool_call_id,
      }))

      const shouldStream = Boolean(config.stream)
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      }

      const response = await fetchImpl(url.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          messages: llmMessages,
          temperature: config.temperature ?? 0.2,
          stream: shouldStream,
          ...(config.maxTokens ? { max_tokens: config.maxTokens } : {}),
        }),
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: deadline.signal,
      })

      if (!response.ok) {
        const errJson = await response.json().catch(() => null)
        throw new Error(errJson?.error?.message || errJson?.error || `Gateway error (${response.status})`)
      }

      let finalContent = ''
      if (shouldStream && response.body) {
        const unmasker = session ? new StreamingUnmasker(session) : undefined
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let accumulatedRaw = ''
        let displayed = ''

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
                const delta = parsed.choices?.[0]?.delta?.content
                if (delta) {
                  accumulatedRaw += delta
                  const chunk = unmasker ? unmasker.feed(delta) : delta
                  if (chunk) {
                    displayed += chunk
                    commit((prev) => ({
                      ...prev,
                      messages: prev.messages.map((m) => (m.id === assistantMsgId ? { ...m, content: displayed } : m)),
                    }))
                  }
                }
              } catch {
                // Ignore malformed SSE line
              }
            }
          }
        } finally {
          reader.releaseLock()
        }

        if (unmasker) {
          displayed += unmasker.flush()
        }
        finalContent = session ? unmaskText(accumulatedRaw, session) : displayed || accumulatedRaw
      } else {
        const json = (await response.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }> }
        const raw = json.choices?.[0]?.message?.content || ''
        finalContent = session ? unmaskText(raw, session) : raw
      }

      const t = translateForLocale(payload.locale)
      const resolvedRunId = payload.runId || assistantMsgId
      const isFallbackReply = !finalContent.trim()
      const resolvedContent = !isFallbackReply ? finalContent : resolveFallbackAssistantContent({ rawContent: finalContent }, t)
      const summary =
        resolvedContent
          .split('\n')
          .find((line) => line.trim())
          ?.slice(0, 120) || t('gitAgent.agentFallbackEmptyResponse')
      commit(
        (prev) => ({
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === assistantMsgId
              ? { ...m, content: resolvedContent, sessionId: payload.sessionId, runId: resolvedRunId, isFallback: isFallbackReply || undefined, isStreaming: false }
              : m
          ),
          activeResultSummary: summary,
          activeRun: prev.activeRun ? { ...prev.activeRun, status: 'completed', updatedAt: Date.now() } : null,
        }),
        true
      )
    } catch (err) {
      if (!isSuperseded()) {
        const t = translateForLocale(payload.locale)
        const resolvedRunId = payload.runId || assistantMsgId
        const cancelled = signal.aborted
        const msg = cancelled ? resolveFallbackAssistantContent({ aborted: true }, t) : localizeAgentError(err, t)
        commit(
          (prev) => ({
            ...prev,
            messages: finalizeMessages(prev.messages).map((m) =>
              m.id === assistantMsgId && !m.content?.trim()
                ? { ...m, content: msg, sessionId: payload.sessionId, runId: resolvedRunId, isError: !cancelled, isFallback: cancelled || undefined }
                : m
            ),
            activeRun: prev.activeRun
              ? {
                  ...prev.activeRun,
                  status: cancelled ? 'cancelled' : 'failed',
                  updatedAt: Date.now(),
                  error: msg,
                }
              : null,
          }),
          true
        )
      }
    } finally {
      deadline.cleanup()
      if (!isSuperseded()) {
        activeRuns.delete(assistantMsgId)
      }
    }
  }

  async function handlePortMessage(port: WorkerPortLike, msg: EdgeWorkerClientMessage): Promise<void> {
    if (msg.type === 'subscribe') {
      const thread = await ensureThread(msg.projectKey)
      if (thread.messages.length > 0 || thread.activeRun) {
        port.postMessage({ type: 'thread', thread } satisfies EdgeWorkerServerMessage)
      }
      return
    }

    if (msg.type === 'cancel_run') {
      const run = activeRuns.get(msg.runId)
      run?.controller.abort()
      return
    }

    if (msg.type === 'clear_thread') {
      const active = getActiveRunForProject(msg.projectKey)
      active?.controller.abort()
      const fresh = emptyEdgeThread(msg.projectKey)
      fresh.seq = Date.now()
      fresh.updatedAt = Date.now()
      memoryThreads.delete(msg.projectKey)
      await deleteThread(msg.projectKey)
      broadcastToPorts({ type: 'thread', thread: fresh })
      return
    }

    if (msg.type === 'start_run') {
      const { requestId, payload } = msg
      const existing = getActiveRunForProject(payload.projectKey)
      if (existing) {
        if (!payload.steer) {
          const current = await ensureThread(payload.projectKey)
          port.postMessage({ type: 'start_ack', requestId, ok: false, conflict: true, thread: current } satisfies EdgeWorkerServerMessage)
          return
        }
        activeRuns.delete(existing.runId)
        existing.controller.abort()
      }

      const prev = await ensureThread(payload.projectKey)
      const now = Date.now()
      const seedThread: EdgeStoredAgentThread = {
        version: 1,
        projectKey: payload.projectKey,
        updatedAt: now,
        seq: prev.seq + 1,
        messages: payload.messages,
        activeResultSummary: null,
        activeRun: {
          runId: payload.assistantMsgId,
          projectKey: payload.projectKey,
          status: 'running',
          startedAt: now,
          updatedAt: now,
        },
      }
      memoryThreads.set(payload.projectKey, seedThread)
      void writeThread(seedThread)

      const controller = new AbortController()
      const runHandle = {
        runId: payload.assistantMsgId,
        projectKey: payload.projectKey,
        controller,
      }
      activeRuns.set(payload.assistantMsgId, runHandle)

      port.postMessage({ type: 'start_ack', requestId, ok: true, thread: seedThread } satisfies EdgeWorkerServerMessage)
      broadcastToPorts({ type: 'thread', thread: seedThread })
      void executeEdgeWorkerRun(payload, seedThread, runHandle)
    }
  }

  function connectPort(port: WorkerPortLike): void {
    ports.add(port)
    port.addEventListener('message', (event: MessageEvent<unknown>) => {
      const data = event.data as EdgeWorkerClientMessage | null
      if (!data || typeof data.type !== 'string') return
      void handlePortMessage(port, data)
    })
    port.start?.()
  }

  return {
    connectPort,
    disconnectPort: (port: WorkerPortLike) => {
      ports.delete(port)
    },
    getPortCount: () => ports.size,
  }
}
