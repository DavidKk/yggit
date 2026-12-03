'use client'

import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  AGENT_CHAT_HEARTBEAT_MS,
  AGENT_CHAT_RUN_STALE_MS,
  AGENT_CHAT_STREAM_FLUSH_MS,
  type AgentChatRunState,
  type AgentStoredChatThread,
  createAgentChatTabId,
  extractRepoHintFromLocation,
  loadAgentChatSnapshot,
  normalizeThreadForTab,
  publishAgentChatThread,
  resolveAgentChatMode,
  resolveAgentChatProjectKey,
  subscribeAgentChatAliases,
  subscribeAgentChatSync,
} from './chat-storage'
import type { AgentChatMessage } from './types'

interface ActiveLocalRun {
  projectKey: string
  runState: AgentChatRunState
  messages: AgentChatMessage[]
  activeResultSummary: string | null
}

function finalizeMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  let changed = false
  const next = messages.map((msg) => {
    if (!msg.isStreaming) return msg
    changed = true
    return { ...msg, isStreaming: false }
  })
  return changed ? next : messages
}

function isStructuralMessageUpdate(prev: AgentChatMessage[], next: AgentChatMessage[]): boolean {
  if (prev.length !== next.length) return true
  const prevLast = prev[prev.length - 1]
  const nextLast = next[next.length - 1]
  if (!prevLast || !nextLast) return true
  if (Boolean(prevLast.isStreaming) !== Boolean(nextLast.isStreaming)) return true
  if ((prevLast.tool_calls?.length ?? 0) !== (nextLast.tool_calls?.length ?? 0)) return true
  if (prevLast.statusTool?.name !== nextLast.statusTool?.name || prevLast.statusTool?.branch !== nextLast.statusTool?.branch) {
    return true
  }
  return false
}

export interface AgentChatSyncController {
  chatProjectKey: string
  messages: AgentChatMessage[]
  setMessages: Dispatch<SetStateAction<AgentChatMessage[]>>
  activeResultSummary: string | null
  setActiveResultSummary: Dispatch<SetStateAction<string | null>>
  isProcessing: boolean
  setIsProcessing: Dispatch<SetStateAction<boolean>>
  beginLocalTurn: (repoTarget: string | undefined, initialMessages: AgentChatMessage[], runId: string) => void
  clearThread: () => void
  messagesRef: React.MutableRefObject<AgentChatMessage[]>
}

/**
 * Synchronize Git AI chat context per project across browser reloads and open tabs
 * in the same browser, including live streaming progress.
 */
export function useAgentChatSync(activeRepo: string, currentRepo?: string, pathname?: string): AgentChatSyncController {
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
  const [activeResultSummary, setActiveResultSummaryState] = useState<string | null>(null)
  const [localRunProjectKey, setLocalRunProjectKey] = useState<string | null>(null)
  const [remoteRunning, setRemoteRunning] = useState<AgentChatRunState | null>(null)

  const currentProjectKeyRef = useRef(chatProjectKey)
  currentProjectKeyRef.current = chatProjectKey

  const messagesRef = useRef<AgentChatMessage[]>(messages)
  messagesRef.current = messages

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

  // Restore stored chat state whenever switching to another project
  useEffect(() => {
    applyCurrentProjectFromStorage()
  }, [chatProjectKey, applyCurrentProjectFromStorage])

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
    }

    const unsubscribe = subscribeAgentChatSync(tabId, applyIncomingThread)
    const onVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        applyCurrentProjectFromStorage()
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
  }, [tabId, applyCurrentProjectFromStorage, recordRevision])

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

    const finalized = finalizeMessages(run.messages)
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
    },
    [clearRunTimers, rawRepoHint, chatMode, tabId, recordRevision, flushActiveRun]
  )

  const setMessages: Dispatch<SetStateAction<AgentChatMessage[]>> = useCallback(
    (updater) => {
      const run = activeRunRef.current
      if (run) {
        const nextMessages = typeof updater === 'function' ? updater(run.messages) : updater
        const immediate = isStructuralMessageUpdate(run.messages, nextMessages)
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

  const clearThread = useCallback(() => {
    const currentKey = currentProjectKeyRef.current
    if (activeRunRef.current && activeRunRef.current.projectKey === currentKey) {
      clearRunTimers()
      activeRunRef.current = null
      setLocalRunProjectKey(null)
    }
    messagesRef.current = []
    activeResultSummaryRef.current = null
    setMessagesState([])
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
  }, [clearRunTimers, tabId, recordRevision])

  const isProcessing = (localRunProjectKey !== null && localRunProjectKey === chatProjectKey) || Boolean(remoteRunning)

  return {
    chatProjectKey,
    messages,
    setMessages,
    activeResultSummary,
    setActiveResultSummary,
    isProcessing,
    setIsProcessing,
    beginLocalTurn,
    clearThread,
    messagesRef,
  }
}
