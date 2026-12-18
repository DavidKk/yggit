import { appendCommitAttributionTrailers } from '@/lib/git/commit-attribution'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n/locales'
import { createTraceId } from '@/lib/logger'
import type { SkillDescriptor } from '@/lib/skills/types'

import { resolveActionSkillsPrompt } from './action-skills'
import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import { sendAgentCompletion } from './openapi-client'
import { createRedactionSession, RedactionEngine } from './redact/engine'
import type { RedactionOptions } from './redact/types'
import { recordAgentTrace } from './trace-logger'
import { AGENT_PRESETS, type EphemeralAgentConfig } from './types'

export interface ComposeCommitFile {
  path: string
  status: string
}

export interface ComposeCommitOptions {
  repo: string
  files: ComposeCommitFile[]
  diffSnippets?: Array<{ path: string; diff: string }>
  config?: EphemeralAgentConfig
  profileId?: string
  profileName?: string
  redactionOptions?: RedactionOptions
  modelFilter?: ModelFilterOptions
  skills?: SkillDescriptor[]
  /** Active UI locale so generated commit titles and descriptions match the user's language. */
  locale?: Locale
}

export interface ComposeCommitResult {
  summary: string
  description: string
  usedAi: boolean
}

function fileName(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx >= 0 ? path.slice(idx + 1) : path
}

const COMMIT_LANGUAGE_LABELS: Record<Locale, string> = {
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

const FALLBACK_TEMPLATES: Record<Locale, { update: (list: string, extra: number) => string; header: string }> = {
  en: {
    update: (list, extra) => `update ${list}${extra > 0 ? ` and ${extra} other files` : ''}`,
    header: 'Contains changes to the following files:',
  },
  zh: {
    update: (list, extra) => `更新 ${list}${extra > 0 ? ` 等 ${extra} 个文件` : ''}`,
    header: '包含以下文件变更：',
  },
  cht: {
    update: (list, extra) => `更新 ${list}${extra > 0 ? ` 等 ${extra} 個檔案` : ''}`,
    header: '包含以下檔案變更：',
  },
  ja: {
    update: (list, extra) => `${list}${extra > 0 ? ` ほか${extra}件のファイル` : ''} を更新`,
    header: '以下のファイルの変更を含みます:',
  },
  ko: {
    update: (list, extra) => `${list}${extra > 0 ? ` 외 ${extra}개 파일` : ''} 업데이트`,
    header: '다음 파일의 변경 사항을 포함합니다:',
  },
  fr: {
    update: (list, extra) => `mettre à jour ${list}${extra > 0 ? ` et ${extra} autres fichiers` : ''}`,
    header: 'Contient les modifications des fichiers suivants :',
  },
  de: {
    update: (list, extra) => `${list}${extra > 0 ? ` und ${extra} weitere Dateien` : ''} aktualisieren`,
    header: 'Enthält Änderungen an folgenden Dateien:',
  },
  es: {
    update: (list, extra) => `actualizar ${list}${extra > 0 ? ` y ${extra} archivos más` : ''}`,
    header: 'Contiene cambios en los siguientes archivos:',
  },
  ru: {
    update: (list, extra) => `обновить ${list}${extra > 0 ? ` и еще ${extra} файл(ов)` : ''}`,
    header: 'Содержит изменения в следующих файлах:',
  },
  'pt-BR': {
    update: (list, extra) => `atualizar ${list}${extra > 0 ? ` e mais ${extra} arquivos` : ''}`,
    header: 'Contém alterações nos seguintes arquivos:',
  },
}

function resolveCommitLocale(locale?: Locale): Locale {
  return locale && isLocale(locale) ? locale : DEFAULT_LOCALE
}

export function buildFallbackCommitMessage(files: ComposeCommitFile[], locale?: Locale): { summary: string; description: string } {
  const resolvedLocale = resolveCommitLocale(locale)
  const tpl = FALLBACK_TEMPLATES[resolvedLocale]
  const names = files.slice(0, 3).map((f) => fileName(f.path))
  const extraCount = Math.max(0, files.length - 3)
  return {
    summary: `feat(workspace): ${tpl.update(names.join(', '), extraCount)}`,
    description: `${tpl.header}\n${files.map((f) => `- ${f.path} (${f.status})`).join('\n')}`,
  }
}

function normalizeCommitDescription(raw: unknown): string {
  if (Array.isArray(raw)) {
    const items = raw
      .map((entry) => String(entry ?? '').trim())
      .filter(Boolean)
      .map((line) => (/^[-*•]\s/.test(line) ? line : `- ${line}`))
    return items.join('\n')
  }
  if (typeof raw === 'string') {
    return raw.trim()
  }
  return ''
}

function tryParseCommitJson(text: string): { summary: string; description: string } | null {
  const candidates = [text]
  const firstBrace = text.indexOf('{')
  const lastBrace = text.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1))
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>
      const rawSummary = parsed.summary ?? parsed.title ?? parsed.subject
      if (typeof rawSummary !== 'string' || !rawSummary.trim()) continue
      const rawDescription = parsed.description ?? parsed.body ?? parsed.details
      return {
        summary: rawSummary.trim().slice(0, 120),
        description: normalizeCommitDescription(rawDescription),
      }
    } catch {
      // Continue trying next candidate
    }
  }
  return null
}

export function parseAiCommitResponse(raw: string): { summary: string; description: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const fencedMatch = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i)
  const unwrapped = (fencedMatch ? fencedMatch[1] : trimmed).trim()
  const jsonParsed = tryParseCommitJson(unwrapped)
  if (jsonParsed) return jsonParsed

  const lines = unwrapped.split('\n').map((l) => l.trimEnd())
  const summary = (lines[0] || '')
    .replace(/^[-*#>\s]+/, '')
    .trim()
    .slice(0, 120)
  if (!summary) return null
  const description = lines.slice(1).join('\n').trim()
  return { summary, description }
}

function isConfigUsableForCommitAi(config?: EphemeralAgentConfig): config is EphemeralAgentConfig {
  if (!config || !config.model?.trim()) return false
  if (config.provider === 'browser-ai' || config.provider === 'browser-local') return true
  const preset = AGENT_PRESETS[config.provider]
  if (preset?.isCli) return true
  if (config.apiKey || config.hasApiKey) return true
  return !preset?.requiresKey
}

/**
 * Generates a Conventional Commits summary & description using the configured AI channel,
 * falling back to a deterministic template if AI is unconfigured or fails.
 */
export async function composeCommitMessageWithAi(options: ComposeCommitOptions): Promise<ComposeCommitResult> {
  const { repo, files, diffSnippets = [], config, profileId, profileName, redactionOptions, modelFilter } = options
  const resolvedLocale = resolveCommitLocale(options.locale)
  const targetLanguage = COMMIT_LANGUAGE_LABELS[resolvedLocale]
  const fallback = buildFallbackCommitMessage(files, resolvedLocale)

  if (!isConfigUsableForCommitAi(config)) {
    return { ...fallback, usedAi: false }
  }
  if (modelFilter && !isModelAllowed(config.model, modelFilter)) {
    return { ...fallback, usedAi: false }
  }

  const fileListText = files
    .slice(0, 30)
    .map((f) => `- ${f.path} (${f.status})`)
    .join('\n')

  const diffText = diffSnippets
    .filter((d) => d.diff.trim())
    .map((d) => `### ${d.path}\n${d.diff.slice(0, 900)}`)
    .join('\n\n')
    .slice(0, 3600)

  const { promptSuffix: skillsSuffix, matchedSkillNames } = await resolveActionSkillsPrompt('commit_message', config, options.skills)
  const languageRule =
    resolvedLocale === 'en'
      ? 'Keep the Conventional Commits <type>(<scope>) prefix standard, and write BOTH the imperative <subject> and every bullet point in "description" in English.'
      : `Keep ONLY the Conventional Commits <type>(<scope>) prefix in standard ASCII lowercase (e.g. feat, fix, refactor), and write BOTH the <subject> and every bullet point in "description" strictly in ${targetLanguage}.`
  const baseSystemPrompt =
    'You generate structured Conventional Commits messages with BOTH a concise title and a non-empty multi-line description. ' +
    'Return ONLY valid JSON: {"summary":"<type>(<scope>): <summary <= 72 chars>","description":"- <what changed & why>\\n- <key details / affected modules>"}. ' +
    'Always include 2-5 informative bullet points in "description" so reviewers understand the motivation, implementation details, and impact beyond the short title. ' +
    languageRule
  const systemPrompt = skillsSuffix ? `${baseSystemPrompt}${skillsSuffix}\n\n[Language Override]: ${languageRule}` : baseSystemPrompt
  const userPrompt = `Output language: ${targetLanguage}\nChanged files:\n${fileListText}${diffText ? `\n\nDiff excerpts:\n${diffText}` : ''}`

  const requestMessages = [
    { id: 'sys_commit', role: 'system' as const, content: systemPrompt },
    { id: 'usr_commit', role: 'user' as const, content: userPrompt },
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

    const parsed = parseAiCommitResponse(res.content || '')
    recordAgentTrace({
      traceId,
      durationMs: Date.now() - startedAt,
      status: parsed ? 'success' : 'error',
      provider: config.provider,
      model: config.model,
      profileName,
      repo: repo || undefined,
      userPrompt: `[AI Commit] ${files.length} file(s)`,
      requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
      toolNames: [],
      matchedSkills: matchedSkillNames,
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: res.content || '',
      visibleContent: parsed ? `${parsed.summary}\n\n${parsed.description}`.trim() : '',
      ...(parsed ? {} : { error: 'Failed to parse commit message from AI response' }),
      tokenUsage: res.usage,
    })

    if (!parsed) {
      return { ...fallback, usedAi: false }
    }
    const baseDescription = parsed.description.trim() || fallback.description
    const finalDescription = appendCommitAttributionTrailers(baseDescription, { agentName: 'yggi' })
    return { summary: parsed.summary, description: finalDescription, usedAi: true }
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
      userPrompt: `[AI Commit] ${files.length} file(s)`,
      requestMessages: requestMessages.map((m) => ({ role: m.role, content: m.content })),
      toolNames: [],
      matchedSkills: matchedSkillNames,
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
