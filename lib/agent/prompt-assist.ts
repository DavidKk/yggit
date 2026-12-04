import { createTraceId } from '@/lib/logger'

import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import { sendAgentCompletion } from './openapi-client'
import { createRedactionSession, RedactionEngine } from './redact/engine'
import type { RedactionOptions } from './redact/types'
import { recordAgentTrace } from './trace-logger'
import { AGENT_PRESETS, type EphemeralAgentConfig } from './types'

export type PromptAssistAction = 'generate' | 'optimize' | 'concise' | 'custom'

export interface PromptAssistOptions {
  action: PromptAssistAction
  instruction?: string
  name: string
  description: string
  currentContent: string
  config?: EphemeralAgentConfig
  profileId?: string
  profileName?: string
  redactionOptions?: RedactionOptions
  modelFilter?: ModelFilterOptions
  signal?: AbortSignal
  onDelta?: (partialText: string) => void
}

export function isConfigUsableForPromptAssist(config?: EphemeralAgentConfig): config is EphemeralAgentConfig {
  if (!config || !config.model?.trim()) return false
  if (config.provider === 'browser-ai' || config.provider === 'browser-local') return true
  const preset = AGENT_PRESETS[config.provider]
  if (preset?.isCli) return true
  if (config.apiKey || config.hasApiKey) return true
  return !preset?.requiresKey
}

/** Strips outer ```...``` fences if a model wraps the prompt output in a code block. */
export function stripOuterPromptFence(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('```')) return trimmed
  const withoutOpen = trimmed.replace(/^```(?:[a-zA-Z0-9_-]+)?\s*\n?/, '')
  return withoutOpen.replace(/\n?```$/, '').trim()
}

function buildSystemInstruction(action: PromptAssistAction): string {
  const modeRule =
    action === 'concise'
      ? 'Condense the system prompt to minimize token usage while preserving every safety constraint, tool instruction, and behavioral invariant.'
      : action === 'optimize'
        ? 'Refine and restructure the existing system prompt for clarity, unambiguous constraints, role framing, and step-by-step execution discipline.'
        : action === 'generate'
          ? 'Draft a clear, production-grade English System Prompt from the provided prompt name, description, and optional requirements.'
          : 'Modify the existing system prompt (or draft a new one if empty) strictly following the user edit instruction.'

  return [
    'You are an expert prompt engineer designing System Prompts for an AI coding & Git workspace assistant.',
    modeRule,
    'Rules:',
    '1. Always write the resulting System Prompt in clear, concise, structured English.',
    '2. Return ONLY the raw System Prompt text itself (Markdown headings/bullets allowed). Do NOT add explanations, preambles, or surrounding code fences.',
  ].join('\n')
}

function buildUserPrompt({
  action,
  instruction,
  name,
  description,
  currentContent,
}: Pick<PromptAssistOptions, 'action' | 'instruction' | 'name' | 'description' | 'currentContent'>): string {
  const sections: string[] = [`Action: ${action}`]
  if (name.trim()) sections.push(`Prompt Name: ${name.trim()}`)
  if (description.trim()) sections.push(`Purpose / Description: ${description.trim()}`)
  if (instruction?.trim()) sections.push(`User Instruction:\n${instruction.trim()}`)
  if (currentContent.trim()) sections.push(`Current Prompt Content:\n${currentContent.trim()}`)
  return sections.join('\n\n')
}

/**
 * Streams an inline AI System Prompt draft/refinement using the active Agent model channel.
 */
export async function runPromptAssistWithAi(options: PromptAssistOptions): Promise<{ content: string }> {
  const { action, instruction, name, description, currentContent, config, profileId, profileName, redactionOptions, modelFilter, signal, onDelta } = options

  if (!isConfigUsableForPromptAssist(config)) {
    throw new Error('NO_ACTIVE_MODEL')
  }
  if (modelFilter && !isModelAllowed(config.model, modelFilter)) {
    throw new Error('MODEL_BLOCKED')
  }

  const systemPrompt = buildSystemInstruction(action)
  const userPrompt = buildUserPrompt({ action, instruction, name, description, currentContent })
  const requestMessages = [
    { id: 'sys_prompt_assist', role: 'system' as const, content: systemPrompt, createdAt: 0 },
    { id: 'usr_prompt_assist', role: 'user' as const, content: userPrompt, createdAt: 0 },
  ]

  const engine = redactionOptions?.enabled ? new RedactionEngine(redactionOptions, createRedactionSession()) : undefined
  const startedAt = Date.now()
  const traceId = createTraceId()
  let accumulated = ''

  try {
    const res = await sendAgentCompletion({
      config,
      profileId,
      messages: requestMessages,
      redactionEngine: engine,
      signal,
      purpose: 'chat',
      onDelta: (delta) => {
        accumulated += delta
        onDelta?.(stripOuterPromptFence(accumulated))
      },
    })

    const finalContent = stripOuterPromptFence(res.content || accumulated)
    recordAgentTrace({
      traceId,
      durationMs: Date.now() - startedAt,
      status: finalContent ? 'success' : 'error',
      provider: config.provider,
      model: config.model,
      profileName,
      userPrompt: `[Prompt Assist: ${action}] ${name.trim() || 'Untitled'}`,
      requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
      toolNames: [],
      matchedSkills: [],
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: res.content || accumulated,
      visibleContent: finalContent,
      ...(finalContent ? {} : { error: 'Empty response from AI prompt assist' }),
      tokenUsage: res.usage,
    })

    if (!finalContent) {
      throw new Error('Empty response returned from AI model.')
    }
    return { content: finalContent }
  } catch (err) {
    const isAbort = (err instanceof DOMException && err.name === 'AbortError') || signal?.aborted
    if (!isAbort) {
      recordAgentTrace({
        traceId,
        durationMs: Date.now() - startedAt,
        status: 'error',
        provider: config.provider,
        model: config.model,
        profileName,
        userPrompt: `[Prompt Assist: ${action}] ${name.trim() || 'Untitled'}`,
        requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
        toolNames: [],
        matchedSkills: [],
        nativeToolCalls: [],
        fallbackToolCalls: [],
        toolExecutions: [],
        rawTurnOneContent: accumulated,
        visibleContent: '',
        error: err instanceof Error ? err.message : String(err),
      })
    }
    throw err
  }
}
