import { type AgentPermissionMode, type AgentRuntimePermissionConfig, normalizeRuntimePermissionConfig } from '@/lib/agent/permissions'
import { withSystemPrompt } from '@/lib/agent/system-prompt'
import type { AgentChatMessage, EphemeralAgentConfig } from '@/lib/agent/types'

import { registerGlobalActiveRun, updateGlobalActiveRun } from './active-runs-registry'
import { readServerAgentPermissions } from './permission-store'
import { finalizeMessagesForRun } from './run-manager-outcomes'
import {
  getThreadActiveNonTerminalRuns,
  type LocalAgentRunRecord,
  type LocalServerAgentThread,
  MAX_CONCURRENT_RUNS_PER_THREAD,
  pruneThreadActiveRunsMap,
  readServerAgentThread,
  resolveServerThreadKey,
  selectPrimaryThreadActiveRun,
  writeServerAgentThread,
} from './run-store'
import type { TurnRoutingContext } from './turn-topic-router'

const DISK_FLUSH_INTERVAL_MS = 120

export class ConcurrentRunLimitError extends Error {
  readonly code = 'CONCURRENT_RUN_LIMIT'
  readonly status = 429

  constructor(limit = MAX_CONCURRENT_RUNS_PER_THREAD) {
    super(`Maximum concurrent runs per session (${limit}) reached`)
    this.name = 'ConcurrentRunLimitError'
  }
}

const globalLiveState = globalThis as typeof globalThis & {
  __yggitServerAgentLiveThreads?: Map<string, LocalServerAgentThread>
}

const liveThreads = (globalLiveState.__yggitServerAgentLiveThreads ??= new Map<string, LocalServerAgentThread>())

export function getLiveThreadCacheKey(threadKey: string, dataDir?: string): string {
  return `${dataDir || 'default'}::${threadKey}`
}

/** Read the canonical thread snapshot (in-memory live cache during active runs, disk otherwise). */
export function readCanonicalThread(projectKey: string, options?: { dataDir?: string; sessionId?: string }): LocalServerAgentThread {
  const threadKey = resolveServerThreadKey(projectKey, options?.sessionId)
  const cacheKey = getLiveThreadCacheKey(threadKey, options?.dataDir)
  const cached = liveThreads.get(cacheKey)
  if (cached) return cached
  return readServerAgentThread(projectKey, options)
}

/** Commit an updated thread snapshot into the live cache and optionally flush to disk. */
export function writeCanonicalThread(thread: LocalServerAgentThread, options?: { dataDir?: string; sessionId?: string; forceDisk?: boolean }): LocalServerAgentThread {
  const threadKey = resolveServerThreadKey(thread.projectKey, options?.sessionId ?? thread.sessionId)
  const cacheKey = getLiveThreadCacheKey(threadKey, options?.dataDir)
  liveThreads.set(cacheKey, thread)
  if (!options?.forceDisk) {
    return thread
  }
  const written = writeServerAgentThread(thread, options)
  liveThreads.set(cacheKey, written)
  return written
}

/** Remove the in-memory live thread cache entry once no active runs remain or thread is cleared. */
export function evictCanonicalThread(threadKey: string, dataDir?: string): void {
  liveThreads.delete(getLiveThreadCacheKey(threadKey, dataDir))
}

function extractActiveRunsMap(thread: LocalServerAgentThread): Record<string, LocalAgentRunRecord> {
  const map: Record<string, LocalAgentRunRecord> = { ...(thread.activeRuns ?? {}) }
  if (thread.activeRun && !map[thread.activeRun.runId]) {
    map[thread.activeRun.runId] = thread.activeRun
  }
  return map
}

/** Reconcile any persisted `running` / `awaiting_approval` records that no longer have a live handle. */
export function recoverOrphanedThreadRuns(
  thread: LocalServerAgentThread,
  hasActiveHandle: (runId: string) => boolean,
  options?: { dataDir?: string; sessionId?: string }
): LocalServerAgentThread {
  const map = extractActiveRunsMap(thread)
  const orphanedIds: string[] = []
  for (const rec of Object.values(map)) {
    if ((rec.status === 'running' || rec.status === 'awaiting_approval') && !hasActiveHandle(rec.runId)) {
      orphanedIds.push(rec.runId)
    }
  }
  if (orphanedIds.length === 0) return thread

  const now = Date.now()
  let nextMessages = thread.messages
  for (const orphanId of orphanedIds) {
    nextMessages = finalizeMessagesForRun(nextMessages, orphanId, orphanId)
    map[orphanId] = {
      ...map[orphanId],
      status: 'interrupted',
      pendingApproval: null,
      updatedAt: now,
      error: 'Background run was interrupted when the local server restarted',
    }
  }
  const pruned = pruneThreadActiveRunsMap(map)
  const recovered: LocalServerAgentThread = {
    ...thread,
    updatedAt: now,
    seq: thread.seq + 1,
    messages: nextMessages,
    activeRuns: pruned,
    activeRun: selectPrimaryThreadActiveRun(pruned, null),
  }
  return writeServerAgentThread(recovered, options)
}

/** Update a specific run record in `thread.activeRuns` while leaving sibling runs untouched. */
export function patchThreadActiveRunRecord(prev: LocalServerAgentThread, runId: string, updater: (rec: LocalAgentRunRecord) => LocalAgentRunRecord): LocalServerAgentThread {
  const map = extractActiveRunsMap(prev)
  const existing = map[runId] ?? (prev.activeRun?.runId === runId ? prev.activeRun : undefined)
  if (!existing) return prev
  map[runId] = updater(existing)
  const pruned = pruneThreadActiveRunsMap(map)
  return {
    ...prev,
    activeRuns: pruned,
    activeRun: selectPrimaryThreadActiveRun(pruned, null),
  }
}

/** Create an atomic read-modify-write thread committer bound to one run handle. */
export function createDetachedThreadCommitter(params: {
  projectKey: string
  threadKey: string
  sessionId?: string
  dataDir?: string
  assistantMsgId: string
  isSuperseded: () => boolean
  emitThread: (thread: LocalServerAgentThread, threadKey?: string) => void
}) {
  let lastDiskFlush = Date.now()
  return (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }): void => {
    if (params.isSuperseded()) return
    const latestPrev = readCanonicalThread(params.projectKey, { dataDir: params.dataDir, sessionId: params.sessionId })
    const next = updater(latestPrev)
    const now = Date.now()
    const shouldFlush = Boolean(options?.forceDisk || now - lastDiskFlush >= DISK_FLUSH_INTERVAL_MS)
    if (shouldFlush) lastDiskFlush = now
    const committed = writeCanonicalThread({ ...next, updatedAt: now, seq: latestPrev.seq + 1 }, { dataDir: params.dataDir, sessionId: params.sessionId, forceDisk: shouldFlush })
    params.emitThread(committed, params.threadKey)
    const runStatus = committed.activeRuns?.[params.assistantMsgId]?.status
    if (runStatus === 'awaiting_approval' || runStatus === 'running') {
      updateGlobalActiveRun(params.assistantMsgId, { status: runStatus })
    }
  }
}

/** Transition one active run record and its streaming placeholder into `background_detached` mode. */
export function applyRunBackgroundDetachedState(prev: LocalServerAgentThread, params: { runId: string; runRecordId?: string; activeAssistantId: string }): LocalServerAgentThread {
  const recordKey = params.runRecordId || params.runId
  const patched = patchThreadActiveRunRecord(prev, recordKey, (rec) => ({
    ...rec,
    executionMode: 'background_detached',
    updatedAt: Date.now(),
  }))
  return {
    ...patched,
    messages: patched.messages.map((m) => (m.id === params.activeAssistantId || (m.runId === params.runId && m.isStreaming) ? { ...m, executionMode: 'background_detached' } : m)),
  }
}

export function buildSystemMessagesForRun(
  history: AgentChatMessage[],
  repo?: string,
  branch?: string,
  extraSystemPrompt?: string,
  config?: EphemeralAgentConfig
): AgentChatMessage[] {
  const base = withSystemPrompt(history, config)
  const parts: string[] = []
  if (repo || branch) {
    parts.push(`[Active Repository Context]\n- Repository: ${repo || ''}\n- Active Branch: ${branch || ''}`)
  }
  if (extraSystemPrompt) {
    parts.push(extraSystemPrompt)
  }
  if (parts.length > 0 && base[0]) {
    return [{ ...base[0], content: `${base[0].content}\n\n${parts.join('\n\n')}` }, ...base.slice(1)]
  }
  return base
}

export function formatRunPromptTitle(messages: AgentChatMessage[], fallback?: string): string {
  return (
    messages
      .slice()
      .reverse()
      .find((m) => m.role === 'user')
      ?.content?.replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) ||
    fallback ||
    'Yggi'
  )
}

export function resolveRunPermissionConfig(params: {
  inputConfig?: AgentRuntimePermissionConfig
  inputMode?: AgentPermissionMode
  seedThread?: LocalServerAgentThread
  runId?: string
  dataDir?: string
}): AgentRuntimePermissionConfig {
  if (params.inputConfig) return normalizeRuntimePermissionConfig(params.inputConfig)
  if (params.runId && params.seedThread?.activeRuns?.[params.runId]?.permissionConfig) {
    return normalizeRuntimePermissionConfig(params.seedThread.activeRuns[params.runId].permissionConfig)
  }
  if (params.seedThread?.activeRun?.permissionConfig) {
    return normalizeRuntimePermissionConfig(params.seedThread.activeRun.permissionConfig)
  }
  if (params.inputMode) return normalizeRuntimePermissionConfig(params.inputMode)
  return readServerAgentPermissions(params.dataDir)
}

export function registerConcurrentChatGlobalRun(params: {
  runId: string
  projectKey: string
  sessionId?: string
  title: string
  config: EphemeralAgentConfig
  startedAt: number
  onCancel: () => void
}): void {
  registerGlobalActiveRun(
    {
      runId: params.runId,
      projectKey: params.projectKey,
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
      kind: 'chat',
      title: params.title,
      modelLabel: params.config.model,
      status: 'running',
      startedAt: params.startedAt,
      updatedAt: params.startedAt,
      cancellable: true,
    },
    params.onCancel
  )
}

/** Merge a newly started concurrent turn into an existing canonical server thread without losing in-flight sibling steps. */
export function appendConcurrentTurnToThread(
  prev: LocalServerAgentThread,
  params: {
    projectKey: string
    sessionId?: string
    incomingMessages: AgentChatMessage[]
    assistantMsgId: string
    runRecord: LocalAgentRunRecord
  }
): LocalServerAgentThread {
  const now = Date.now()
  let mergedMessages: AgentChatMessage[]
  if (prev.messages.length === 0) {
    mergedMessages = params.incomingMessages.map((m, idx) => (idx >= Math.max(0, params.incomingMessages.length - 2) && !m.runId ? { ...m, runId: params.runRecord.runId } : m))
  } else {
    const existingIds = new Set(prev.messages.map((m) => m.id))
    const appended = params.incomingMessages.filter((m) => !existingIds.has(m.id)).map((m) => (m.runId ? m : { ...m, runId: params.runRecord.runId }))
    mergedMessages = [...prev.messages, ...appended]
  }

  const nextActiveRuns = pruneThreadActiveRunsMap({
    ...extractActiveRunsMap(prev),
    [params.runRecord.runId]: params.runRecord,
  })

  return {
    version: 1,
    projectKey: params.projectKey,
    ...(params.sessionId ? { sessionId: params.sessionId } : {}),
    updatedAt: now,
    seq: prev.seq + 1,
    messages: mergedMessages,
    activeResultSummary: prev.activeResultSummary ?? null,
    activeRun: selectPrimaryThreadActiveRun(nextActiveRuns, params.runRecord),
    activeRuns: nextActiveRuns,
    lastCompletedRunId: prev.lastCompletedRunId ?? null,
  }
}

/**
 * Build an isolated LLM message history for one concurrent run, excluding in-flight sibling turns
 * and optionally surfacing context for a referenced completed task (`parentTaskRunId`).
 */
export function buildLoopHistoryForConcurrentRun(
  messages: AgentChatMessage[],
  params: {
    assistantMsgId: string
    runId: string
    activeSiblingRunIds: Set<string>
    parentTaskRunId?: string
  }
): AgentChatMessage[] {
  const filtered = messages.filter((m) => {
    if (m.id === params.assistantMsgId) return false
    if (!m.runId || m.runId === params.runId) return true
    return !params.activeSiblingRunIds.has(m.runId)
  })

  if (!params.parentTaskRunId || filtered.length === 0) {
    return filtered
  }

  const referenced = filtered.filter((m) => m.role === 'assistant' && m.runId === params.parentTaskRunId && m.content?.trim()).slice(-1)[0]
  if (!referenced) {
    return filtered
  }

  const cardNote = referenced.suggestionCard?.title ? ` (Card: ${referenced.suggestionCard.title})` : ''
  const contextNote: AgentChatMessage = {
    id: `ctx_followup_${params.runId}`,
    role: 'system',
    content: `[Follow-up Task Context]\nThe user is following up on completed run ${params.parentTaskRunId}${cardNote}.\nSummary: ${referenced.content.slice(0, 600)}`,
    createdAt: Date.now(),
  }
  const lastIdx = filtered.length - 1
  if (filtered[lastIdx]?.role === 'user') {
    return [...filtered.slice(0, lastIdx), contextNote, filtered[lastIdx]]
  }
  return [...filtered, contextNote]
}

/** Replace only this run's active assistant placeholder with its tool calls + next placeholder without touching sibling runs. */
export function mergeStepAdvanceIntoThreadMessages(
  prevMessages: AgentChatMessage[],
  params: {
    activeAssistantId: string
    assistantCompleted: AgentChatMessage
    toolMessages: AgentChatMessage[]
    nextAssistantPlaceholder: AgentChatMessage
  }
): AgentChatMessage[] {
  const idx = prevMessages.findIndex((m) => m.id === params.activeAssistantId)
  const replacement = [params.assistantCompleted, ...params.toolMessages, params.nextAssistantPlaceholder]
  if (idx < 0) {
    return [...prevMessages, ...replacement]
  }
  return [...prevMessages.slice(0, idx), ...replacement, ...prevMessages.slice(idx + 1)]
}

/** Build `TurnRoutingContext` from an existing canonical thread for incoming turn classification. */
export function buildTurnRoutingContextForThread(
  thread: LocalServerAgentThread,
  params: {
    prompt: string
    explicitMode?: 'auto' | 'new' | 'steer'
    explicitTargetRunId?: string
    quotedMessageRunId?: string
  }
): TurnRoutingContext {
  const activeRuns = getThreadActiveNonTerminalRuns(thread).map((rec) => ({
    runId: rec.runId,
    title: rec.title || rec.phaseLabel || 'Background Task',
    phaseLabel: rec.phaseLabel,
    startedAt: rec.startedAt,
  }))

  const recentFinishedRuns: TurnRoutingContext['recentFinishedRuns'] = []
  const seenFinishedIds = new Set<string>()
  for (let i = thread.messages.length - 1; i >= 0 && recentFinishedRuns.length < 4; i -= 1) {
    const m = thread.messages[i]
    if (m.role !== 'assistant' || m.isStreaming || !m.content?.trim() || !m.runId) continue
    if (seenFinishedIds.has(m.runId) || activeRuns.some((a) => a.runId === m.runId)) continue
    seenFinishedIds.add(m.runId)
    recentFinishedRuns.push({
      runId: m.runId,
      title: m.suggestionCard?.title || m.content.split('\n')[0]?.slice(0, 60) || 'Completed Task',
      summary: m.content.slice(0, 240),
      finishedAt: m.createdAt || thread.updatedAt,
    })
  }

  const recentConversationTail: TurnRoutingContext['recentConversationTail'] = thread.messages
    .filter((m): m is AgentChatMessage & { role: 'user' | 'assistant' } => (m.role === 'user' || m.role === 'assistant') && Boolean(m.content?.trim()))
    .slice(-6)
    .map((m) => ({
      role: m.role,
      content: m.content.slice(0, 200),
      ...(m.runId ? { runId: m.runId } : {}),
    }))

  return {
    prompt: params.prompt,
    explicitMode: params.explicitMode,
    explicitTargetRunId: params.explicitTargetRunId,
    quotedMessageRunId: params.quotedMessageRunId,
    activeRuns,
    recentFinishedRuns,
    recentConversationTail,
  }
}
