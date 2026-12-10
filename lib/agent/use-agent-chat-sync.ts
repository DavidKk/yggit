'use client'

import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { GitDriverMode } from '@/lib/git/driver'

import {
  AGENT_CHAT_HEARTBEAT_MS,
  AGENT_CHAT_RUN_STALE_MS,
  AGENT_CHAT_STREAM_FLUSH_MS,
  type AgentChatRunState,
  type AgentStoredChatThread,
  createAgentChatTabId,
  extractRepoHintFromLocation,
  getOrCreateAgentSessionId,
  loadAgentChatSnapshot,
  normalizeThreadForTab,
  publishAgentChatThread,
  resolveAgentChatMode,
  resolveAgentChatProjectKey,
  subscribeAgentChatAliases,
  subscribeAgentChatSync,
} from './chat-storage'
import type { EdgeStoredAgentThread } from './edge-idb'
import { clearEdgeWorkerThread, fetchEdgeWorkerThread, subscribeEdgeWorkerThreads } from './edge-worker-sync'
import {
  clearLocalServerThread,
  type ClientServerPendingApproval,
  type ClientServerThreadPayload,
  type ClientServerUiEffect,
  fetchLocalServerThread,
  subscribeLocalServerRunStream,
} from './local-server-sync'
import { type AgentSessionSnapshot, deriveAgentSessionTitle, listStoredAgentSessions, upsertStoredAgentSession } from './session-history'
import { finalizeStreamingChatMessages, isStructuralChatUpdate, shouldAcceptExternalThreadUpdate } from './steer-history'
import type { AgentChatMessage } from './types'
import { type ActiveLocalSessionRun, extractMessagesSessionId, makeSessionScopeKey, useAgentSessionActions } from './use-agent-session-actions'

type ActiveLocalRun = ActiveLocalSessionRun

export interface AgentSessionTarget {
  projectKey: string
  sessionId: string
}

export interface AgentChatSyncController {
  chatMode: GitDriverMode
  chatProjectKey: string
  sessionId: string
  sessions: AgentSessionSnapshot[]
  runningSessionIds: string[]
  createNewSession: () => void
  switchSession: (targetSessionId: string) => void
  renameSession: (targetSessionId: string, title: string) => void
  archiveSession: (targetSessionId: string) => void
  restoreSession: (targetSessionId: string) => void
  deleteSession: (targetSessionId: string) => void
  messages: AgentChatMessage[]
  setMessages: (updater: SetStateAction<AgentChatMessage[]>, target?: AgentSessionTarget) => void
  activeResultSummary: string | null
  setActiveResultSummary: (updater: SetStateAction<string | null>, target?: AgentSessionTarget) => void
  isProcessing: boolean
  setIsProcessing: (updater: SetStateAction<boolean>, target?: AgentSessionTarget) => void
  beginLocalTurn: (repoTarget: string | undefined, initialMessages: AgentChatMessage[], runId: string, targetSessionId?: string, targetProjectKey?: string) => void
  applyServerThread: (thread: ClientServerThreadPayload) => void
  applyEdgeWorkerThread: (thread: EdgeStoredAgentThread) => void
  refreshServerThread: (targetSessionId?: string) => Promise<void>
  clearThread: () => void
  messagesRef: React.MutableRefObject<AgentChatMessage[]>
  serverActiveRun: { projectKey: string; sessionId?: string; runId: string } | null
  edgeWorkerActiveRun: { projectKey: string; sessionId?: string; runId: string } | null
  serverPendingApproval: (ClientServerPendingApproval & { runId: string; projectKey: string; sessionId?: string }) | null
}

/**
 * Synchronize Git AI chat context per project across browser reloads and open tabs
 * in the same browser, including live streaming progress and detached LOCAL server runs.
 */
export function useAgentChatSync(
  activeRepo: string,
  currentRepo?: string,
  pathname?: string,
  options?: { onUiEffects?: (effects: ClientServerUiEffect[]) => void }
): AgentChatSyncController {
  const tabIdRef = useRef<string>('')
  if (!tabIdRef.current) {
    tabIdRef.current = createAgentChatTabId()
  }
  const tabId = tabIdRef.current

  const [aliasVersion, setAliasVersion] = useState(0)
  useEffect(() => subscribeAgentChatAliases(() => setAliasVersion((v) => v + 1)), [])

  const urlRepoHint = extractRepoHintFromLocation(pathname)
  const rawRepoHint = (activeRepo || currentRepo || urlRepoHint || '').trim()
  const chatMode = resolveAgentChatMode(pathname)
  const chatProjectKey = useMemo(() => {
    void aliasVersion
    return resolveAgentChatProjectKey(rawRepoHint, undefined, chatMode)
  }, [rawRepoHint, aliasVersion, chatMode])

  const [messages, setMessagesState] = useState<AgentChatMessage[]>([])
  const [sessionId, setSessionId] = useState<string>(() => getOrCreateAgentSessionId(chatProjectKey))
  const [sessions, setSessions] = useState<AgentSessionSnapshot[]>(() => listStoredAgentSessions(chatProjectKey))
  const [activeResultSummary, setActiveResultSummaryState] = useState<string | null>(null)
  const [activeLocalRunKeys, setActiveLocalRunKeys] = useState<string[]>([])
  const [remoteRunning, setRemoteRunning] = useState<AgentChatRunState | null>(null)
  const [serverActiveRuns, setServerActiveRuns] = useState<Array<{ scopeKey: string; projectKey: string; sessionId: string; runId: string }>>([])
  const [serverPendingApprovals, setServerPendingApprovals] = useState<Array<ClientServerPendingApproval & { runId: string; projectKey: string; sessionId?: string }>>([])
  const [edgeWorkerActiveRun, setEdgeWorkerActiveRun] = useState<{ projectKey: string; sessionId?: string; runId: string } | null>(null)
  const serverActiveRunsRef = useRef(serverActiveRuns)
  serverActiveRunsRef.current = serverActiveRuns
  const edgeWorkerActiveRunRef = useRef(edgeWorkerActiveRun)
  edgeWorkerActiveRunRef.current = edgeWorkerActiveRun

  const onUiEffectsRef = useRef(options?.onUiEffects)
  onUiEffectsRef.current = options?.onUiEffects
  const appliedEffectIdsRef = useRef<Set<string>>(new Set())

  const currentProjectKeyRef = useRef(chatProjectKey)
  currentProjectKeyRef.current = chatProjectKey
  const currentModeRef = useRef(chatMode)
  currentModeRef.current = chatMode

  const messagesRef = useRef<AgentChatMessage[]>(messages)
  messagesRef.current = messages
  const sessionIdRef = useRef<string>(sessionId)
  sessionIdRef.current = sessionId

  const activeResultSummaryRef = useRef<string | null>(activeResultSummary)
  activeResultSummaryRef.current = activeResultSummary

  const activeRunsRef = useRef<Map<string, ActiveLocalRun>>(new Map())
  const lastRevisionRef = useRef<Map<string, { seq: number; updatedAt: number }>>(new Map())
  const throttleTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const lastPublishAtRef = useRef<Map<string, number>>(new Map())
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const syncActiveLocalRunKeys = useCallback(() => {
    setActiveLocalRunKeys(Array.from(activeRunsRef.current.keys()))
  }, [])

  const recordRevision = useCallback((projectKey: string, seq: number, updatedAt: number) => {
    const prev = lastRevisionRef.current.get(projectKey)
    if (!prev || seq > prev.seq || updatedAt > prev.updatedAt) {
      lastRevisionRef.current.set(projectKey, { seq, updatedAt })
    }
  }, [])

  const clearScopeTimers = useCallback((scopeKey: string) => {
    const t = throttleTimersRef.current.get(scopeKey)
    if (t) {
      clearTimeout(t)
      throttleTimersRef.current.delete(scopeKey)
    }
    if (activeRunsRef.current.size === 0 && heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current)
      heartbeatTimerRef.current = null
    }
  }, [])

  const clearAllRunTimers = useCallback(() => {
    for (const t of throttleTimersRef.current.values()) clearTimeout(t)
    throttleTimersRef.current.clear()
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current)
      heartbeatTimerRef.current = null
    }
  }, [])

  const flushRunScope = useCallback(
    (scopeKey: string) => {
      const run = activeRunsRef.current.get(scopeKey)
      if (!run) return
      run.runState = { ...run.runState, heartbeatAt: Date.now() }
      if (run.projectKey === currentProjectKeyRef.current && run.sessionId === sessionIdRef.current) {
        const prevSeq = lastRevisionRef.current.get(run.projectKey)?.seq ?? 0
        const thread = publishAgentChatThread({
          projectKey: run.projectKey,
          tabId,
          messages: run.messages,
          activeResultSummary: run.activeResultSummary,
          running: run.runState,
          minSeq: prevSeq + 1,
        })
        lastPublishAtRef.current.set(scopeKey, Date.now())
        recordRevision(run.projectKey, thread.seq, thread.updatedAt)
      }
    },
    [tabId, recordRevision]
  )

  const scheduleRunFlush = useCallback(
    (scopeKey: string, immediate: boolean) => {
      const existingTimer = throttleTimersRef.current.get(scopeKey)
      if (existingTimer) {
        clearTimeout(existingTimer)
        throttleTimersRef.current.delete(scopeKey)
      }
      const elapsed = Date.now() - (lastPublishAtRef.current.get(scopeKey) ?? 0)
      if (immediate || elapsed >= AGENT_CHAT_STREAM_FLUSH_MS) {
        flushRunScope(scopeKey)
        return
      }
      const nextTimer = setTimeout(() => {
        throttleTimersRef.current.delete(scopeKey)
        flushRunScope(scopeKey)
      }, AGENT_CHAT_STREAM_FLUSH_MS - elapsed)
      throttleTimersRef.current.set(scopeKey, nextTimer)
    },
    [flushRunScope]
  )

  const applyCurrentProjectFromStorage = useCallback(() => {
    const key = currentProjectKeyRef.current
    const activeSessId = sessionIdRef.current
    const activeRun = activeRunsRef.current.get(makeSessionScopeKey(key, activeSessId))
    if (activeRun) {
      setMessagesState(activeRun.messages)
      setActiveResultSummaryState(activeRun.activeResultSummary)
      setRemoteRunning(null)
      return
    }
    const snap = loadAgentChatSnapshot(key, tabId)
    const snapSessionId = extractMessagesSessionId(snap.messages)
    const sessionMismatch = Boolean(snapSessionId && activeSessId && snapSessionId !== activeSessId)
    const needsArchiveRecovery = !snap.running && Boolean(activeSessId) && (snap.messages.length === 0 || sessionMismatch)
    if (needsArchiveRecovery && activeSessId) {
      const storedTarget = listStoredAgentSessions(key, { includeArchived: true }).find((s) => s.sessionId === activeSessId)
      const fallbackMsgs = storedTarget?.messages ?? []
      const fallbackSummary = storedTarget?.activeResultSummary ?? null
      if (fallbackMsgs.length > 0 || sessionMismatch) {
        messagesRef.current = fallbackMsgs
        activeResultSummaryRef.current = fallbackSummary
        setMessagesState(fallbackMsgs)
        setActiveResultSummaryState(fallbackSummary)
        setRemoteRunning(null)
        if (snap.messages.length === 0 && fallbackMsgs.length > 0) {
          const prevSeq = lastRevisionRef.current.get(key)?.seq ?? snap.seq
          const healed = publishAgentChatThread({
            projectKey: key,
            tabId,
            messages: fallbackMsgs,
            activeResultSummary: fallbackSummary,
            running: null,
            minSeq: prevSeq + 1,
          })
          recordRevision(key, healed.seq, healed.updatedAt)
        }
        return
      }
    }
    lastRevisionRef.current.set(key, { seq: snap.seq, updatedAt: snap.updatedAt })
    setMessagesState(snap.messages)
    setActiveResultSummaryState(snap.activeResultSummary)
    setRemoteRunning(snap.isRemoteRunning ? snap.running : null)
  }, [tabId, recordRevision])

  const applyExternalThread = useCallback(
    (
      payload: {
        projectKey: string
        sessionId?: string
        seq: number
        messages: AgentChatMessage[]
        activeResultSummary: string | null
        activeRun: {
          runId: string
          status: string
          startedAt: number
          pendingApproval?: ClientServerPendingApproval | null
          uiEffects?: ClientServerUiEffect[]
        } | null
      },
      managedBy: 'server' | 'shared-worker'
    ) => {
      const targetKey = payload.projectKey
      const payloadSessionId = payload.sessionId?.trim() || extractMessagesSessionId(payload.messages) || ''
      const effectiveSessId = payloadSessionId || sessionIdRef.current || 'default'
      const scopeKey = makeSessionScopeKey(targetKey, effectiveSessId)
      if (activeRunsRef.current.has(scopeKey)) {
        return
      }
      const runningRecord = payload.activeRun?.status === 'running' || payload.activeRun?.status === 'awaiting_approval' ? payload.activeRun : null

      if (payload.activeRun?.uiEffects?.length) {
        const unseen = payload.activeRun.uiEffects.filter((eff) => !appliedEffectIdsRef.current.has(eff.id))
        if (unseen.length > 0) {
          for (const eff of unseen) appliedEffectIdsRef.current.add(eff.id)
          onUiEffectsRef.current?.(unseen)
        }
      }

      if (managedBy === 'server') {
        setServerActiveRuns((prev) => {
          const rest = prev.filter((item) => item.scopeKey !== scopeKey)
          return runningRecord ? [...rest, { scopeKey, projectKey: targetKey, sessionId: effectiveSessId, runId: runningRecord.runId }] : rest
        })
        setServerPendingApprovals((prev) => {
          const rest = prev.filter((item) => item.projectKey !== targetKey || (item.sessionId || 'default') !== effectiveSessId)
          if (runningRecord?.status === 'awaiting_approval' && runningRecord.pendingApproval) {
            return [...rest, { ...runningRecord.pendingApproval, runId: runningRecord.runId, projectKey: targetKey, sessionId: effectiveSessId }]
          }
          return rest
        })
      } else {
        setEdgeWorkerActiveRun(runningRecord ? { projectKey: targetKey, sessionId: payloadSessionId || undefined, runId: runningRecord.runId } : null)
      }

      const isDifferentSessionForCurrentProject =
        targetKey === currentProjectKeyRef.current && Boolean(payloadSessionId && sessionIdRef.current && payloadSessionId !== sessionIdRef.current)

      if (isDifferentSessionForCurrentProject && payloadSessionId) {
        const nextList = upsertStoredAgentSession(targetKey, {
          sessionId: payloadSessionId,
          title: deriveAgentSessionTitle(payload.messages),
          messages: payload.messages,
          activeResultSummary: payload.activeResultSummary,
          preserveTimestampIfUnchanged: true,
        })
        setSessions(nextList)
        return
      }

      const storedThread = publishAgentChatThread({
        projectKey: targetKey,
        tabId,
        messages: payload.messages,
        activeResultSummary: payload.activeResultSummary,
        running: runningRecord
          ? {
              tabId,
              runId: runningRecord.runId,
              startedAt: runningRecord.startedAt,
              heartbeatAt: Date.now(),
              managedBy,
            }
          : null,
        minSeq: payload.seq,
      })
      recordRevision(targetKey, storedThread.seq, storedThread.updatedAt)

      if (targetKey === currentProjectKeyRef.current) {
        messagesRef.current = storedThread.messages
        setMessagesState(storedThread.messages)
        setActiveResultSummaryState(storedThread.activeResultSummary)
        setRemoteRunning(null)
      }
    },
    [tabId, recordRevision]
  )

  const applyServerThread = useCallback((serverThread: ClientServerThreadPayload) => applyExternalThread(serverThread, 'server'), [applyExternalThread])

  const applyEdgeWorkerThread = useCallback((edgeThread: EdgeStoredAgentThread) => applyExternalThread(edgeThread, 'shared-worker'), [applyExternalThread])

  const canAcceptFetchedThread = useCallback(
    (key: string, external: { updatedAt: number; sessionId?: string; messages: AgentChatMessage[]; activeRun?: { status?: string } | null }, targetSessId?: string) => {
      const localSnap = loadAgentChatSnapshot(key, tabId)
      const effectiveSess = targetSessId || sessionIdRef.current
      const externalSessionId = external.sessionId?.trim() || extractMessagesSessionId(external.messages)
      return shouldAcceptExternalThreadUpdate({
        hasActiveLocalRun: activeRunsRef.current.has(makeSessionScopeKey(key, effectiveSess)),
        externalUpdatedAt: external.updatedAt,
        externalSessionId,
        externalRunStatus: external.activeRun?.status,
        localUpdatedAt: localSnap.updatedAt,
        localMessagesCount: localSnap.messages.length,
        currentSessionId: effectiveSess,
      })
    },
    [tabId]
  )

  const clearRemoteIfIdle = useCallback((key: string, targetSessionId?: string) => {
    const scopeKey = makeSessionScopeKey(key, targetSessionId)
    if (currentModeRef.current === 'local' && !serverActiveRunsRef.current.some((item) => item.scopeKey === scopeKey)) {
      void clearLocalServerThread(key, targetSessionId)
    } else if (
      currentModeRef.current === 'edge' &&
      !(edgeWorkerActiveRunRef.current?.projectKey === key && (!targetSessionId || edgeWorkerActiveRunRef.current.sessionId === targetSessionId))
    ) {
      void clearEdgeWorkerThread(key)
    }
  }, [])

  const refreshServerThread = useCallback(
    async (explicitSessionId?: string) => {
      if (currentModeRef.current !== 'local') return
      const key = currentProjectKeyRef.current
      const targetSess = explicitSessionId ?? sessionIdRef.current
      if (activeRunsRef.current.has(makeSessionScopeKey(key, targetSess))) return
      const remoteThread = await fetchLocalServerThread(key, targetSess)
      if (!remoteThread) return
      if ((remoteThread.messages.length > 0 || remoteThread.activeRun || remoteThread.lastCompletedRunId) && canAcceptFetchedThread(key, remoteThread, targetSess)) {
        applyServerThread(remoteThread)
      }
    },
    [applyServerThread, canAcceptFetchedThread]
  )

  const refreshEdgeWorkerThread = useCallback(async () => {
    if (currentModeRef.current !== 'edge') return
    const key = currentProjectKeyRef.current
    if (activeRunsRef.current.has(makeSessionScopeKey(key, sessionIdRef.current))) return
    const idbThread = await fetchEdgeWorkerThread(key)
    if (!idbThread) return
    if ((idbThread.messages.length > 0 || idbThread.activeRun) && canAcceptFetchedThread(key, idbThread)) {
      const localRev = lastRevisionRef.current.get(key)
      if (!localRev || idbThread.seq >= localRev.seq || idbThread.updatedAt > localRev.updatedAt) {
        applyEdgeWorkerThread(idbThread)
      }
    }
  }, [applyEdgeWorkerThread, canAcceptFetchedThread])

  // Restore stored chat state whenever switching to another project (plus server / Edge IndexedDB catch-up)
  useEffect(() => {
    const activeId = getOrCreateAgentSessionId(chatProjectKey)
    sessionIdRef.current = activeId
    setSessionId(activeId)
    setSessions(listStoredAgentSessions(chatProjectKey))
    applyCurrentProjectFromStorage()
    if (chatMode === 'local') {
      setEdgeWorkerActiveRun(null)
      void refreshServerThread(activeId)
    } else {
      setServerActiveRuns((prev) => prev.filter((item) => item.projectKey !== chatProjectKey))
      void refreshEdgeWorkerThread()
    }
  }, [chatMode, chatProjectKey, applyCurrentProjectFromStorage, refreshServerThread, refreshEdgeWorkerThread])

  // Keep active session archived inside per-project session history without bumping updatedAt on read-only restores/switches
  useEffect(() => {
    if (!sessionId || messages.length === 0) return
    const msgSessionId = extractMessagesSessionId(messages)
    if (msgSessionId && msgSessionId !== sessionId) return
    const nextList = upsertStoredAgentSession(chatProjectKey, {
      sessionId,
      title: deriveAgentSessionTitle(messages),
      messages,
      activeResultSummary,
      preserveTimestampIfUnchanged: true,
    })
    setSessions(nextList)
  }, [chatProjectKey, sessionId, messages, activeResultSummary])

  // Subscribe to EDGE SharedWorker broadcasts so closing a peer tab leaves active runs alive across remaining tabs
  useEffect(() => {
    if (chatMode !== 'edge') return
    return subscribeEdgeWorkerThreads((edgeThread) => {
      if (edgeThread.projectKey !== currentProjectKeyRef.current) return
      if (edgeThread.messages.length === 0 && !edgeThread.activeRun) return
      const edgeSessId = extractMessagesSessionId(edgeThread.messages)
      const sameOrUnscopedSession = !edgeSessId || !sessionIdRef.current || edgeSessId === sessionIdRef.current
      if (sameOrUnscopedSession && !canAcceptFetchedThread(edgeThread.projectKey, edgeThread)) return
      applyEdgeWorkerThread(edgeThread)
    })
  }, [chatMode, applyEdgeWorkerThread, canAcceptFetchedThread])

  // Subscribe to SSE streams for ALL active LOCAL server background runs (across switched sessions)
  const serverStreamsRef = useRef<Map<string, () => void>>(new Map())
  useEffect(() => {
    const activeMap = serverStreamsRef.current
    if (chatMode !== 'local') {
      for (const unsub of activeMap.values()) unsub()
      activeMap.clear()
      return
    }
    const desired = new Map(serverActiveRuns.map((entry) => [`${entry.scopeKey}:${entry.runId}`, entry]))
    for (const [k, unsub] of activeMap.entries()) {
      if (!desired.has(k)) {
        unsub()
        activeMap.delete(k)
      }
    }
    for (const [k, entry] of desired.entries()) {
      if (activeMap.has(k)) continue
      const unsub = subscribeLocalServerRunStream({
        projectKey: entry.projectKey,
        sessionId: entry.sessionId,
        runId: entry.runId,
        onThread: applyServerThread,
        onEnd: () => {
          activeMap.delete(k)
          setServerActiveRuns((prev) => prev.filter((item) => item.scopeKey !== entry.scopeKey || item.runId !== entry.runId))
          void refreshServerThread(entry.sessionId)
        },
      })
      activeMap.set(k, unsub)
    }
  }, [chatMode, serverActiveRuns, applyServerThread, refreshServerThread])

  useEffect(
    () => () => {
      for (const unsub of serverStreamsRef.current.values()) unsub()
      serverStreamsRef.current.clear()
    },
    []
  )

  // Subscribe to real-time updates from other tabs in the same browser
  useEffect(() => {
    const applyIncomingThread = (thread: AgentStoredChatThread) => {
      const currentKey = currentProjectKeyRef.current
      if (thread.projectKey === '*') {
        lastRevisionRef.current.clear()
        applyCurrentProjectFromStorage()
        return
      }
      if (thread.projectKey !== currentKey) return
      const activeScopeKey = makeSessionScopeKey(currentKey, sessionIdRef.current)
      if (activeRunsRef.current.has(activeScopeKey)) return

      const prev = lastRevisionRef.current.get(currentKey)
      const isReset = thread.messages.length === 0 && thread.running === null && thread.seq === Number.MAX_SAFE_INTEGER
      if (!isReset && prev && (thread.seq < prev.seq || (thread.seq === prev.seq && thread.updatedAt <= prev.updatedAt))) {
        return
      }
      const snap = normalizeThreadForTab(thread, currentKey, tabId)
      const incomingSessionId = extractMessagesSessionId(snap.messages)
      if (incomingSessionId && sessionIdRef.current && incomingSessionId !== sessionIdRef.current) {
        const nextList = upsertStoredAgentSession(currentKey, {
          sessionId: incomingSessionId,
          title: deriveAgentSessionTitle(snap.messages),
          messages: snap.messages,
          activeResultSummary: snap.activeResultSummary,
          preserveTimestampIfUnchanged: true,
        })
        setSessions(nextList)
        return
      }
      recordRevision(currentKey, snap.seq, snap.updatedAt)
      setMessagesState(snap.messages)
      setActiveResultSummaryState(snap.activeResultSummary)
      setRemoteRunning(snap.isRemoteRunning ? snap.running : null)
      if (currentModeRef.current === 'local' && snap.running?.managedBy === 'server' && snap.running.runId) {
        const effSess = incomingSessionId || sessionIdRef.current || 'default'
        const scopeKey = makeSessionScopeKey(currentKey, effSess)
        setServerActiveRuns((prev) =>
          prev.some((item) => item.scopeKey === scopeKey && item.runId === snap.running?.runId)
            ? prev
            : [...prev.filter((item) => item.scopeKey !== scopeKey), { scopeKey, projectKey: currentKey, sessionId: effSess, runId: snap.running!.runId }]
        )
      }
    }

    const unsubscribe = subscribeAgentChatSync(tabId, applyIncomingThread)
    const onVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        applyCurrentProjectFromStorage()
        if (currentModeRef.current === 'local') {
          void refreshServerThread()
        }
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onVisibilityOrFocus)
      document?.addEventListener?.('visibilitychange', onVisibilityOrFocus)
    }
    return () => {
      unsubscribe()
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onVisibilityOrFocus)
        document?.removeEventListener?.('visibilitychange', onVisibilityOrFocus)
      }
    }
  }, [tabId, applyCurrentProjectFromStorage, recordRevision, refreshServerThread])

  // Prevent permanent loading state in peer tabs if a remote run stalls without finalizing
  useEffect(() => {
    if (!remoteRunning) return
    const waitMs = Math.max(400, AGENT_CHAT_RUN_STALE_MS - (Date.now() - remoteRunning.heartbeatAt) + 250)
    const timer = setTimeout(() => {
      applyCurrentProjectFromStorage()
    }, waitMs)
    return () => clearTimeout(timer)
  }, [remoteRunning, applyCurrentProjectFromStorage])

  const finishLocalTurn = useCallback(
    (explicitScopeKey?: string) => {
      const targetScope = explicitScopeKey || makeSessionScopeKey(currentProjectKeyRef.current, sessionIdRef.current)
      clearScopeTimers(targetScope)
      const run = activeRunsRef.current.get(targetScope)
      if (!run) return
      activeRunsRef.current.delete(targetScope)
      if (activeRunsRef.current.size === 0 && heartbeatTimerRef.current) {
        clearInterval(heartbeatTimerRef.current)
        heartbeatTimerRef.current = null
      }
      syncActiveLocalRunKeys()

      const finalized = finalizeStreamingChatMessages(run.messages)
      if (run.sessionId) {
        setSessions(
          upsertStoredAgentSession(run.projectKey, {
            sessionId: run.sessionId,
            title: deriveAgentSessionTitle(finalized),
            messages: finalized,
            activeResultSummary: run.activeResultSummary,
          })
        )
      }
      if (run.projectKey === currentProjectKeyRef.current && run.sessionId === sessionIdRef.current) {
        const prevSeq = lastRevisionRef.current.get(run.projectKey)?.seq ?? 0
        const thread = publishAgentChatThread({
          projectKey: run.projectKey,
          tabId,
          messages: finalized,
          activeResultSummary: run.activeResultSummary,
          running: null,
          minSeq: prevSeq + 1,
        })
        recordRevision(run.projectKey, thread.seq, thread.updatedAt)
        messagesRef.current = finalized
        setMessagesState(finalized)
        setActiveResultSummaryState(run.activeResultSummary)
      }
    },
    [clearScopeTimers, syncActiveLocalRunKeys, tabId, recordRevision]
  )

  // Finalize active runs cleanly if user closes or refreshes this tab mid-stream
  useEffect(() => {
    const handleBeforeUnload = () => {
      for (const scopeKey of Array.from(activeRunsRef.current.keys())) {
        finishLocalTurn(scopeKey)
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', handleBeforeUnload)
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload)
      }
      clearAllRunTimers()
    }
  }, [finishLocalTurn, clearAllRunTimers])

  const beginLocalTurn = useCallback(
    (repoTarget: string | undefined, initialMessages: AgentChatMessage[], runId: string, targetSessionId?: string, targetProjectKey?: string) => {
      const turnKey = targetProjectKey?.trim() || resolveAgentChatProjectKey((repoTarget || rawRepoHint || '').trim(), undefined, chatMode)
      const effectiveSessId = targetSessionId?.trim() || sessionIdRef.current
      const scopeKey = makeSessionScopeKey(turnKey, effectiveSessId)
      clearScopeTimers(scopeKey)
      const now = Date.now()
      const runState: AgentChatRunState = {
        tabId,
        runId,
        startedAt: now,
        heartbeatAt: now,
      }
      activeRunsRef.current.set(scopeKey, {
        scopeKey,
        projectKey: turnKey,
        sessionId: effectiveSessId,
        runState,
        messages: initialMessages,
        activeResultSummary: null,
      })
      syncActiveLocalRunKeys()
      if (turnKey === currentProjectKeyRef.current && effectiveSessId === sessionIdRef.current) {
        setMessagesState(initialMessages)
        setActiveResultSummaryState(null)
        setRemoteRunning(null)
        const prevSeq = lastRevisionRef.current.get(turnKey)?.seq ?? 0
        const thread = publishAgentChatThread({
          projectKey: turnKey,
          tabId,
          messages: initialMessages,
          activeResultSummary: null,
          running: runState,
          minSeq: prevSeq + 1,
        })
        lastPublishAtRef.current.set(scopeKey, Date.now())
        recordRevision(turnKey, thread.seq, thread.updatedAt)
      }

      if (!heartbeatTimerRef.current) {
        heartbeatTimerRef.current = setInterval(() => {
          for (const key of activeRunsRef.current.keys()) {
            flushRunScope(key)
          }
        }, AGENT_CHAT_HEARTBEAT_MS)
      }
      clearRemoteIfIdle(turnKey, effectiveSessId)
    },
    [clearScopeTimers, syncActiveLocalRunKeys, rawRepoHint, chatMode, tabId, recordRevision, flushRunScope, clearRemoteIfIdle]
  )

  const setMessages = useCallback(
    (updater: SetStateAction<AgentChatMessage[]>, target?: AgentSessionTarget) => {
      const targetProj = target?.projectKey || currentProjectKeyRef.current
      const targetSess = target?.sessionId || sessionIdRef.current
      const scopeKey = makeSessionScopeKey(targetProj, targetSess)
      const run = activeRunsRef.current.get(scopeKey)
      if (run) {
        const nextMessages = typeof updater === 'function' ? updater(run.messages) : updater
        const immediate = isStructuralChatUpdate(run.messages, nextMessages)
        run.messages = nextMessages
        if (run.projectKey === currentProjectKeyRef.current && run.sessionId === sessionIdRef.current) {
          messagesRef.current = nextMessages
          setMessagesState(nextMessages)
        } else {
          setSessions(
            upsertStoredAgentSession(run.projectKey, {
              sessionId: run.sessionId,
              title: deriveAgentSessionTitle(nextMessages),
              messages: nextMessages,
              activeResultSummary: run.activeResultSummary,
              preserveTimestampIfUnchanged: true,
            })
          )
        }
        scheduleRunFlush(scopeKey, immediate)
        return
      }

      if (targetProj === currentProjectKeyRef.current && targetSess === sessionIdRef.current) {
        const nextMessages = typeof updater === 'function' ? updater(messagesRef.current) : updater
        messagesRef.current = nextMessages
        setMessagesState(nextMessages)
        const prevSeq = lastRevisionRef.current.get(targetProj)?.seq ?? 0
        const thread = publishAgentChatThread({
          projectKey: targetProj,
          tabId,
          messages: nextMessages,
          activeResultSummary: activeResultSummaryRef.current,
          running: null,
          minSeq: prevSeq + 1,
        })
        recordRevision(targetProj, thread.seq, thread.updatedAt)
      } else {
        const snapshot = loadAgentChatSnapshot(targetProj, tabId)
        const isSnapshotSession = extractMessagesSessionId(snapshot.messages) === targetSess
        const stored = listStoredAgentSessions(targetProj, { includeArchived: true }).find((session) => session.sessionId === targetSess)
        const previous = isSnapshotSession ? snapshot.messages : (stored?.messages ?? [])
        const nextMessages = typeof updater === 'function' ? updater(previous) : updater
        if (!previous.length && !nextMessages.length) return
        const summary = isSnapshotSession ? snapshot.activeResultSummary : (stored?.activeResultSummary ?? null)
        const nextSessions = upsertStoredAgentSession(targetProj, {
          sessionId: targetSess,
          title: deriveAgentSessionTitle(nextMessages),
          messages: nextMessages,
          activeResultSummary: summary,
          preserveTimestampIfUnchanged: true,
        })
        if (targetProj === currentProjectKeyRef.current) setSessions(nextSessions)
        if (isSnapshotSession && !snapshot.running) {
          const thread = publishAgentChatThread({ projectKey: targetProj, tabId, messages: nextMessages, activeResultSummary: summary, running: null })
          recordRevision(targetProj, thread.seq, thread.updatedAt)
        }
      }
    },
    [scheduleRunFlush, tabId, recordRevision]
  )

  const setActiveResultSummary = useCallback((updater: SetStateAction<string | null>, target?: AgentSessionTarget) => {
    const targetProj = target?.projectKey || currentProjectKeyRef.current
    const targetSess = target?.sessionId || sessionIdRef.current
    const run = activeRunsRef.current.get(makeSessionScopeKey(targetProj, targetSess))
    if (run) {
      const next = typeof updater === 'function' ? updater(run.activeResultSummary) : updater
      run.activeResultSummary = next
      if (run.projectKey === currentProjectKeyRef.current && run.sessionId === sessionIdRef.current) {
        activeResultSummaryRef.current = next
        setActiveResultSummaryState(next)
      }
      return
    }
    if (targetProj === currentProjectKeyRef.current && targetSess === sessionIdRef.current) {
      const next = typeof updater === 'function' ? updater(activeResultSummaryRef.current) : updater
      activeResultSummaryRef.current = next
      setActiveResultSummaryState(next)
    }
  }, [])

  const setIsProcessing = useCallback(
    (updater: SetStateAction<boolean>, target?: AgentSessionTarget) => {
      const targetProj = target?.projectKey || currentProjectKeyRef.current
      const targetSess = target?.sessionId || sessionIdRef.current
      const scopeKey = makeSessionScopeKey(targetProj, targetSess)
      const currentlyProcessing = activeRunsRef.current.has(scopeKey)
      const next = typeof updater === 'function' ? updater(currentlyProcessing) : updater
      if (!next && currentlyProcessing) {
        finishLocalTurn(scopeKey)
      }
    },
    [finishLocalTurn]
  )

  const { createNewSession, switchSession, renameSession, archiveSession, restoreSession, deleteSession, clearThread } = useAgentSessionActions({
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
  })

  const currentScopeKey = makeSessionScopeKey(chatProjectKey, sessionId)
  const activeServerRun = serverActiveRuns.find((item) => item.scopeKey === currentScopeKey) ?? null
  const activeEdgeRun =
    edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === chatProjectKey && (!edgeWorkerActiveRun.sessionId || edgeWorkerActiveRun.sessionId === sessionId)
      ? edgeWorkerActiveRun
      : null
  const activePendingApproval = serverPendingApprovals.find((item) => item.projectKey === chatProjectKey && (!item.sessionId || item.sessionId === sessionId)) ?? null
  const runningSessionIds = useMemo(() => {
    const ids = new Set<string>()
    for (const run of activeRunsRef.current.values()) {
      if (run.projectKey === chatProjectKey && run.sessionId) ids.add(run.sessionId)
    }
    for (const entry of serverActiveRuns) {
      if (entry.projectKey === chatProjectKey && entry.sessionId) ids.add(entry.sessionId)
    }
    if (edgeWorkerActiveRun?.projectKey === chatProjectKey && edgeWorkerActiveRun.sessionId) {
      ids.add(edgeWorkerActiveRun.sessionId)
    }
    return Array.from(ids)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLocalRunKeys, chatProjectKey, serverActiveRuns, edgeWorkerActiveRun])

  const isProcessing = activeLocalRunKeys.includes(currentScopeKey) || Boolean(activeServerRun) || Boolean(activeEdgeRun) || Boolean(remoteRunning)

  return {
    chatMode,
    chatProjectKey,
    sessionId,
    sessions,
    runningSessionIds,
    createNewSession,
    switchSession,
    renameSession,
    archiveSession,
    restoreSession,
    deleteSession,
    messages,
    setMessages,
    activeResultSummary,
    setActiveResultSummary,
    isProcessing,
    setIsProcessing,
    beginLocalTurn,
    applyServerThread,
    applyEdgeWorkerThread,
    refreshServerThread,
    clearThread,
    messagesRef,
    serverActiveRun: activeServerRun ? { projectKey: activeServerRun.projectKey, sessionId: activeServerRun.sessionId, runId: activeServerRun.runId } : null,
    edgeWorkerActiveRun: activeEdgeRun,
    serverPendingApproval: activePendingApproval,
  }
}
