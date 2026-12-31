'use client'

import { usePathname, useRouter } from 'next/navigation'
import type React from 'react'
import { useCallback } from 'react'

import { type GitDriverMode } from '@/lib/git/driver'
import { withDriverModePath } from '@/lib/git/route-mode'
import { listMcpServers } from '@/lib/mcp/storage'
import { extractSkillMatchContext, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { listSkills } from '@/lib/skills/storage'
import { type ThemePreference, writeStoredTheme } from '@/lib/theme'
import type { SpotlightTarget } from '@/services/git/agent-impact'

import type { ClientActiveServerRunEntry } from './concurrent-chat-merge'
import { appendTrailingPushbackIfNeeded } from './concurrent-chat-merge'
import type { ClientGlobalActiveRun, ClientServerPendingApproval, ClientServerUiEffect } from './local-server-sync'
import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import type { AgentModelProfile } from './model-profiles'
import type { AgentPermissionCategory, AgentPermissionMode, AgentPermissionStore, AgentRuleAction, AgentRuntimePermissionConfig, AgentRuntimeScope } from './permissions'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from './redact/types'
import type { AgentSessionSnapshot } from './session-history'
import type { AgentCodeAnnotation, AgentSidebarAnnotation, SpotlightContextValue } from './spotlight-context'
import { type SystemPromptConfigHint, withSystemPrompt } from './system-prompt'
import { selectFixedSimpleToolsForSmallModel } from './tool-pruning'
import { type AgentWorkspaceScope, filterToolsForWorkspaceScope } from './tool-scope'
import { buildMcpToolDefinitions, type ToolExecutionResponse } from './tools'
import { usesFixedSimpleSmallModelTools } from './turn-context-strategy'
import {
  AGENT_PRESETS,
  type AgentChatMessage,
  type AgentDockMode,
  type AgentPersistedSuggestionCard,
  type AgentProjectGroupingCardData,
  type AgentToolDefinition,
  type EphemeralAgentConfig,
} from './types'
import { getWorkdeskContext } from './workdesk-context'

export function resolveDispatchTransport(params: {
  config: EphemeralAgentConfig
  modelFilter: ModelFilterOptions
  chatMode: GitDriverMode
  edgeWorkerSupported: boolean
  repo?: string
  workspaceScope?: AgentWorkspaceScope
  hasPurePageOnlyTools?: boolean
}): {
  shouldTryServer: boolean
  shouldTryEdgeWorker: boolean
} {
  const isBrowserOnly = params.config.provider === 'browser-ai' || params.config.provider === 'browser-local'
  const isCli = Boolean(AGENT_PRESETS[params.config.provider]?.isCli)
  // Stay inside the active browser tab only when the model is physically browser-bound or when
  // editing page-local Settings UI state (prompt editor / skills list) outside repo/workdesk scopes.
  const needsInteractivePageOnly = !isCli && !params.repo && params.workspaceScope !== 'workdesk' && Boolean(params.hasPurePageOnlyTools)
  const isAllowed = isModelAllowed(params.config.model, params.modelFilter)
  return {
    shouldTryServer: !isBrowserOnly && !needsInteractivePageOnly && isAllowed && params.chatMode === 'local',
    shouldTryEdgeWorker: !isBrowserOnly && !needsInteractivePageOnly && isAllowed && params.chatMode === 'edge' && !isCli && params.edgeWorkerSupported,
  }
}

export function buildAgentSystemMessages(history: AgentChatMessage[], skillsPrompt: string, config?: SystemPromptConfigHint | null): AgentChatMessage[] {
  const base = withSystemPrompt(history, config)
  let extraSystem = skillsPrompt
  const wdCtx = getWorkdeskContext()
  if (wdCtx) {
    const scopeLine =
      wdCtx.repoIdentity === 'global'
        ? `- Scope: ${wdCtx.repoAlias} (global multi-repository catalog; call analyze_project_groups() immediately — never ask the user for project details or IDs)`
        : `- Target Repository: ${wdCtx.repoAlias} (${wdCtx.repoIdentity})`
    extraSystem += `\n\n[Active Workdesk Context]\n- Current Task: ${wdCtx.taskTitle}\n- Current Item: ${wdCtx.targetRef || ''}\n${scopeLine}\n- Status: ${wdCtx.state}\n- Summary: ${wdCtx.summary}`
  }
  if (extraSystem) {
    const sys = base[0]
    return [{ ...sys, content: sys.content + extraSystem }, ...base.slice(1)]
  }
  return base
}

export function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter()
  } catch {
    return null
  }
}

export function useOptionalPathname(): string {
  try {
    return usePathname() || (typeof window !== 'undefined' ? window.location.pathname : '/')
  } catch {
    return typeof window !== 'undefined' ? window.location.pathname : '/'
  }
}

export { DEFAULT_REDACTION_OPTIONS }

export function resolveFallbackUiRoute(userPrompt: string, responseContent: string): string | null {
  const contentLower = responseContent.toLowerCase()
  const userLower = userPrompt.toLowerCase()

  if (
    userLower.includes('接入') ||
    userLower.includes('新增模型') ||
    userLower.includes('添加模型') ||
    userLower.includes('配置模型') ||
    contentLower.includes('settings_models_new')
  ) {
    const isChatGpt = userLower.includes('chatgpt') || contentLower.includes('chatgpt')
    const isOpenAi = userLower.includes('openai') || contentLower.includes('openai')
    return isChatGpt ? '/settings/models/new?provider=chatgpt' : isOpenAi ? '/settings/models/new?provider=openai' : '/settings/models/new'
  }
  if (contentLower.includes('settings_models') || userLower.includes('模型设置') || userLower.includes('模型列表')) {
    return '/settings/models'
  }
  if (contentLower.includes('settings_privacy') || userLower.includes('隐私设置') || userLower.includes('脱敏设置')) {
    return '/settings/privacy'
  }
  if (contentLower.includes('settings_permissions') || userLower.includes('操作权限') || userLower.includes('权限控制') || userLower.includes('权限设置')) {
    return '/settings/permissions'
  }
  if (contentLower.includes('settings_general') || userLower.includes('通用设置')) {
    return '/settings/general'
  }
  if (contentLower.includes('settings_menus') || userLower.includes('菜单设置')) {
    return '/settings/menus'
  }
  return null
}

/** Dispatch fallback UI route navigation when a direct answer mentions a known settings/workspace target without a tool call. */
export function dispatchFallbackUiNavigation(userPrompt: string, assistantContent: string, mode: GitDriverMode, router: ReturnType<typeof useOptionalRouter>): void {
  const fallbackRoute = resolveFallbackUiRoute(userPrompt, assistantContent)
  if (fallbackRoute && typeof window !== 'undefined') {
    const route = withDriverModePath(fallbackRoute, mode)
    window.dispatchEvent(new CustomEvent('yggit:ui_navigate', { detail: { route } }))
    router?.push(route)
  }
}

export const DOCK_MODE_SESSION_STORAGE_KEY = 'yggit.agent.dock_mode.v1'

/** Read persisted sidebar dock mode across page switches in the current browser session. */
export function readStoredDockMode(): AgentDockMode {
  if (typeof window === 'undefined') return 'collapsed'
  try {
    const raw = window.sessionStorage.getItem(DOCK_MODE_SESSION_STORAGE_KEY)?.trim()
    if (raw === 'collapsed' || raw === 'quick-card' || raw === 'dock-right' || raw === 'dock-bottom' || raw === 'modal') {
      return raw
    }
  } catch {
    // Ignore storage access errors
  }
  return 'collapsed'
}

/** Persist sidebar dock mode for the current browser session so cross-module jumps keep the drawer open. */
export function writeStoredDockMode(mode: AgentDockMode): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(DOCK_MODE_SESSION_STORAGE_KEY, mode)
  } catch {
    // Ignore storage access errors
  }
}

/** Resolve logical app route for cross-domain `navigate_ui` destinations (`workdesk*`, `settings_*`, `git_home`). */
export function resolveUiNavigationRoute(params: { target: string; taskId?: string; itemId?: string }): string | null {
  const { target, taskId, itemId } = params
  if (target === 'workdesk') return '/workdesk'
  if (target === 'workdesk_task') {
    const cleanTask = taskId?.trim()
    return cleanTask ? `/workdesk/tasks/${encodeURIComponent(cleanTask)}` : '/workdesk'
  }
  if (target === 'workdesk_item') {
    const cleanTask = taskId?.trim()
    const cleanItem = itemId?.trim()
    if (cleanTask && cleanItem) return `/workdesk/tasks/${encodeURIComponent(cleanTask)}/items/${encodeURIComponent(cleanItem)}`
    if (cleanTask) return `/workdesk/tasks/${encodeURIComponent(cleanTask)}`
    return '/workdesk'
  }
  if (target === 'git_home') return '/git'
  if (target.startsWith('settings_')) {
    const routeMap: Record<string, string> = {
      settings_models_new: '/settings/models/new',
      settings_models: '/settings/models',
      settings_prompts: '/settings/prompts',
      settings_skills: '/settings/skills',
      settings_mcp: '/settings/mcp',
      settings_privacy: '/settings/privacy',
      settings_permissions: '/settings/permissions',
      settings_general: '/settings/general',
      settings_menus: '/settings/menus',
    }
    return routeMap[target] || `/settings/${target.replace('settings_', '')}`
  }
  return null
}

/** Apply UI navigation, spotlight, and preference side effects returned by a tool call; returns true if navigation occurred. */
export function applyToolExecutionSideEffects(params: {
  toolExec: ToolExecutionResponse
  mode: GitDriverMode
  router: ReturnType<typeof useRouter> | null
  spotlightCtx: SpotlightContextValue | null
}): boolean {
  const { toolExec, mode, router, spotlightCtx } = params
  let navigated = false

  if (toolExec.spotlightTargets && spotlightCtx) {
    spotlightCtx.setSpotlightTargets(toolExec.spotlightTargets)
  }
  const nestedSidebarTargets =
    !toolExec.sidebarSpotlightTargets && toolExec.result && typeof toolExec.result === 'object'
      ? (toolExec.result as { sidebarSpotlightTargets?: AgentSidebarAnnotation[] }).sidebarSpotlightTargets
      : undefined
  const nextSidebarTargets = toolExec.sidebarSpotlightTargets ?? nestedSidebarTargets
  if (nextSidebarTargets && spotlightCtx?.setSidebarSpotlightTargets) {
    spotlightCtx.setSidebarSpotlightTargets(nextSidebarTargets)
  }
  if (toolExec.codeAnnotation && spotlightCtx) {
    spotlightCtx.setCodeAnnotation(toolExec.codeAnnotation)
  }
  if (toolExec.uiNavigation) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:ui_navigate', { detail: toolExec.uiNavigation }))
    }
    const logicalRoute = resolveUiNavigationRoute(toolExec.uiNavigation)
    if (logicalRoute) {
      const route = withDriverModePath(logicalRoute, mode)
      navigated = true
      if (typeof window !== 'undefined') {
        if (router) router.push(route)
        else window.location.href = route
      }
    }
  }
  if (toolExec.projectNavigation) {
    const { project, target } = toolExec.projectNavigation
    const url = withDriverModePath(toolExec.projectNavigation.url, mode)
    navigated = true
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:open_project', { detail: { project, target, url } }))
    }
    if (router) router.push(url)
    else if (typeof window !== 'undefined') window.location.href = url
  }
  if (toolExec.uiPreference?.type === 'theme') {
    const val = toolExec.uiPreference.value as ThemePreference
    writeStoredTheme(val)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:set_theme', { detail: val }))
    }
  }
  return navigated
}

export const REDACTION_OPTIONS_STORAGE_KEY = 'yggit.agent.redaction-options.v1'

export function loadStoredRedactionOptions(): RedactionOptions {
  try {
    const raw = localStorage.getItem(REDACTION_OPTIONS_STORAGE_KEY)
    if (!raw) return DEFAULT_REDACTION_OPTIONS
    const parsed = JSON.parse(raw) as Partial<RedactionOptions>
    if (!parsed || typeof parsed !== 'object') return DEFAULT_REDACTION_OPTIONS
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_REDACTION_OPTIONS.enabled,
      categories: {
        secrets: typeof parsed.categories?.secrets === 'boolean' ? parsed.categories.secrets : DEFAULT_REDACTION_OPTIONS.categories.secrets,
        pii: typeof parsed.categories?.pii === 'boolean' ? parsed.categories.pii : DEFAULT_REDACTION_OPTIONS.categories.pii,
        network: typeof parsed.categories?.network === 'boolean' ? parsed.categories.network : DEFAULT_REDACTION_OPTIONS.categories.network,
        custom: typeof parsed.categories?.custom === 'boolean' ? parsed.categories.custom : DEFAULT_REDACTION_OPTIONS.categories.custom,
      },
      customWords: Array.isArray(parsed.customWords) ? parsed.customWords : DEFAULT_REDACTION_OPTIONS.customWords,
      allowList: Array.isArray(parsed.allowList) ? parsed.allowList : DEFAULT_REDACTION_OPTIONS.allowList,
    }
  } catch {
    return DEFAULT_REDACTION_OPTIONS
  }
}

export function applyServerUiEffectsToSpotlight(
  effects: ClientServerUiEffect[],
  spotlightCtx: SpotlightContextValue | null,
  navigation?: { mode: GitDriverMode; router: ReturnType<typeof useRouter> | null }
): void {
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
    } else if (eff.tool === 'navigate_ui' && typeof eff.args.target === 'string') {
      const target = eff.args.target
      const taskId = typeof eff.args.taskId === 'string' ? eff.args.taskId : undefined
      const itemId = typeof eff.args.itemId === 'string' ? eff.args.itemId : undefined
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('yggit:ui_navigate', { detail: { target, taskId, itemId, reason: eff.args.reason } }))
      }
      const logical = resolveUiNavigationRoute({ target, taskId, itemId })
      if (logical && navigation) {
        const route = withDriverModePath(logical, navigation.mode)
        if (navigation.router) navigation.router.push(route)
        else if (typeof window !== 'undefined') window.location.href = route
      }
    } else if (eff.tool === 'apply_project_grouping') {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('yggit:projects_updated'))
      }
    } else if (eff.tool === 'open_project' && typeof eff.args.url === 'string' && navigation) {
      const url = withDriverModePath(eff.args.url, navigation.mode)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('yggit:open_project', { detail: { project: eff.args.project, url } }))
      }
      if (navigation.router) navigation.router.push(url)
      else if (typeof window !== 'undefined') window.location.href = url
    }
  }
}

export interface AgentContextValue {
  config: EphemeralAgentConfig
  profiles: AgentModelProfile[]
  activeProfileId: string
  saveProfile: (profile: AgentModelProfile, options?: { clearApiKey?: boolean }) => void
  deleteProfile: (id: string) => void | Promise<void>
  selectProfile: (id: string) => void
  toggleProfileEnabled: (id: string, enabled: boolean) => void
  redactionOptions: RedactionOptions
  setRedactionOptions: React.Dispatch<React.SetStateAction<RedactionOptions>>
  permissionMode: AgentPermissionMode
  setPermissionMode: (mode: AgentPermissionMode, runtimeScope?: AgentRuntimeScope) => void
  permissionConfig?: AgentRuntimePermissionConfig
  permissionStore?: AgentPermissionStore
  setPermissionRule?: (category: AgentPermissionCategory, action: AgentRuleAction, runtimeScope?: AgentRuntimeScope) => void
  setPermissionScopeQuickAction?: (targetScope: 'local' | 'remote', action: AgentRuleAction, runtimeScope?: AgentRuntimeScope) => void
  setPermissionGroupRule?: (categories: readonly AgentPermissionCategory[], action: AgentRuleAction, runtimeScope?: AgentRuntimeScope) => void
  pendingApproval: (ClientServerPendingApproval & { source: 'server' | 'client'; runId?: string }) | null
  resolvePendingApproval: (approved: boolean, options?: { selectedIds?: string[] }) => Promise<void>
  resolveApprovalCard?: (
    messageId: string,
    approved: boolean,
    options?: { selectedIds?: string[]; pilotLimit?: number; resumeRepoIds?: string[]; resumeItemIds?: string[]; stop?: boolean }
  ) => Promise<void>
  dismissSuggestionCard?: (messageId: string) => void
  updateSuggestionCardPlan?: (messageId: string, projectGroupingPlan: AgentProjectGroupingCardData) => void
  triggerSuggestionAction?: (
    messageId: string,
    actionId: string,
    projectValue?: string,
    options?: {
      selectedIds?: string[]
      branchFilter?: Record<string, unknown>
      selectedBranch?: string
      customPrompt?: string
      projectGroupingPlan?: AgentPersistedSuggestionCard['projectGroupingPlan']
    }
  ) => Promise<void>
  dockMode: AgentDockMode
  setDockMode: (mode: AgentDockMode) => void
  sessionId?: string
  sessions?: AgentSessionSnapshot[]
  runningSessionIds?: string[]
  createNewSession?: () => void
  switchSession?: (sessionId: string) => void
  renameSession?: (sessionId: string, title: string) => void
  archiveSession?: (sessionId: string) => void
  restoreSession?: (sessionId: string) => void
  deleteSession?: (sessionId: string) => void
  messages: AgentChatMessage[]
  isProcessing: boolean
  activeRuns?: ClientActiveServerRunEntry[]
  maxConcurrentRuns?: number
  sendMessage: (
    content: string,
    repoPath?: string,
    options?: {
      quotedMessage?: AgentChatMessage['quotedMessage']
      routingMode?: 'auto' | 'new' | 'steer'
      targetRunId?: string
      targetSessionId?: string
    }
  ) => Promise<void>
  stopRun?: (targetRunId?: string) => void
  retryMessage: (assistantMsgId?: string) => Promise<void>
  clearMessages: () => void
  activeResultSummary: string | null
  activeRepo: string
  setActiveRepo: (repo: string) => void
  activeBranch?: string
  setActiveBranch?: (branch: string) => void
  modelFilter: ModelFilterOptions
  setModelFilter: React.Dispatch<React.SetStateAction<ModelFilterOptions>>
  globalActiveRuns?: ClientGlobalActiveRun[]
  cancelGlobalRun?: (runId: string) => Promise<boolean>
}

export async function loadClientTurnSkillsAndMcp(params: {
  prompt: string
  history: AgentChatMessage[]
  baseTools: AgentToolDefinition[]
  workspaceScope?: AgentWorkspaceScope
  repo?: string
  config?: Partial<Pick<EphemeralAgentConfig, 'provider' | 'isSmallModel'>>
}): Promise<{
  matchedSkills: Awaited<ReturnType<typeof listSkills>>
  matchedSkillNames: string[]
  combinedTools: AgentToolDefinition[]
}> {
  if (usesFixedSimpleSmallModelTools(params.config)) {
    const simpleTools = filterToolsForWorkspaceScope(selectFixedSimpleToolsForSmallModel(params.baseTools), {
      workspaceScope: params.workspaceScope,
      repo: params.repo,
    })
    return { matchedSkills: [], matchedSkillNames: [], combinedTools: simpleTools }
  }
  let matchedSkillNames: string[] = []
  let matchedSkills: Awaited<ReturnType<typeof listSkills>> = []
  try {
    const skills = await listSkills()
    matchedSkills = matchSkillsForPrompt(params.prompt, skills, {
      ...extractSkillMatchContext(params.history),
      workspaceScope: params.workspaceScope,
    })
    matchedSkillNames = matchedSkills.map((s) => s.name)
  } catch {
    // Fallback cleanly if local skill store is unavailable.
  }

  let combinedTools = params.baseTools
  try {
    const mcpServers = await listMcpServers()
    const mcpTools = buildMcpToolDefinitions(mcpServers)
    if (mcpTools.length > 0) {
      combinedTools = [...combinedTools, ...mcpTools]
    }
  } catch {
    // Fallback cleanly if MCP storage is unavailable.
  }

  return {
    matchedSkills,
    matchedSkillNames,
    combinedTools: filterToolsForWorkspaceScope(combinedTools, { workspaceScope: params.workspaceScope, repo: params.repo }),
  }
}

export function applyClientTurnSuccessMessage(
  messages: AgentChatMessage[],
  params: {
    assistantMsgId: string
    cleanedContent: string
    deferredCard?: AgentChatMessage['approvalCard']
    suggestionCard?: AgentChatMessage['suggestionCard']
    branchAuditFilters?: AgentChatMessage['branchAuditFilters']
    branchAuditRepo?: AgentChatMessage['branchAuditRepo']
    spotlightFields: Partial<AgentChatMessage>
    sessionId: string
    runId: string
    traceId: string
    isFallbackReply: boolean
    durationMs: number
    tokenUsage?: AgentChatMessage['tokenUsage']
  }
): AgentChatMessage[] {
  const completedPatch: Partial<AgentChatMessage> = {
    content: params.cleanedContent,
    tool_calls: undefined,
    ...(params.deferredCard ? { approvalCard: params.deferredCard } : {}),
    ...(params.suggestionCard ? { suggestionCard: params.suggestionCard } : {}),
    ...(params.branchAuditFilters ? { branchAuditFilters: params.branchAuditFilters, branchAuditRepo: params.branchAuditRepo } : {}),
    ...params.spotlightFields,
    sessionId: params.sessionId,
    runId: params.runId,
    traceId: params.traceId,
    isStreaming: false,
    isFallback: params.isFallbackReply || undefined,
    statusTool: undefined,
    durationMs: params.durationMs,
    tokenUsage: params.tokenUsage,
  }
  const updated = messages.map((m) => (m.id === params.assistantMsgId ? { ...m, ...completedPatch } : m))
  return appendTrailingPushbackIfNeeded(updated, {
    assistantMsgId: params.assistantMsgId,
    runId: params.runId,
    completedMessagePatch: completedPatch,
  })
}

export function applyClientTurnFailureMessage(
  messages: AgentChatMessage[],
  params: {
    assistantMsgId: string
    fallbackMsg: string
    abortedWithPartialOrTools: boolean
    sessionId: string
    runId: string
    traceId: string
    durationMs: number
  }
): { next: AgentChatMessage[]; finalVisibleContent: string } {
  let finalVisibleContent = params.fallbackMsg
  const next = messages.map((m) => {
    if (m.id !== params.assistantMsgId) return m
    const existingContent = m.content?.trim() ? m.content : ''
    const resolvedContent = params.abortedWithPartialOrTools && existingContent ? existingContent : params.fallbackMsg
    finalVisibleContent = resolvedContent
    return {
      ...m,
      content: resolvedContent,
      sessionId: params.sessionId,
      runId: params.runId,
      traceId: params.traceId,
      isStreaming: false,
      statusTool: undefined,
      isError: !params.abortedWithPartialOrTools,
      isFallback: params.abortedWithPartialOrTools && !existingContent ? true : undefined,
      durationMs: params.durationMs,
    }
  })
  return { next, finalVisibleContent }
}

export function applyBlockedModelMessage(messages: AgentChatMessage[], params: { assistantMsgId: string; model: string; sessionId: string; runId: string }): AgentChatMessage[] {
  return messages.map((m) =>
    m.id === params.assistantMsgId
      ? {
          ...m,
          content: `模型受限：当前模型 "${params.model}" 命中黑名单规则，已被禁止提交。请在设置中切换为合规模型。`,
          sessionId: params.sessionId,
          runId: params.runId,
          isStreaming: false,
          isError: true,
        }
      : m
  )
}

export function resolveRetryTurnPayload(
  currentMessages: AgentChatMessage[],
  assistantMsgId: string | undefined,
  sessionId: string
): { baseHistory: AgentChatMessage[]; userMsg: AgentChatMessage; initialAssistantMessage: AgentChatMessage } | null {
  if (currentMessages.length === 0) return null
  const targetIndex = assistantMsgId ? currentMessages.findIndex((m) => m.id === assistantMsgId) : currentMessages.length - 1
  if (targetIndex < 0) return null
  let userIndex = -1
  for (let i = targetIndex; i >= 0; i -= 1) {
    if (currentMessages[i]?.role === 'user') {
      userIndex = i
      break
    }
  }
  if (userIndex < 0) return null
  const nextAssistantId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  return {
    baseHistory: currentMessages.slice(0, userIndex + 1),
    userMsg: currentMessages[userIndex],
    initialAssistantMessage: {
      id: nextAssistantId,
      role: 'assistant',
      content: '',
      sessionId,
      runId: nextAssistantId,
      isStreaming: true,
      createdAt: Date.now() + 1,
    },
  }
}

export function useSessionLifecycleHandlers(params: {
  sessionId: string
  messagesRef: React.MutableRefObject<AgentChatMessage[]>
  createNewSession: () => void
  switchSession: (id: string) => void
  archiveSession: (id: string) => void
  restoreSession: (id: string) => void
  deleteSession: (id: string) => void
  onResetState: () => void
}) {
  const { sessionId, messagesRef, createNewSession, switchSession, archiveSession, restoreSession, deleteSession, onResetState } = params
  const handleCreateNewSession = useCallback(() => {
    createNewSession()
    onResetState()
  }, [createNewSession, onResetState])
  const handleSwitchSession = useCallback(
    (targetSessionId: string) => {
      if (targetSessionId === sessionId && messagesRef.current.length > 0) return
      switchSession(targetSessionId)
      onResetState()
    },
    [sessionId, messagesRef, switchSession, onResetState]
  )
  const handleArchiveSession = useCallback(
    (targetSessionId: string) => {
      const archivingActive = targetSessionId === sessionId
      archiveSession(targetSessionId)
      if (archivingActive) onResetState()
    },
    [archiveSession, sessionId, onResetState]
  )
  const handleRestoreSession = useCallback(
    (targetSessionId: string) => {
      restoreSession(targetSessionId)
      onResetState()
    },
    [restoreSession, onResetState]
  )
  const handleDeleteSession = useCallback(
    (targetSessionId: string) => {
      const deletingActive = targetSessionId === sessionId
      deleteSession(targetSessionId)
      if (deletingActive) onResetState()
    },
    [deleteSession, sessionId, onResetState]
  )
  return { handleCreateNewSession, handleSwitchSession, handleArchiveSession, handleRestoreSession, handleDeleteSession }
}
