import { createTraceId } from '@/lib/logger'
import type { SkillDescriptor } from '@/lib/skills/types'

import { resolveActionSkillsPrompt } from './action-skills'
import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import { sendAgentCompletion } from './openapi-client'
import { createRedactionSession, RedactionEngine } from './redact/engine'
import type { RedactionOptions } from './redact/types'
import { recordAgentTrace } from './trace-logger'
import { AGENT_PRESETS, type EphemeralAgentConfig } from './types'

export interface PolishReviewCommentOptions {
  draft: string
  locationLabel?: string
  mode?: 'inline' | 'reply' | 'general'
  repo?: string
  config?: EphemeralAgentConfig
  profileId?: string
  profileName?: string
  redactionOptions?: RedactionOptions
  modelFilter?: ModelFilterOptions
  skills?: SkillDescriptor[]
}

export class ReviewCommentAiUnconfiguredError extends Error {
  constructor() {
    super('Review comment AI requires a configured Agent model')
    this.name = 'ReviewCommentAiUnconfiguredError'
  }
}

export function isConfigUsableForReviewAi(config?: EphemeralAgentConfig, modelFilter?: ModelFilterOptions): config is EphemeralAgentConfig {
  if (!config || !config.model?.trim()) return false
  if (!isModelAllowed(config.model, modelFilter)) return false
  const preset = AGENT_PRESETS[config.provider]
  const requiresKey = preset?.requiresKey ?? false
  return !requiresKey || Boolean(config.apiKey?.trim() || config.hasApiKey)
}

function stripOuterMarkdownFence(raw: string): string {
  const trimmed = raw.trim()
  const singleFence = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i)
  if (!singleFence) return trimmed
  const inner = singleFence[1]?.trim() || ''
  // Only unwrap when the outer fence wasn't enclosing another inner fence block
  if (!inner.includes('```')) return inner
  return trimmed
}

/**
 * Polish a draft MR/PR review comment into clear, constructive Markdown while preserving code symbols and line references.
 */
export async function polishReviewCommentWithAi(options: PolishReviewCommentOptions): Promise<string> {
  const draft = options.draft.trim()
  if (!draft) {
    throw new Error('Draft comment cannot be empty')
  }

  const { config, modelFilter } = options
  if (!isConfigUsableForReviewAi(config, modelFilter)) {
    throw new ReviewCommentAiUnconfiguredError()
  }

  const start = Date.now()
  const traceId = createTraceId()
  const contextLines = [options.mode ? `Comment context: ${options.mode}` : '', options.locationLabel ? `Location: ${options.locationLabel}` : ''].filter(Boolean)
  const { promptSuffix: skillsSuffix, matchedSkillNames } = await resolveActionSkillsPrompt('review_comment', config, options.skills)
  const baseSystemPrompt = [
    'You are a thoughtful senior engineer polishing a draft Pull Request / Merge Request review comment.',
    'Improve clarity, structure, and constructive tone in Markdown while keeping the SAME natural language as the draft.',
    'Preserve all technical facts, symbol names, file paths, line references, ```suggestion blocks, code fences, links, and formatting intact.',
    'Output ONLY the polished Markdown comment body with no surrounding chatter or extra outer code fence.',
  ].join(' ')

  const requestMessages = [
    {
      id: 'sys_review_polish',
      role: 'system' as const,
      content: skillsSuffix ? `${baseSystemPrompt}${skillsSuffix}` : baseSystemPrompt,
    },
    {
      id: 'usr_review_polish',
      role: 'user' as const,
      content: [contextLines.join('\n'), 'Draft review comment:', draft].filter(Boolean).join('\n\n'),
    },
  ]

  const engine = options.redactionOptions?.enabled ? new RedactionEngine(options.redactionOptions, createRedactionSession()) : undefined

  try {
    const res = await sendAgentCompletion({
      config,
      profileId: options.profileId,
      messages: requestMessages,
      redactionEngine: engine,
      purpose: 'chat',
    })

    const polished = stripOuterMarkdownFence(res.content || '')
    if (!polished) {
      throw new Error('Model returned an empty polished comment')
    }

    recordAgentTrace({
      traceId,
      durationMs: Date.now() - start,
      status: 'success',
      provider: config.provider,
      model: config.model,
      profileName: options.profileName,
      repo: options.repo,
      userPrompt: draft,
      requestMessages,
      toolNames: [],
      matchedSkills: matchedSkillNames,
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: res.content,
      visibleContent: polished,
      tokenUsage: res.usage,
    })

    return polished
  } catch (err) {
    recordAgentTrace({
      traceId,
      durationMs: Date.now() - start,
      status: 'error',
      provider: config.provider,
      model: config.model,
      profileName: options.profileName,
      repo: options.repo,
      userPrompt: draft,
      requestMessages,
      toolNames: [],
      matchedSkills: matchedSkillNames,
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: '',
      visibleContent: '',
      error: err instanceof Error ? err.message : 'Failed to polish comment',
    })
    throw err
  }
}
