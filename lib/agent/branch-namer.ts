import { createTraceId } from '@/lib/logger'
import type { SkillDescriptor } from '@/lib/skills/types'

import { resolveActionSkillsPrompt } from './action-skills'
import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import { sendAgentCompletion } from './openapi-client'
import { createRedactionSession, RedactionEngine } from './redact/engine'
import type { RedactionOptions } from './redact/types'
import { recordAgentTrace } from './trace-logger'
import { AGENT_PRESETS, type EphemeralAgentConfig } from './types'

export interface SuggestBranchNamesOptions {
  description: string
  repo?: string
  currentBranch?: string
  existingBranches?: string[]
  changedFiles?: string[]
  config?: EphemeralAgentConfig
  profileId?: string
  profileName?: string
  redactionOptions?: RedactionOptions
  modelFilter?: ModelFilterOptions
  skills?: SkillDescriptor[]
}

export interface SuggestBranchNamesResult {
  primary: string
  suggestions: string[]
  usedAi: boolean
}

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'into', 'from', 'that', 'this', 'fix', 'feat', 'add', 'update', 'bug', 'issue'])

/** Normalize arbitrary text into a safe, valid Git branch ref segment path. */
export function sanitizeGitBranchName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .replace(/\s+/g, '-')
    .replace(/[~^:?*[\]\\@{]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/[^A-Za-z0-9._/-]+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/-+/g, '-')
    .replace(/^[./-]+|[./-]+$/g, '')
  return cleaned
    .split('/')
    .map((part) => part.replace(/^[.-]+|[.-]+$/g, ''))
    .filter(Boolean)
    .join('/')
    .slice(0, 96)
}

function detectDominantFeaturePrefix(existingBranches?: string[]): 'feature' | 'feat' {
  if (!existingBranches || existingBranches.length === 0) return 'feat'
  let featureCount = 0
  let featCount = 0
  for (const name of existingBranches) {
    const clean = name.replace(/^origin\//, '')
    if (clean.startsWith('feature/')) featureCount += 1
    else if (clean.startsWith('feat/')) featCount += 1
  }
  return featureCount > featCount ? 'feature' : 'feat'
}

function detectCategoryPrefix(description: string, existingBranches?: string[]): string {
  const lower = description.toLowerCase()
  if (/hotfix|紧急|热修|urgent/i.test(lower)) return 'hotfix'
  if (/fix|bug|error|crash|broken|修复|异常|报错|崩溃|问题|错位|缺陷/i.test(lower)) return 'fix'
  if (/refactor|cleanup|优化|重构|拆分|整理/i.test(lower)) return 'refactor'
  if (/docs|doc|readme|prd|文档/i.test(lower)) return 'docs'
  if (/test|spec|jest|e2e|测试/i.test(lower)) return 'test'
  if (/chore|build|ci|deps|升级|构建|配置/i.test(lower)) return 'chore'
  return detectDominantFeaturePrefix(existingBranches)
}

function avoidExistingCollisions(candidates: string[], existingBranches?: string[]): string[] {
  const taken = new Set(
    (existingBranches || []).map((b) =>
      b
        .replace(/^refs\/(heads|remotes\/[^/]+)\//, '')
        .replace(/^origin\//, '')
        .toLowerCase()
    )
  )
  const deduped = Array.from(new Set(candidates.map(sanitizeGitBranchName).filter(Boolean)))
  if (deduped.length === 0) return []
  const unused = deduped.filter((c) => !taken.has(c.toLowerCase()))
  if (unused.length > 0) {
    return [...unused, ...deduped.filter((c) => taken.has(c.toLowerCase()))].slice(0, 5)
  }
  // If every candidate already exists, append `-v2` / numeric suffix to the top choice.
  const base = deduped[0]
  let suffix = 2
  while (taken.has(`${base}-${suffix}`.toLowerCase()) && suffix < 20) suffix += 1
  return [`${base}-${suffix}`, ...deduped.slice(0, 4)]
}

/** Deterministic offline branch-name generator used as immediate fallback when AI is unconfigured or fails. */
export function buildHeuristicBranchNames(options: Pick<SuggestBranchNamesOptions, 'description' | 'existingBranches' | 'changedFiles'>): SuggestBranchNamesResult {
  const desc = options.description.trim()
  const ticketMatch = desc.match(/\b([A-Z]{2,10}-\d+)\b/i)
  const ticket = ticketMatch ? ticketMatch[1].toUpperCase() : ''
  const category = detectCategoryPrefix(desc, options.existingBranches)

  const asciiWords = desc
    .replace(/\b[A-Z]{2,10}-\d+\b/gi, ' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    .slice(0, 5)

  const fileTokens = (options.changedFiles || [])
    .slice(0, 3)
    .map(
      (p) =>
        p
          .split('/')
          .pop()
          ?.replace(/\.[^.]+$/, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-') || ''
    )
    .filter(Boolean)

  const slugParts = asciiWords.length > 0 ? asciiWords : fileTokens
  const slug = (slugParts.join('-') || 'work-item').slice(0, 48)

  const rawCandidates = ticket
    ? [`${category}/${ticket}/${slug}`, `${category}/${ticket}`, `${category}/${slug}`, `feature/${ticket}/${slug}`, `chore/${ticket}`]
    : [`${category}/${slug}`, `feature/${slug}`, `chore/${slug}`, `fix/${slug}`, `${category}/${slug}-update`]

  const resolved = avoidExistingCollisions(rawCandidates, options.existingBranches)
  return {
    primary: resolved[0] || `${category}/work-item`,
    suggestions: resolved,
    usedAi: false,
  }
}

/** Extract clean candidate branch names from LLM raw response text. */
export function parseAiBranchSuggestions(raw: string, existingBranches?: string[]): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const unwrapped = trimmed.replace(/^```(?:json)?\s*\n?([\s\S]*?)```$/i, '$1').trim()
  if (unwrapped.startsWith('{')) {
    try {
      const parsed = JSON.parse(unwrapped) as { primary?: unknown; suggestions?: unknown }
      const list: string[] = []
      if (typeof parsed.primary === 'string') list.push(parsed.primary)
      if (Array.isArray(parsed.suggestions)) {
        for (const item of parsed.suggestions) {
          if (typeof item === 'string') list.push(item)
        }
      }
      const normalized = avoidExistingCollisions(list, existingBranches)
      if (normalized.length > 0) return normalized
    } catch {
      // Fall back to line parsing below
    }
  }

  const lines = unwrapped
    .split('\n')
    .map((line) => line.replace(/^[-*\d.)\s]+/, '').trim())
    .filter(Boolean)
  return avoidExistingCollisions(lines, existingBranches)
}

function isConfigUsableForBranchAi(config?: EphemeralAgentConfig): config is EphemeralAgentConfig {
  if (!config || !config.model?.trim()) return false
  if (config.provider === 'browser-ai' || config.provider === 'browser-local') return true
  const preset = AGENT_PRESETS[config.provider]
  if (preset?.isCli) return true
  if (config.apiKey || config.hasApiKey) return true
  return !preset?.requiresKey
}

/**
 * Generate concise, convention-matched Git branch names from natural language description (and optional dirty files),
 * automatically aligning prefixes with repository branch samples and falling back to heuristics when offline.
 */
export async function suggestBranchNamesWithAi(options: SuggestBranchNamesOptions): Promise<SuggestBranchNamesResult> {
  const fallback = buildHeuristicBranchNames(options)
  const { config, modelFilter, repo, currentBranch, existingBranches = [], changedFiles = [], description, profileId, profileName, redactionOptions } = options

  if (!isConfigUsableForBranchAi(config)) {
    return fallback
  }
  if (modelFilter && !isModelAllowed(config.model, modelFilter)) {
    return fallback
  }

  const branchSamples = existingBranches.filter(Boolean).slice(0, 15).join(', ')
  const fileSamples = changedFiles.filter(Boolean).slice(0, 10).join(', ')
  const { promptSuffix: skillsSuffix, matchedSkillNames } = await resolveActionSkillsPrompt('branch_naming', config, options.skills)

  const systemPrompt = [
    'You generate 4 to 5 concise, valid Git branch names in ASCII kebab-case matching repository and open-source naming conventions.',
    'Return strict JSON only: {"primary":"<best branch name>","suggestions":["<best>","<concise alt>","<type alt>","<scope alt>"]}.',
    'Use ASCII letters, digits, `/`, `-`, `.` only (no spaces or special shell characters). Preserve optional issue or PR references (e.g. #123 or JIRA-123) only when explicitly mentioned in the description.',
  ].join(' ')

  const requestMessages = [
    {
      id: 'sys_branch_namer',
      role: 'system' as const,
      content: skillsSuffix ? `${systemPrompt}${skillsSuffix}` : systemPrompt,
    },
    {
      id: 'usr_branch_namer',
      role: 'user' as const,
      content: [
        currentBranch ? `Base branch: ${currentBranch}` : '',
        branchSamples ? `Existing repository branch naming examples: ${branchSamples}` : '',
        fileSamples ? `Modified workspace files: ${fileSamples}` : '',
        description.trim() ? `Task description: ${description.trim()}` : 'Task description: (derive directly from modified workspace files)',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ]

  const start = Date.now()
  const traceId = createTraceId()
  const engine = redactionOptions?.enabled ? new RedactionEngine(redactionOptions, createRedactionSession()) : undefined

  try {
    const res = await sendAgentCompletion({
      config,
      profileId,
      messages: requestMessages,
      redactionEngine: engine,
      purpose: 'chat',
    })
    const parsed = parseAiBranchSuggestions(res.content || '', existingBranches)
    const primary = parsed[0] || fallback.primary
    const suggestions = parsed.length > 0 ? parsed : fallback.suggestions

    recordAgentTrace({
      traceId,
      durationMs: Date.now() - start,
      status: parsed.length > 0 ? 'success' : 'error',
      provider: config.provider,
      model: config.model,
      profileName,
      repo: repo || undefined,
      userPrompt: `[AI Branch] ${description.trim().slice(0, 120) || `${changedFiles.length} file(s)`}`,
      requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
      toolNames: [],
      matchedSkills: matchedSkillNames,
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: res.content || '',
      visibleContent: suggestions.join('\n'),
      ...(parsed.length > 0 ? {} : { error: 'Failed to parse branch names from AI response' }),
      tokenUsage: res.usage,
    })

    return {
      primary,
      suggestions,
      usedAi: parsed.length > 0,
    }
  } catch (err) {
    recordAgentTrace({
      traceId,
      durationMs: Date.now() - start,
      status: 'error',
      provider: config.provider,
      model: config.model,
      profileName,
      repo: repo || undefined,
      userPrompt: `[AI Branch] ${description.trim().slice(0, 120) || `${changedFiles.length} file(s)`}`,
      requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
      toolNames: [],
      matchedSkills: matchedSkillNames,
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: '',
      visibleContent: '',
      error: err instanceof Error ? err.message : 'Unknown error',
    })
    return fallback
  }
}
