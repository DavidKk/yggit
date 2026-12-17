import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n/locales'
import { createTraceId } from '@/lib/logger'
import type { SkillDescriptor } from '@/lib/skills/types'

import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import { sendAgentCompletion } from './openapi-client'
import { createRedactionSession, RedactionEngine } from './redact/engine'
import type { RedactionOptions } from './redact/types'
import { recordAgentTrace } from './trace-logger'
import { AGENT_PRESETS, type EphemeralAgentConfig } from './types'

export interface ComposeMrFileItem {
  path: string
  status: string
  additions?: number
  deletions?: number
  isConfig?: boolean
}

export interface ComposeMrCommitItem {
  shortSha: string
  subject: string
}

export interface ComposeMrOptions {
  repo: string
  provider: 'github' | 'gitlab'
  sourceBranch: string
  targetBranch: string
  commits?: ComposeMrCommitItem[]
  files?: ComposeMrFileItem[]
  diffSnippets?: Array<{ path: string; diff: string }>
  existingHint?: string
  config?: EphemeralAgentConfig
  profileId?: string
  profileName?: string
  redactionOptions?: RedactionOptions
  modelFilter?: ModelFilterOptions
  skills?: SkillDescriptor[]
  locale?: Locale
}

export interface ComposeMrResult {
  title: string
  description: string
  usedAi: boolean
}

const MR_LANGUAGE_LABELS: Record<Locale, string> = {
  en: 'English',
  zh: 'Simplified Chinese (简体中文)',
  cht: 'Traditional Chinese (繁體中文)',
  ja: 'Japanese (日本語)',
  fr: 'French (Français)',
  de: 'German (Deutsch)',
  es: 'Spanish (Español)',
  ru: 'Russian (Русский)',
  'pt-BR': 'Brazilian Portuguese (Português)',
  ko: 'Korean (한국어)',
}

function resolveMrLocale(locale?: Locale): Locale {
  return locale && isLocale(locale) ? locale : DEFAULT_LOCALE
}

export function buildFallbackMrContent(options: { sourceBranch: string; targetBranch: string; commits?: ComposeMrCommitItem[]; files?: ComposeMrFileItem[]; locale?: Locale }): {
  title: string
  description: string
} {
  const resolvedLocale = resolveMrLocale(options.locale)
  const commits = options.commits || []
  const files = options.files || []

  const firstCommitSubject = commits[0]?.subject?.trim()
  const title = (firstCommitSubject || `Merge ${options.sourceBranch} into ${options.targetBranch}`).slice(0, 120)

  const isZh = resolvedLocale === 'zh'
  const isCht = resolvedLocale === 'cht'
  const summaryHeading = isZh ? '## 变更概述' : isCht ? '## 變更概述' : '## Summary'
  const changesHeading = isZh ? '## 核心改动' : isCht ? '## 核心改動' : '## Key Changes'
  const filesHeading = isZh ? '## 涉及文件' : isCht ? '## 涉及檔案' : '## Affected Files'

  const summaryLine = isZh
    ? `将 \`${options.sourceBranch}\` 合入 \`${options.targetBranch}\`（共 ${commits.length || 1} 个提交，涉及 ${files.length} 个文件）。`
    : isCht
      ? `將 \`${options.sourceBranch}\` 合入 \`${options.targetBranch}\`（共 ${commits.length || 1} 個提交，涉及 ${files.length} 個檔案）。`
      : `Merge \`${options.sourceBranch}\` into \`${options.targetBranch}\` (${commits.length || 1} commit(s), ${files.length} changed file(s)).`

  const commitLines =
    commits.length > 0
      ? commits
          .slice(0, 12)
          .map((c) => `- \`${c.shortSha}\` ${c.subject}`)
          .join('\n')
      : `- \`${options.sourceBranch}\` -> \`${options.targetBranch}\``

  const fileLines =
    files.length > 0
      ? files
          .slice(0, 15)
          .map((f) => `- \`${f.path}\` (${f.status})`)
          .join('\n')
      : ''

  const sections = [`${summaryHeading}\n${summaryLine}`, `${changesHeading}\n${commitLines}`]
  if (fileLines) {
    sections.push(`${filesHeading}\n${fileLines}`)
  }

  return {
    title,
    description: sections.join('\n\n'),
  }
}

function normalizeMrDescription(raw: unknown): string {
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => String(entry ?? '').trim())
      .filter(Boolean)
      .map((line) => (/^[-*•#]\s/.test(line) ? line : `- ${line}`))
      .join('\n')
  }
  if (typeof raw === 'string') {
    return raw.trim()
  }
  return ''
}

export function parseAiMrResponse(raw: string): { title: string; description: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const fencedMatch = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i)
  const unwrapped = (fencedMatch ? fencedMatch[1] : trimmed).trim()

  const candidates = [unwrapped]
  const firstBrace = unwrapped.indexOf('{')
  const lastBrace = unwrapped.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(unwrapped.slice(firstBrace, lastBrace + 1))
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>
      const rawTitle = parsed.title ?? parsed.summary ?? parsed.subject
      if (typeof rawTitle !== 'string' || !rawTitle.trim()) continue
      const rawDescription = parsed.description ?? parsed.body ?? parsed.details
      return {
        title: rawTitle.trim().slice(0, 120),
        description: normalizeMrDescription(rawDescription),
      }
    } catch {
      // Continue trying next candidate
    }
  }

  const lines = unwrapped.split('\n').map((l) => l.trimEnd())
  const title = (lines[0] || '')
    .replace(/^[-*#>\s]+/, '')
    .trim()
    .slice(0, 120)
  if (!title) return null
  const description = lines.slice(1).join('\n').trim()
  return { title, description }
}

function isConfigUsableForMrAi(config?: EphemeralAgentConfig): config is EphemeralAgentConfig {
  if (!config || !config.model?.trim()) return false
  if (config.provider === 'browser-ai' || config.provider === 'browser-local') return true
  const preset = AGENT_PRESETS[config.provider]
  if (preset?.isCli) return true
  if (config.apiKey || config.hasApiKey) return true
  return !preset?.requiresKey
}

/**
 * Generates a structured Merge Request / Pull Request title and Markdown description
 * from whole-branch net commits, changed file metadata, and diff excerpts.
 */
export async function composeMergeRequestWithAi(options: ComposeMrOptions): Promise<ComposeMrResult> {
  const {
    repo,
    provider,
    sourceBranch,
    targetBranch,
    commits = [],
    files = [],
    diffSnippets = [],
    existingHint,
    config,
    profileId,
    profileName,
    redactionOptions,
    modelFilter,
  } = options
  const resolvedLocale = resolveMrLocale(options.locale)
  const targetLanguage = MR_LANGUAGE_LABELS[resolvedLocale]
  const fallback = buildFallbackMrContent({
    sourceBranch,
    targetBranch,
    commits,
    files,
    locale: resolvedLocale,
  })

  if (!isConfigUsableForMrAi(config)) {
    return { ...fallback, usedAi: false }
  }
  if (modelFilter && !isModelAllowed(config.model, modelFilter)) {
    return { ...fallback, usedAi: false }
  }

  const kindLabel = provider === 'github' ? 'Pull Request' : 'Merge Request'
  const commitListText = commits
    .slice(0, 20)
    .map((c) => `- ${c.shortSha}: ${c.subject}`)
    .join('\n')
  const fileListText = files
    .slice(0, 35)
    .map((f) => {
      const statPart = typeof f.additions === 'number' || typeof f.deletions === 'number' ? ` (+${f.additions ?? 0}/-${f.deletions ?? 0})` : ''
      const cfgTag = f.isConfig ? ' [CONFIG]' : ''
      return `- ${f.path} (${f.status})${statPart}${cfgTag}`
    })
    .join('\n')
  const diffText = diffSnippets
    .filter((d) => d.diff.trim())
    .map((d) => `### ${d.path}\n${d.diff.slice(0, 1000)}`)
    .join('\n\n')
    .slice(0, 4800)

  const systemPrompt =
    `You author clear, reviewer-friendly ${kindLabel} titles and structured Markdown descriptions from net branch changes. ` +
    'Return ONLY valid JSON: {"title":"<concise title <= 90 chars, preserving any ticket prefix like JZY-1234 from branch/commits>","description":"<Markdown body with Summary, Key Changes, and Impact/Config Notes sections>"}. ' +
    `Write all prose and section headings strictly in ${targetLanguage} (keep Conventional Commit type prefixes like feat/fix/refactor or ticket keys in standard ASCII).`

  const promptParts = [
    `Output language: ${targetLanguage}`,
    `Direction: ${sourceBranch} -> ${targetBranch}`,
    commits.length > 0 ? `Commits (${commits.length}):\n${commitListText}` : '',
    files.length > 0 ? `Changed files (${files.length}):\n${fileListText}` : '',
    existingHint?.trim() ? `Author hint / focus notes:\n${existingHint.trim()}` : '',
    diffText ? `Key diff excerpts:\n${diffText}` : '',
  ].filter(Boolean)

  const requestMessages = [
    { id: 'sys_mr_compose', role: 'system' as const, content: systemPrompt },
    { id: 'usr_mr_compose', role: 'user' as const, content: promptParts.join('\n\n') },
  ]

  const engine = redactionOptions?.enabled ? new RedactionEngine(redactionOptions, createRedactionSession()) : undefined
  const startedAt = Date.now()
  const traceId = createTraceId()

  try {
    const res = await sendAgentCompletion({
      config,
      profileId,
      messages: requestMessages,
      redactionEngine: engine,
      purpose: 'chat',
    })

    const parsed = parseAiMrResponse(res.content || '')
    recordAgentTrace({
      traceId,
      durationMs: Date.now() - startedAt,
      status: parsed ? 'success' : 'error',
      provider: config.provider,
      model: config.model,
      profileName,
      repo: repo || undefined,
      userPrompt: `[AI ${kindLabel}] ${sourceBranch} -> ${targetBranch} (${files.length} files)`,
      requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
      toolNames: [],
      matchedSkills: [],
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: res.content || '',
      visibleContent: parsed ? `${parsed.title}\n\n${parsed.description}`.trim() : '',
      ...(parsed ? {} : { error: 'Failed to parse MR title/description from AI response' }),
      tokenUsage: res.usage,
    })

    if (!parsed) {
      return { ...fallback, usedAi: false }
    }
    return {
      title: parsed.title,
      description: parsed.description.trim() || fallback.description,
      usedAi: true,
    }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    recordAgentTrace({
      traceId,
      durationMs: Date.now() - startedAt,
      status: 'error',
      provider: config.provider,
      model: config.model,
      profileName,
      repo: repo || undefined,
      userPrompt: `[AI ${kindLabel}] ${sourceBranch} -> ${targetBranch}`,
      requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
      toolNames: [],
      matchedSkills: [],
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: '',
      visibleContent: '',
      error: errorMsg,
    })
    return { ...fallback, usedAi: false }
  }
}
