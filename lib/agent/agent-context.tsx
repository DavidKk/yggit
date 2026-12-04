'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { extractRepoSlugFromPathname } from '@/lib/git/route-mode'
import { currentLocale } from '@/lib/i18n/current'
import { openEdgeSecret } from '@/lib/security/edge-vault'
import { buildSkillsSystemPrompt, extractSkillMatchContext, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { listSkills } from '@/lib/skills/storage'
import { type ThemePreference, writeStoredTheme } from '@/lib/theme'
import type { SpotlightTarget } from '@/services/git/agent-impact'

import { type AgentContextValue, DEFAULT_REDACTION_OPTIONS, useOptionalPathname, useOptionalRouter } from './agent-context-types'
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
import { isModelAllowed } from './model-filter'
import type { AgentRuntimeScope } from './permissions'
import { createRedactionSession } from './redact/engine'
import type { RedactionOptions, RedactionSession } from './redact/types'
import { type AgentCodeAnnotation, type AgentSidebarAnnotation, useOptionalSpotlight } from './spotlight-context'
import { buildSteeredConversationHistory } from './steer-history'
import { AGENT_PRESETS, type AgentChatMessage, type AgentDockMode } from './types'
import { useAgentChatSync } from './use-agent-chat-sync'
import { useAgentPermissions } from './use-agent-permissions'
import { type ResolvedProfileSnapshot, useAgentProfiles } from './use-agent-profiles'
import { getWorkdeskContext } from './workdesk-context'
export { type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from './agent-context-types'

export const AgentContext = createContext<AgentContextValue | null>(null)

const REDACTION_OPTIONS_STORAGE_KEY = 'yggit.agent.redaction-options.v1'

export function AgentProvider({ children, currentRepo }: { children: React.ReactNode; currentRepo?: string }) {
  const router = useOptionalRouter()
  const pathname = useOptionalPathname()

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
    try {
      const raw = localStorage.getItem(REDACTION_OPTIONS_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<RedactionOptions>
        if (parsed && typeof parsed === 'object') {
          setRedactionOptions({
            enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_REDACTION_OPTIONS.enabled,
            categories: {
              secrets: typeof parsed.categories?.secrets === 'boolean' ? parsed.categories.secrets : DEFAULT_REDACTION_OPTIONS.categories.secrets,
              pii: typeof parsed.categories?.pii === 'boolean' ? parsed.categories.pii : DEFAULT_REDACTION_OPTIONS.categories.pii,
              network: typeof parsed.categories?.network === 'boolean' ? parsed.categories.network : DEFAULT_REDACTION_OPTIONS.categories.network,
              custom: typeof parsed.categories?.custom === 'boolean' ? parsed.categories.custom : DEFAULT_REDACTION_OPTIONS.categories.custom,
            },
            customWords: Array.isArray(parsed.customWords) ? parsed.customWords : DEFAULT_REDACTION_OPTIONS.customWords,
            allowList: Array.isArray(parsed.allowList) ? parsed.allowList : DEFAULT_REDACTION_OPTIONS.allowList,
          })
        }
      }
    } catch {
      // Keep default redaction options when storage is unavailable.
    }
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
  const clientAbortControllerRef = useRef<AbortController | null>(null)
  const supersededControllersRef = useRef<WeakSet<AbortController>>(new WeakSet())
  const dispatchSeqRef = useRef(0)
  const clientTurnInFlightRef = useRef(false)

  const applyServerUiEffects = useCallback(
    (effects: ClientServerUiEffect[]) => {
      for (const eff of effects) {
        if (eff.tool === 'spotlight_commits' && Array.isArray(eff.args.targets)) {
          spotlightCtx?.setSpotlightTargets(eff.args.targets as SpotlightTarget[])
        } else if (eff.tool === 'yggit_mark_sidebar_items' && Array.isArray(eff.args.targets)) {
          spotlightCtx?.setSidebarSpotlightTargets?.(eff.args.targets as AgentSidebarAnnotation[])
        } else if (eff.tool === 'inspect_code_issue' && spotlightCtx) {
          spotlightCtx.setCodeAnnotation({
            file: String(eff.args.file || ''),
            startLine: Number(eff.args.startLine) || 1,
            endLine: eff.args.endLine ? Number(eff.args.endLine) : undefined,
            commitHash: eff.args.commitHash ? String(eff.args.commitHash) : undefined,
            title: eff.args.title ? String(eff.args.title) : undefined,
            message: String(eff.args.message || ''),
            severity: 'agent',
            author: 'Git Agent',
          } satisfies AgentCodeAnnotation)
        } else if (eff.tool === 'set_ui_theme' && typeof eff.args.theme === 'string') {
          writeStoredTheme(eff.args.theme as ThemePreference)
        }
      }
    },
    [spotlightCtx]
  )

  const {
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
      switchSession(targetSessionId)
      redactionSessionRef.current = createRedactionSession()
      spotlightCtx?.clearSpotlight()
    },
    [switchSession, spotlightCtx]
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
    if (clientAbortControllerRef.current) {
      supersededControllersRef.current.add(clientAbortControllerRef.current)
      clientAbortControllerRef.current.abort()
      clientAbortControllerRef.current = null
    }
    clientTurnInFlightRef.current = false
    dispatchSeqRef.current += 1
    clearThread()
    redactionSessionRef.current = createRedactionSession()
    if (spotlightCtx) {
      spotlightCtx.clearSpotlight()
    }
  }, [clearThread, spotlightCtx])

  const executeAgentTurn = useCallback(
    async (updatedHistory: AgentChatMessage[], trimmed: string, initialAssistantId: string, repo: string, explicitRunId?: string, resolvedSnapshot?: ResolvedProfileSnapshot) => {
      const abortController = new AbortController()
      clientAbortControllerRef.current = abortController
      const isSuperseded = () => supersededControllersRef.current.has(abortController)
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
          sessionId,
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
            if (!isSuperseded()) setMessages(updater)
          },
          setActiveResultSummary: (updater) => {
            if (!isSuperseded()) setActiveResultSummary(updater)
          },
          setIsProcessing: (updater) => {
            if (!isSuperseded()) setIsProcessing(updater)
          },
          spotlightCtx,
          router,
        })
      } finally {
        if (clientAbortControllerRef.current === abortController) {
          clientAbortControllerRef.current = null
        }
        if (!isSuperseded()) {
          clientTurnInFlightRef.current = false
        }
      }
    },
    [config, activeProfileId, activeProfile?.name, redactionOptions, spotlightCtx, modelFilter, router, sessionId, setMessages, setActiveResultSummary, setIsProcessing]
  )

  const stopRun = useCallback(() => {
    dispatchSeqRef.current += 1
    clientTurnInFlightRef.current = false
    if (clientApprovalResolverRef.current) {
      const resolve = clientApprovalResolverRef.current
      clientApprovalResolverRef.current = null
      setClientPendingApproval(null)
      resolve(false)
    }
    if (clientAbortControllerRef.current) {
      clientAbortControllerRef.current.abort()
      clientAbortControllerRef.current = null
    }
    if (serverActiveRun && serverActiveRun.projectKey === chatProjectKey) {
      void cancelLocalServerRun(serverActiveRun.runId).then((cancelled) => {
        if (cancelled) void refreshServerThread()
      })
    }
    if (edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === chatProjectKey) {
      cancelEdgeWorkerRun(edgeWorkerActiveRun.runId)
    }
  }, [serverActiveRun, edgeWorkerActiveRun, chatProjectKey, refreshServerThread])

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
      dispatchOptions?: { steer?: boolean; dispatchSeq?: number }
    ) => {
      const expectedSeq = dispatchOptions?.dispatchSeq ?? dispatchSeqRef.current
      const isSteer = Boolean(dispatchOptions?.steer)
      const runId = initialAssistantMessage.runId || createAgentRunId()
      const assistantWithIds: AgentChatMessage = {
        ...initialAssistantMessage,
        sessionId: initialAssistantMessage.sessionId || sessionId,
        runId,
      }
      const baseHistoryForLlm = (() => {
        if (!promptForLlm || baseHistory.length === 0) return baseHistory
        const lastIdx = baseHistory.length - 1
        const lastMsg = baseHistory[lastIdx]
        if (lastMsg?.role === 'user' && lastMsg.content !== promptForLlm) {
          const copy = [...baseHistory]
          copy[lastIdx] = { ...lastMsg, content: promptForLlm }
          return copy
        }
        return baseHistory
      })()
      const resolvedSnapshot = readLoadedProfileSnapshot() ?? (await ensureProfilesLoaded())
      if (expectedSeq !== dispatchSeqRef.current) {
        return
      }
      const effectiveConfig = resolvedSnapshot.config
      const effectiveProfileId = resolvedSnapshot.activeProfileId
      const effectiveModelFilter = resolvedSnapshot.modelFilter
      const isBrowserOnly = effectiveConfig.provider === 'browser-ai' || effectiveConfig.provider === 'browser-local'
      const isAllowed = isModelAllowed(effectiveConfig.model, effectiveModelFilter)
      const shouldTryServer = !isBrowserOnly && isAllowed && chatMode === 'local'
      const shouldTryEdgeWorker = !isBrowserOnly && isAllowed && chatMode === 'edge' && !AGENT_PRESETS[effectiveConfig.provider]?.isCli && isEdgeSharedWorkerSupported()

      if (isSteer) {
        if (!shouldTryServer && serverActiveRun && serverActiveRun.projectKey === chatProjectKey) {
          void cancelLocalServerRun(serverActiveRun.runId)
        }
        if (!shouldTryEdgeWorker && edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === chatProjectKey) {
          cancelEdgeWorkerRun(edgeWorkerActiveRun.runId)
        }
      }

      if (shouldTryServer || shouldTryEdgeWorker) {
        let extraSystemPrompt = ''
        try {
          const allSkills = await listSkills()
          const matched = matchSkillsForPrompt(promptForLlm, allSkills, extractSkillMatchContext(baseHistoryForLlm))
          const tier = resolveModelBudgetTier(effectiveConfig)
          extraSystemPrompt = buildSkillsSystemPrompt(matched, tier === 'compact' ? 'compact' : 'full')
        } catch {
          // Ignore skill lookup failure
        }
        if (expectedSeq !== dispatchSeqRef.current) {
          return
        }

        if (shouldTryServer) {
          const serverRes = await startLocalServerRun({
            projectKey: chatProjectKey,
            messages: [...baseHistoryForLlm, assistantWithIds],
            assistantMsgId: assistantWithIds.id,
            config: effectiveConfig,
            profileId: effectiveProfileId || undefined,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
            permissionMode: permissionConfigRef.current.mode,
            permissionConfig: permissionConfigRef.current,
            sessionId,
            runId,
            steer: isSteer,
          })
          if (expectedSeq !== dispatchSeqRef.current) {
            if (serverRes && serverRes.ok) {
              void cancelLocalServerRun(serverRes.runId)
            }
            return
          }
          if (serverRes && serverRes.ok) {
            clientTurnInFlightRef.current = false
            applyServerThread(serverRes.thread)
            return
          }
          if (serverRes && !serverRes.ok && serverRes.conflict) {
            clientTurnInFlightRef.current = false
            await refreshServerThread()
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
          if (expectedSeq !== dispatchSeqRef.current) {
            return
          }
          const edgeRes = await startEdgeWorkerRun({
            projectKey: chatProjectKey,
            messages: [...baseHistoryForLlm, assistantWithIds],
            assistantMsgId: assistantWithIds.id,
            config: edgeConfig,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
            sessionId,
            runId,
            steer: isSteer,
            locale: currentLocale(),
          })
          if (expectedSeq !== dispatchSeqRef.current) {
            if (edgeRes && edgeRes.ok) {
              cancelEdgeWorkerRun(edgeRes.thread.activeRun?.runId || assistantWithIds.id)
            }
            return
          }
          if (edgeRes && edgeRes.ok) {
            clientTurnInFlightRef.current = false
            applyEdgeWorkerThread(edgeRes.thread)
            return
          }
          if (edgeRes && !edgeRes.ok && edgeRes.conflict && edgeRes.thread) {
            clientTurnInFlightRef.current = false
            applyEdgeWorkerThread(edgeRes.thread)
            return
          }
        }
      }

      if (expectedSeq !== dispatchSeqRef.current) {
        return
      }
      beginLocalTurn(repo, [...baseHistory, assistantWithIds], assistantWithIds.id)
      await executeAgentTurn(baseHistoryForLlm, promptForLlm, assistantWithIds.id, repo, runId, resolvedSnapshot)
    },
    [
      chatMode,
      chatProjectKey,
      sessionId,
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
    async (userText: string, repoPath?: string, options?: { quotedMessage?: AgentChatMessage['quotedMessage']; llmPrompt?: string }) => {
      const trimmed = userText.trim()
      if (!trimmed) return

      const isActiveRun = isProcessing || clientTurnInFlightRef.current
      const canSteerActiveRun =
        clientTurnInFlightRef.current ||
        Boolean(clientAbortControllerRef.current) ||
        Boolean(serverActiveRun && serverActiveRun.projectKey === chatProjectKey) ||
        Boolean(edgeWorkerActiveRun && edgeWorkerActiveRun.projectKey === chatProjectKey)
      if (isActiveRun && !canSteerActiveRun) return

      const dispatchSeq = (dispatchSeqRef.current += 1)
      if (isActiveRun) {
        if (clientApprovalResolverRef.current) {
          const resolve = clientApprovalResolverRef.current
          clientApprovalResolverRef.current = null
          setClientPendingApproval(null)
          resolve(false)
        }
        if (clientAbortControllerRef.current) {
          supersededControllersRef.current.add(clientAbortControllerRef.current)
          clientAbortControllerRef.current.abort()
          clientAbortControllerRef.current = null
        }
      }

      const repo = resolveRepoTarget(repoPath)
      const runId = createAgentRunId()
      const userMsgId = `msg_${Date.now()}`
      const userMessage: AgentChatMessage = {
        id: userMsgId,
        role: 'user',
        content: trimmed,
        sessionId,
        runId,
        ...(options?.quotedMessage ? { quotedMessage: options.quotedMessage } : {}),
        createdAt: Date.now(),
      }

      const assistantMsgId = `msg_${Date.now() + 1}`
      const initialAssistantMessage: AgentChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        sessionId,
        runId,
        isStreaming: true,
        createdAt: Date.now() + 1,
      }

      const updatedHistory = isActiveRun ? buildSteeredConversationHistory(messagesRef.current, userMessage) : [...messagesRef.current, userMessage]
      messagesRef.current = updatedHistory
      clientTurnInFlightRef.current = true
      const promptForLlm = options?.llmPrompt?.trim() || trimmed
      await dispatchAgentTurn(updatedHistory, initialAssistantMessage, promptForLlm, repo, { steer: isActiveRun, dispatchSeq })
    },
    [isProcessing, serverActiveRun, edgeWorkerActiveRun, chatProjectKey, sessionId, messagesRef, resolveRepoTarget, dispatchAgentTurn]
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
      await dispatchAgentTurn(baseHistory, initialAssistantMessage, userMsg.content, targetRepo)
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
    async (messageId: string, actionId: string) => {
      await runTriggerSuggestionAction({
        messageId,
        actionId,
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
    [activeRepo, messagesRef, router, sendMessage, sessionId, setMessages, spotlightCtx]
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
