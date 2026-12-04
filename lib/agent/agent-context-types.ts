'use client'

import { usePathname, useRouter } from 'next/navigation'
import type React from 'react'

import { type GitDriverMode } from '@/lib/git/driver'
import { withDriverModePath } from '@/lib/git/route-mode'
import { type ThemePreference, writeStoredTheme } from '@/lib/theme'

import type { ClientServerPendingApproval } from './local-server-sync'
import type { ModelFilterOptions } from './model-filter'
import type { AgentModelProfile } from './model-profiles'
import type { AgentPermissionCategory, AgentPermissionMode, AgentPermissionStore, AgentRuleAction, AgentRuntimePermissionConfig, AgentRuntimeScope } from './permissions'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from './redact/types'
import type { AgentSessionSnapshot } from './session-history'
import type { SpotlightContextValue } from './spotlight-context'
import { withSystemPrompt } from './system-prompt'
import type { ToolExecutionResponse } from './tools'
import type { AgentChatMessage, AgentDockMode, EphemeralAgentConfig } from './types'
import { getWorkdeskContext } from './workdesk-context'

export function buildAgentSystemMessages(history: AgentChatMessage[], skillsPrompt: string): AgentChatMessage[] {
  const base = withSystemPrompt(history)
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
