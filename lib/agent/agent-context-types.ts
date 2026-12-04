'use client'

import { usePathname, useRouter } from 'next/navigation'
import type React from 'react'

import { type GitDriverMode } from '@/lib/git/driver'
import { withDriverModePath } from '@/lib/git/route-mode'
import { getLivePageTools } from '@/lib/mcp/live-page-tools'
import { type ThemePreference, writeStoredTheme } from '@/lib/theme'
import type { SpotlightTarget } from '@/services/git/agent-impact'

import type { ClientServerPendingApproval, ClientServerUiEffect } from './local-server-sync'
import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import type { AgentModelProfile } from './model-profiles'
import type { AgentPermissionCategory, AgentPermissionMode, AgentPermissionStore, AgentRuleAction, AgentRuntimePermissionConfig, AgentRuntimeScope } from './permissions'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from './redact/types'
import type { AgentSessionSnapshot } from './session-history'
import type { AgentCodeAnnotation, AgentSidebarAnnotation, SpotlightContextValue } from './spotlight-context'
import { type SystemPromptConfigHint, withSystemPrompt } from './system-prompt'
import type { ToolExecutionResponse } from './tools'
import { AGENT_PRESETS, type AgentChatMessage, type AgentDockMode, type EphemeralAgentConfig } from './types'
import { getWorkdeskContext } from './workdesk-context'

export function prepareBaseHistoryForLlm(baseHistory: AgentChatMessage[], promptForLlm: string): AgentChatMessage[] {
  if (!promptForLlm || baseHistory.length === 0) return baseHistory
  const lastIdx = baseHistory.length - 1
  const lastMsg = baseHistory[lastIdx]
  if (lastMsg?.role === 'user' && lastMsg.content !== promptForLlm) {
    const copy = [...baseHistory]
    copy[lastIdx] = { ...lastMsg, content: promptForLlm }
    return copy
  }
  return baseHistory
}

export function resolveDispatchTransport(params: {
  config: EphemeralAgentConfig
  modelFilter: ModelFilterOptions
  chatMode: GitDriverMode
  repo: string
  edgeWorkerSupported: boolean
}): { shouldTryServer: boolean; shouldTryEdgeWorker: boolean } {
  const isBrowserOnly = params.config.provider === 'browser-ai' || params.config.provider === 'browser-local'
  const isCli = Boolean(AGENT_PRESETS[params.config.provider]?.isCli)
  const hasInteractivePageTools = getLivePageTools().length > 0 && !params.repo && !isCli
  const isAllowed = isModelAllowed(params.config.model, params.modelFilter)
  return {
    shouldTryServer: !isBrowserOnly && !hasInteractivePageTools && isAllowed && params.chatMode === 'local',
    shouldTryEdgeWorker: !isBrowserOnly && !hasInteractivePageTools && isAllowed && params.chatMode === 'edge' && !isCli && params.edgeWorkerSupported,
  }
}

export function buildAgentSystemMessages(history: AgentChatMessage[], skillsPrompt: string, config?: SystemPromptConfigHint | null): AgentChatMessage[] {
  const base = withSystemPrompt(history, config)
  let extraSystem = skillsPrompt
  const wdCtx = getWorkdeskContext()
  if (wdCtx) {
    extraSystem += `\n\n[Active Workdesk Context]\n- Current Task: ${wdCtx.taskTitle}\n- Current Item: ${wdCtx.targetRef || ''}\n- Target Repository: ${wdCtx.repoAlias} (${wdCtx.repoIdentity})\n- Status: ${wdCtx.state}\n- Summary: ${wdCtx.summary}`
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
  if (toolExec.sidebarSpotlightTargets && spotlightCtx?.setSidebarSpotlightTargets) {
    spotlightCtx.setSidebarSpotlightTargets(toolExec.sidebarSpotlightTargets)
  }
  if (toolExec.codeAnnotation && spotlightCtx) {
    spotlightCtx.setCodeAnnotation(toolExec.codeAnnotation)
  }
  if (toolExec.uiNavigation) {
    const target = toolExec.uiNavigation.target
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:ui_navigate', { detail: toolExec.uiNavigation }))
    }
    if (target.startsWith('settings_') || target === 'git_home') {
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
        git_home: '/git',
      }
      const route = withDriverModePath(routeMap[target] || `/settings/${target.replace('settings_', '')}`, mode)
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

export function applyServerUiEffectsToSpotlight(effects: ClientServerUiEffect[], spotlightCtx: SpotlightContextValue | null): void {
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
  resolveApprovalCard?: (messageId: string, approved: boolean, options?: { selectedIds?: string[] }) => Promise<void>
  dismissSuggestionCard?: (messageId: string) => void
  triggerSuggestionAction?: (messageId: string, actionId: string) => Promise<void>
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
  sendMessage: (content: string, repoPath?: string, options?: { quotedMessage?: AgentChatMessage['quotedMessage']; llmPrompt?: string }) => Promise<void>
  stopRun?: () => void
  retryMessage: (assistantMsgId?: string) => Promise<void>
  clearMessages: () => void
  activeResultSummary: string | null
  activeRepo: string
  setActiveRepo: (repo: string) => void
  activeBranch?: string
  setActiveBranch?: (branch: string) => void
  modelFilter: ModelFilterOptions
  setModelFilter: React.Dispatch<React.SetStateAction<ModelFilterOptions>>
}
