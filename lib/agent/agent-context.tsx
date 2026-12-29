'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { useNotification } from '@/components/notification/useNotification'
import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { extractRepoSlugFromPathname } from '@/lib/git/route-mode'
import { tNow } from '@/lib/i18n/current'

import {
  type AgentContextValue,
  applyServerUiEffectsToSpotlight,
  DEFAULT_REDACTION_OPTIONS,
  loadStoredRedactionOptions,
  readStoredDockMode,
  REDACTION_OPTIONS_STORAGE_KEY,
  resolveRetryTurnPayload,
  useOptionalPathname,
  useOptionalRouter,
  useSessionLifecycleHandlers,
  writeStoredDockMode,
} from './agent-context-types'
import { dispatchSuggestionAction, runResolveApprovalCard } from './card-action-executors'
import { createAgentRunId, extractRepoHintFromLocation, resolveAgentChatProjectKey } from './chat-storage'
import {
  buildConcurrentTurnMessages,
  buildIsolatedHistoryForClientTurn,
  cancelRemoteActiveRuns,
  maybeDispatchRemoteOrSteer,
  rejectPendingClientApproval,
  resolveClientSendPlan,
  shouldAttemptRemoteDispatch,
} from './concurrent-chat-merge'
import { resolveEpisodeScopeLabel } from './episode-distiller'
import { recordRecentScopeVisit } from './episode-store'
import { executeClientAgentTurn } from './execute-agent-turn'
import { type AgentApprovalDecision, approveLocalServerRun, type ClientServerPendingApproval, type ClientServerUiEffect } from './local-server-sync'
import { formatReferencedUserMessage } from './message-reference'
import type { AgentRuntimeScope } from './permissions'
import { createRedactionSession } from './redact/engine'
import type { RedactionOptions, RedactionSession } from './redact/types'
import { useOptionalSpotlight } from './spotlight-context'
import { buildSteeredConversationHistory } from './steer-history'
import { resolveSystemPromptForConfig } from './system-prompts'
import { type AgentWorkspaceScope, resolveScopedAgentRepoTarget, resolveWorkspaceScope } from './tool-scope'
import { AGENT_MAX_CONCURRENT_RUNS, type AgentChatMessage, type AgentDockMode, type AgentProjectGroupingCardData, type EphemeralAgentConfig } from './types'
import { type AgentSessionTarget, useAgentChatSync } from './use-agent-chat-sync'
import { useAgentPermissions } from './use-agent-permissions'
import { type ResolvedProfileSnapshot, useAgentProfiles } from './use-agent-profiles'
import { makeSessionScopeKey } from './use-agent-session-actions'
import { useGlobalAgentRuns } from './use-global-agent-runs'
import { useWorkdeskAutomationSync } from './use-workdesk-automation-sync'
import { getWorkdeskContext } from './workdesk-context'
export { type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from './agent-context-types'

export const AgentContext = createContext<AgentContextValue | null>(null)

export function AgentProvider({ children, currentRepo }: { children: React.ReactNode; currentRepo?: string }) {
  const router = useOptionalRouter()
  const pathname = useOptionalPathname()
  const notify = useNotification()

  const agentProfiles = useAgentProfiles(pathname)
  const { config, profiles, activeProfile, activeProfileId, modelFilter, readLoadedProfileSnapshot } = agentProfiles
  const { ensureProfilesLoaded, setModelFilter, selectProfile, saveProfile, deleteProfile, toggleProfileEnabled } = agentProfiles
  const [redactionOptions, setRedactionOptions] = useState<RedactionOptions>(DEFAULT_REDACTION_OPTIONS)
  const [redactionLoaded, setRedactionLoaded] = useState(false)
  const activeRuntimeScope: AgentRuntimeScope = pathname === '/local' || pathname.startsWith('/local/') ? 'local' : 'edge'
  const { permissionStore, permissionConfig, permissionMode, setPermissionMode, setPermissionRule, setPermissionScopeQuickAction, setPermissionGroupRule } =
    useAgentPermissions(activeRuntimeScope)
  const permissionConfigRef = useRef(permissionConfig)
  permissionConfigRef.current = permissionConfig
  const [clientPendingApproval, setClientPendingApproval] = useState<ClientServerPendingApproval | null>(null)
  const clientApprovalResolverRef = useRef<((decision: AgentApprovalDecision) => void) | null>(null)

  useEffect(() => {
    setRedactionOptions(loadStoredRedactionOptions())
    setRedactionLoaded(true)
  }, [])

  useEffect(() => {
    if (!redactionLoaded) return
    try {
      localStorage.setItem(REDACTION_OPTIONS_STORAGE_KEY, JSON.stringify(redactionOptions))
    } catch {
      // Ignore storage write errors.
    }
  }, [redactionOptions, redactionLoaded])
  const [dockMode, setDockMode] = useState<AgentDockMode>(() => readStoredDockMode())

  useEffect(() => {
    writeStoredDockMode(dockMode)
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.agentSidebarOpen = dockMode !== 'collapsed' ? 'true' : 'false'
      document.documentElement.dataset.agentDockMode = dockMode
    }
  }, [dockMode])
  const [activeRepo, setActiveRepo] = useState<string>(currentRepo || '')
  const [activeBranch, setActiveBranch] = useState<string>('')
  const prevPathnameRef = useRef<string>(pathname)

  useEffect(() => {
    if (currentRepo) {
      setActiveRepo(currentRepo)
      return
    }
    if (typeof window === 'undefined') return
    const pathnameChanged = prevPathnameRef.current !== pathname
    prevPathnameRef.current = pathname
    const urlHint = extractRepoHintFromLocation(pathname, window.location.search) || extractRepoSlugFromPathname(window.location.pathname)
    if (urlHint) {
      setActiveRepo((prev) => (pathnameChanged || !prev ? urlHint : prev))
    } else if (pathnameChanged) {
      setActiveRepo('')
    }
  }, [currentRepo, pathname])

  const spotlightCtx = useOptionalSpotlight()
  const redactionSessionRef = useRef<RedactionSession>(createRedactionSession())
  const clientAbortControllersRef = useRef<Map<string, { scopeKey: string; controller: AbortController }>>(new Map())
  const supersededControllersRef = useRef<WeakSet<AbortController>>(new WeakSet())
  const dispatchSeqByScopeRef = useRef<Map<string, number>>(new Map())
  const clientTurnsInFlightRef = useRef<Map<string, string>>(new Map())
  const turnCounterRef = useRef(0)

  const getScopeSeq = useCallback((scopeKey: string) => dispatchSeqByScopeRef.current.get(scopeKey) ?? 0, [])
  const bumpScopeSeq = useCallback((scopeKey: string) => {
    const next = (dispatchSeqByScopeRef.current.get(scopeKey) ?? 0) + 1
    dispatchSeqByScopeRef.current.set(scopeKey, next)
    return next
  }, [])
  const countClientTurnsInScope = useCallback((scopeKey: string) => {
    let count = 0
    for (const val of clientTurnsInFlightRef.current.values()) {
      if (val === scopeKey) count += 1
    }
    return count
  }, [])
  const abortScopeController = useCallback((scopeKey: string, targetRunId?: string) => {
    for (const [rId, entry] of clientAbortControllersRef.current.entries()) {
      if (targetRunId ? rId !== targetRunId : entry.scopeKey !== scopeKey) continue
      supersededControllersRef.current.add(entry.controller)
      entry.controller.abort()
      clientAbortControllersRef.current.delete(rId)
      clientTurnsInFlightRef.current.delete(rId)
    }
  }, [])

  const applyServerUiEffects = useCallback(
    (effects: ClientServerUiEffect[]) => {
      applyServerUiEffectsToSpotlight(effects, spotlightCtx, { mode: activeRuntimeScope, router })
    },
    [activeRuntimeScope, router, spotlightCtx]
  )

  const {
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
    isRemoteRunning,
    setIsProcessing,
    beginLocalTurn,
    markClientRunDetached,
    applyServerThread,
    applyEdgeWorkerThread,
    refreshServerThread,
    clearThread,
    messagesRef,
    serverActiveRun,
    activeServerRuns,
    activeClientRuns,
    edgeWorkerActiveRun,
    serverPendingApproval,
  } = useAgentChatSync(activeRepo, currentRepo, pathname, { onUiEffects: applyServerUiEffects })
  const combinedActiveRuns = useMemo(() => [...activeServerRuns, ...activeClientRuns], [activeServerRuns, activeClientRuns])
  const onWatchRunFinished = useCallback(() => {
    if (chatMode === 'local') void refreshServerThread()
  }, [chatMode, refreshServerThread])
  const { globalActiveRuns, cancelGlobalRun } = useGlobalAgentRuns(chatMode, { pathname, notify, router, onWatchRunFinished })

  useEffect(() => {
    recordRecentScopeVisit({
      projectKey: chatProjectKey,
      scopeLabel: resolveEpisodeScopeLabel(chatProjectKey, activeRepo),
      ...(activeRepo ? { repoPath: activeRepo } : {}),
    })
  }, [activeRepo, chatProjectKey])

  const resetRedactionAndSpotlight = useCallback(() => {
    redactionSessionRef.current = createRedactionSession()
    spotlightCtx?.clearSpotlight()
  }, [spotlightCtx])

  const { handleCreateNewSession, handleSwitchSession, handleArchiveSession, handleRestoreSession, handleDeleteSession } = useSessionLifecycleHandlers({
    sessionId,
    messagesRef,
    createNewSession,
    switchSession,
    archiveSession,
    restoreSession,
    deleteSession,
    onResetState: resetRedactionAndSpotlight,
  })

  const clearMessages = useCallback(() => {
    rejectPendingClientApproval(clientApprovalResolverRef, setClientPendingApproval)
    for (const [rId, entry] of clientAbortControllersRef.current.entries()) {
      supersededControllersRef.current.add(entry.controller)
      entry.controller.abort()
      clientAbortControllersRef.current.delete(rId)
      bumpScopeSeq(entry.scopeKey)
    }
    clientTurnsInFlightRef.current.clear()
    clearThread()
    resetRedactionAndSpotlight()
  }, [bumpScopeSeq, clearThread, resetRedactionAndSpotlight])

  const executeAgentTurn = useCallback(
    async (
      updatedHistory: AgentChatMessage[],
      trimmed: string,
      initialAssistantId: string,
      repo: string,
      explicitRunId?: string,
      resolvedSnapshot?: ResolvedProfileSnapshot,
      turnTarget?: AgentSessionTarget,
      workspaceScope?: AgentWorkspaceScope
    ) => {
      const targetProj = turnTarget?.projectKey || chatProjectKey
      const targetSess = turnTarget?.sessionId || sessionId
      const targetScopeKey = makeSessionScopeKey(targetProj, targetSess)
      const abortController = new AbortController()
      const clientRunKey = explicitRunId || initialAssistantId
      clientAbortControllersRef.current.set(clientRunKey, { scopeKey: targetScopeKey, controller: abortController })
      const isSuperseded = () => supersededControllersRef.current.has(abortController)
      const targetRef: AgentSessionTarget = { projectKey: targetProj, sessionId: targetSess }
      try {
        await executeClientAgentTurn({
          updatedHistory,
          trimmed,
          initialAssistantId,
          repo,
          explicitRunId,
          workspaceScope,
          abortSignal: abortController.signal,
          sessionId: targetSess,
          config: resolvedSnapshot?.config ?? config,
          activeProfileId: resolvedSnapshot?.activeProfileId ?? activeProfileId,
          activeProfileName: resolvedSnapshot?.activeProfile?.name ?? activeProfile?.name,
          modelFilter: resolvedSnapshot?.modelFilter ?? modelFilter,
          redactionOptions,
          redactionSession: redactionSessionRef.current,
          permissionConfig: permissionConfigRef.current,
          clientApprovalResolverRef,
          setClientPendingApproval: (next) => {
            if (!isSuperseded()) setClientPendingApproval(next)
          },
          setMessages: (updater) => {
            if (!isSuperseded()) setMessages(updater, targetRef)
          },
          setActiveResultSummary: (updater) => {
            if (!isSuperseded()) setActiveResultSummary(updater, targetRef)
          },
          setIsProcessing: (updater) => {
            if (!isSuperseded()) setIsProcessing(updater, targetRef, clientRunKey)
          },
          onDetached: (id) => {
            if (!isSuperseded()) markClientRunDetached(id)
          },
          spotlightCtx,
          router,
        })
      } finally {
        if (clientAbortControllersRef.current.get(clientRunKey)?.controller === abortController) {
          clientAbortControllersRef.current.delete(clientRunKey)
        }
        if (!isSuperseded()) {
          clientTurnsInFlightRef.current.delete(clientRunKey)
        }
      }
    },
    [
      chatProjectKey,
      config,
      activeProfileId,
      activeProfile?.name,
      redactionOptions,
      spotlightCtx,
      modelFilter,
      router,
      sessionId,
      setMessages,
      setActiveResultSummary,
      setIsProcessing,
      markClientRunDetached,
    ]
  )

  const stopRun = useCallback(
    (targetRunId?: string) => {
      const activeScopeKey = makeSessionScopeKey(chatProjectKey, sessionId)
      if (!targetRunId) {
        bumpScopeSeq(activeScopeKey)
      }
      if (clientApprovalResolverRef.current && (!targetRunId || !activeServerRuns.some((r) => r.runId === targetRunId))) {
        rejectPendingClientApproval(clientApprovalResolverRef, setClientPendingApproval)
      }
      abortScopeController(activeScopeKey, targetRunId)
      setIsProcessing(false, { projectKey: chatProjectKey, sessionId }, targetRunId)
      cancelRemoteActiveRuns({
        targetRunId,
        chatProjectKey,
        sessionId,
        activeServerRuns,
        serverActiveRun,
        edgeWorkerActiveRun,
        onRefreshServerThread: refreshServerThread,
      })
    },
    [abortScopeController, activeServerRuns, bumpScopeSeq, chatProjectKey, edgeWorkerActiveRun, refreshServerThread, serverActiveRun, sessionId, setIsProcessing]
  )

  const resolveRepoTarget = useCallback(
    (repoPath?: string) =>
      resolveScopedAgentRepoTarget({
        explicitRepo: repoPath,
        pathname: typeof window !== 'undefined' ? window.location.pathname : pathname,
        activeProjectRepo: getActiveAgentProject()?.repo,
        currentRepo,
        workdeskRepoIdentity: getWorkdeskContext()?.repoIdentity,
      }),
    [currentRepo, pathname]
  )

  const dispatchAgentTurn = useCallback(
    async (
      baseHistory: AgentChatMessage[],
      initialAssistantMessage: AgentChatMessage,
      promptForLlm: string,
      repo: string,
      dispatchOptions?: {
        steer?: boolean
        routingMode?: 'auto' | 'new' | 'steer'
        targetRunId?: string
        parentTaskRunId?: string
        quotedMessageRunId?: string
        dispatchSeq?: number
        projectKey?: string
        sessionId?: string
        workspaceScope?: AgentWorkspaceScope
      }
    ) => {
      const targetProj = dispatchOptions?.projectKey || chatProjectKey
      const targetSess = dispatchOptions?.sessionId || sessionId
      const currentPathname = typeof window !== 'undefined' ? window.location.pathname : pathname
      const effectiveWorkspaceScope =
        dispatchOptions?.workspaceScope ??
        resolveWorkspaceScope({
          pathname: currentPathname,
          projectKey: targetProj,
          repo,
        })
      const targetScopeKey = makeSessionScopeKey(targetProj, targetSess)
      const expectedSeq = dispatchOptions?.dispatchSeq ?? getScopeSeq(targetScopeKey)
      const isSteer = Boolean(dispatchOptions?.steer)
      const runId = initialAssistantMessage.runId || createAgentRunId()
      const assistantWithIds: AgentChatMessage = {
        ...initialAssistantMessage,
        sessionId: initialAssistantMessage.sessionId || targetSess,
        runId,
      }
      const resolvedSnapshot = readLoadedProfileSnapshot() ?? (await ensureProfilesLoaded())
      if (expectedSeq !== getScopeSeq(targetScopeKey)) {
        clientTurnsInFlightRef.current.delete(runId)
        return
      }
      const resolvedPrompt = resolveSystemPromptForConfig(resolvedSnapshot.config)
      const effectiveConfig: EphemeralAgentConfig = { ...resolvedSnapshot.config, systemPrompt: resolvedPrompt.content }
      const snapshotWithPrompt = { ...resolvedSnapshot, config: effectiveConfig }
      const effectiveProfileId = resolvedSnapshot.activeProfileId
      if (shouldAttemptRemoteDispatch(effectiveConfig, resolvedSnapshot.modelFilter, chatMode, { repo, workspaceScope: effectiveWorkspaceScope })) {
        const handledRemotely = await maybeDispatchRemoteOrSteer({
          targetProj,
          targetSess,
          targetScopeKey,
          expectedSeq,
          getScopeSeq,
          baseHistory,
          assistantWithIds,
          promptForLlm,
          repo,
          workspaceScope: effectiveWorkspaceScope,
          activeBranch: activeBranch || undefined,
          effectiveConfig,
          effectiveProfileId: effectiveProfileId || undefined,
          modelFilter: resolvedSnapshot.modelFilter,
          chatMode,
          redactionOptions,
          permissionMode: permissionConfigRef.current.mode,
          permissionConfig: permissionConfigRef.current,
          runId,
          isSteer,
          routingMode: dispatchOptions?.routingMode,
          targetRunId: dispatchOptions?.targetRunId,
          quotedMessageRunId: dispatchOptions?.quotedMessageRunId,
          serverActiveRun,
          edgeWorkerActiveRun,
          onCleanupClientInFlight: (id) => {
            clientTurnsInFlightRef.current.delete(id)
          },
          onApplyServerThread: applyServerThread,
          onApplyEdgeWorkerThread: applyEdgeWorkerThread,
          onRefreshServerThread: refreshServerThread,
          onLimitReached: () => notify.warning(tNow('gitAgent.concurrentLimitReached')),
        })
        if (handledRemotely) {
          return
        }
      } else if (isSteer) {
        cancelRemoteActiveRuns({
          targetRunId: dispatchOptions?.targetRunId,
          chatProjectKey: targetProj,
          sessionId: targetSess,
          activeServerRuns,
          serverActiveRun,
          edgeWorkerActiveRun,
          onRefreshServerThread: refreshServerThread,
        })
      }

      if (expectedSeq !== getScopeSeq(targetScopeKey)) {
        clientTurnsInFlightRef.current.delete(runId)
        return
      }
      const isolatedClientHistory = buildIsolatedHistoryForClientTurn({
        controllers: clientAbortControllersRef.current,
        scopeKey: targetScopeKey,
        runId,
        baseHistory,
        parentTaskRunId: dispatchOptions?.parentTaskRunId,
      })
      beginLocalTurn(repo, [...baseHistory, assistantWithIds], assistantWithIds.id, targetSess, targetProj, {
        title: promptForLlm.slice(0, 60),
        modelLabel: effectiveConfig.model,
      })
      await executeAgentTurn(
        isolatedClientHistory,
        promptForLlm,
        assistantWithIds.id,
        repo,
        runId,
        snapshotWithPrompt,
        {
          projectKey: targetProj,
          sessionId: targetSess,
        },
        effectiveWorkspaceScope
      )
    },
    [
      chatMode,
      chatProjectKey,
      sessionId,
      getScopeSeq,
      readLoadedProfileSnapshot,
      ensureProfilesLoaded,
      activeBranch,
      redactionOptions,
      activeServerRuns,
      serverActiveRun,
      edgeWorkerActiveRun,
      applyServerThread,
      applyEdgeWorkerThread,
      refreshServerThread,
      beginLocalTurn,
      executeAgentTurn,
      notify,
      pathname,
    ]
  )

  const sendMessage = useCallback(
    async (
      userText: string,
      repoPath?: string,
      options?: {
        quotedMessage?: AgentChatMessage['quotedMessage']
        routingMode?: 'auto' | 'new' | 'steer'
        targetRunId?: string
      }
    ) => {
      const trimmed = userText.trim()
      if (!trimmed && !options?.quotedMessage?.content) return

      const turnProjectKey = chatProjectKey
      const turnSessionId = sessionId
      const turnScopeKey = makeSessionScopeKey(turnProjectKey, turnSessionId)
      const clientInFlightCount = countClientTurnsInScope(turnScopeKey)
      const serverActiveCount = activeServerRuns.length
      if (isRemoteRunning && clientInFlightCount === 0 && serverActiveCount === 0) {
        return
      }
      const repo = resolveRepoTarget(repoPath)
      const currentPathname = typeof window !== 'undefined' ? window.location.pathname : pathname
      const effectiveWorkspaceScope = resolveWorkspaceScope({
        pathname: currentPathname,
        projectKey: turnProjectKey,
        repo,
      })
      const plan = resolveClientSendPlan({
        prompt: trimmed,
        explicitMode: options?.routingMode,
        explicitTargetRunId: options?.targetRunId,
        quotedMessageRunId: options?.quotedMessage?.runId,
        clientInFlightCount,
        serverActiveCount,
        config,
        modelFilter,
        chatMode,
        repo,
        workspaceScope: effectiveWorkspaceScope,
        activeRuns: combinedActiveRuns,
        messages: messagesRef.current,
      })
      if (!plan.allowed) {
        notify.warning(tNow('gitAgent.concurrentLimitReached'))
        return
      }

      const isExplicitSteer = plan.resolvedRoutingMode === 'steer'
      const dispatchSeq = plan.singleSlotClientOnly ? bumpScopeSeq(turnScopeKey) : getScopeSeq(turnScopeKey)
      if (isExplicitSteer) {
        rejectPendingClientApproval(clientApprovalResolverRef, setClientPendingApproval)
        abortScopeController(turnScopeKey, plan.resolvedTargetRunId)
        setIsProcessing(false, { projectKey: turnProjectKey, sessionId: turnSessionId }, plan.resolvedTargetRunId)
      }
      const turnOriginScopeKey = resolveAgentChatProjectKey(repo, undefined, chatMode)
      const turnOriginScopeLabel = resolveEpisodeScopeLabel(turnOriginScopeKey, repo)
      const runId = `msg_${Date.now()}_${++turnCounterRef.current}`
      const { userMessage, assistantMessage } = buildConcurrentTurnMessages({
        content: trimmed,
        sessionId: turnSessionId,
        runId,
        scopeKey: turnOriginScopeKey,
        scopeLabel: turnOriginScopeLabel,
        repo: repo || undefined,
        quotedMessage: options?.quotedMessage,
      })

      const updatedHistory = isExplicitSteer ? buildSteeredConversationHistory(messagesRef.current, userMessage) : [...messagesRef.current, userMessage]
      messagesRef.current = updatedHistory
      clientTurnsInFlightRef.current.set(runId, turnScopeKey)
      const promptForLlm = formatReferencedUserMessage(trimmed, userMessage.quotedMessage)
      await dispatchAgentTurn(updatedHistory, assistantMessage, promptForLlm, repo, {
        steer: isExplicitSteer,
        routingMode: plan.resolvedRoutingMode,
        targetRunId: plan.resolvedTargetRunId,
        parentTaskRunId: plan.resolvedParentTaskRunId,
        quotedMessageRunId: options?.quotedMessage?.runId,
        dispatchSeq,
        projectKey: turnProjectKey,
        sessionId: turnSessionId,
      })
    },
    [
      activeServerRuns.length,
      abortScopeController,
      bumpScopeSeq,
      chatMode,
      chatProjectKey,
      combinedActiveRuns,
      config,
      countClientTurnsInScope,
      dispatchAgentTurn,
      getScopeSeq,
      isRemoteRunning,
      messagesRef,
      modelFilter,
      notify,
      pathname,
      resolveRepoTarget,
      sessionId,
      setIsProcessing,
    ]
  )
  useWorkdeskAutomationSync({ sessionId, setMessages, notify, isProcessing, sendMessage })

  const retryMessage = useCallback(
    async (assistantMsgId?: string) => {
      if (isProcessing) return
      const payload = resolveRetryTurnPayload(messagesRef.current, assistantMsgId, sessionId)
      if (!payload) return
      const targetRepo = resolveRepoTarget()
      await dispatchAgentTurn(payload.baseHistory, payload.initialAssistantMessage, formatReferencedUserMessage(payload.userMsg.content, payload.userMsg.quotedMessage), targetRepo)
    },
    [isProcessing, sessionId, messagesRef, resolveRepoTarget, dispatchAgentTurn]
  )

  const pendingApproval = useMemo<AgentContextValue['pendingApproval']>(() => {
    if (serverPendingApproval) {
      return {
        ...serverPendingApproval,
        source: 'server',
      }
    }
    if (clientPendingApproval) {
      return {
        ...clientPendingApproval,
        source: 'client',
      }
    }
    return null
  }, [serverPendingApproval, clientPendingApproval])

  const resolvePendingApproval = useCallback(
    async (approved: boolean, options?: { selectedIds?: string[] }) => {
      if (serverPendingApproval) {
        await approveLocalServerRun(serverPendingApproval.runId, serverPendingApproval.id, approved, options)
        return
      }
      if (clientApprovalResolverRef.current) {
        const resolve = clientApprovalResolverRef.current
        clientApprovalResolverRef.current = null
        setClientPendingApproval(null)
        resolve(options?.selectedIds ? { approved, selectedIds: options.selectedIds } : approved)
      }
    },
    [serverPendingApproval]
  )

  const resolveApprovalCard = useCallback(
    async (messageId: string, approved: boolean, options?: { selectedIds?: string[]; pilotLimit?: number; resumeRepoIds?: string[]; resumeItemIds?: string[]; stop?: boolean }) => {
      await runResolveApprovalCard({
        messageId,
        approved,
        selectedIds: options?.selectedIds,
        pilotLimit: options?.pilotLimit,
        resumeRepoIds: options?.resumeRepoIds,
        resumeItemIds: options?.resumeItemIds,
        stop: options?.stop,
        messages: messagesRef.current,
        activeRepo,
        permissionConfig: permissionConfigRef.current,
        router,
        spotlightCtx,
        setMessages,
      })
    },
    [activeRepo, messagesRef, router, setMessages, spotlightCtx]
  )

  const dismissSuggestionCard = useCallback(
    (messageId: string) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId && m.suggestionCard ? { ...m, suggestionCard: { ...m.suggestionCard, status: 'dismissed' } } : m)))
    },
    [setMessages]
  )

  const updateSuggestionCardPlan = useCallback(
    (messageId: string, projectGroupingPlan: AgentProjectGroupingCardData) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.suggestionCard && m.suggestionCard.status === 'active' ? { ...m, suggestionCard: { ...m.suggestionCard, projectGroupingPlan } } : m
        )
      )
    },
    [setMessages]
  )

  const triggerSuggestionAction = useCallback(
    async (
      messageId: string,
      actionId: string,
      projectValue?: string,
      options?: {
        selectedIds?: string[]
        branchFilter?: Record<string, unknown>
        selectedBranch?: string
        customPrompt?: string
        projectGroupingPlan?: AgentProjectGroupingCardData
      }
    ) => {
      await dispatchSuggestionAction({
        messageId,
        actionId,
        projectValue,
        options,
        messages: messagesRef.current,
        activeRepo,
        chatProjectKey,
        sessionId,
        permissionConfig: permissionConfigRef.current,
        router,
        spotlightCtx,
        notify,
        requestApproval: (item) =>
          new Promise<AgentApprovalDecision>((resolve) => {
            if (clientApprovalResolverRef.current || serverPendingApproval) {
              resolve(false)
              return
            }
            clientApprovalResolverRef.current = resolve
            setClientPendingApproval(item)
          }),
        setMessages: (updater) => setMessages((messagesRef.current = typeof updater === 'function' ? updater(messagesRef.current) : updater)),
        sendMessage,
      })
    },
    [activeRepo, chatProjectKey, messagesRef, notify, router, sendMessage, serverPendingApproval, sessionId, setMessages, spotlightCtx]
  )

  const value = useMemo(
    () => ({
      config,
      profiles,
      activeProfileId,
      saveProfile,
      deleteProfile,
      selectProfile,
      toggleProfileEnabled,
      redactionOptions,
      setRedactionOptions,
      permissionMode,
      setPermissionMode,
      permissionConfig,
      permissionStore,
      setPermissionRule,
      setPermissionScopeQuickAction,
      setPermissionGroupRule,
      pendingApproval,
      resolvePendingApproval,
      resolveApprovalCard,
      dismissSuggestionCard,
      updateSuggestionCardPlan,
      triggerSuggestionAction,
      dockMode,
      setDockMode,
      sessionId,
      sessions,
      runningSessionIds,
      createNewSession: handleCreateNewSession,
      switchSession: handleSwitchSession,
      renameSession,
      archiveSession: handleArchiveSession,
      restoreSession: handleRestoreSession,
      deleteSession: handleDeleteSession,
      messages,
      isProcessing,
      activeRuns: combinedActiveRuns,
      maxConcurrentRuns: AGENT_MAX_CONCURRENT_RUNS,
      sendMessage,
      stopRun,
      retryMessage,
      clearMessages,
      activeResultSummary,
      activeRepo,
      setActiveRepo,
      activeBranch,
      setActiveBranch,
      modelFilter,
      setModelFilter,
      globalActiveRuns,
      cancelGlobalRun,
    }),
    [
      config,
      profiles,
      activeProfileId,
      saveProfile,
      deleteProfile,
      selectProfile,
      toggleProfileEnabled,
      redactionOptions,
      permissionMode,
      setPermissionMode,
      permissionConfig,
      permissionStore,
      setPermissionRule,
      setPermissionScopeQuickAction,
      setPermissionGroupRule,
      pendingApproval,
      resolvePendingApproval,
      resolveApprovalCard,
      dismissSuggestionCard,
      updateSuggestionCardPlan,
      triggerSuggestionAction,
      dockMode,
      sessionId,
      sessions,
      runningSessionIds,
      handleCreateNewSession,
      handleSwitchSession,
      renameSession,
      handleArchiveSession,
      handleRestoreSession,
      handleDeleteSession,
      messages,
      isProcessing,
      combinedActiveRuns,
      sendMessage,
      stopRun,
      retryMessage,
      clearMessages,
      activeResultSummary,
      activeRepo,
      activeBranch,
      modelFilter,
      setModelFilter,
      globalActiveRuns,
      cancelGlobalRun,
    ]
  )

  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
}

export function useAgent(): AgentContextValue {
  const ctx = useContext(AgentContext)
  if (!ctx) throw new Error('useAgent must be used within AgentProvider')
  return ctx
}

export function useOptionalAgent(): AgentContextValue | null {
  return useContext(AgentContext)
}
