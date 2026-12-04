'use client'

import type React from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { tNow } from '@/lib/i18n/current'

import { applyToolExecutionSideEffects, type useOptionalRouter } from './agent-context-types'
import type { AgentRuntimePermissionConfig } from './permissions'
import { projectTurnTools } from './project-turn-tools'
import type { useOptionalSpotlight } from './spotlight-context'
import { formatConciseStashLabel } from './stash-audit-helper'
import { buildApprovalPreviewResolvers, type DeferredApprovalPayload, executeDeferredApprovalCalls, executeTurnBatchWithApproval } from './turn-tool-executor'
import type { AgentChatMessage, AgentPersistedApprovalCard } from './types'

export async function runResolveApprovalCard(params: {
  messageId: string
  approved: boolean
  selectedIds?: string[]
  messages: AgentChatMessage[]
  activeRepo: string
  permissionConfig: AgentRuntimePermissionConfig
  router: ReturnType<typeof useOptionalRouter>
  spotlightCtx: ReturnType<typeof useOptionalSpotlight>
  setMessages: React.Dispatch<React.SetStateAction<AgentChatMessage[]>>
}): Promise<void> {
  const { messageId, approved, selectedIds, messages, activeRepo, permissionConfig, router, spotlightCtx, setMessages } = params
  const targetMsg = messages.find((m) => m.id === messageId)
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
    selectedIds,
    execOptions: {
      permissionMode: 'skip_all',
      permissionConfig,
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
              ...(selectedIds ? { selectedIds } : {}),
              resultSummary,
              resolvedAt: Date.now(),
            },
          }
        : m
    )
  )
}

export async function runTriggerSuggestionAction(params: {
  messageId: string
  actionId: string
  messages: AgentChatMessage[]
  activeRepo: string
  sessionId: string
  permissionConfig: AgentRuntimePermissionConfig
  router: ReturnType<typeof useOptionalRouter>
  spotlightCtx: ReturnType<typeof useOptionalSpotlight>
  setMessages: React.Dispatch<React.SetStateAction<AgentChatMessage[]>>
  sendMessage: (prompt: string, repo?: string) => Promise<void>
}): Promise<void> {
  const { messageId, actionId, messages, activeRepo, sessionId, permissionConfig, router, spotlightCtx, setMessages, sendMessage } = params
  const targetMsg = messages.find((m) => m.id === messageId)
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
      permissionConfig,
      executeTool: toolSession.execute,
    })

    let deferredPayload: DeferredApprovalPayload | null = null
    const results = await executeTurnBatchWithApproval({
      calls: [{ toolName: action.toolName, parsedArgs: action.toolArgs ?? {} }],
      navigated: false,
      permissionConfig,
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
}
