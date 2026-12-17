import crypto from 'node:crypto'

import { parseFallbackToolCalls, stripToolCodeBlocks } from '@/lib/agent/fallback-tool-parser'
import { createRedactionSession, RedactionEngine } from '@/lib/agent/redact/engine'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from '@/lib/agent/redact/types'
import type { AgentChatMessage, AgentCompletionResponse, AgentToolCall, AgentToolDefinition } from '@/lib/agent/types'
import { type ActiveServerLlmTarget, resolveActiveServerLlmTarget } from '@/services/agent/active-server-profile'
import { callServerLlmStep, type ServerLlmStepOptions } from '@/services/agent/server-llm'
import { appendServerSessionLog } from '@/services/agent/session-logs'

export interface SpecialistToolExecutionRecord {
  round: number
  toolName: string
  args: Record<string, unknown>
  ok: boolean
  result: unknown
}

export type SpecialistLlmStepFn = (options: ServerLlmStepOptions) => Promise<AgentCompletionResponse>

export interface RunSpecialistAgentOptions {
  specialistId: string
  repoPath?: string
  systemPrompt: string
  userPrompt: string
  allowedTools: AgentToolDefinition[]
  executeTool: (toolName: string, args: Record<string, unknown>) => Promise<{ ok: boolean; result: unknown }>
  maxRounds?: number
  timeoutMs?: number
  redactionOptions?: RedactionOptions
  llmTargetOverride?: ActiveServerLlmTarget
  llmStepOverride?: SpecialistLlmStepFn
}

export interface SpecialistAgentRunOutcome {
  ok: boolean
  runId: string
  specialistId: string
  profileName: string
  model: string
  roundsUsed: number
  finalContent: string
  toolExecutions: SpecialistToolExecutionRecord[]
  error?: string
}

function parseToolCallArgs(rawArgs: string): Record<string, unknown> {
  if (!rawArgs?.trim()) return {}
  try {
    const parsed = JSON.parse(rawArgs) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * Executes a bounded, domain-specialized internal Yggit Agent loop with a hard-locked
 * minimal tool allowlist, secret redaction, and persisted session-log audit trail.
 */
export async function runSpecialistAgent(options: RunSpecialistAgentOptions): Promise<SpecialistAgentRunOutcome> {
  const runId = `spec_${options.specialistId}_${crypto.randomBytes(4).toString('hex')}`
  const sessionId = `specialist:${options.specialistId}`
  const maxRounds = Math.min(20, Math.max(1, options.maxRounds ?? 12))
  const timeoutMs = Math.min(300_000, Math.max(10_000, options.timeoutMs ?? 180_000))

  const llmTarget = options.llmTargetOverride ?? resolveActiveServerLlmTarget()
  if (!llmTarget && !options.llmStepOverride) {
    return {
      ok: false,
      runId,
      specialistId: options.specialistId,
      profileName: 'unconfigured',
      model: 'unconfigured',
      roundsUsed: 0,
      finalContent: '',
      toolExecutions: [],
      error: 'No runnable server-side AI model profile is configured in Yggit. Configure an API/CLI model profile in Yggit Agent Settings first.',
    }
  }

  const effectiveTarget: ActiveServerLlmTarget = llmTarget ?? {
    profileId: 'test-override',
    profileName: 'Test Specialist Profile',
    config: {
      provider: 'openai',
      model: 'specialist-test-model',
      temperature: 0.1,
      stream: false,
    },
  }

  const allowedToolMap = new Map<string, AgentToolDefinition>()
  const allowedToolNameSet = new Set<string>()
  for (const def of options.allowedTools) {
    allowedToolMap.set(def.function.name, def)
    allowedToolNameSet.add(def.function.name)
  }

  const redactionOpts = options.redactionOptions ?? DEFAULT_REDACTION_OPTIONS
  const redactionEngine = redactionOpts.enabled ? new RedactionEngine(redactionOpts, createRedactionSession()) : undefined
  const stepFn: SpecialistLlmStepFn = options.llmStepOverride ?? callServerLlmStep

  const messages: AgentChatMessage[] = [
    {
      id: `${runId}_sys`,
      role: 'system',
      content: options.systemPrompt,
    },
    {
      id: `${runId}_usr`,
      role: 'user',
      content: options.userPrompt,
    },
  ]

  const toolExecutions: SpecialistToolExecutionRecord[] = []
  const abortController = new AbortController()
  const timer = setTimeout(() => abortController.abort(), timeoutMs)

  appendServerSessionLog({
    sessionId,
    runId,
    kind: 'plan',
    ok: true,
    stepName: options.specialistId,
    message: `Started specialist agent "${options.specialistId}" using model ${effectiveTarget.config.model}`,
    details: options.repoPath ? `repo=${options.repoPath}` : undefined,
  })

  try {
    let finalContent = ''
    for (let round = 1; round <= maxRounds; round++) {
      const response = await stepFn({
        config: effectiveTarget.config,
        profileId: effectiveTarget.profileId,
        messages,
        tools: options.allowedTools,
        redactionEngine,
        signal: abortController.signal,
        cwd: options.repoPath,
      })

      const nativeCalls: AgentToolCall[] = Array.isArray(response.toolCalls) ? response.toolCalls : []
      const fallbackCalls: AgentToolCall[] = nativeCalls.length === 0 && response.content ? parseFallbackToolCalls(response.content, allowedToolNameSet).toolCalls : []
      const activeCalls = nativeCalls.length > 0 ? nativeCalls : fallbackCalls

      if (activeCalls.length === 0) {
        finalContent = stripToolCodeBlocks(response.content || '').trim()
        appendServerSessionLog({
          sessionId,
          runId,
          kind: 'summary',
          ok: true,
          stepName: options.specialistId,
          message: `Completed in ${round} round(s) with ${toolExecutions.length} tool execution(s).`,
          details: finalContent.slice(0, 1000),
        })
        return {
          ok: true,
          runId,
          specialistId: options.specialistId,
          profileName: effectiveTarget.profileName,
          model: effectiveTarget.config.model,
          roundsUsed: round,
          finalContent,
          toolExecutions,
        }
      }

      messages.push({
        id: `${runId}_asst_${round}`,
        role: 'assistant',
        content: response.content || '',
        tool_calls: activeCalls,
      })

      for (const call of activeCalls) {
        const toolName = call.function.name
        const args = parseToolCallArgs(call.function.arguments)

        let execOutcome: { ok: boolean; result: unknown }
        if (!allowedToolMap.has(toolName)) {
          execOutcome = {
            ok: false,
            result: {
              error: `Tool "${toolName}" is outside the strict allowlist for specialist "${options.specialistId}". Allowed tools: ${[...allowedToolMap.keys()].join(', ')}`,
            },
          }
        } else {
          try {
            execOutcome = await options.executeTool(toolName, args)
          } catch (err) {
            execOutcome = {
              ok: false,
              result: { error: err instanceof Error ? err.message : String(err) },
            }
          }
        }

        toolExecutions.push({
          round,
          toolName,
          args,
          ok: execOutcome.ok,
          result: execOutcome.result,
        })

        appendServerSessionLog({
          sessionId,
          runId,
          kind: 'tool_call',
          ok: execOutcome.ok,
          stepName: options.specialistId,
          toolName,
          message: `Round ${round}: ${toolName} -> ${execOutcome.ok ? 'ok' : 'failed'}`,
        })

        messages.push({
          id: `${runId}_tool_${call.id}`,
          role: 'tool',
          name: toolName,
          tool_call_id: call.id,
          content: JSON.stringify(execOutcome.result ?? { ok: execOutcome.ok }).slice(0, 18_000),
        })
      }
    }

    const limitErr = `Specialist "${options.specialistId}" reached maxRounds (${maxRounds}) before completing.`
    appendServerSessionLog({
      sessionId,
      runId,
      kind: 'error',
      ok: false,
      stepName: options.specialistId,
      message: limitErr,
    })
    return {
      ok: false,
      runId,
      specialistId: options.specialistId,
      profileName: effectiveTarget.profileName,
      model: effectiveTarget.config.model,
      roundsUsed: maxRounds,
      finalContent,
      toolExecutions,
      error: limitErr,
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    appendServerSessionLog({
      sessionId,
      runId,
      kind: 'error',
      ok: false,
      stepName: options.specialistId,
      message: errMsg,
    })
    return {
      ok: false,
      runId,
      specialistId: options.specialistId,
      profileName: effectiveTarget.profileName,
      model: effectiveTarget.config.model,
      roundsUsed: 0,
      finalContent: '',
      toolExecutions,
      error: errMsg,
    }
  } finally {
    clearTimeout(timer)
  }
}
