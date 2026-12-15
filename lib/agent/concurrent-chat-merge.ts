import type { GitDriverMode } from '@/lib/git/driver'
import { currentLocale, tNow } from '@/lib/i18n/current'
import { openEdgeSecret } from '@/lib/security/edge-vault'
import { buildSkillsSystemPrompt, collectSkillDependentToolNames, extractSkillMatchContext, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { listSkills } from '@/lib/skills/storage'

import { resolveDispatchTransport } from './agent-context-types'
import { type AgentChatRunState, loadAgentChatSnapshot, publishAgentChatThread } from './chat-storage'
import { resolveModelBudgetTier } from './context-compaction'
import type { EdgeStoredAgentThread } from './edge-idb'
import { cancelEdgeWorkerRun, isEdgeSharedWorkerSupported, startEdgeWorkerRun } from './edge-worker-sync'
import {
  type AgentApprovalDecision,
  cancelLocalServerRun,
  type ClientServerPendingApproval,
  type ClientServerThreadPayload,
  type ClientServerUiEffect,
  startLocalServerRun,
} from './local-server-sync'
import type { ModelFilterOptions } from './model-filter'
import { hasNewerTurnMessagesAfter } from './navigation-cards'
import type { AgentPermissionMode, AgentRuntimePermissionConfig } from './permissions'
import type { RedactionOptions } from './redact/types'
import { type AgentSessionSnapshot, deriveAgentSessionTitle, listStoredAgentSessions, upsertStoredAgentSession } from './session-history'
import { finalizeStreamingChatMessages, shouldAcceptExternalThreadUpdate } from './steer-history'
import { type AgentWorkspaceScope } from './tool-scope'
import type { AgentChatMessage, EphemeralAgentConfig } from './types'
import { AGENT_MAX_CONCURRENT_RUNS } from './types'
import { extractMessagesSessionId } from './use-agent-session-actions'

export interface ExternalThreadRunRecordLike {
  runId: string
  projectKey?: string
  status: string
  startedAt: number
  updatedAt?: number
  title?: string
  phaseLabel?: string
  modelLabel?: string
  executionMode?: 'foreground' | 'background_detached'
  pendingApproval?: ClientServerPendingApproval | null
  uiEffects?: ClientServerUiEffect[]
}

export interface ExternalThreadPayloadLike {
  projectKey: string
  sessionId?: string
  seq: number
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  activeRun: ExternalThreadRunRecordLike | null
  activeRuns?: Record<string, ExternalThreadRunRecordLike>
}

export interface ClientActiveServerRunEntry {
  scopeKey: string
  projectKey: string
  sessionId: string
  runId: string
  title?: string
  phaseLabel?: string
  modelLabel?: string
  status: 'running' | 'awaiting_approval'
  executionMode?: 'foreground' | 'background_detached'
  startedAt: number
  pendingApproval?: ClientServerPendingApproval | null
  uiEffects?: ClientServerUiEffect[]
}

/** Extract all non-terminal (`running` | `awaiting_approval`) run entries from a server or worker thread payload. */
export function extractNonTerminalServerRunsFromPayload(
  payload: Pick<ExternalThreadPayloadLike, 'projectKey' | 'activeRun' | 'activeRuns'>,
  params: { scopeKey: string; sessionId: string }
): ClientActiveServerRunEntry[] {
  const candidates: ExternalThreadRunRecordLike[] = []
  const mapEntries = Object.values(payload.activeRuns ?? {})
  if (mapEntries.length > 0) {
    candidates.push(...mapEntries)
  } else if (payload.activeRun) {
    candidates.push(payload.activeRun)
  }

  return candidates
    .filter((rec): rec is ExternalThreadRunRecordLike & { status: 'running' | 'awaiting_approval' } => rec.status === 'running' || rec.status === 'awaiting_approval')
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((rec) => ({
      scopeKey: params.scopeKey,
      projectKey: payload.projectKey,
      sessionId: params.sessionId,
      runId: rec.runId,
      title: rec.title,
      phaseLabel: rec.phaseLabel,
      modelLabel: rec.modelLabel,
      status: rec.status,
      executionMode: rec.executionMode,
      startedAt: rec.startedAt,
      pendingApproval: rec.pendingApproval,
      uiEffects: rec.uiEffects,
    }))
}

/** Replace only entries belonging to `scopeKey` while keeping active runs for other sessions intact. */
export function reconcileServerActiveRuns(
  prev: ClientActiveServerRunEntry[],
  params: { scopeKey: string; activeEntries: ClientActiveServerRunEntry[] }
): ClientActiveServerRunEntry[] {
  const others = prev.filter((item) => item.scopeKey !== params.scopeKey)
  return [...others, ...params.activeEntries]
}

/** Collect any unseen UI effects across `activeRuns` and `activeRun` without triggering duplicates. */
export function collectUnseenUiEffectsFromPayload(payload: Pick<ExternalThreadPayloadLike, 'activeRun' | 'activeRuns'>, appliedEffectIds: Set<string>): ClientServerUiEffect[] {
  const effects: ClientServerUiEffect[] = []
  const collect = (list?: ClientServerUiEffect[]) => {
    if (!list?.length) return
    for (const eff of list) {
      if (appliedEffectIds.has(eff.id)) continue
      appliedEffectIds.add(eff.id)
      effects.push(eff)
    }
  }
  for (const rec of Object.values(payload.activeRuns ?? {})) {
    collect(rec?.uiEffects)
  }
  collect(payload.activeRun?.uiEffects)
  return effects
}

/** Check whether a new concurrent turn can be dispatched for the current session scope. */
export function canDispatchConcurrentTurn(params: { serverActiveCount: number; clientInFlightCount: number; routingMode?: 'auto' | 'new' | 'steer' }): boolean {
  if (params.routingMode === 'steer') return true
  return params.serverActiveCount + params.clientInFlightCount < AGENT_MAX_CONCURRENT_RUNS
}

/** Build optimistic user + assistant placeholder messages sharing a canonical `runId`. */
export function buildConcurrentTurnMessages(params: {
  content: string
  sessionId: string
  runId: string
  quotedMessage?: AgentChatMessage['quotedMessage']
  scopeKey?: string
  scopeLabel?: string
  now?: number
}): {
  userMessage: AgentChatMessage
  assistantMessage: AgentChatMessage
} {
  const ts = params.now ?? Date.now()
  return {
    userMessage: {
      id: `${params.runId}_u`,
      role: 'user',
      content: params.content,
      sessionId: params.sessionId,
      runId: params.runId,
      ...(params.scopeKey ? { scopeKey: params.scopeKey } : {}),
      ...(params.scopeLabel ? { scopeLabel: params.scopeLabel } : {}),
      ...(params.quotedMessage ? { quotedMessage: params.quotedMessage } : {}),
      createdAt: ts,
    },
    assistantMessage: {
      id: params.runId,
      role: 'assistant',
      content: '',
      sessionId: params.sessionId,
      runId: params.runId,
      ...(params.scopeKey ? { scopeKey: params.scopeKey } : {}),
      ...(params.scopeLabel ? { scopeLabel: params.scopeLabel } : {}),
      isStreaming: true,
      createdAt: ts + 1,
    },
  }
}

/**
 * Attempt background dispatch via Node.js server (LOCAL) or SharedWorker (EDGE).
 * Returns `true` if remote handling finished or aborted cleanly, or `false` to fall back to client turn execution.
 */
export async function tryDispatchRemoteAgentTurn(params: {
  targetProj: string
  targetSess: string
  targetScopeKey: string
  expectedSeq: number
  getScopeSeq: (scopeKey: string) => number
  baseHistory: AgentChatMessage[]
  assistantWithIds: AgentChatMessage
  promptForLlm: string
  repo: string
  workspaceScope?: AgentWorkspaceScope
  activeBranch?: string
  effectiveConfig: EphemeralAgentConfig
  effectiveProfileId?: string
  modelFilter: ModelFilterOptions
  chatMode: GitDriverMode
  redactionOptions: RedactionOptions
  permissionMode: AgentPermissionMode
  permissionConfig: AgentRuntimePermissionConfig
  runId: string
  isSteer: boolean
  routingMode?: 'auto' | 'new' | 'steer'
  targetRunId?: string
  quotedMessageRunId?: string
  serverActiveRun: { projectKey: string; runId: string } | null
  edgeWorkerActiveRun: { projectKey: string; runId: string } | null
  onCleanupClientInFlight: (runId: string) => void
  onApplyServerThread: (thread: ClientServerThreadPayload) => void
  onApplyEdgeWorkerThread: (thread: EdgeStoredAgentThread) => void
  onRefreshServerThread: (sessionId?: string) => Promise<void>
  onLimitReached: () => void
}): Promise<boolean> {
  const { shouldTryServer, shouldTryEdgeWorker } = resolveDispatchTransport({
    config: params.effectiveConfig,
    modelFilter: params.modelFilter,
    chatMode: params.chatMode,
    edgeWorkerSupported: isEdgeSharedWorkerSupported(),
  })

  if (params.isSteer) {
    if (!shouldTryServer && params.serverActiveRun && params.serverActiveRun.projectKey === params.targetProj) {
      void cancelLocalServerRun(params.targetRunId || params.serverActiveRun.runId)
    }
    if (!shouldTryEdgeWorker && params.edgeWorkerActiveRun && params.edgeWorkerActiveRun.projectKey === params.targetProj) {
      cancelEdgeWorkerRun(params.edgeWorkerActiveRun.runId)
    }
  }

  if (!shouldTryServer && !shouldTryEdgeWorker) {
    return false
  }

  let extraSystemPrompt = ''
  let matchedSkillTools: string[] = []
  try {
    const allSkills = await listSkills()
    const matched = matchSkillsForPrompt(params.promptForLlm, allSkills, {
      ...extractSkillMatchContext(params.baseHistory),
      workspaceScope: params.workspaceScope,
    })
    const tier = resolveModelBudgetTier(params.effectiveConfig)
    extraSystemPrompt = buildSkillsSystemPrompt(matched, tier === 'compact' ? 'compact' : 'full')
    matchedSkillTools = collectSkillDependentToolNames(matched)
  } catch {
    // Ignore skill lookup failure
  }
  if (params.expectedSeq !== params.getScopeSeq(params.targetScopeKey)) {
    params.onCleanupClientInFlight(params.runId)
    return true
  }

  if (shouldTryServer) {
    const serverRes = await startLocalServerRun({
      projectKey: params.targetProj,
      messages: [...params.baseHistory, params.assistantWithIds],
      assistantMsgId: params.assistantWithIds.id,
      config: params.effectiveConfig,
      profileId: params.effectiveProfileId || undefined,
      repo: params.repo,
      ...(params.workspaceScope ? { workspaceScope: params.workspaceScope } : {}),
      ...(matchedSkillTools.length > 0 ? { matchedSkillTools } : {}),
      branch: params.activeBranch || undefined,
      redactionOptions: params.redactionOptions,
      extraSystemPrompt: extraSystemPrompt || undefined,
      permissionMode: params.permissionMode,
      permissionConfig: params.permissionConfig,
      sessionId: params.targetSess,
      runId: params.runId,
      steer: params.isSteer,
      mode: params.routingMode ?? (params.isSteer ? 'steer' : 'auto'),
      targetRunId: params.targetRunId,
      quotedMessageRunId: params.quotedMessageRunId,
    })
    if (params.expectedSeq !== params.getScopeSeq(params.targetScopeKey)) {
      params.onCleanupClientInFlight(params.runId)
      if (serverRes && serverRes.ok) {
        void cancelLocalServerRun(serverRes.runId)
      }
      return true
    }
    if (serverRes && serverRes.ok) {
      params.onCleanupClientInFlight(params.runId)
      params.onApplyServerThread(serverRes.thread)
      return true
    }
    if (serverRes && !serverRes.ok && (serverRes.conflict || serverRes.limitReached)) {
      params.onCleanupClientInFlight(params.runId)
      if (serverRes.limitReached) {
        params.onLimitReached()
      }
      await params.onRefreshServerThread(params.targetSess)
      return true
    }
    return false
  }

  let edgeConfig = params.effectiveConfig
  if (!params.effectiveConfig.apiKey && params.effectiveConfig.hasApiKey && params.effectiveProfileId) {
    const ephemeralKey = await openEdgeSecret(params.effectiveProfileId).catch(() => null)
    if (ephemeralKey) {
      edgeConfig = { ...params.effectiveConfig, apiKey: ephemeralKey }
    }
  }
  if (params.expectedSeq !== params.getScopeSeq(params.targetScopeKey)) {
    params.onCleanupClientInFlight(params.runId)
    return true
  }
  const edgeRes = await startEdgeWorkerRun({
    projectKey: params.targetProj,
    messages: [...params.baseHistory, params.assistantWithIds],
    assistantMsgId: params.assistantWithIds.id,
    config: edgeConfig,
    repo: params.repo,
    branch: params.activeBranch || undefined,
    redactionOptions: params.redactionOptions,
    extraSystemPrompt: extraSystemPrompt || undefined,
    sessionId: params.targetSess,
    runId: params.runId,
    steer: params.isSteer,
    locale: currentLocale(),
  })
  if (params.expectedSeq !== params.getScopeSeq(params.targetScopeKey)) {
    params.onCleanupClientInFlight(params.runId)
    if (edgeRes && edgeRes.ok) {
      cancelEdgeWorkerRun(edgeRes.thread.activeRun?.runId || params.assistantWithIds.id)
    }
    return true
  }
  if (edgeRes && edgeRes.ok) {
    params.onCleanupClientInFlight(params.runId)
    params.onApplyEdgeWorkerThread(edgeRes.thread)
    return true
  }
  if (edgeRes && !edgeRes.ok && edgeRes.conflict && edgeRes.thread) {
    params.onCleanupClientInFlight(params.runId)
    params.onApplyEdgeWorkerThread(edgeRes.thread)
    return true
  }
  return false
}

export function formatConcurrentLimitNotice(): string {
  return tNow('gitAgent.concurrentLimitReached')
}

const CLIENT_STEER_STRONG_CUES_RE =
  /^(?:停一下|算了|取消|别查了?|不用查了?|不要查|改查|把刚才)|^(?:stop|cancel|abort|never\s*mind|instead)\b|^(?:等下|等等)[，,\s]+(?:刚才|上面|那个|别|不用|只)/i
const CLIENT_FOLLOWUP_CUES_RE = /(?:刚才那个|上面那个|那条检查|那次检查|推送的结果|分组结果|上次结果)/i

/** Lightweight synchronous client-side 4-tier turn classifier matching server routing rules. */
export function classifyClientTurnIntent(params: {
  prompt: string
  explicitMode?: 'auto' | 'new' | 'steer'
  explicitTargetRunId?: string
  quotedMessageRunId?: string
  activeRuns: ClientActiveServerRunEntry[]
  messages: AgentChatMessage[]
}): { decision: 'new_topic' | 'steer_active' | 'followup_completed'; targetRunId?: string } {
  if (params.explicitMode === 'new') return { decision: 'new_topic' }
  const targetId = params.explicitTargetRunId || params.quotedMessageRunId
  if (params.explicitMode === 'steer' && params.activeRuns.length > 0) {
    const matched = (targetId && params.activeRuns.find((r) => r.runId === targetId)?.runId) || params.activeRuns[0].runId
    return { decision: 'steer_active', targetRunId: matched }
  }
  if (targetId && params.activeRuns.some((r) => r.runId === targetId)) {
    return { decision: 'steer_active', targetRunId: targetId }
  }
  if (targetId && params.messages.some((m) => m.role === 'assistant' && !m.isStreaming && m.runId === targetId)) {
    return { decision: 'followup_completed', targetRunId: targetId }
  }
  const trimmed = params.prompt.trim()
  if (params.activeRuns.length === 1 && CLIENT_STEER_STRONG_CUES_RE.test(trimmed)) {
    return { decision: 'steer_active', targetRunId: params.activeRuns[0].runId }
  }
  if (params.activeRuns.length === 0 && CLIENT_FOLLOWUP_CUES_RE.test(trimmed)) {
    const lastCompleted = [...params.messages].reverse().find((m) => m.role === 'assistant' && !m.isStreaming && m.runId)
    if (lastCompleted?.runId) return { decision: 'followup_completed', targetRunId: lastCompleted.runId }
  }
  return { decision: 'new_topic' }
}

/** Build isolated client LLM history excluding in-flight sibling runs and injecting follow-up context if needed. */
export function buildClientConcurrentHistory(messages: AgentChatMessage[], params: { activeSiblingRunIds: Set<string>; parentTaskRunId?: string }): AgentChatMessage[] {
  const filtered = messages.filter((m) => !m.runId || !params.activeSiblingRunIds.has(m.runId))
  if (!params.parentTaskRunId || filtered.length === 0) return filtered
  const referenced = filtered.filter((m) => m.role === 'assistant' && m.runId === params.parentTaskRunId && m.content?.trim()).slice(-1)[0]
  if (!referenced) return filtered
  const cardNote = referenced.suggestionCard?.title ? ` (Card: ${referenced.suggestionCard.title})` : ''
  const contextNote: AgentChatMessage = {
    id: `ctx_followup_${Date.now()}`,
    role: 'system',
    content: `[Follow-up Task Context]\nThe user is following up on completed run ${params.parentTaskRunId}${cardNote}.\nSummary: ${referenced.content.slice(0, 600)}`,
    createdAt: Date.now(),
  }
  const lastIdx = filtered.length - 1
  return filtered[lastIdx]?.role === 'user' ? [...filtered.slice(0, lastIdx), contextNote, filtered[lastIdx]] : [...filtered, contextNote]
}

/** Replace only the active assistant step placeholder in-place so sibling concurrent turns remain intact. */
export function spliceClientStepAdvance(
  prevMessages: AgentChatMessage[],
  params: {
    prevAssistantId: string
    assistantCompleted: AgentChatMessage
    toolMessages: AgentChatMessage[]
    nextAssistantPlaceholder: AgentChatMessage
  }
): AgentChatMessage[] {
  const idx = prevMessages.findIndex((m) => m.id === params.prevAssistantId)
  const replacement = [params.assistantCompleted, ...params.toolMessages, params.nextAssistantPlaceholder]
  if (idx < 0) return [...prevMessages, ...replacement]
  return [...prevMessages.slice(0, idx), ...replacement, ...prevMessages.slice(idx + 1)]
}

/** Finalize streaming flags only for messages matching `runId` (preserving sibling live client runs). */
export function finalizeClientMessagesForRun(messages: AgentChatMessage[], runId?: string): AgentChatMessage[] {
  return messages.map((m) => (m.isStreaming && (!runId || m.runId === runId || m.id === runId) ? { ...m, isStreaming: false } : m))
}

/** Append a trailing completion pushback message if newer user/turn messages arrived after `assistantMsgId`. */
export function appendTrailingPushbackIfNeeded(
  messages: AgentChatMessage[],
  params: { assistantMsgId: string; runId: string; completedMessagePatch: Partial<AgentChatMessage> }
): AgentChatMessage[] {
  if (!hasNewerTurnMessagesAfter(messages, params.assistantMsgId, params.runId)) {
    return messages
  }
  const finishedMsg = messages.find((m) => m.id === params.assistantMsgId)
  const contentText = typeof params.completedMessagePatch.content === 'string' ? params.completedMessagePatch.content : finishedMsg?.content || ''
  const summary =
    contentText
      .split('\n')
      .find((line) => line.trim())
      ?.slice(0, 120) || contentText.slice(0, 120)
  return [
    ...messages,
    {
      id: `${params.assistantMsgId}_push_${Date.now()}`,
      role: 'assistant',
      content: contentText,
      parentTaskRunId: params.runId,
      quotedMessage: {
        id: params.assistantMsgId,
        role: 'assistant',
        runId: params.runId,
        content: summary,
      },
      createdAt: Date.now(),
      ...completedMessagePatch(params.completedMessagePatch),
    },
  ]
}

function completedMessagePatch(patch: Partial<AgentChatMessage>): Partial<AgentChatMessage> {
  return patch
}

/** Build next client history + step messages for a multi-step tool round. */
export function buildClientStepTransition(params: {
  prevAssistantId: string
  nextAssistantId: string
  toolCalls: AgentChatMessage['tool_calls']
  toolMessages: AgentChatMessage[]
  sessionId: string
  runId: string
  traceId: string
  detached: boolean
  history: AgentChatMessage[]
}): {
  nextHistory: AgentChatMessage[]
  applyMessages: (prev: AgentChatMessage[]) => AgentChatMessage[]
} {
  const assistantCompleted: AgentChatMessage = {
    id: params.prevAssistantId,
    role: 'assistant',
    content: '',
    tool_calls: params.toolCalls,
    sessionId: params.sessionId,
    runId: params.runId,
    executionMode: params.detached ? 'background_detached' : undefined,
    traceId: params.traceId,
    isStreaming: false,
  }
  const nextAssistantPlaceholder: AgentChatMessage = {
    id: params.nextAssistantId,
    role: 'assistant',
    content: '',
    sessionId: params.sessionId,
    runId: params.runId,
    executionMode: params.detached ? 'background_detached' : undefined,
    traceId: params.traceId,
    isStreaming: true,
    statusTool: { name: '__synthesizing__' },
    createdAt: Date.now(),
  }
  return {
    nextHistory: [...params.history, assistantCompleted, ...params.toolMessages],
    applyMessages: (prev) =>
      spliceClientStepAdvance(prev, {
        prevAssistantId: params.prevAssistantId,
        assistantCompleted,
        toolMessages: params.toolMessages,
        nextAssistantPlaceholder,
      }),
  }
}

/** Resolve routing mode, targeted runId, and parent context for an incoming `sendMessage` call. */
export function resolveClientSendPlan(params: {
  prompt: string
  explicitMode?: 'auto' | 'new' | 'steer'
  explicitTargetRunId?: string
  quotedMessageRunId?: string
  clientInFlightCount: number
  serverActiveCount: number
  config: EphemeralAgentConfig
  modelFilter: ModelFilterOptions
  chatMode: GitDriverMode
  activeRuns: ClientActiveServerRunEntry[]
  messages: AgentChatMessage[]
}): {
  allowed: boolean
  singleSlotClientOnly: boolean
  resolvedRoutingMode: 'auto' | 'new' | 'steer'
  resolvedTargetRunId?: string
  resolvedParentTaskRunId?: string
} {
  const edgeSupported = isEdgeSharedWorkerSupported()
  const transportHint = resolveDispatchTransport({
    config: params.config,
    modelFilter: params.modelFilter,
    chatMode: params.chatMode,
    edgeWorkerSupported: edgeSupported,
  })
  const singleSlotClientOnly =
    params.clientInFlightCount > 0 &&
    params.serverActiveCount === 0 &&
    !transportHint.shouldTryServer &&
    !transportHint.shouldTryEdgeWorker &&
    params.chatMode === 'edge' &&
    !edgeSupported
  const clientRouting =
    !singleSlotClientOnly && !transportHint.shouldTryServer
      ? classifyClientTurnIntent({
          prompt: params.prompt,
          explicitMode: params.explicitMode,
          explicitTargetRunId: params.explicitTargetRunId,
          quotedMessageRunId: params.quotedMessageRunId,
          activeRuns: params.activeRuns,
          messages: params.messages,
        })
      : null
  const resolvedRoutingMode: 'auto' | 'new' | 'steer' = params.explicitMode ?? (singleSlotClientOnly ? 'steer' : clientRouting?.decision === 'steer_active' ? 'steer' : 'auto')
  const resolvedTargetRunId = params.explicitTargetRunId ?? (clientRouting?.decision === 'steer_active' ? clientRouting.targetRunId : undefined)
  const resolvedParentTaskRunId = clientRouting?.decision === 'followup_completed' ? clientRouting.targetRunId : undefined
  const allowed = canDispatchConcurrentTurn({
    serverActiveCount: params.serverActiveCount,
    clientInFlightCount: params.clientInFlightCount,
    routingMode: resolvedRoutingMode,
  })
  return { allowed, singleSlotClientOnly, resolvedRoutingMode, resolvedTargetRunId, resolvedParentTaskRunId }
}

/** Cancel server and Edge SharedWorker active run(s) scoped by optional `targetRunId`. */
export function cancelRemoteActiveRuns(params: {
  targetRunId?: string
  chatProjectKey: string
  sessionId: string
  activeServerRuns: ClientActiveServerRunEntry[]
  serverActiveRun: { runId: string } | null
  edgeWorkerActiveRun: { projectKey: string; runId: string } | null
  onRefreshServerThread: (sessionId?: string) => Promise<void>
}): void {
  if (params.targetRunId) {
    if (params.activeServerRuns.some((r) => r.runId === params.targetRunId) || params.serverActiveRun?.runId === params.targetRunId) {
      void cancelLocalServerRun(params.targetRunId).then((cancelled) => {
        if (cancelled) void params.onRefreshServerThread(params.sessionId)
      })
    }
    if (params.edgeWorkerActiveRun?.runId === params.targetRunId) {
      cancelEdgeWorkerRun(params.targetRunId)
    }
    return
  }
  const runIdsToCancel = params.activeServerRuns.length > 0 ? params.activeServerRuns.map((r) => r.runId) : params.serverActiveRun ? [params.serverActiveRun.runId] : []
  for (const rId of runIdsToCancel) {
    void cancelLocalServerRun(rId).then((cancelled) => {
      if (cancelled) void params.onRefreshServerThread(params.sessionId)
    })
  }
  if (params.edgeWorkerActiveRun && params.edgeWorkerActiveRun.projectKey === params.chatProjectKey) {
    cancelEdgeWorkerRun(params.edgeWorkerActiveRun.runId)
  }
}

/** Reconcile pending approval items for a single `(projectKey, sessionId)` scope. */
export function reconcileScopePendingApprovals(
  prev: Array<ClientServerPendingApproval & { runId: string; projectKey: string; sessionId?: string }>,
  params: { projectKey: string; sessionId: string; activeEntries: ClientActiveServerRunEntry[] }
): Array<ClientServerPendingApproval & { runId: string; projectKey: string; sessionId?: string }> {
  const rest = prev.filter((item) => item.projectKey !== params.projectKey || (item.sessionId || 'default') !== params.sessionId)
  const awaitingEntries = params.activeEntries
    .filter((item): item is ClientActiveServerRunEntry & { pendingApproval: ClientServerPendingApproval } => Boolean(item.status === 'awaiting_approval' && item.pendingApproval))
    .map((item) => ({ ...item.pendingApproval, runId: item.runId, projectKey: params.projectKey, sessionId: params.sessionId }))
  return awaitingEntries.length > 0 ? [...rest, ...awaitingEntries] : rest
}

/** Collect unique session IDs that currently have active local, server, client, or worker runs. */
export function collectRunningSessionIdsForProject(params: {
  chatProjectKey: string
  localRuns: Iterable<{ projectKey: string; sessionId?: string }>
  serverRuns: ClientActiveServerRunEntry[]
  clientRuns: ClientActiveServerRunEntry[]
  edgeWorkerRun: { projectKey: string; sessionId?: string } | null
}): string[] {
  const ids = new Set<string>()
  for (const run of params.localRuns) {
    if (run.projectKey === params.chatProjectKey && run.sessionId) ids.add(run.sessionId)
  }
  for (const entry of params.serverRuns) {
    if (entry.projectKey === params.chatProjectKey && entry.sessionId) ids.add(entry.sessionId)
  }
  for (const entry of params.clientRuns) {
    if (entry.projectKey === params.chatProjectKey && entry.sessionId) ids.add(entry.sessionId)
  }
  if (params.edgeWorkerRun?.projectKey === params.chatProjectKey && params.edgeWorkerRun.sessionId) {
    ids.add(params.edgeWorkerRun.sessionId)
  }
  return Array.from(ids)
}

/** Collect sibling in-flight run IDs in the same scope and isolate client history cleanly. */
export function buildIsolatedHistoryForClientTurn(params: {
  controllers: Map<string, { scopeKey: string; controller: AbortController }>
  scopeKey: string
  runId: string
  baseHistory: AgentChatMessage[]
  parentTaskRunId?: string
}): AgentChatMessage[] {
  const siblingIds = new Set<string>()
  for (const [rId, entry] of params.controllers.entries()) {
    if (entry.scopeKey === params.scopeKey && rId !== params.runId) siblingIds.add(rId)
  }
  return buildClientConcurrentHistory(params.baseHistory, {
    activeSiblingRunIds: siblingIds,
    parentTaskRunId: params.parentTaskRunId,
  })
}

/** Reject any pending client interactive approval resolver cleanly. */
export function rejectPendingClientApproval(
  resolverRef: { current: ((decision: AgentApprovalDecision) => void) | null },
  setPending: (next: ClientServerPendingApproval | null) => void
): void {
  if (!resolverRef.current) return
  const resolve = resolverRef.current
  resolverRef.current = null
  setPending(null)
  resolve(false)
}

/** Synchronously determine if remote server or Edge SharedWorker transport should be attempted. */
export function shouldAttemptRemoteDispatch(config: EphemeralAgentConfig, modelFilter: ModelFilterOptions, chatMode: GitDriverMode): boolean {
  const t = resolveDispatchTransport({ config, modelFilter, chatMode, edgeWorkerSupported: isEdgeSharedWorkerSupported() })
  return t.shouldTryServer || t.shouldTryEdgeWorker
}

/** Attempt remote server/worker dispatch synchronously checked by transport, or steer remote runs cleanly. */
export async function maybeDispatchRemoteOrSteer(params: Parameters<typeof tryDispatchRemoteAgentTurn>[0]): Promise<boolean> {
  const transport = resolveDispatchTransport({
    config: params.effectiveConfig,
    modelFilter: params.modelFilter,
    chatMode: params.chatMode,
    edgeWorkerSupported: isEdgeSharedWorkerSupported(),
  })
  if (transport.shouldTryServer || transport.shouldTryEdgeWorker) {
    return tryDispatchRemoteAgentTurn(params)
  }
  if (params.isSteer) {
    if (params.serverActiveRun && params.serverActiveRun.projectKey === params.targetProj) {
      void cancelLocalServerRun(params.targetRunId || params.serverActiveRun.runId)
    }
    if (params.edgeWorkerActiveRun && params.edgeWorkerActiveRun.projectKey === params.targetProj) {
      cancelEdgeWorkerRun(params.edgeWorkerActiveRun.runId)
    }
  }
  return false
}

/** Recover archived session messages when the active snapshot is empty or belongs to another session. */
export function recoverArchivedSessionSnapshot(params: {
  projectKey: string
  activeSessionId: string
  tabId: string
  snap: { seq: number; messages: AgentChatMessage[]; running: AgentChatRunState | null }
  sessionMismatch: boolean
  prevSeq: number
}): { messages: AgentChatMessage[]; activeResultSummary: string | null; healed?: { seq: number; updatedAt: number } } | null {
  const storedTarget = listStoredAgentSessions(params.projectKey, { includeArchived: true }).find((s) => s.sessionId === params.activeSessionId)
  const fallbackMsgs = storedTarget?.messages ?? []
  const fallbackSummary = storedTarget?.activeResultSummary ?? null
  if (fallbackMsgs.length === 0 && !params.sessionMismatch) return null
  let healed: { seq: number; updatedAt: number } | undefined
  if (params.snap.messages.length === 0 && fallbackMsgs.length > 0) {
    const published = publishAgentChatThread({
      projectKey: params.projectKey,
      tabId: params.tabId,
      messages: fallbackMsgs,
      activeResultSummary: fallbackSummary,
      running: null,
      minSeq: params.prevSeq + 1,
    })
    healed = { seq: published.seq, updatedAt: published.updatedAt }
  }
  return { messages: fallbackMsgs, activeResultSummary: fallbackSummary, healed }
}

/** Finalize client run messages and persist archived session + cross-tab thread snapshot. */
export function finalizeClientScopeTurnPersistence(params: {
  projectKey: string
  sessionId?: string
  tabId: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  isCurrentScope: boolean
  prevSeq: number
}): {
  finalized: AgentChatMessage[]
  sessionsList?: AgentSessionSnapshot[]
  publishedThread?: { seq: number; updatedAt: number }
} {
  const finalized = finalizeStreamingChatMessages(params.messages)
  const sessionsList = params.sessionId
    ? upsertStoredAgentSession(params.projectKey, {
        sessionId: params.sessionId,
        title: deriveAgentSessionTitle(finalized),
        messages: finalized,
        activeResultSummary: params.activeResultSummary,
      })
    : undefined
  const publishedThread = params.isCurrentScope
    ? publishAgentChatThread({
        projectKey: params.projectKey,
        tabId: params.tabId,
        messages: finalized,
        activeResultSummary: params.activeResultSummary,
        running: null,
        minSeq: params.prevSeq + 1,
      })
    : undefined
  return {
    finalized,
    sessionsList,
    publishedThread: publishedThread ? { seq: publishedThread.seq, updatedAt: publishedThread.updatedAt } : undefined,
  }
}

/** Publish an external thread payload (from LOCAL server or EDGE SharedWorker) into tab storage. */
export function publishExternalThreadSnapshot(params: {
  targetKey: string
  tabId: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  runningRecord: ClientActiveServerRunEntry | null
  managedBy: 'server' | 'shared-worker'
  minSeq: number
}) {
  return publishAgentChatThread({
    projectKey: params.targetKey,
    tabId: params.tabId,
    messages: params.messages,
    activeResultSummary: params.activeResultSummary,
    running: params.runningRecord
      ? {
          tabId: params.tabId,
          runId: params.runningRecord.runId,
          startedAt: params.runningRecord.startedAt,
          heartbeatAt: Date.now(),
          managedBy: params.managedBy,
        }
      : null,
    minSeq: params.minSeq,
  })
}

/** Determine whether a fetched server/worker thread snapshot should replace local state. */
export function canAcceptFetchedExternalThread(params: {
  key: string
  tabId: string
  hasActiveLocalRun: boolean
  effectiveSess: string
  external: { updatedAt: number; sessionId?: string; messages: AgentChatMessage[]; activeRun?: { status?: string } | null }
}): boolean {
  const localSnap = loadAgentChatSnapshot(params.key, params.tabId)
  const externalSessionId = params.external.sessionId?.trim() || extractMessagesSessionId(params.external.messages)
  return shouldAcceptExternalThreadUpdate({
    hasActiveLocalRun: params.hasActiveLocalRun,
    externalUpdatedAt: params.external.updatedAt,
    externalSessionId,
    externalRunStatus: params.external.activeRun?.status,
    localUpdatedAt: localSnap.updatedAt,
    localMessagesCount: localSnap.messages.length,
    currentSessionId: params.effectiveSess,
  })
}

/** Persist a snapshot for an inactive background session without disturbing the currently viewed session. */
export function upsertInactiveSessionArchive(params: {
  projectKey: string
  sessionId: string
  messages: AgentChatMessage[]
  activeResultSummary: string | null
}): AgentSessionSnapshot[] {
  return upsertStoredAgentSession(params.projectKey, {
    sessionId: params.sessionId,
    title: deriveAgentSessionTitle(params.messages),
    messages: params.messages,
    activeResultSummary: params.activeResultSummary,
    preserveTimestampIfUnchanged: true,
  })
}

/** Merge a server-managed running indicator discovered via cross-tab storage sync. */
export function mergeCrossTabServerRunEntry(
  prev: ClientActiveServerRunEntry[],
  params: { scopeKey: string; projectKey: string; sessionId: string; runId: string; startedAt: number }
): ClientActiveServerRunEntry[] {
  if (prev.some((item) => item.scopeKey === params.scopeKey && item.runId === params.runId)) {
    return prev
  }
  return [
    ...prev.filter((item) => item.scopeKey !== params.scopeKey),
    { scopeKey: params.scopeKey, projectKey: params.projectKey, sessionId: params.sessionId, runId: params.runId, status: 'running', startedAt: params.startedAt },
  ]
}

/** Update messages for an idle inactive session snapshot and optionally republish tab snapshot. */
export function updateIdleInactiveSessionMessages(params: {
  targetProj: string
  targetSess: string
  tabId: string
  updater: AgentChatMessage[] | ((prev: AgentChatMessage[]) => AgentChatMessage[])
}): {
  nextSessions?: AgentSessionSnapshot[]
  published?: { seq: number; updatedAt: number }
} {
  const snapshot = loadAgentChatSnapshot(params.targetProj, params.tabId)
  const isSnapshotSession = extractMessagesSessionId(snapshot.messages) === params.targetSess
  const stored = listStoredAgentSessions(params.targetProj, { includeArchived: true }).find((s) => s.sessionId === params.targetSess)
  const previous = isSnapshotSession ? snapshot.messages : (stored?.messages ?? [])
  const nextMessages = typeof params.updater === 'function' ? params.updater(previous) : params.updater
  if (!previous.length && !nextMessages.length) return {}
  const summary = isSnapshotSession ? snapshot.activeResultSummary : (stored?.activeResultSummary ?? null)
  const nextSessions = upsertStoredAgentSession(params.targetProj, {
    sessionId: params.targetSess,
    title: deriveAgentSessionTitle(nextMessages),
    messages: nextMessages,
    activeResultSummary: summary,
    preserveTimestampIfUnchanged: true,
  })
  const published =
    isSnapshotSession && !snapshot.running
      ? publishAgentChatThread({ projectKey: params.targetProj, tabId: params.tabId, messages: nextMessages, activeResultSummary: summary, running: null })
      : undefined
  return {
    nextSessions,
    published: published ? { seq: published.seq, updatedAt: published.updatedAt } : undefined,
  }
}
