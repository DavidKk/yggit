'use client'

import type React from 'react'
import { useCallback, useMemo } from 'react'

import type { useNotification } from '@/components/notification/useNotification'

import type { AgentContextValue, useOptionalRouter } from './agent-context-types'
import { dispatchSuggestionAction, runResolveApprovalCard } from './card-action-executors'
import { type AgentApprovalDecision, approveLocalServerRun, type ClientServerPendingApproval } from './local-server-sync'
import type { AgentRuntimePermissionConfig } from './permissions'
import type { SpotlightContextValue } from './spotlight-context'
import type { AgentChatMessage, AgentProjectGroupingCardData } from './types'
import type { AgentSessionTarget } from './use-agent-chat-sync'

export function useAgentApprovalAndCardActions(params: {
  serverPendingApproval: (ClientServerPendingApproval & { runId: string; projectKey: string; sessionId?: string }) | null
  clientPendingApproval: ClientServerPendingApproval | null
  setClientPendingApproval: React.Dispatch<React.SetStateAction<ClientServerPendingApproval | null>>
  clientApprovalResolverRef: React.MutableRefObject<((decision: AgentApprovalDecision) => void) | null>
  messagesRef: React.MutableRefObject<AgentChatMessage[]>
  activeRepo: string
  chatProjectKey: string
  sessionId: string
  permissionConfigRef: React.MutableRefObject<AgentRuntimePermissionConfig>
  router: ReturnType<typeof useOptionalRouter>
  spotlightCtx: SpotlightContextValue | null
  notify: ReturnType<typeof useNotification>
  setMessages: (updater: React.SetStateAction<AgentChatMessage[]>, target?: AgentSessionTarget) => void
  sendMessage: AgentContextValue['sendMessage']
}) {
  const {
    serverPendingApproval,
    clientPendingApproval,
    setClientPendingApproval,
    clientApprovalResolverRef,
    messagesRef,
    activeRepo,
    chatProjectKey,
    sessionId,
    permissionConfigRef,
    router,
    spotlightCtx,
    notify,
    setMessages,
    sendMessage,
  } = params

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
  }, [clientPendingApproval, serverPendingApproval])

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
    [clientApprovalResolverRef, serverPendingApproval, setClientPendingApproval]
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
    [activeRepo, messagesRef, permissionConfigRef, router, setMessages, spotlightCtx]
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
    [
      activeRepo,
      chatProjectKey,
      clientApprovalResolverRef,
      messagesRef,
      notify,
      permissionConfigRef,
      router,
      sendMessage,
      serverPendingApproval,
      sessionId,
      setClientPendingApproval,
      setMessages,
      spotlightCtx,
    ]
  )

  return {
    pendingApproval,
    resolvePendingApproval,
    resolveApprovalCard,
    dismissSuggestionCard,
    updateSuggestionCardPlan,
    triggerSuggestionAction,
  }
}
