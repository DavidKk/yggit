'use client'

import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'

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
  rotateAgentSessionId,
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
import { finalizeStreamingChatMessages, isStructuralChatUpdate, shouldAcceptExternalThreadUpdate } from './steer-history'
import type { AgentChatMessage } from './types'

interface ActiveLocalRun {
  projectKey: string
  runState: AgentChatRunState
  messages: AgentChatMessage[]
  activeResultSummary: string | null
}

export interface AgentChatSyncController {
  chatMode: GitDriverMode
  chatProjectKey: string
  sessionId: string
  sessions: AgentSessionSnapshot[]
  createNewSession: () => void
  switchSession: (targetSessionId: string) => void
  renameSession: (targetSessionId: string, title: string) => void
  archiveSession: (targetSessionId: string) => void
  restoreSession: (targetSessionId: string) => void
  deleteSession: (targetSessionId: string) => void
  messages: AgentChatMessage[]
  setMessages: Dispatch<SetStateAction<AgentChatMessage[]>>
  activeResultSummary: string | null
  setActiveResultSummary: Dispatch<SetStateAction<string | null>>
  isProcessing: boolean
  setIsProcessing: Dispatch<SetStateAction<boolean>>
  beginLocalTurn: (repoTarget: string | undefined, initialMessages: AgentChatMessage[], runId: string) => void
  applyServerThread: (thread: ClientServerThreadPayload) => void
  applyEdgeWorkerThread: (thread: EdgeStoredAgentThread) => void
  refreshServerThread: () => Promise<void>
  clearThread: () => void
  messagesRef: React.MutableRefObject<AgentChatMessage[]>
  serverActiveRun: { projectKey: string; runId: string } | null
  edgeWorkerActiveRun: { projectKey: string; runId: string } | null
  serverPendingApproval: (ClientServerPendingApproval & { runId: string; projectKey: string }) | null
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
  const [localRunProjectKey, setLocalRunProjectKey] = useState<string | null>(null)
  const [remoteRunning, setRemoteRunning] = useState<AgentChatRunState | null>(null)
  const [serverActiveRun, setServerActiveRun] = useState<{ projectKey: string; runId: string } | null>(null)
  const [serverPendingApproval, setServerPendingApproval] = useState<(ClientServerPendingApproval & { runId: string; projectKey: string }) | null>(null)
  const [edgeWorkerActiveRun, setEdgeWorkerActiveRun] = useState<{ projectKey: string; runId: string } | null>(null)
  const serverActiveRunRef = useRef<{ projectKey: string; runId: string } | null>(serverActiveRun)
  serverActiveRunRef.current = serverActiveRun
  const edgeWorkerActiveRunRef = useRef<{ projectKey: string; runId: string } | null>(edgeWorkerActiveRun)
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

  const activeRunRef = useRef<ActiveLocalRun | null>(null)
  const lastRevisionRef = useRef<Map<string, { seq: number; updatedAt: number }>>(new Map())
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastPublishAtRef = useRef<number>(0)
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const recordRevision = useCallback((projectKey: string, seq: number, updatedAt: number) => {
    const prev = lastRevisionRef.current.get(projectKey)
    if (!prev || seq > prev.seq || updatedAt > prev.updatedAt) {
      lastRevisionRef.current.set(projectKey, { seq, updatedAt })
    }
  }, [])

  const clearRunTimers = useCallback(() => {
    if (throttleTimerRef.current) {
      clearTimeout(throttleTimerRef.current)
      throttleTimerRef.current = null
    }
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current)
      heartbeatTimerRef.current = null
    }
  }, [])

  const flushActiveRun = useCallback(() => {
    const run = activeRunRef.current
    if (!run) return
    const prevSeq = lastRevisionRef.current.get(run.projectKey)?.seq ?? 0
    run.runState = { ...run.runState, heartbeatAt: Date.now() }
    const thread = publishAgentChatThread({
      projectKey: run.projectKey,
      tabId,
      messages: run.messages,
      activeResultSummary: run.activeResultSummary,
      running: run.runState,
      minSeq: prevSeq + 1,
    })
    lastPublishAtRef.current = Date.now()
    recordRevision(run.projectKey, thread.seq, thread.updatedAt)
  }, [tabId, recordRevision])

  const scheduleRunFlush = useCallback(
    (immediate: boolean) => {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current)
        throttleTimerRef.current = null
      }
      const elapsed = Date.now() - lastPublishAtRef.current
      if (immediate || elapsed >= AGENT_CHAT_STREAM_FLUSH_MS) {
        flushActiveRun()
        return
      }
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null
        flushActiveRun()
      }, AGENT_CHAT_STREAM_FLUSH_MS - elapsed)
    },
    [flushActiveRun]
  )

  const applyCurrentProjectFromStorage = useCallback(() => {
    const key = currentProjectKeyRef.current
    const activeRun = activeRunRef.current
    if (activeRun && activeRun.projectKey === key) {
      setMessagesState(activeRun.messages)
      setActiveResultSummaryState(activeRun.activeResultSummary)
      setRemoteRunning(null)
      return
    }
    const snap = loadAgentChatSnapshot(key, tabId)
    lastRevisionRef.current.set(key, { seq: snap.seq, updatedAt: snap.updatedAt })
    setMessagesState(snap.messages)
    setActiveResultSummaryState(snap.activeResultSummary)
    setRemoteRunning(snap.isRemoteRunning ? snap.running : null)
  }, [tabId])

  const applyExternalThread = useCallback(
    (
      payload: {
        projectKey: string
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
      if (activeRunRef.current && activeRunRef.current.projectKey === targetKey) {
        return
      }
      const runningRecord = payload.activeRun?.status === 'running' || payload.activeRun?.status === 'awaiting_approval' ? payload.activeRun : null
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

      if (payload.activeRun?.uiEffects?.length) {
        const unseen = payload.activeRun.uiEffects.filter((eff) => !appliedEffectIdsRef.current.has(eff.id))
        if (unseen.length > 0) {
          for (const eff of unseen) appliedEffectIdsRef.current.add(eff.id)
          onUiEffectsRef.current?.(unseen)
        }
      }

      if (targetKey === currentProjectKeyRef.current) {
        messagesRef.current = storedThread.messages
        setMessagesState(storedThread.messages)
        setActiveResultSummaryState(storedThread.activeResultSummary)
        setRemoteRunning(null)
        if (managedBy === 'server') {
          setServerActiveRun(runningRecord ? { projectKey: targetKey, runId: runningRecord.runId } : null)
          if (runningRecord?.status === 'awaiting_approval' && runningRecord.pendingApproval) {
            setServerPendingApproval({ ...runningRecord.pendingApproval, runId: runningRecord.runId, projectKey: targetKey })
          } else {
            setServerPendingApproval((prev) => (prev && prev.projectKey === targetKey ? null : prev))
          }
        } else {
          setEdgeWorkerActiveRun(runningRecord ? { projectKey: targetKey, runId: runningRecord.runId } : null)
        }
      }
    },
    [tabId, recordRevision]
  )

  const applyServerThread = useCallback((serverThread: ClientServerThreadPayload) => applyExternalThread(serverThread, 'server'), [applyExternalThread])

  const applyEdgeWorkerThread = useCallback((edgeThread: EdgeStoredAgentThread) => applyExternalThread(edgeThread, 'shared-worker'), [applyExternalThread])

  const canAcceptFetchedThread = useCallback(
    (key: string, external: { updatedAt: number; messages: AgentChatMessage[]; activeRun?: { status?: string } | null }) => {
      const localSnap = loadAgentChatSnapshot(key, tabId)
      const externalSessionId = external.messages.find((m) => m.sessionId)?.sessionId
      return shouldAcceptExternalThreadUpdate({
        hasActiveLocalRun: Boolean(activeRunRef.current && activeRunRef.current.projectKey === key),
        externalUpdatedAt: external.updatedAt,
        externalSessionId,
        externalRunStatus: external.activeRun?.status,
        localUpdatedAt: localSnap.updatedAt,
        localMessagesCount: localSnap.messages.length,
        currentSessionId: sessionIdRef.current,
      })
    },
    [tabId]
  )

  const clearRemoteIfIdle = useCallback((key: string) => {
    if (currentModeRef.current === 'local' && serverActiveRunRef.current?.projectKey !== key) {
      void clearLocalServerThread(key)
    } else if (currentModeRef.current === 'edge' && edgeWorkerActiveRunRef.current?.projectKey !== key) {
      void clearEdgeWorkerThread(key)
    }
  }, [])

  const refreshServerThread = useCallback(async () => {
    if (currentModeRef.current !== 'local') return
    const key = currentProjectKeyRef.current
    if (activeRunRef.current && activeRunRef.current.projectKey === key) return
    const remoteThread = await fetchLocalServerThread(key)
    if (!remoteThread) return
    if ((remoteThread.messages.length > 0 || remoteThread.activeRun || remoteThread.lastCompletedRunId) && canAcceptFetchedThread(key, remoteThread)) {
      applyServerThread(remoteThread)
    }
  }, [applyServerThread, canAcceptFetchedThread])

  const refreshEdgeWorkerThread = useCallback(async () => {
    if (currentModeRef.current !== 'edge') return
    const key = currentProjectKeyRef.current
    if (activeRunRef.current && activeRunRef.current.projectKey === key) return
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
      void refreshServerThread()
    } else {
      setServerActiveRun(null)
      void refreshEdgeWorkerThread()
    }
  }, [chatMode, chatProjectKey, applyCurrentProjectFromStorage, refreshServerThread, refreshEdgeWorkerThread])

  // Keep active session archived inside per-project session history as messages evolve
  useEffect(() => {
    if (!sessionId || messages.length === 0) return
    const nextList = upsertStoredAgentSession(chatProjectKey, {
      sessionId,
      title: deriveAgentSessionTitle(messages),
      updatedAt: Date.now(),
      messages,
      activeResultSummary,
    })
    setSessions(nextList)
  }, [chatProjectKey, sessionId, messages, activeResultSummary])

  // Subscribe to EDGE SharedWorker broadcasts so closing a peer tab leaves active runs alive across remaining tabs
  useEffect(() => {
    if (chatMode !== 'edge') return
    return subscribeEdgeWorkerThreads((edgeThread) => {
      if (edgeThread.projectKey === currentProjectKeyRef.current) {
        applyEdgeWorkerThread(edgeThread)
      }
    })
  }, [chatMode, applyEdgeWorkerThread])

  // Subscribe to SSE stream when viewing an active LOCAL server background run
  useEffect(() => {
    if (chatMode !== 'local' || !serverActiveRun || serverActiveRun.projectKey !== chatProjectKey) return
    return subscribeLocalServerRunStream({
      projectKey: serverActiveRun.projectKey,
      runId: serverActiveRun.runId,
      onThread: applyServerThread,
      onEnd: () => {
        setServerActiveRun((prev) => (prev?.runId === serverActiveRun.runId ? null : prev))
        void refreshServerThread()
      },
    })
  }, [chatMode, chatProjectKey, serverActiveRun, applyServerThread, refreshServerThread])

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
      if (activeRunRef.current && activeRunRef.current.projectKey === currentKey) return

      const prev = lastRevisionRef.current.get(currentKey)
      const isReset = thread.messages.length === 0 && thread.running === null && thread.seq === Number.MAX_SAFE_INTEGER
      if (!isReset && prev && (thread.seq < prev.seq || (thread.seq === prev.seq && thread.updatedAt <= prev.updatedAt))) {
        return
      }
      const snap = normalizeThreadForTab(thread, currentKey, tabId)
      recordRevision(currentKey, snap.seq, snap.updatedAt)
      setMessagesState(snap.messages)
      setActiveResultSummaryState(snap.activeResultSummary)
      setRemoteRunning(snap.isRemoteRunning ? snap.running : null)
      if (currentModeRef.current === 'local' && snap.running?.managedBy === 'server' && snap.running.runId) {
        setServerActiveRun({ projectKey: currentKey, runId: snap.running.runId })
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

  const finishLocalTurn = useCallback(() => {
    clearRunTimers()
    const run = activeRunRef.current
    activeRunRef.current = null
    setLocalRunProjectKey(null)
    if (!run) return

    const finalized = finalizeStreamingChatMessages(run.messages)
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
    if (run.projectKey === currentProjectKeyRef.current) {
      setMessagesState(finalized)
      setActiveResultSummaryState(run.activeResultSummary)
    }
  }, [clearRunTimers, tabId, recordRevision])

  // Finalize active run cleanly if user closes or refreshes this tab mid-stream
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (activeRunRef.current) {
        finishLocalTurn()
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', handleBeforeUnload)
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload)
      }
      clearRunTimers()
    }
  }, [finishLocalTurn, clearRunTimers])

  const beginLocalTurn = useCallback(
    (repoTarget: string | undefined, initialMessages: AgentChatMessage[], runId: string) => {
      clearRunTimers()
      const turnKey = resolveAgentChatProjectKey((repoTarget || rawRepoHint || '').trim(), undefined, chatMode)
      const now = Date.now()
      const runState: AgentChatRunState = {
        tabId,
        runId,
        startedAt: now,
        heartbeatAt: now,
      }
      activeRunRef.current = {
        projectKey: turnKey,
        runState,
        messages: initialMessages,
        activeResultSummary: null,
      }
      setLocalRunProjectKey(turnKey)
      if (turnKey === currentProjectKeyRef.current) {
        setMessagesState(initialMessages)
        setActiveResultSummaryState(null)
        setRemoteRunning(null)
      }

      const prevSeq = lastRevisionRef.current.get(turnKey)?.seq ?? 0
      const thread = publishAgentChatThread({
        projectKey: turnKey,
        tabId,
        messages: initialMessages,
        activeResultSummary: null,
        running: runState,
        minSeq: prevSeq + 1,
      })
      lastPublishAtRef.current = Date.now()
      recordRevision(turnKey, thread.seq, thread.updatedAt)

      heartbeatTimerRef.current = setInterval(() => {
        flushActiveRun()
      }, AGENT_CHAT_HEARTBEAT_MS)
      clearRemoteIfIdle(turnKey)
    },
    [clearRunTimers, rawRepoHint, chatMode, tabId, recordRevision, flushActiveRun, clearRemoteIfIdle]
  )

  const setMessages: Dispatch<SetStateAction<AgentChatMessage[]>> = useCallback(
    (updater) => {
      const run = activeRunRef.current
      if (run) {
        const nextMessages = typeof updater === 'function' ? updater(run.messages) : updater
        const immediate = isStructuralChatUpdate(run.messages, nextMessages)
        run.messages = nextMessages
        if (run.projectKey === currentProjectKeyRef.current) {
          messagesRef.current = nextMessages
          setMessagesState(nextMessages)
        }
        scheduleRunFlush(immediate)
        return
      }

      const currentKey = currentProjectKeyRef.current
      const nextMessages = typeof updater === 'function' ? updater(messagesRef.current) : updater
      messagesRef.current = nextMessages
      setMessagesState(nextMessages)
      const prevSeq = lastRevisionRef.current.get(currentKey)?.seq ?? 0
      const thread = publishAgentChatThread({
        projectKey: currentKey,
        tabId,
        messages: nextMessages,
        activeResultSummary: activeResultSummaryRef.current,
        running: null,
        minSeq: prevSeq + 1,
      })
      recordRevision(currentKey, thread.seq, thread.updatedAt)
    },
    [scheduleRunFlush, tabId, recordRevision]
  )

  const setActiveResultSummary: Dispatch<SetStateAction<string | null>> = useCallback((updater) => {
    const run = activeRunRef.current
    if (run) {
      const next = typeof updater === 'function' ? updater(run.activeResultSummary) : updater
      run.activeResultSummary = next
      if (run.projectKey === currentProjectKeyRef.current) {
        activeResultSummaryRef.current = next
        setActiveResultSummaryState(next)
      }
      return
    }
    const next = typeof updater === 'function' ? updater(activeResultSummaryRef.current) : updater
    activeResultSummaryRef.current = next
    setActiveResultSummaryState(next)
  }, [])

  const setIsProcessing: Dispatch<SetStateAction<boolean>> = useCallback(
    (updater) => {
      const currentlyProcessing = activeRunRef.current !== null && activeRunRef.current.projectKey === currentProjectKeyRef.current
      const next = typeof updater === 'function' ? updater(currentlyProcessing) : updater
      if (!next && activeRunRef.current) {
        finishLocalTurn()
      }
    },
    [finishLocalTurn]
  )

  const createNewSession = useCallback(() => {
    const currentKey = currentProjectKeyRef.current
    const prevId = sessionIdRef.current
    if (prevId && messagesRef.current.length > 0) {
      upsertStoredAgentSession(currentKey, {
        sessionId: prevId,
        title: deriveAgentSessionTitle(messagesRef.current),
        updatedAt: Date.now(),
        messages: messagesRef.current,
        activeResultSummary: activeResultSummaryRef.current,
      })
    }
    if (activeRunRef.current && activeRunRef.current.projectKey === currentKey) {
      clearRunTimers()
      activeRunRef.current = null
      setLocalRunProjectKey(null)
    }
    setServerActiveRun((prev) => (prev?.projectKey === currentKey ? null : prev))
    setServerPendingApproval((prev) => (prev?.projectKey === currentKey ? null : prev))
    setEdgeWorkerActiveRun((prev) => (prev?.projectKey === currentKey ? null : prev))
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
    clearRemoteIfIdle(currentKey)
  }, [clearRunTimers, tabId, recordRevision, clearRemoteIfIdle])

  const switchSession = useCallback(
    (targetSessionId: string) => {
      const currentKey = currentProjectKeyRef.current
      const prevId = sessionIdRef.current
      if (!targetSessionId || targetSessionId === prevId) return
      if (prevId) {
        upsertStoredAgentSession(currentKey, {
          sessionId: prevId,
          title: deriveAgentSessionTitle(messagesRef.current),
          updatedAt: Date.now(),
          messages: messagesRef.current,
          activeResultSummary: activeResultSummaryRef.current,
        })
      }
      if (activeRunRef.current && activeRunRef.current.projectKey === currentKey) {
        clearRunTimers()
        activeRunRef.current = null
        setLocalRunProjectKey(null)
      }
      const archive = listStoredAgentSessions(currentKey)
      const target = archive.find((item) => item.sessionId === targetSessionId)
      const restoredMessages = target?.messages ?? []
      const restoredSummary = target?.activeResultSummary ?? null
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
        running: null,
        minSeq: prevSeq + 1,
      })
      recordRevision(currentKey, thread.seq, thread.updatedAt)
      clearRemoteIfIdle(currentKey)
    },
    [clearRunTimers, tabId, recordRevision, clearRemoteIfIdle]
  )

  const renameSession = useCallback((targetSessionId: string, title: string) => {
    const currentKey = currentProjectKeyRef.current
    if (!targetSessionId) return
    const nextList = renameStoredAgentSession(currentKey, targetSessionId, title)
    setSessions(nextList)
  }, [])

  const resetActiveToFreshSession = useCallback(
    (currentKey: string, nextSessions: AgentSessionSnapshot[]) => {
      if (activeRunRef.current && activeRunRef.current.projectKey === currentKey) {
        clearRunTimers()
        activeRunRef.current = null
        setLocalRunProjectKey(null)
      }
      setServerActiveRun((prev) => (prev?.projectKey === currentKey ? null : prev))
      setServerPendingApproval((prev) => (prev?.projectKey === currentKey ? null : prev))
      setEdgeWorkerActiveRun((prev) => (prev?.projectKey === currentKey ? null : prev))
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
        void clearLocalServerThread(currentKey)
      } else {
        void clearEdgeWorkerThread(currentKey)
      }
    },
    [clearRunTimers, tabId, recordRevision]
  )

  const archiveSession = useCallback(
    (targetSessionId: string) => {
      const currentKey = currentProjectKeyRef.current
      if (!targetSessionId) return
      if (targetSessionId === sessionIdRef.current && messagesRef.current.length > 0) {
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
      resetActiveToFreshSession(currentKey, remaining)
    },
    [resetActiveToFreshSession]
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
    [switchSession]
  )

  const deleteSession = useCallback(
    (targetSessionId: string) => {
      const currentKey = currentProjectKeyRef.current
      if (!targetSessionId) return
      const remaining = deleteStoredAgentSession(currentKey, targetSessionId)
      if (targetSessionId !== sessionIdRef.current) {
        setSessions(remaining)
        return
      }
      resetActiveToFreshSession(currentKey, remaining)
    },
    [resetActiveToFreshSession]
  )

  const clearThread = useCallback(() => {
    const currentKey = currentProjectKeyRef.current
    if (activeRunRef.current && activeRunRef.current.projectKey === currentKey) {
      clearRunTimers()
      activeRunRef.current = null
      setLocalRunProjectKey(null)
    }
    setServerActiveRun((prev) => (prev?.projectKey === currentKey ? null : prev))
    setServerPendingApproval((prev) => (prev?.projectKey === currentKey ? null : prev))
    setEdgeWorkerActiveRun((prev) => (prev?.projectKey === currentKey ? null : prev))
    messagesRef.current = []
    activeResultSummaryRef.current = null
    setMessagesState([])
    clearStoredAgentSessions(currentKey)
    setSessions([])
    setSessionId(rotateAgentSessionId(currentKey))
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
  }, [clearRunTimers, tabId, recordRevision])

  const isProcessing =
    (localRunProjectKey !== null && localRunProjectKey === chatProjectKey) ||
    (serverActiveRun !== null && serverActiveRun.projectKey === chatProjectKey) ||
    (edgeWorkerActiveRun !== null && edgeWorkerActiveRun.projectKey === chatProjectKey) ||
    Boolean(remoteRunning)

  return {
    chatMode,
    chatProjectKey,
    sessionId,
    sessions,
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
    serverActiveRun: serverActiveRun && serverActiveRun.projectKey === chatProjectKey ? serverActiveRun : null,
    edgeWorkerActiveRun: edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === chatProjectKey ? edgeWorkerActiveRun : null,
    serverPendingApproval: serverPendingApproval && serverPendingApproval.projectKey === chatProjectKey ? serverPendingApproval : null,
  }
}
