'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { getDriverMode } from '@/lib/git/driver'
import { extractRepoSlugFromPathname } from '@/lib/git/route-mode'
import { currentLocale, tNow } from '@/lib/i18n/current'
import { openEdgeSecret } from '@/lib/security/edge-vault'
import { buildSkillsSystemPrompt, extractSkillMatchContext, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { listSkills } from '@/lib/skills/storage'
import { type ThemePreference, writeStoredTheme } from '@/lib/theme'
import type { SpotlightTarget } from '@/services/git/agent-impact'

import { type AgentContextValue, applyToolExecutionSideEffects, DEFAULT_REDACTION_OPTIONS, useOptionalPathname, useOptionalRouter } from './agent-context-types'
import { createAgentRunId, extractRepoHintFromLocation } from './chat-storage'
import { resolveModelBudgetTier } from './context-compaction'
import { isEdgeSharedWorkerSupported, startEdgeWorkerRun } from './edge-worker-sync'
import { executeClientAgentTurn } from './execute-agent-turn'
import { type AgentApprovalDecision, approveLocalServerRun, type ClientServerPendingApproval, type ClientServerUiEffect, startLocalServerRun } from './local-server-sync'
import { isModelAllowed } from './model-filter'
import type { AgentRuntimeScope } from './permissions'
import { projectTurnTools } from './project-turn-tools'
import { createRedactionSession } from './redact/engine'
import type { RedactionOptions, RedactionSession } from './redact/types'
import { type AgentCodeAnnotation, type AgentSidebarAnnotation, useOptionalSpotlight } from './spotlight-context'
import { formatConciseStashLabel } from './stash-audit-helper'
import { buildApprovalPreviewResolvers, type DeferredApprovalPayload, executeDeferredApprovalCalls, executeTurnBatchWithApproval } from './turn-tool-executor'
import { AGENT_PRESETS, type AgentChatMessage, type AgentDockMode, type AgentPersistedApprovalCard } from './types'
import { useAgentChatSync } from './use-agent-chat-sync'
import { useAgentPermissions } from './use-agent-permissions'
import { useAgentProfiles } from './use-agent-profiles'
import { getWorkdeskContext } from './workdesk-context'
export { type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from './agent-context-types'

export const AgentContext = createContext<AgentContextValue | null>(null)

const REDACTION_OPTIONS_STORAGE_KEY = 'yggit.agent.redaction-options.v1'

export function AgentProvider({ children, currentRepo }: { children: React.ReactNode; currentRepo?: string }) {
  const router = useOptionalRouter()
  const pathname = useOptionalPathname()

  const { config, profiles, activeProfile, activeProfileId, modelFilter, setModelFilter, selectProfile, saveProfile, deleteProfile, toggleProfileEnabled } =
    useAgentProfiles(pathname)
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
    clearThread()
    redactionSessionRef.current = createRedactionSession()
    if (spotlightCtx) {
      spotlightCtx.clearSpotlight()
    }
  }, [clearThread, spotlightCtx])

  const executeAgentTurn = useCallback(
    async (updatedHistory: AgentChatMessage[], trimmed: string, initialAssistantId: string, repo: string, explicitRunId?: string) => {
      await executeClientAgentTurn({
        updatedHistory,
        trimmed,
        initialAssistantId,
        repo,
        explicitRunId,
        sessionId,
        config,
        activeProfileId,
        activeProfileName: activeProfile?.name,
        modelFilter,
        redactionOptions,
        redactionSession: redactionSessionRef.current,
        permissionConfig: permissionConfigRef.current,
        clientApprovalResolverRef,
        setClientPendingApproval,
        setMessages,
        setActiveResultSummary,
        setIsProcessing,
        spotlightCtx,
        router,
      })
    },
    [config, activeProfileId, activeProfile?.name, redactionOptions, spotlightCtx, modelFilter, router, sessionId, setMessages, setActiveResultSummary, setIsProcessing]
  )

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
    async (baseHistory: AgentChatMessage[], initialAssistantMessage: AgentChatMessage, promptForLlm: string, repo: string) => {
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
      const isBrowserOnly = config.provider === 'browser-ai' || config.provider === 'browser-local'
      const isAllowed = isModelAllowed(config.model, modelFilter)
      const shouldTryServer = !isBrowserOnly && isAllowed && chatMode === 'local'
      const shouldTryEdgeWorker = !isBrowserOnly && isAllowed && chatMode === 'edge' && !AGENT_PRESETS[config.provider]?.isCli && isEdgeSharedWorkerSupported()

      if (shouldTryServer || shouldTryEdgeWorker) {
        let extraSystemPrompt = ''
        try {
          const allSkills = await listSkills()
          const matched = matchSkillsForPrompt(promptForLlm, allSkills, extractSkillMatchContext(baseHistoryForLlm))
          const tier = resolveModelBudgetTier(config)
          extraSystemPrompt = buildSkillsSystemPrompt(matched, tier === 'compact' ? 'compact' : 'full')
        } catch {
          // Ignore skill lookup failure
        }

        if (shouldTryServer) {
          const serverRes = await startLocalServerRun({
            projectKey: chatProjectKey,
            messages: [...baseHistoryForLlm, assistantWithIds],
            assistantMsgId: assistantWithIds.id,
            config,
            profileId: activeProfileId || undefined,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
            permissionMode: permissionConfigRef.current.mode,
            permissionConfig: permissionConfigRef.current,
            sessionId,
            runId,
          })
          if (serverRes && serverRes.ok) {
            applyServerThread(serverRes.thread)
            return
          }
          if (serverRes && !serverRes.ok && serverRes.conflict) {
            await refreshServerThread()
            return
          }
        } else if (shouldTryEdgeWorker) {
          let effectiveConfig = config
          if (!config.apiKey && config.hasApiKey) {
            const ephemeralKey = await openEdgeSecret(activeProfileId).catch(() => null)
            if (ephemeralKey) {
              effectiveConfig = { ...config, apiKey: ephemeralKey }
            }
          }
          const edgeRes = await startEdgeWorkerRun({
            projectKey: chatProjectKey,
            messages: [...baseHistoryForLlm, assistantWithIds],
            assistantMsgId: assistantWithIds.id,
            config: effectiveConfig,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
            sessionId,
            runId,
            locale: currentLocale(),
          })
          if (edgeRes && edgeRes.ok) {
            applyEdgeWorkerThread(edgeRes.thread)
            return
          }
          if (edgeRes && !edgeRes.ok && edgeRes.conflict && edgeRes.thread) {
            applyEdgeWorkerThread(edgeRes.thread)
            return
          }
        }
      }

      beginLocalTurn(repo, [...baseHistory, assistantWithIds], assistantWithIds.id)
      await executeAgentTurn(baseHistoryForLlm, promptForLlm, assistantWithIds.id, repo, runId)
    },
    [
      chatMode,
      chatProjectKey,
      sessionId,
      config,
      modelFilter,
      activeProfileId,
      activeBranch,
      redactionOptions,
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
      if (!trimmed || isProcessing) return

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

      const updatedHistory = [...messagesRef.current, userMessage]
      const promptForLlm = options?.llmPrompt?.trim() || trimmed
      await dispatchAgentTurn(updatedHistory, initialAssistantMessage, promptForLlm, repo)
    },
    [isProcessing, sessionId, messagesRef, resolveRepoTarget, dispatchAgentTurn]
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
      const targetMsg = messagesRef.current.find((m) => m.id === messageId)
      const card = targetMsg?.approvalCard
      if (!card || card.status !== 'pending') return

      if (!approved) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId && m.approvalCard
              ? {
                  ...m,
                  approvalCard: {
                    ...m.approvalCard,
                    status: 'rejected',
                    resolvedAt: Date.now(),
                    resultSummary: tNow('gitAgent.approvalCardRejectedNote') || 'Cancelled by user.',
                  },
                }
              : m
          )
        )
        return
      }

      const mode = getDriverMode()
      const cardSession = projectTurnTools(mode, card.repo || activeRepo, false)
      const allowedNames = new Set(cardSession.definitions.map((d) => d.function.name))
      const results = await executeDeferredApprovalCalls({
        calls: card.calls,
        selectedIds: options?.selectedIds,
        execOptions: {
          permissionMode: 'skip_all',
          permissionConfig: permissionConfigRef.current,
          approved: true,
        },
        executeCall: async (call, _idx, execOpts) => {
          const toolExec = await cardSession.execute(call.toolName, call.parsedArgs, card.approval.id, allowedNames, execOpts)
          applyToolExecutionSideEffects({ toolExec, mode, router, spotlightCtx })
          return toolExec
        },
      })

      const allOk = results.every((r) => r.ok)
      const candidateLabels = new Map((card.approval.stashCandidates ?? []).map((c) => [c.id, formatConciseStashLabel(c.subject, c.sourceBranch, c.id)]))
      const summaries: string[] = []
      for (const r of results) {
        const resObj = r.result && typeof r.result === 'object' ? (r.result as Record<string, unknown>) : null
        if (resObj && Array.isArray(resObj.droppedNames)) {
          const names = (resObj.droppedNames as string[]).filter(Boolean)
          summaries.push(names.length > 0 ? `${names.length}: ${names.join(' · ')}` : '')
        } else if (resObj && Array.isArray(resObj.deletedNames)) {
          const names = (resObj.deletedNames as string[]).filter(Boolean)
          summaries.push(names.length > 0 ? `${names.length}: ${names.join(' · ')}` : '')
        } else if (resObj && Array.isArray(resObj.droppedIds)) {
          const names = (resObj.droppedIds as string[]).map((id) => candidateLabels.get(id) ?? id)
          summaries.push(names.length > 0 ? `${names.length}: ${names.join(' · ')}` : '')
        } else if (!r.ok && typeof r.result === 'string') {
          summaries.push(r.result)
        } else if (resObj && typeof resObj.message === 'string') {
          summaries.push(resObj.message)
        }
      }
      const fallbackSummary = allOk ? tNow('gitAgent.approvalCardStatusApproved') || 'Executed' : tNow('gitAgent.approvalCardStatusError') || 'Execution failed'
      const resultSummary = summaries.filter(Boolean).join(' · ') || fallbackSummary

      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId && m.approvalCard
            ? {
                ...m,
                approvalCard: {
                  ...m.approvalCard,
                  status: allOk ? 'approved' : 'error',
                  ...(options?.selectedIds ? { selectedIds: options.selectedIds } : {}),
                  resultSummary,
                  resolvedAt: Date.now(),
                },
              }
            : m
        )
      )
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
      const targetMsg = messagesRef.current.find((m) => m.id === messageId)
      const card = targetMsg?.suggestionCard
      const action = card?.actions.find((a) => a.id === actionId)
      if (!card || !action || card.status === 'triggered') return

      setMessages((prev) =>
        prev.map((m) => (m.id === messageId && m.suggestionCard ? { ...m, suggestionCard: { ...m.suggestionCard, status: 'triggered', triggeredActionId: actionId } } : m))
      )

      if (action.kind === 'send_prompt' && action.prompt) {
        await sendMessage(action.prompt, activeRepo)
        return
      }

      if (action.kind === 'invoke_tool' && action.toolName) {
        const mode = getDriverMode()
        const toolSession = projectTurnTools(mode, activeRepo, false)
        const allowedNames = new Set(toolSession.definitions.map((d) => d.function.name))
        if (!allowedNames.has(action.toolName)) return

        const { resolveStashPreview, resolveBranchPreview } = buildApprovalPreviewResolvers({
          allowedToolNames: allowedNames,
          traceId: card.id,
          permissionConfig: permissionConfigRef.current,
          executeTool: toolSession.execute,
        })

        let deferredPayload: DeferredApprovalPayload | null = null
        const results = await executeTurnBatchWithApproval({
          calls: [{ toolName: action.toolName, parsedArgs: action.toolArgs ?? {} }],
          navigated: false,
          permissionConfig: permissionConfigRef.current,
          resolveStashPreview,
          resolveBranchPreview,
          onDeferApproval: (payload) => {
            deferredPayload = payload
          },
          executeCall: async (call, _idx, execOpts) => {
            const toolExec = await toolSession.execute(call.toolName, call.parsedArgs, card.id, allowedNames, execOpts)
            applyToolExecutionSideEffects({ toolExec, mode, router, spotlightCtx })
            return toolExec
          },
        })

        const followUpId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        if (deferredPayload) {
          const payload = deferredPayload as DeferredApprovalPayload
          const deferredCard: AgentPersistedApprovalCard = {
            approval: payload.approval,
            calls: payload.calls,
            repo: activeRepo || undefined,
            status: 'pending',
          }
          setMessages((prev) => [
            ...prev,
            {
              id: followUpId,
              role: 'assistant',
              content: tNow('gitAgent.approvalCardPrompt') || 'Please confirm the operation in the card below.',
              approvalCard: deferredCard,
              sessionId: targetMsg?.sessionId || sessionId,
              isStreaming: false,
              createdAt: Date.now(),
            },
          ])
        } else {
          const first = results[0]
          const resObj = first?.result && typeof first.result === 'object' ? (first.result as Record<string, unknown>) : null
          const summary =
            (resObj && typeof resObj.message === 'string' && resObj.message) ||
            (resObj && typeof resObj.summary === 'string' && resObj.summary) ||
            (typeof first?.result === 'string' && first.result) ||
            action.label
          setMessages((prev) => [
            ...prev,
            {
              id: followUpId,
              role: 'assistant',
              content: summary,
              sessionId: targetMsg?.sessionId || sessionId,
              isStreaming: false,
              isError: !first?.ok || undefined,
              createdAt: Date.now(),
            },
          ])
        }
      }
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
