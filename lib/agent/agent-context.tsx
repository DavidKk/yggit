'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { useNotification } from '@/components/notification/useNotification'
import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { extractRepoSlugFromPathname } from '@/lib/git/route-mode'
import { currentLocale } from '@/lib/i18n/current'
import { openEdgeSecret } from '@/lib/security/edge-vault'
import { buildSkillsSystemPrompt, extractSkillMatchContext, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { listSkills } from '@/lib/skills/storage'

import {
  type AgentContextValue,
  applyServerUiEffectsToSpotlight,
  DEFAULT_REDACTION_OPTIONS,
  loadStoredRedactionOptions,
  REDACTION_OPTIONS_STORAGE_KEY,
  resolveDispatchTransport,
  useOptionalPathname,
  useOptionalRouter,
} from './agent-context-types'
import { runResolveApprovalCard, runTriggerSuggestionAction } from './card-action-executors'
import { createAgentRunId, extractRepoHintFromLocation } from './chat-storage'
import { resolveModelBudgetTier } from './context-compaction'
import { cancelEdgeWorkerRun, isEdgeSharedWorkerSupported, startEdgeWorkerRun } from './edge-worker-sync'
import { executeClientAgentTurn } from './execute-agent-turn'
import {
  type AgentApprovalDecision,
  approveLocalServerRun,
  cancelLocalServerRun,
  type ClientServerPendingApproval,
  type ClientServerUiEffect,
  startLocalServerRun,
} from './local-server-sync'
import { formatReferencedUserMessage } from './message-reference'
import { runPageCapabilityAction } from './page-capability-executor'
import type { AgentRuntimeScope } from './permissions'
import { createRedactionSession } from './redact/engine'
import type { RedactionOptions, RedactionSession } from './redact/types'
import { useOptionalSpotlight } from './spotlight-context'
import { buildSteeredConversationHistory } from './steer-history'
import { resolveSystemPromptForConfig } from './system-prompts'
import type { AgentChatMessage, AgentDockMode, EphemeralAgentConfig } from './types'
import { type AgentSessionTarget, useAgentChatSync } from './use-agent-chat-sync'
import { useAgentPermissions } from './use-agent-permissions'
import { type ResolvedProfileSnapshot, useAgentProfiles } from './use-agent-profiles'
import { makeSessionScopeKey } from './use-agent-session-actions'
import { getWorkdeskContext } from './workdesk-context'
export { type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from './agent-context-types'

export const AgentContext = createContext<AgentContextValue | null>(null)

export function AgentProvider({ children, currentRepo }: { children: React.ReactNode; currentRepo?: string }) {
  const router = useOptionalRouter()
  const pathname = useOptionalPathname()
  const notify = useNotification()

  const {
    config,
    profiles,
    activeProfile,
    activeProfileId,
    modelFilter,
    readLoadedProfileSnapshot,
    ensureProfilesLoaded,
    setModelFilter,
    selectProfile,
    saveProfile,
    deleteProfile,
    toggleProfileEnabled,
  } = useAgentProfiles(pathname)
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
  const [dockMode, setDockMode] = useState<AgentDockMode>('collapsed')

  useEffect(() => {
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
  const clientAbortControllersRef = useRef<Map<string, AbortController>>(new Map())
  const supersededControllersRef = useRef<WeakSet<AbortController>>(new WeakSet())
  const dispatchSeqByScopeRef = useRef<Map<string, number>>(new Map())
  const clientTurnsInFlightRef = useRef<Set<string>>(new Set())

  const getScopeSeq = useCallback((scopeKey: string) => dispatchSeqByScopeRef.current.get(scopeKey) ?? 0, [])
  const bumpScopeSeq = useCallback((scopeKey: string) => {
    const next = (dispatchSeqByScopeRef.current.get(scopeKey) ?? 0) + 1
    dispatchSeqByScopeRef.current.set(scopeKey, next)
    return next
  }, [])
  const abortScopeController = useCallback((scopeKey: string) => {
    const ctrl = clientAbortControllersRef.current.get(scopeKey)
    if (ctrl) {
      supersededControllersRef.current.add(ctrl)
      ctrl.abort()
      clientAbortControllersRef.current.delete(scopeKey)
    }
  }, [])

  const applyServerUiEffects = useCallback(
    (effects: ClientServerUiEffect[]) => {
      applyServerUiEffectsToSpotlight(effects, spotlightCtx)
    },
    [spotlightCtx]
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
    setIsProcessing,
    beginLocalTurn,
    applyServerThread,
    applyEdgeWorkerThread,
    refreshServerThread,
    clearThread,
    messagesRef,
    serverActiveRun,
    edgeWorkerActiveRun,
    serverPendingApproval,
  } = useAgentChatSync(activeRepo, currentRepo, pathname, { onUiEffects: applyServerUiEffects })

  const handleCreateNewSession = useCallback(() => {
    createNewSession()
    redactionSessionRef.current = createRedactionSession()
    spotlightCtx?.clearSpotlight()
  }, [createNewSession, spotlightCtx])

  const handleSwitchSession = useCallback(
    (targetSessionId: string) => {
      if (targetSessionId === sessionId && messagesRef.current.length > 0) return
      switchSession(targetSessionId)
      redactionSessionRef.current = createRedactionSession()
      spotlightCtx?.clearSpotlight()
    },
    [sessionId, messagesRef, switchSession, spotlightCtx]
  )

  const handleArchiveSession = useCallback(
    (targetSessionId: string) => {
      const archivingActive = targetSessionId === sessionId
      archiveSession(targetSessionId)
      if (archivingActive) {
        redactionSessionRef.current = createRedactionSession()
        spotlightCtx?.clearSpotlight()
      }
    },
    [archiveSession, sessionId, spotlightCtx]
  )

  const handleRestoreSession = useCallback(
    (targetSessionId: string) => {
      restoreSession(targetSessionId)
      redactionSessionRef.current = createRedactionSession()
      spotlightCtx?.clearSpotlight()
    },
    [restoreSession, spotlightCtx]
  )

  const handleDeleteSession = useCallback(
    (targetSessionId: string) => {
      const deletingActive = targetSessionId === sessionId
      deleteSession(targetSessionId)
      if (deletingActive) {
        redactionSessionRef.current = createRedactionSession()
        spotlightCtx?.clearSpotlight()
      }
    },
    [deleteSession, sessionId, spotlightCtx]
  )

  const clearMessages = useCallback(() => {
    if (clientApprovalResolverRef.current) {
      const resolve = clientApprovalResolverRef.current
      clientApprovalResolverRef.current = null
      setClientPendingApproval(null)
      resolve(false)
    }
    for (const [scopeKey, ctrl] of clientAbortControllersRef.current.entries()) {
      supersededControllersRef.current.add(ctrl)
      ctrl.abort()
      clientAbortControllersRef.current.delete(scopeKey)
      bumpScopeSeq(scopeKey)
    }
    clientTurnsInFlightRef.current.clear()
    clearThread()
    redactionSessionRef.current = createRedactionSession()
    if (spotlightCtx) {
      spotlightCtx.clearSpotlight()
    }
  }, [bumpScopeSeq, clearThread, spotlightCtx])

  const executeAgentTurn = useCallback(
    async (
      updatedHistory: AgentChatMessage[],
      trimmed: string,
      initialAssistantId: string,
      repo: string,
      explicitRunId?: string,
      resolvedSnapshot?: ResolvedProfileSnapshot,
      turnTarget?: AgentSessionTarget
    ) => {
      const targetProj = turnTarget?.projectKey || chatProjectKey
      const targetSess = turnTarget?.sessionId || sessionId
      const targetScopeKey = makeSessionScopeKey(targetProj, targetSess)
      const abortController = new AbortController()
      clientAbortControllersRef.current.set(targetScopeKey, abortController)
      const isSuperseded = () => supersededControllersRef.current.has(abortController)
      const targetRef: AgentSessionTarget = { projectKey: targetProj, sessionId: targetSess }
      const effectiveConfig = resolvedSnapshot?.config ?? config
      const effectiveProfileId = resolvedSnapshot?.activeProfileId ?? activeProfileId
      const effectiveProfileName = resolvedSnapshot?.activeProfile?.name ?? activeProfile?.name
      const effectiveModelFilter = resolvedSnapshot?.modelFilter ?? modelFilter
      try {
        await executeClientAgentTurn({
          updatedHistory,
          trimmed,
          initialAssistantId,
          repo,
          explicitRunId,
          abortSignal: abortController.signal,
          sessionId: targetSess,
          config: effectiveConfig,
          activeProfileId: effectiveProfileId,
          activeProfileName: effectiveProfileName,
          modelFilter: effectiveModelFilter,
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
            if (!isSuperseded()) setIsProcessing(updater, targetRef)
          },
          spotlightCtx,
          router,
        })
      } finally {
        if (clientAbortControllersRef.current.get(targetScopeKey) === abortController) {
          clientAbortControllersRef.current.delete(targetScopeKey)
        }
        if (!isSuperseded()) {
          clientTurnsInFlightRef.current.delete(targetScopeKey)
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
    ]
  )

  const stopRun = useCallback(() => {
    const activeScopeKey = makeSessionScopeKey(chatProjectKey, sessionId)
    bumpScopeSeq(activeScopeKey)
    clientTurnsInFlightRef.current.delete(activeScopeKey)
    if (clientApprovalResolverRef.current) {
      const resolve = clientApprovalResolverRef.current
      clientApprovalResolverRef.current = null
      setClientPendingApproval(null)
      resolve(false)
    }
    abortScopeController(activeScopeKey)
    if (serverActiveRun && serverActiveRun.projectKey === chatProjectKey) {
      void cancelLocalServerRun(serverActiveRun.runId).then((cancelled) => {
        if (cancelled) void refreshServerThread(sessionId)
      })
    }
    if (edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === chatProjectKey) {
      cancelEdgeWorkerRun(edgeWorkerActiveRun.runId)
    }
  }, [abortScopeController, bumpScopeSeq, chatProjectKey, edgeWorkerActiveRun, refreshServerThread, serverActiveRun, sessionId])

  const resolveRepoTarget = useCallback(
    (repoPath?: string) => {
      const wdCtx = getWorkdeskContext()
      let repo = repoPath || getActiveAgentProject()?.repo || currentRepo || wdCtx?.repoIdentity || ''
      if (!repo && typeof window !== 'undefined') {
        repo = extractRepoSlugFromPathname(window.location.pathname)
      }
      return repo
    },
    [currentRepo]
  )

  const dispatchAgentTurn = useCallback(
    async (
      baseHistory: AgentChatMessage[],
      initialAssistantMessage: AgentChatMessage,
      promptForLlm: string,
      repo: string,
      dispatchOptions?: { steer?: boolean; dispatchSeq?: number; projectKey?: string; sessionId?: string }
    ) => {
      const targetProj = dispatchOptions?.projectKey || chatProjectKey
      const targetSess = dispatchOptions?.sessionId || sessionId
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
        return
      }
      const resolvedPrompt = resolveSystemPromptForConfig(resolvedSnapshot.config)
      const effectiveConfig: EphemeralAgentConfig = { ...resolvedSnapshot.config, systemPrompt: resolvedPrompt.content }
      const snapshotWithPrompt = { ...resolvedSnapshot, config: effectiveConfig }
      const effectiveProfileId = resolvedSnapshot.activeProfileId
      const { shouldTryServer, shouldTryEdgeWorker } = resolveDispatchTransport({
        config: effectiveConfig,
        modelFilter: resolvedSnapshot.modelFilter,
        chatMode,
        edgeWorkerSupported: isEdgeSharedWorkerSupported(),
      })

      if (isSteer) {
        if (!shouldTryServer && serverActiveRun && serverActiveRun.projectKey === targetProj) {
          void cancelLocalServerRun(serverActiveRun.runId)
        }
        if (!shouldTryEdgeWorker && edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === targetProj) {
          cancelEdgeWorkerRun(edgeWorkerActiveRun.runId)
        }
      }

      if (shouldTryServer || shouldTryEdgeWorker) {
        let extraSystemPrompt = ''
        try {
          const allSkills = await listSkills()
          const matched = matchSkillsForPrompt(promptForLlm, allSkills, extractSkillMatchContext(baseHistory))
          const tier = resolveModelBudgetTier(effectiveConfig)
          extraSystemPrompt = buildSkillsSystemPrompt(matched, tier === 'compact' ? 'compact' : 'full')
        } catch {
          // Ignore skill lookup failure
        }
        if (expectedSeq !== getScopeSeq(targetScopeKey)) {
          return
        }

        if (shouldTryServer) {
          const serverRes = await startLocalServerRun({
            projectKey: targetProj,
            messages: [...baseHistory, assistantWithIds],
            assistantMsgId: assistantWithIds.id,
            config: effectiveConfig,
            profileId: effectiveProfileId || undefined,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
            permissionMode: permissionConfigRef.current.mode,
            permissionConfig: permissionConfigRef.current,
            sessionId: targetSess,
            runId,
            steer: isSteer,
          })
          if (expectedSeq !== getScopeSeq(targetScopeKey)) {
            if (serverRes && serverRes.ok) {
              void cancelLocalServerRun(serverRes.runId)
            }
            return
          }
          if (serverRes && serverRes.ok) {
            clientTurnsInFlightRef.current.delete(targetScopeKey)
            applyServerThread(serverRes.thread)
            return
          }
          if (serverRes && !serverRes.ok && serverRes.conflict) {
            clientTurnsInFlightRef.current.delete(targetScopeKey)
            await refreshServerThread(targetSess)
            return
          }
        } else if (shouldTryEdgeWorker) {
          let edgeConfig = effectiveConfig
          if (!effectiveConfig.apiKey && effectiveConfig.hasApiKey) {
            const ephemeralKey = await openEdgeSecret(effectiveProfileId).catch(() => null)
            if (ephemeralKey) {
              edgeConfig = { ...effectiveConfig, apiKey: ephemeralKey }
            }
          }
          if (expectedSeq !== getScopeSeq(targetScopeKey)) {
            return
          }
          const edgeRes = await startEdgeWorkerRun({
            projectKey: targetProj,
            messages: [...baseHistory, assistantWithIds],
            assistantMsgId: assistantWithIds.id,
            config: edgeConfig,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
            sessionId: targetSess,
            runId,
            steer: isSteer,
            locale: currentLocale(),
          })
          if (expectedSeq !== getScopeSeq(targetScopeKey)) {
            if (edgeRes && edgeRes.ok) {
              cancelEdgeWorkerRun(edgeRes.thread.activeRun?.runId || assistantWithIds.id)
            }
            return
          }
          if (edgeRes && edgeRes.ok) {
            clientTurnsInFlightRef.current.delete(targetScopeKey)
            applyEdgeWorkerThread(edgeRes.thread)
            return
          }
          if (edgeRes && !edgeRes.ok && edgeRes.conflict && edgeRes.thread) {
            clientTurnsInFlightRef.current.delete(targetScopeKey)
            applyEdgeWorkerThread(edgeRes.thread)
            return
          }
        }
      }

      if (expectedSeq !== getScopeSeq(targetScopeKey)) {
        return
      }
      beginLocalTurn(repo, [...baseHistory, assistantWithIds], assistantWithIds.id, targetSess)
      await executeAgentTurn(baseHistory, promptForLlm, assistantWithIds.id, repo, runId, snapshotWithPrompt, {
        projectKey: targetProj,
        sessionId: targetSess,
      })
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
      serverActiveRun,
      edgeWorkerActiveRun,
      applyServerThread,
      applyEdgeWorkerThread,
      refreshServerThread,
      beginLocalTurn,
      executeAgentTurn,
    ]
  )

  const sendMessage = useCallback(
    async (userText: string, repoPath?: string, options?: { quotedMessage?: AgentChatMessage['quotedMessage'] }) => {
      const trimmed = userText.trim()
      if (!trimmed && !options?.quotedMessage?.content) return

      const turnProjectKey = chatProjectKey
      const turnSessionId = sessionId
      const turnScopeKey = makeSessionScopeKey(turnProjectKey, turnSessionId)
      const clientInFlight = clientTurnsInFlightRef.current.has(turnScopeKey)
      const isActiveRun = isProcessing || clientInFlight
      const canSteerActiveRun =
        clientInFlight ||
        clientAbortControllersRef.current.has(turnScopeKey) ||
        Boolean(serverActiveRun && serverActiveRun.projectKey === turnProjectKey) ||
        Boolean(edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === turnProjectKey)
      if (isActiveRun && !canSteerActiveRun) return

      const dispatchSeq = bumpScopeSeq(turnScopeKey)
      if (isActiveRun) {
        if (clientApprovalResolverRef.current) {
          const resolve = clientApprovalResolverRef.current
          clientApprovalResolverRef.current = null
          setClientPendingApproval(null)
          resolve(false)
        }
        abortScopeController(turnScopeKey)
      }

      const repo = resolveRepoTarget(repoPath)
      const runId = createAgentRunId()
      const userMsgId = `msg_${Date.now()}`
      const userMessage: AgentChatMessage = {
        id: userMsgId,
        role: 'user',
        content: trimmed,
        sessionId: turnSessionId,
        runId,
        ...(options?.quotedMessage ? { quotedMessage: options.quotedMessage } : {}),
        createdAt: Date.now(),
      }

      const assistantMsgId = `msg_${Date.now() + 1}`
      const initialAssistantMessage: AgentChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        sessionId: turnSessionId,
        runId,
        isStreaming: true,
        createdAt: Date.now() + 1,
      }

      const updatedHistory = isActiveRun ? buildSteeredConversationHistory(messagesRef.current, userMessage) : [...messagesRef.current, userMessage]
      messagesRef.current = updatedHistory
      clientTurnsInFlightRef.current.add(turnScopeKey)
      const promptForLlm = formatReferencedUserMessage(trimmed, userMessage.quotedMessage)
      await dispatchAgentTurn(updatedHistory, initialAssistantMessage, promptForLlm, repo, {
        steer: isActiveRun,
        dispatchSeq,
        projectKey: turnProjectKey,
        sessionId: turnSessionId,
      })
    },
    [isProcessing, serverActiveRun, edgeWorkerActiveRun, chatProjectKey, sessionId, messagesRef, resolveRepoTarget, dispatchAgentTurn, bumpScopeSeq, abortScopeController]
  )

  const retryMessage = useCallback(
    async (assistantMsgId?: string) => {
      const currentMessages = messagesRef.current
      if (isProcessing || currentMessages.length === 0) return

      const targetIndex = assistantMsgId ? currentMessages.findIndex((m) => m.id === assistantMsgId) : currentMessages.length - 1
      if (targetIndex < 0) return

      let userIndex = -1
      for (let i = targetIndex; i >= 0; i -= 1) {
        if (currentMessages[i]?.role === 'user') {
          userIndex = i
          break
        }
      }
      if (userIndex < 0) return

      const userMsg = currentMessages[userIndex]
      const baseHistory = currentMessages.slice(0, userIndex + 1)
      const runId = createAgentRunId()
      const nextAssistantId = `msg_${Date.now() + 1}`
      const initialAssistantMessage: AgentChatMessage = {
        id: nextAssistantId,
        role: 'assistant',
        content: '',
        sessionId,
        runId,
        isStreaming: true,
        createdAt: Date.now() + 1,
      }

      const targetRepo = resolveRepoTarget()
      await dispatchAgentTurn(baseHistory, initialAssistantMessage, formatReferencedUserMessage(userMsg.content, userMsg.quotedMessage), targetRepo)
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
        await approveLocalServerRun(serverPendingApproval.runId, serverPendingApproval.id, approved)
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
    async (messageId: string, approved: boolean, options?: { selectedIds?: string[] }) => {
      await runResolveApprovalCard({
        messageId,
        approved,
        selectedIds: options?.selectedIds,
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

  const triggerSuggestionAction = useCallback(
    async (messageId: string, actionId: string, projectValue?: string, options?: { selectedIds?: string[]; branchFilter?: Record<string, unknown>; selectedBranch?: string }) => {
      const card = messagesRef.current.find((message) => message.id === messageId)?.suggestionCard
      if (card?.actions.some((action) => action.id === actionId && action.kind === 'open_page_capability')) {
        if (!router) return
        const source = { projectKey: chatProjectKey, sessionId }
        await runPageCapabilityAction({
          card,
          actionId,
          projectValue,
          navigate: (path) => router.push(path),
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
          updateMessage: (update) =>
            setMessages(
              (previous) =>
                previous.map((message) =>
                  message.id === messageId && message.suggestionCard?.id === card.id && message.suggestionCard.status === 'active' ? update(message) : message
                ),
              source
            ),
        })
        return
      }
      await runTriggerSuggestionAction({
        messageId,
        actionId,
        selectedIds: options?.selectedIds,
        branchFilter: options?.branchFilter,
        selectedBranch: options?.selectedBranch,
        messages: messagesRef.current,
        activeRepo,
        sessionId,
        permissionConfig: permissionConfigRef.current,
        router,
        spotlightCtx,
        setMessages,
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
      sendMessage,
      stopRun,
      retryMessage,
      clearMessages,
      activeResultSummary,
      activeRepo,
      activeBranch,
      modelFilter,
      setModelFilter,
    ]
  )

  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
}

export function useAgent(): AgentContextValue {
  const ctx = useContext(AgentContext)
  if (!ctx) {
    throw new Error('useAgent must be used within AgentProvider')
  }
  return ctx
}

export function useOptionalAgent(): AgentContextValue | null {
  return useContext(AgentContext)
}
