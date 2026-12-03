'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { getDriverMode } from '@/lib/git/driver'
import { extractRepoSlugFromPathname, withDriverModePath } from '@/lib/git/route-mode'
import { createScopedLogger } from '@/lib/logger'
import { listMcpServers } from '@/lib/mcp/storage'
import { openEdgeSecret } from '@/lib/security/edge-vault'
import { buildSkillsSystemPrompt, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { listSkills } from '@/lib/skills/storage'
import { type ThemePreference, writeStoredTheme } from '@/lib/theme'
import type { SpotlightTarget } from '@/services/git/agent-impact'

import { type AgentContextValue, buildAgentSystemMessages, DEFAULT_REDACTION_OPTIONS, resolveFallbackUiRoute, useOptionalPathname, useOptionalRouter } from './agent-context-types'
import { extractRepoHintFromLocation } from './chat-storage'
import { isEdgeSharedWorkerSupported, startEdgeWorkerRun } from './edge-worker-sync'
import { parseFallbackToolCalls, stripToolCodeBlocks } from './fallback-tool-parser'
import { getLocalModelSpec } from './local-models'
import { approveLocalServerRun, type ClientServerPendingApproval, type ClientServerUiEffect, startLocalServerRun } from './local-server-sync'
import { isLocalRuntimeWarmedUp } from './local-warmup'
import { isModelAllowed } from './model-filter'
import { sendAgentCompletion } from './openapi-client'
import { type AgentPermissionMode, DEFAULT_AGENT_PERMISSION_MODE, readAgentPermissionMode, subscribeAgentPermissionMode, writeAgentPermissionMode } from './permissions'
import { projectTurnTools } from './project-turn-tools'
import { createRedactionSession, RedactionEngine } from './redact/engine'
import type { RedactionOptions, RedactionSession } from './redact/types'
import { type AgentCodeAnnotation, type AgentSidebarAnnotation, useOptionalSpotlight } from './spotlight-context'
import { addStepToTask, completeTask, createTask, failTask } from './tasks/storage'
import { buildMcpToolDefinitions } from './tools'
import { type AgentTraceToolExecution, recordAgentTrace } from './trace-logger'
import { executeTurnToolWithApproval } from './turn-tool-executor'
import { AGENT_PRESETS, type AgentChatMessage, type AgentDockMode } from './types'
import { useAgentChatSync } from './use-agent-chat-sync'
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
  const [permissionMode, setPermissionModeState] = useState<AgentPermissionMode>(DEFAULT_AGENT_PERMISSION_MODE)
  const permissionModeRef = useRef<AgentPermissionMode>(permissionMode)
  permissionModeRef.current = permissionMode
  const [clientPendingApproval, setClientPendingApproval] = useState<ClientServerPendingApproval | null>(null)
  const clientApprovalResolverRef = useRef<((approved: boolean) => void) | null>(null)

  useEffect(() => {
    setPermissionModeState(readAgentPermissionMode())
    return subscribeAgentPermissionMode((next) => setPermissionModeState(next))
  }, [])

  const setPermissionMode = useCallback((mode: AgentPermissionMode) => {
    const saved = writeAgentPermissionMode(mode)
    setPermissionModeState(saved)
  }, [])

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
    async (updatedHistory: AgentChatMessage[], trimmed: string, initialAssistantId: string, repo: string) => {
      let assistantMsgId = initialAssistantId
      if (!isModelAllowed(config.model, modelFilter)) {
        setIsProcessing(false)
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: `模型受限：当前模型 "${config.model}" 命中黑名单规则，已被禁止提交。请在设置中切换为合规模型。`,
                  isStreaming: false,
                  isError: true,
                }
              : m
          )
        )
        return
      }

      const mode = getDriverMode()
      const isCli = Boolean(AGENT_PRESETS[config.provider]?.isCli)
      const session = projectTurnTools(mode, repo, isCli)
      const engine = redactionOptions.enabled ? new RedactionEngine(redactionOptions, redactionSessionRef.current) : undefined

      const traceLog = createScopedLogger('agent')
      let activeTaskId: string | undefined
      try {
        const task = await createTask({
          title: trimmed.slice(0, 50),
          prompt: trimmed,
          model: config.model,
          repo,
        })
        activeTaskId = task.id
        traceLog.info(`Started agent task: ${trimmed.slice(0, 50)}`)
      } catch {
        // Fallback
      }

      // 0. Match Custom Skills and discover enabled MCP tools
      const runStartedAt = Date.now()
      let matchedSkillNames: string[] = []
      let skillsPrompt = ''
      try {
        const skills = await listSkills()
        const matched = matchSkillsForPrompt(trimmed, skills)
        if (matched.length > 0) {
          matchedSkillNames = matched.map((s) => s.name)
          skillsPrompt = buildSkillsSystemPrompt(matched)
          if (activeTaskId) {
            await addStepToTask(activeTaskId, {
              type: 'skill_match',
              title: `Matched Skills: ${matched.map((s) => s.name).join(', ')}`,
              detail: matched.map((s) => s.description).join('; '),
            })
          }
          traceLog.info(`Matched ${matched.length} skills for prompt: ${matched.map((s) => s.name).join(', ')}`, undefined, 'skill')
        }
      } catch {
        // Fallback
      }

      let combinedTools = session.definitions
      try {
        const mcpServers = await listMcpServers()
        const mcpTools = buildMcpToolDefinitions(mcpServers)
        if (mcpTools.length > 0) {
          combinedTools = [...combinedTools, ...mcpTools]
        }
      } catch {
        // Fallback
      }

      const allowedToolNames = new Set(combinedTools.map((tool) => tool.function.name))
      const toolParamNames = new Map(combinedTools.map((tool) => [tool.function.name, Object.keys(tool.function.parameters?.properties || {})]))
      const buildSystemHistory = (history: AgentChatMessage[]) => buildAgentSystemMessages(history, skillsPrompt)

      const requestHistory = buildSystemHistory(updatedHistory)
      const traceBase = {
        traceId: traceLog.traceId,
        provider: config.provider,
        model: config.model,
        profileName: activeProfile?.name,
        repo: repo || undefined,
        userPrompt: trimmed,
        requestMessages: requestHistory.map((m) => ({ role: m.role, content: m.content })),
        toolNames: combinedTools.map((t) => t.function.name),
        matchedSkills: matchedSkillNames,
      }
      const toolExecutions: AgentTraceToolExecution[] = []
      const nativeToolCalls: Array<{ name: string; arguments: string }> = []
      const fallbackToolCalls: Array<{ name: string; arguments: string }> = []
      let rawTurnOneContent = ''

      try {
        if (isCli && mode === 'local' && repo && !session.cwd) throw new Error('Open the local Git project before using its CLI agent.')
        if (!session.isActive()) throw new Error('The active Git project changed.')
        let accumulatedDelta = ''
        let effectiveConfig = config
        if (mode === 'edge' && !config.apiKey && config.hasApiKey) {
          const ephemeralKey = await openEdgeSecret(activeProfileId)
          if (ephemeralKey) {
            effectiveConfig = { ...config, apiKey: ephemeralKey }
          }
        }

        const needsLocalWarmup =
          (effectiveConfig.provider === 'browser-ai' && !isLocalRuntimeWarmedUp('browser-ai')) ||
          (effectiveConfig.provider === 'browser-local' && !isLocalRuntimeWarmedUp(`browser-local:${getLocalModelSpec(effectiveConfig.model).id}`))
        if (needsLocalWarmup) {
          setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: '__local_warmup__' } } : m)))
        }

        // 1. Send first turn to LLM
        let res = await sendAgentCompletion({
          config: effectiveConfig,
          profileId: activeProfileId,
          cwd: session.cwd,
          permissionMode: permissionModeRef.current,
          messages: requestHistory,
          tools: combinedTools,
          redactionEngine: engine,
          purpose: 'chat',
          taskId: activeTaskId,
          onDelta: (chunk) => {
            accumulatedDelta += chunk
            const visibleContent = stripToolCodeBlocks(accumulatedDelta)
            setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, content: visibleContent, statusTool: undefined } : m)))
          },
        })

        if (activeTaskId) {
          await addStepToTask(activeTaskId, {
            type: 'llm_turn',
            title: 'Agent Turn 1 Completed',
            detail: res.content ? res.content.slice(0, 160) : 'Tool execution required',
            tokenUsage: res.usage,
          })
        }

        rawTurnOneContent = res.content || ''
        let history = updatedHistory
        let usage = res.usage
        let navigated = false
        const maxToolRounds = 4
        for (let round = 0; round < maxToolRounds; round++) {
          const native = res.toolCalls ?? []
          const fallback = native.length ? undefined : parseFallbackToolCalls(res.content || '', allowedToolNames, toolParamNames)
          const toolCalls = native.length ? native : (fallback?.toolCalls ?? [])
          if (!toolCalls.length) break
          for (const call of native) nativeToolCalls.push({ name: call.function.name, arguments: call.function.arguments })
          for (const call of fallback?.toolCalls ?? []) fallbackToolCalls.push({ name: call.function.name, arguments: call.function.arguments })
          const effectiveContent = fallback?.cleanedContent ?? stripToolCodeBlocks(res.content || '')
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: effectiveContent,
                    tool_calls: toolCalls,
                    isStreaming: true,
                    statusTool: { name: toolCalls[0]?.function.name || '' },
                  }
                : m
            )
          )

          const toolMessages: AgentChatMessage[] = []

          for (const tc of toolCalls) {
            let parsedArgs: Record<string, unknown> = {}
            try {
              const parsed: unknown = JSON.parse(tc.function.arguments)
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) parsedArgs = parsed as Record<string, unknown>
            } catch {
              parsedArgs = {}
            }

            const branchArg = typeof parsedArgs.branch === 'string' && parsedArgs.branch.trim() ? parsedArgs.branch.trim() : undefined
            setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: tc.function.name, branch: branchArg } } : m)))

            const toolStartedAt = Date.now()
            const toolExec = await executeTurnToolWithApproval({
              toolName: tc.function.name,
              parsedArgs,
              navigated,
              permissionMode: permissionModeRef.current,
              requestApproval: (approvalItem) =>
                new Promise<boolean>((resolve) => {
                  clientApprovalResolverRef.current = resolve
                  setClientPendingApproval(approvalItem)
                }),
              executeTool: (execOptions) => session.execute(tc.function.name, parsedArgs, traceLog.traceId, allowedToolNames, execOptions),
            })
            const rawResultStr = typeof toolExec.result === 'string' ? toolExec.result : JSON.stringify(toolExec.result ?? '')
            const toolDurationMs = Date.now() - toolStartedAt
            if (!toolExec.ok) {
              traceLog.error(`Tool "${tc.function.name}" failed (${toolDurationMs}ms)`, rawResultStr.slice(0, 400))
            } else {
              traceLog.info(`Executed tool "${tc.function.name}" (${toolDurationMs}ms)`)
            }
            toolExecutions.push({
              name: tc.function.name,
              args: parsedArgs,
              ok: toolExec.ok,
              outputPreview: rawResultStr.slice(0, 65_536),
              durationMs: toolDurationMs,
            })

            if (activeTaskId) {
              await addStepToTask(activeTaskId, {
                type: 'tool_call',
                title: `Execute Tool: ${tc.function.name}`,
                input: parsedArgs,
                output: toolExec.result,
                status: toolExec.ok ? 'success' : 'error',
              })
            }

            // If tool yielded spotlight targets, update the graph spotlight!
            if (toolExec.spotlightTargets && spotlightCtx) {
              spotlightCtx.setSpotlightTargets(toolExec.spotlightTargets)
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
                  if (router) {
                    router.push(route)
                  } else {
                    window.location.href = route
                  }
                }
              }
            }

            if (toolExec.projectNavigation) {
              const { project, target } = toolExec.projectNavigation
              const url = withDriverModePath(toolExec.projectNavigation.url, mode)
              navigated = true
              if (typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('yggit:open_project', {
                    detail: { project, target, url },
                  })
                )
              }
              if (router) {
                router.push(url)
              } else if (typeof window !== 'undefined') {
                window.location.href = url
              }
            }

            if (toolExec.uiPreference) {
              if (toolExec.uiPreference.type === 'theme') {
                const val = toolExec.uiPreference.value as ThemePreference
                writeStoredTheme(val)
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('yggit:set_theme', { detail: val }))
                }
              }
            }

            const contentStr = typeof toolExec.result === 'string' ? toolExec.result : JSON.stringify(toolExec.result, null, 2)

            toolMessages.push({
              id: `tool_${tc.id}_${Date.now()}`,
              role: 'tool',
              name: tc.function.name,
              tool_call_id: tc.id,
              content: contentStr,
              createdAt: Date.now(),
            })
          }

          history = [
            ...history,
            {
              id: assistantMsgId,
              role: 'assistant' as const,
              content: effectiveContent,
              tool_calls: toolCalls,
            },
            ...toolMessages,
          ]

          assistantMsgId = `${initialAssistantId}_${round + 1}`
          const nextAssistantId = assistantMsgId
          setMessages([...history, { id: nextAssistantId, role: 'assistant', content: '', isStreaming: true, statusTool: { name: '__synthesizing__' }, createdAt: Date.now() }])
          if (isCli && (navigated || !session.isActive())) throw new Error('The active Git project changed.')

          let secondTurnDelta = ''
          const allowMoreTools = round + 1 < maxToolRounds && !navigated && session.isActive()
          res = await sendAgentCompletion({
            config: effectiveConfig,
            profileId: activeProfileId,
            cwd: session.cwd,
            permissionMode: permissionModeRef.current,
            messages: buildSystemHistory(history),
            tools: allowMoreTools ? combinedTools : [],
            redactionEngine: engine,
            purpose: 'chat',
            taskId: activeTaskId,
            onDelta: (chunk) => {
              secondTurnDelta += chunk
              const visibleContent = stripToolCodeBlocks(secondTurnDelta)
              setMessages((prev) => prev.map((m) => (m.id === nextAssistantId ? { ...m, content: visibleContent } : m)))
            },
          })

          usage = res.usage ?? usage
          if (activeTaskId) {
            await addStepToTask(activeTaskId, {
              type: 'llm_turn',
              title: 'Agent Follow-up Completed',
              detail: stripToolCodeBlocks(res.content).slice(0, 160),
              tokenUsage: res.usage,
            })
          }
          if (!allowMoreTools) break
        }
        const cleanedContent = stripToolCodeBlocks(res.content)
        const totalDurationMs = Date.now() - runStartedAt
        if (activeTaskId) await completeTask(activeTaskId, { tokenUsage: usage })
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, content: cleanedContent, isStreaming: false, statusTool: undefined, durationMs: totalDurationMs, tokenUsage: usage } : m
          )
        )
        setActiveResultSummary(cleanedContent.slice(0, 120))
        recordAgentTrace({
          ...traceBase,
          durationMs: totalDurationMs,
          status: 'success',
          nativeToolCalls,
          fallbackToolCalls,
          toolExecutions,
          rawTurnOneContent,
          rawFinalContent: toolExecutions.length ? res.content : undefined,
          visibleContent: cleanedContent,
          tokenUsage: usage,
        })
        if (toolExecutions.length === 0 && session.isActive()) {
          const fallbackRoute = resolveFallbackUiRoute(trimmed, res.content || '')
          if (fallbackRoute && typeof window !== 'undefined') {
            const route = withDriverModePath(fallbackRoute, mode)
            window.dispatchEvent(new CustomEvent('yggit:ui_navigate', { detail: { route } }))
            router?.push(route)
          }
        }
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Agent invocation failed'
        if (activeTaskId) {
          await failTask(activeTaskId, errorMsg)
        }
        traceLog.error(`Agent task failed: ${errorMsg}`)
        recordAgentTrace({
          ...traceBase,
          durationMs: Date.now() - runStartedAt,
          status: 'error',
          nativeToolCalls,
          fallbackToolCalls,
          toolExecutions,
          rawTurnOneContent,
          visibleContent: '',
          error: errorMsg,
        })
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: errorMsg,
                  isStreaming: false,
                  isError: true,
                }
              : m
          )
        )
      } finally {
        setIsProcessing(false)
      }
    },
    [config, activeProfileId, activeProfile?.name, redactionOptions, spotlightCtx, modelFilter, router, setMessages, setActiveResultSummary, setIsProcessing]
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
      const isBrowserOnly = config.provider === 'browser-ai' || config.provider === 'browser-local'
      const isAllowed = isModelAllowed(config.model, modelFilter)
      const shouldTryServer = !isBrowserOnly && isAllowed && chatMode === 'local'
      const shouldTryEdgeWorker = !isBrowserOnly && isAllowed && chatMode === 'edge' && !AGENT_PRESETS[config.provider]?.isCli && isEdgeSharedWorkerSupported()

      if (shouldTryServer || shouldTryEdgeWorker) {
        let extraSystemPrompt = ''
        try {
          const allSkills = await listSkills()
          const matched = matchSkillsForPrompt(promptForLlm, allSkills)
          extraSystemPrompt = buildSkillsSystemPrompt(matched)
        } catch {
          // Ignore skill lookup failure
        }

        if (shouldTryServer) {
          const serverRes = await startLocalServerRun({
            projectKey: chatProjectKey,
            messages: [...baseHistory, initialAssistantMessage],
            assistantMsgId: initialAssistantMessage.id,
            config,
            profileId: activeProfileId || undefined,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
            permissionMode: permissionModeRef.current,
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
            messages: [...baseHistory, initialAssistantMessage],
            assistantMsgId: initialAssistantMessage.id,
            config: effectiveConfig,
            repo,
            branch: activeBranch || undefined,
            redactionOptions,
            extraSystemPrompt: extraSystemPrompt || undefined,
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

      beginLocalTurn(repo, [...baseHistory, initialAssistantMessage], initialAssistantMessage.id)
      await executeAgentTurn(baseHistory, promptForLlm, initialAssistantMessage.id, repo)
    },
    [
      chatMode,
      chatProjectKey,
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
      const userMsgId = `msg_${Date.now()}`
      const userMessage: AgentChatMessage = {
        id: userMsgId,
        role: 'user',
        content: trimmed,
        ...(options?.quotedMessage ? { quotedMessage: options.quotedMessage } : {}),
        createdAt: Date.now(),
      }

      const assistantMsgId = `msg_${Date.now() + 1}`
      const initialAssistantMessage: AgentChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        isStreaming: true,
        createdAt: Date.now() + 1,
      }

      const updatedHistory = [...messagesRef.current, userMessage]
      const promptForLlm = options?.llmPrompt?.trim() || trimmed
      await dispatchAgentTurn(updatedHistory, initialAssistantMessage, promptForLlm, repo)
    },
    [isProcessing, messagesRef, resolveRepoTarget, dispatchAgentTurn]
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
      const nextAssistantId = `msg_${Date.now() + 1}`
      const initialAssistantMessage: AgentChatMessage = {
        id: nextAssistantId,
        role: 'assistant',
        content: '',
        isStreaming: true,
        createdAt: Date.now() + 1,
      }

      const targetRepo = resolveRepoTarget()
      await dispatchAgentTurn(baseHistory, initialAssistantMessage, userMsg.content, targetRepo)
    },
    [isProcessing, messagesRef, resolveRepoTarget, dispatchAgentTurn]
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
    async (approved: boolean) => {
      if (serverPendingApproval) {
        await approveLocalServerRun(serverPendingApproval.runId, serverPendingApproval.id, approved)
        return
      }
      if (clientApprovalResolverRef.current) {
        const resolve = clientApprovalResolverRef.current
        clientApprovalResolverRef.current = null
        setClientPendingApproval(null)
        resolve(approved)
      }
    },
    [serverPendingApproval]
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
      pendingApproval,
      resolvePendingApproval,
      dockMode,
      setDockMode,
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
      pendingApproval,
      resolvePendingApproval,
      dockMode,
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
