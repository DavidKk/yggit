'use client'

import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react'

import type { GitDriverMode } from '@/lib/git/driver'

import { type AgentChatRunState, publishAgentChatThread, rotateAgentSessionId } from './chat-storage'
import { clearEdgeWorkerThread } from './edge-worker-sync'
import { clearLocalServerThread, type ClientServerPendingApproval } from './local-server-sync'
import {
  type AgentSessionSnapshot,
  archiveStoredAgentSession,
  clearStoredAgentSessions,
  deleteStoredAgentSession,
  deriveAgentSessionTitle,
  listStoredAgentSessions,
  renameStoredAgentSession,
  restoreStoredAgentSession,
  setActiveAgentSessionId,
  upsertStoredAgentSession,
} from './session-history'
import type { AgentChatMessage } from './types'

export interface ActiveLocalSessionRun {
  scopeKey: string
  projectKey: string
  sessionId: string
  runState: AgentChatRunState
  messages: AgentChatMessage[]
  activeResultSummary: string | null
}

/** Build a composite key scoping runtime run state to a specific (projectKey, sessionId). */
export function makeSessionScopeKey(projectKey: string, sessionId?: string): string {
  return `${projectKey || 'local:global'}::${sessionId?.trim() || 'default'}`
}

/** Return the sessionId carried by a chat message list, if any. */
export function extractMessagesSessionId(msgs: readonly AgentChatMessage[]): string | undefined {
  for (const m of msgs) {
    if (m.sessionId) return m.sessionId
  }
  return undefined
}

export interface UseAgentSessionActionsOptions {
  tabId: string
  currentProjectKeyRef: MutableRefObject<string>
  currentModeRef: MutableRefObject<GitDriverMode>
  sessionIdRef: MutableRefObject<string>
  messagesRef: MutableRefObject<AgentChatMessage[]>
  activeResultSummaryRef: MutableRefObject<string | null>
  activeRunsRef: MutableRefObject<Map<string, ActiveLocalSessionRun>>
  syncActiveLocalRunKeys: () => void
  lastRevisionRef: MutableRefObject<Map<string, { seq: number; updatedAt: number }>>
  setSessionId: Dispatch<SetStateAction<string>>
  setSessions: Dispatch<SetStateAction<AgentSessionSnapshot[]>>
  setMessagesState: Dispatch<SetStateAction<AgentChatMessage[]>>
  setActiveResultSummaryState: Dispatch<SetStateAction<string | null>>
  setRemoteRunning: Dispatch<SetStateAction<AgentChatRunState | null>>
  setServerActiveRuns: Dispatch<SetStateAction<Array<{ scopeKey: string; projectKey: string; sessionId: string; runId: string }>>>
  setServerPendingApprovals: Dispatch<SetStateAction<Array<ClientServerPendingApproval & { runId: string; projectKey: string; sessionId?: string }>>>
  setEdgeWorkerActiveRun: Dispatch<SetStateAction<{ projectKey: string; sessionId?: string; runId: string } | null>>
  clearScopeTimers: (scopeKey: string) => void
  clearAllRunTimers: () => void
  recordRevision: (projectKey: string, seq: number, updatedAt: number) => void
  clearRemoteIfIdle: (key: string, sessionId?: string) => void
  refreshServerThread: (targetSessionId?: string) => Promise<void>
  refreshEdgeWorkerThread: () => Promise<void>
}

/** Encapsulates per-project session lifecycle operations without cancelling active runs in background sessions. */
export function useAgentSessionActions({
  tabId,
  currentProjectKeyRef,
  currentModeRef,
  sessionIdRef,
  messagesRef,
  activeResultSummaryRef,
  activeRunsRef,
  syncActiveLocalRunKeys,
  lastRevisionRef,
  setSessionId,
  setSessions,
  setMessagesState,
  setActiveResultSummaryState,
  setRemoteRunning,
  setServerActiveRuns,
  setServerPendingApprovals,
  setEdgeWorkerActiveRun,
  clearScopeTimers,
  clearAllRunTimers,
  recordRevision,
  clearRemoteIfIdle,
  refreshServerThread,
  refreshEdgeWorkerThread,
}: UseAgentSessionActionsOptions) {
  const clearSessionRunState = useCallback(
    (currentKey: string, targetSessionId: string) => {
      const scopeKey = makeSessionScopeKey(currentKey, targetSessionId)
      if (activeRunsRef.current.has(scopeKey)) {
        clearScopeTimers(scopeKey)
        activeRunsRef.current.delete(scopeKey)
        syncActiveLocalRunKeys()
      }
      setServerActiveRuns((prev) => prev.filter((item) => item.scopeKey !== scopeKey))
      setServerPendingApprovals((prev) => prev.filter((item) => item.projectKey !== currentKey || (item.sessionId || 'default') !== targetSessionId))
      setEdgeWorkerActiveRun((prev) => (prev && prev.projectKey === currentKey && (!prev.sessionId || prev.sessionId === targetSessionId) ? null : prev))
    },
    [activeRunsRef, clearScopeTimers, setEdgeWorkerActiveRun, setServerActiveRuns, setServerPendingApprovals, syncActiveLocalRunKeys]
  )

  const createNewSession = useCallback(() => {
    const currentKey = currentProjectKeyRef.current
    const prevId = sessionIdRef.current
    const prevMsgSessionId = extractMessagesSessionId(messagesRef.current)
    if (prevId && messagesRef.current.length > 0 && (!prevMsgSessionId || prevMsgSessionId === prevId)) {
      upsertStoredAgentSession(currentKey, {
        sessionId: prevId,
        title: deriveAgentSessionTitle(messagesRef.current),
        updatedAt: Date.now(),
        messages: messagesRef.current,
        activeResultSummary: activeResultSummaryRef.current,
      })
    }
    const nextId = rotateAgentSessionId(currentKey)
    sessionIdRef.current = nextId
    messagesRef.current = []
    activeResultSummaryRef.current = null
    setSessionId(nextId)
    setMessagesState([])
    setActiveResultSummaryState(null)
    setRemoteRunning(null)
    setSessions(
      upsertStoredAgentSession(currentKey, {
        sessionId: nextId,
        title: '',
        updatedAt: Date.now(),
        messages: [],
        activeResultSummary: null,
      })
    )
    const prevSeq = lastRevisionRef.current.get(currentKey)?.seq ?? 0
    const thread = publishAgentChatThread({
      projectKey: currentKey,
      tabId,
      messages: [],
      activeResultSummary: null,
      running: null,
      minSeq: prevSeq + 1,
    })
    recordRevision(currentKey, thread.seq, thread.updatedAt)
    clearRemoteIfIdle(currentKey, nextId)
  }, [
    activeResultSummaryRef,
    clearRemoteIfIdle,
    currentProjectKeyRef,
    lastRevisionRef,
    messagesRef,
    recordRevision,
    sessionIdRef,
    setActiveResultSummaryState,
    setMessagesState,
    setRemoteRunning,
    setSessionId,
    setSessions,
    tabId,
  ])

  const switchSession = useCallback(
    (targetSessionId: string) => {
      const currentKey = currentProjectKeyRef.current
      const prevId = sessionIdRef.current
      if (!targetSessionId || targetSessionId === prevId) return
      if (prevId) {
        const prevMessages = messagesRef.current.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
        const prevMsgSessionId = extractMessagesSessionId(prevMessages)
        if (prevMessages.length > 0 && (!prevMsgSessionId || prevMsgSessionId === prevId)) {
          upsertStoredAgentSession(currentKey, {
            sessionId: prevId,
            title: deriveAgentSessionTitle(prevMessages),
            messages: prevMessages,
            activeResultSummary: activeResultSummaryRef.current,
            preserveTimestampIfUnchanged: true,
          })
        }
      }

      const targetScopeKey = makeSessionScopeKey(currentKey, targetSessionId)
      const liveLocalRun = activeRunsRef.current.get(targetScopeKey)
      const archive = listStoredAgentSessions(currentKey)
      const target = archive.find((item) => item.sessionId === targetSessionId)
      const restoredMessages = liveLocalRun ? liveLocalRun.messages : (target?.messages ?? [])
      const restoredSummary = liveLocalRun ? liveLocalRun.activeResultSummary : (target?.activeResultSummary ?? null)

      setActiveAgentSessionId(currentKey, targetSessionId)
      sessionIdRef.current = targetSessionId
      messagesRef.current = restoredMessages
      activeResultSummaryRef.current = restoredSummary
      setSessionId(targetSessionId)
      setMessagesState(restoredMessages)
      setActiveResultSummaryState(restoredSummary)
      setRemoteRunning(null)
      setSessions(listStoredAgentSessions(currentKey))

      const prevSeq = lastRevisionRef.current.get(currentKey)?.seq ?? 0
      const thread = publishAgentChatThread({
        projectKey: currentKey,
        tabId,
        messages: restoredMessages,
        activeResultSummary: restoredSummary,
        running: liveLocalRun ? liveLocalRun.runState : null,
        minSeq: prevSeq + 1,
      })
      recordRevision(currentKey, thread.seq, thread.updatedAt)
      if (!liveLocalRun) {
        if (currentModeRef.current === 'local') {
          void refreshServerThread(targetSessionId)
        } else {
          void refreshEdgeWorkerThread()
        }
      }
    },
    [
      activeResultSummaryRef,
      activeRunsRef,
      currentModeRef,
      currentProjectKeyRef,
      lastRevisionRef,
      messagesRef,
      recordRevision,
      refreshEdgeWorkerThread,
      refreshServerThread,
      sessionIdRef,
      setActiveResultSummaryState,
      setMessagesState,
      setRemoteRunning,
      setSessionId,
      setSessions,
      tabId,
    ]
  )

  const renameSession = useCallback(
    (targetSessionId: string, title: string) => {
      const currentKey = currentProjectKeyRef.current
      if (!targetSessionId) return
      const nextList = renameStoredAgentSession(currentKey, targetSessionId, title)
      setSessions(nextList)
    },
    [currentProjectKeyRef, setSessions]
  )

  const resetActiveToFreshSession = useCallback(
    (currentKey: string, removedSessionId: string, nextSessions: AgentSessionSnapshot[]) => {
      clearSessionRunState(currentKey, removedSessionId)
      const nextId = rotateAgentSessionId(currentKey)
      sessionIdRef.current = nextId
      messagesRef.current = []
      activeResultSummaryRef.current = null
      setSessionId(nextId)
      setMessagesState([])
      setActiveResultSummaryState(null)
      setRemoteRunning(null)
      setSessions(nextSessions)
      const prevSeq = lastRevisionRef.current.get(currentKey)?.seq ?? 0
      const thread = publishAgentChatThread({
        projectKey: currentKey,
        tabId,
        messages: [],
        activeResultSummary: null,
        running: null,
        minSeq: prevSeq + 1,
      })
      recordRevision(currentKey, thread.seq, thread.updatedAt)
      if (currentModeRef.current === 'local') {
        void clearLocalServerThread(currentKey, removedSessionId)
      } else {
        void clearEdgeWorkerThread(currentKey)
      }
    },
    [
      activeResultSummaryRef,
      clearSessionRunState,
      currentModeRef,
      lastRevisionRef,
      messagesRef,
      recordRevision,
      sessionIdRef,
      setActiveResultSummaryState,
      setMessagesState,
      setRemoteRunning,
      setSessionId,
      setSessions,
      tabId,
    ]
  )

  const archiveSession = useCallback(
    (targetSessionId: string) => {
      const currentKey = currentProjectKeyRef.current
      if (!targetSessionId) return
      const msgSessionId = extractMessagesSessionId(messagesRef.current)
      if (targetSessionId === sessionIdRef.current && messagesRef.current.length > 0 && (!msgSessionId || msgSessionId === targetSessionId)) {
        upsertStoredAgentSession(currentKey, {
          sessionId: targetSessionId,
          title: deriveAgentSessionTitle(messagesRef.current),
          updatedAt: Date.now(),
          messages: messagesRef.current,
          activeResultSummary: activeResultSummaryRef.current,
        })
      }
      const remaining = archiveStoredAgentSession(currentKey, targetSessionId)
      if (targetSessionId !== sessionIdRef.current) {
        setSessions(remaining)
        return
      }
      resetActiveToFreshSession(currentKey, targetSessionId, remaining)
    },
    [activeResultSummaryRef, currentProjectKeyRef, messagesRef, resetActiveToFreshSession, sessionIdRef, setSessions]
  )

  const restoreSession = useCallback(
    (targetSessionId: string) => {
      const currentKey = currentProjectKeyRef.current
      if (!targetSessionId) return
      const { sessions: nextList, restored } = restoreStoredAgentSession(currentKey, targetSessionId)
      setSessions(nextList)
      if (restored) {
        switchSession(restored.sessionId)
      }
    },
    [currentProjectKeyRef, setSessions, switchSession]
  )

  const deleteSession = useCallback(
    (targetSessionId: string) => {
      const currentKey = currentProjectKeyRef.current
      if (!targetSessionId) return
      clearSessionRunState(currentKey, targetSessionId)
      const remaining = deleteStoredAgentSession(currentKey, targetSessionId)
      if (targetSessionId !== sessionIdRef.current) {
        setSessions(remaining)
        return
      }
      resetActiveToFreshSession(currentKey, targetSessionId, remaining)
    },
    [clearSessionRunState, currentProjectKeyRef, resetActiveToFreshSession, sessionIdRef, setSessions]
  )

  const clearThread = useCallback(() => {
    const currentKey = currentProjectKeyRef.current
    clearAllRunTimers()
    for (const [scopeKey, run] of activeRunsRef.current.entries()) {
      if (run.projectKey === currentKey) {
        activeRunsRef.current.delete(scopeKey)
      }
    }
    syncActiveLocalRunKeys()
    setServerActiveRuns((prev) => prev.filter((item) => item.projectKey !== currentKey))
    setServerPendingApprovals((prev) => prev.filter((item) => item.projectKey !== currentKey))
    setEdgeWorkerActiveRun((prev) => (prev?.projectKey === currentKey ? null : prev))
    messagesRef.current = []
    activeResultSummaryRef.current = null
    setMessagesState([])
    clearStoredAgentSessions(currentKey)
    setSessions([])
    const nextId = rotateAgentSessionId(currentKey)
    sessionIdRef.current = nextId
    setSessionId(nextId)
    setActiveResultSummaryState(null)
    setRemoteRunning(null)
    const prevSeq = lastRevisionRef.current.get(currentKey)?.seq ?? 0
    const thread = publishAgentChatThread({
      projectKey: currentKey,
      tabId,
      messages: [],
      activeResultSummary: null,
      running: null,
      minSeq: prevSeq + 1,
    })
    recordRevision(currentKey, thread.seq, thread.updatedAt)
    if (currentModeRef.current === 'local') {
      void clearLocalServerThread(currentKey)
    } else {
      void clearEdgeWorkerThread(currentKey)
    }
  }, [
    activeResultSummaryRef,
    activeRunsRef,
    clearAllRunTimers,
    currentModeRef,
    currentProjectKeyRef,
    lastRevisionRef,
    messagesRef,
    recordRevision,
    sessionIdRef,
    setActiveResultSummaryState,
    setEdgeWorkerActiveRun,
    setMessagesState,
    setRemoteRunning,
    setServerActiveRuns,
    setServerPendingApprovals,
    setSessionId,
    setSessions,
    syncActiveLocalRunKeys,
    tabId,
  ])

  return {
    createNewSession,
    switchSession,
    renameSession,
    archiveSession,
    restoreSession,
    deleteSession,
    clearThread,
  }
}
