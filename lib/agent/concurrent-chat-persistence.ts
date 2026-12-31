import { isWorkdeskAutomationSessionId } from './automated-message'
import { type AgentChatRunState, loadAgentChatSnapshot, publishAgentChatThread } from './chat-storage'
import type { ClientActiveServerRunEntry } from './concurrent-chat-merge'
import { type AgentSessionSnapshot, deriveAgentSessionTitle, listStoredAgentSessions, upsertStoredAgentSession } from './session-history'
import { finalizeStreamingChatMessages, shouldAcceptExternalThreadUpdate } from './steer-history'
import type { AgentChatMessage } from './types'
import { extractMessagesSessionId } from './use-agent-session-actions'

/** Recover archived session messages when the active snapshot is empty or belongs to another session. */
export function recoverArchivedSessionSnapshot(params: {
  projectKey: string
  activeSessionId: string
  tabId: string
  snap: { seq: number; messages: AgentChatMessage[]; running: AgentChatRunState | null }
  sessionMismatch: boolean
  prevSeq: number
}): { messages: AgentChatMessage[]; activeResultSummary: string | null; healed?: { seq: number; updatedAt: number } } | null {
  const storedTarget = listStoredAgentSessions(params.projectKey, { includeArchived: true }).find((s) => s.sessionId === params.activeSessionId)
  const fallbackMsgs = storedTarget?.messages ?? []
  const fallbackSummary = storedTarget?.activeResultSummary ?? null
  if (fallbackMsgs.length === 0 && !params.sessionMismatch) return null
  let healed: { seq: number; updatedAt: number } | undefined
  if (params.snap.messages.length === 0 && fallbackMsgs.length > 0) {
    const published = publishAgentChatThread({
      projectKey: params.projectKey,
      tabId: params.tabId,
      messages: fallbackMsgs,
      activeResultSummary: fallbackSummary,
      running: null,
      minSeq: params.prevSeq + 1,
    })
    healed = { seq: published.seq, updatedAt: published.updatedAt }
  }
  return { messages: fallbackMsgs, activeResultSummary: fallbackSummary, healed }
}

/** Finalize client run messages and persist archived session + cross-tab thread snapshot. */
export function finalizeClientScopeTurnPersistence(params: {
  projectKey: string
  sessionId?: string
  tabId: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  isCurrentScope: boolean
  prevSeq: number
}): {
  finalized: AgentChatMessage[]
  sessionsList?: AgentSessionSnapshot[]
  publishedThread?: { seq: number; updatedAt: number }
} {
  const finalized = finalizeStreamingChatMessages(params.messages)
  const sessionsList = params.sessionId
    ? upsertStoredAgentSession(params.projectKey, {
        sessionId: params.sessionId,
        title: deriveAgentSessionTitle(finalized),
        messages: finalized,
        activeResultSummary: params.activeResultSummary,
      })
    : undefined
  const publishedThread = params.isCurrentScope
    ? publishAgentChatThread({
        projectKey: params.projectKey,
        tabId: params.tabId,
        messages: finalized,
        activeResultSummary: params.activeResultSummary,
        running: null,
        minSeq: params.prevSeq + 1,
      })
    : undefined
  return {
    finalized,
    sessionsList,
    publishedThread: publishedThread ? { seq: publishedThread.seq, updatedAt: publishedThread.updatedAt } : undefined,
  }
}

/** Publish an external thread payload (from LOCAL server or EDGE SharedWorker) into tab storage. */
export function publishExternalThreadSnapshot(params: {
  targetKey: string
  tabId: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  runningRecord: ClientActiveServerRunEntry | null
  managedBy: 'server' | 'shared-worker'
  minSeq: number
}) {
  return publishAgentChatThread({
    projectKey: params.targetKey,
    tabId: params.tabId,
    messages: params.messages,
    activeResultSummary: params.activeResultSummary,
    running: params.runningRecord
      ? {
          tabId: params.tabId,
          runId: params.runningRecord.runId,
          startedAt: params.runningRecord.startedAt,
          heartbeatAt: Date.now(),
          managedBy: params.managedBy,
        }
      : null,
    minSeq: params.minSeq,
  })
}

/** Determine whether a fetched server/worker thread snapshot should replace local state. */
export function canAcceptFetchedExternalThread(params: {
  key: string
  tabId: string
  hasActiveLocalRun: boolean
  effectiveSess: string
  external: { updatedAt: number; sessionId?: string; messages: AgentChatMessage[]; activeRun?: { status?: string } | null }
}): boolean {
  const localSnap = loadAgentChatSnapshot(params.key, params.tabId)
  const externalSessionId = params.external.sessionId?.trim() || extractMessagesSessionId(params.external.messages)
  return shouldAcceptExternalThreadUpdate({
    hasActiveLocalRun: params.hasActiveLocalRun,
    externalUpdatedAt: params.external.updatedAt,
    externalSessionId,
    externalRunStatus: params.external.activeRun?.status,
    localUpdatedAt: localSnap.updatedAt,
    localMessagesCount: localSnap.messages.length,
    currentSessionId: params.effectiveSess,
  })
}

/** Persist a snapshot for an inactive background session without disturbing the currently viewed session. */
export function upsertInactiveSessionArchive(params: {
  projectKey: string
  sessionId: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
}): AgentSessionSnapshot[] {
  return upsertStoredAgentSession(params.projectKey, {
    sessionId: params.sessionId,
    title: deriveAgentSessionTitle(params.messages),
    messages: params.messages,
    activeResultSummary: params.activeResultSummary,
    preserveTimestampIfUnchanged: true,
  })
}

/** Merge a server-managed running indicator discovered via cross-tab storage sync. */
export function mergeCrossTabServerRunEntry(
  prev: ClientActiveServerRunEntry[],
  params: { scopeKey: string; projectKey: string; sessionId: string; runId: string; startedAt: number }
): ClientActiveServerRunEntry[] {
  if (prev.some((item) => item.scopeKey === params.scopeKey && item.runId === params.runId)) {
    return prev
  }
  return [
    ...prev.filter((item) => item.scopeKey !== params.scopeKey),
    { scopeKey: params.scopeKey, projectKey: params.projectKey, sessionId: params.sessionId, runId: params.runId, status: 'running', startedAt: params.startedAt },
  ]
}

/** Update messages for an idle inactive session snapshot and optionally republish tab snapshot. */
export function updateIdleInactiveSessionMessages(params: {
  targetProj: string
  targetSess: string
  tabId: string
  updater: AgentChatMessage[] | ((prev: AgentChatMessage[]) => AgentChatMessage[])
}): {
  nextSessions?: AgentSessionSnapshot[]
  published?: { seq: number; updatedAt: number }
} {
  const snapshot = loadAgentChatSnapshot(params.targetProj, params.tabId)
  const isSnapshotSession = extractMessagesSessionId(snapshot.messages) === params.targetSess
  const stored = listStoredAgentSessions(params.targetProj, { includeArchived: true }).find((s) => s.sessionId === params.targetSess)
  const previous = isSnapshotSession ? snapshot.messages : (stored?.messages ?? [])
  const nextMessages = typeof params.updater === 'function' ? params.updater(previous) : params.updater
  if (!previous.length && !nextMessages.length) return {}
  const summary = isSnapshotSession ? snapshot.activeResultSummary : (stored?.activeResultSummary ?? null)
  const unarchiveAutomation = isWorkdeskAutomationSessionId(params.targetSess) && nextMessages.length > previous.length
  const nextSessions = upsertStoredAgentSession(params.targetProj, {
    sessionId: params.targetSess,
    title: deriveAgentSessionTitle(nextMessages),
    ...(unarchiveAutomation ? { archivedAt: 0 } : {}),
    messages: nextMessages,
    activeResultSummary: summary,
    preserveTimestampIfUnchanged: true,
  })
  const published =
    isSnapshotSession && !snapshot.running
      ? publishAgentChatThread({ projectKey: params.targetProj, tabId: params.tabId, messages: nextMessages, activeResultSummary: summary, running: null })
      : undefined
  return {
    nextSessions,
    published: published ? { seq: published.seq, updatedAt: published.updatedAt } : undefined,
  }
}
