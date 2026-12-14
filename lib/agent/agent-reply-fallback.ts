import { isLocale, type Locale, LOCALES } from '@/lib/i18n/locales'
import { MESSAGES } from '@/lib/i18n/messages'
import { type MessageKey, type MessageParams, translate } from '@/lib/i18n/t'

export type TranslateFn = (key: MessageKey, params?: MessageParams) => string

export interface ToolExecutionSummary {
  name: string
  ok: boolean
  outputPreview?: string
}

export interface FallbackReplyInput {
  rawContent?: string
  toolExecutions?: readonly ToolExecutionSummary[]
  hitToolLimit?: boolean
  aborted?: boolean
}

const TOOL_BLOCK_PATTERN = /```\s*(?:tool_code|tool_call|function_call|tool)\b|"name"\s*:\s*"[^"]+"\s*,\s*"arguments"/i

/** Build a synchronous translator bound to a specific locale (for server or Web Worker loops). */
export function translateForLocale(locale?: Locale | string): TranslateFn {
  const resolved: Locale = locale && isLocale(locale) ? locale : 'en'
  const tree = MESSAGES[resolved]
  return (key, params) => translate(tree, key, params)
}

/** Map raw technical, HTTP, auth, network, timeout, or CLI error text to a localized user-facing message. */
export function localizeAgentError(error: unknown, t: TranslateFn, options?: { defaultFallback?: string }): string {
  const isAbortErr = error instanceof Error && error.name === 'AbortError'
  const raw = (error instanceof Error ? error.message : typeof error === 'string' ? error : '').trim()

  if (!raw && !isAbortErr) {
    return options?.defaultFallback || t('gitAgent.agentErrGeneric')
  }

  if (isAbortErr || /\b(abort(?:ed)?|timed?\s*out|timeout|etimedout|deadline exceeded)\b/i.test(raw)) {
    return t('gitAgent.agentErrTimeout')
  }
  if (/missing authorization|unauthorized|invalid.*api.?key|invalid token|authentication failed|\bhttp\s*401\b|\bstatus\s*401\b/i.test(raw)) {
    return t('gitAgent.agentErrAuth')
  }
  if (/\bforbidden\b|permission denied|\bhttp\s*403\b/i.test(raw)) {
    return t('gitAgent.agentErrForbidden')
  }
  if (/\bno such model\b|\bunknown model\b|\bmodel_not_found\b|\bhttp\s*404\b|\bstatus\s*404\b|(?:model|endpoint|route)\s+not\s+found/i.test(raw)) {
    return t('gitAgent.agentErrNotFound')
  }
  if (/rate.?limit|too many requests|insufficient_quota|quota exceeded|\bhttp\s*429\b/i.test(raw)) {
    return t('gitAgent.agentErrRateLimit')
  }
  if (/context.?length|maximum context|token.?limit|input.*too large/i.test(raw)) {
    return t('gitAgent.agentErrContextLimit')
  }
  if (/cli providers require.*local|cli.*local runtime/i.test(raw)) {
    return t('gitAgent.modelFetchCliLocalRequired')
  }
  if (/exited with code|\benoent\b|spawn .* failed|non-zero exit|cli .* failed/i.test(raw)) {
    return t('gitAgent.agentErrCliExit')
  }
  if (/private or reserved|loopback hostnames|internal\/private hostnames|internal or local hostnames|cloud metadata endpoints/i.test(raw)) {
    return t('gitAgent.agentErrPrivateNetworkBlocked')
  }
  if (/cannot target the application server itself/i.test(raw)) {
    return t('gitAgent.agentErrSelfTargetBlocked')
  }
  if (/invalid outbound url|disallowed url protocol|embedded credentials/i.test(raw)) {
    return t('gitAgent.agentErrInvalidUrl')
  }
  if (/failed to fetch|could not contact the model endpoint|network.?error|\beconnrefused\b|\benotfound\b|fetch failed/i.test(raw)) {
    return t('gitAgent.agentErrNetwork')
  }
  if (/\bhttp\s*5\d\d\b|internal server error|bad gateway|service unavailable/i.test(raw)) {
    return t('gitAgent.agentErrServer')
  }

  return raw
}

function summarizeToolPreview(preview: string | undefined, ok: boolean): string {
  const trimmed = (preview || '').trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const metaParts: string[] = []
        for (const k of ['total', 'matching', 'returned', 'count'] as const) {
          if (typeof parsed[k] === 'number') metaParts.push(`${k}=${parsed[k]}`)
        }
        const items = Array.isArray(parsed.items)
          ? parsed.items
          : Array.isArray(parsed.compactSummaryRows)
            ? parsed.compactSummaryRows
            : Array.isArray(parsed.commits)
              ? parsed.commits
              : Array.isArray(parsed.branches)
                ? parsed.branches
                : null
        if (items && items.length > 0) {
          const sample = items
            .slice(0, 5)
            .map((item) => {
              if (item && typeof item === 'object') {
                const rec = item as Record<string, unknown>
                const label = rec.id || rec.branch || rec.name || rec.hash || rec.sha || ''
                const subj = rec.subject || rec.message || rec.title || ''
                return [label, subj].filter(Boolean).join(': ')
              }
              return String(item)
            })
            .filter(Boolean)
            .join(' | ')
          return `${metaParts.length ? `${metaParts.join(', ')}; ` : ''}${sample}`.slice(0, 360)
        }
        if (metaParts.length > 0) return metaParts.join(', ')
        if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim().slice(0, 260)
        if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim().slice(0, 260)
        return ''
      }
    } catch {
      // Partial clipped JSON still exposes readable counts/errors without dumping raw JSON fragments
      const counts: string[] = []
      for (const k of ['total', 'matching', 'returned', 'count'] as const) {
        const match = new RegExp(`"${k}"\\s*:\\s*(\\d+)`).exec(trimmed)
        if (match) counts.push(`${k}=${match[1]}`)
      }
      if (counts.length > 0) {
        return counts.join(', ')
      }
      const errMatch = /"(?:error|message)"\s*:\s*"([^"]+)"/.exec(trimmed)
      if (errMatch?.[1]) return errMatch[1].slice(0, 260)
      return ok ? '' : trimmed.replace(/\s+/g, ' ').slice(0, 200)
    }
    return ''
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, 320)
}

function formatToolDigest(toolExecutions: readonly ToolExecutionSummary[], t: TranslateFn): string {
  if (!toolExecutions.length) return ''
  const recent = toolExecutions.slice(-3)
  const lines = recent.map((exec) => {
    const status = exec.ok ? t('gitAgent.agentFallbackDigestToolOk') : t('gitAgent.agentFallbackDigestToolErr')
    const preview = summarizeToolPreview(exec.outputPreview, exec.ok)
    return `- \`${exec.name}\` (${status})${preview ? `: ${preview}` : ''}`
  })
  return `\n\n${lines.join('\n')}`
}

/**
 * Guarantee a non-empty, localized assistant message whenever model output is empty,
 * interrupted/timed out, hit tool round limits, or contained only unparseable tool syntax.
 */
export function resolveFallbackAssistantContent(input: FallbackReplyInput, t: TranslateFn): string {
  const { rawContent = '', toolExecutions = [], hitToolLimit = false, aborted = false } = input
  if (aborted) {
    return `${t('gitAgent.agentFallbackCancelled')}${formatToolDigest(toolExecutions, t)}`
  }

  const trimmedRaw = rawContent.trim()
  const digest = formatToolDigest(toolExecutions, t)

  if (hitToolLimit && toolExecutions.length > 0) {
    const count = String(toolExecutions.length)
    const header = TOOL_BLOCK_PATTERN.test(trimmedRaw) ? t('gitAgent.agentFallbackToolLimitWithTools', { count }) : t('gitAgent.agentFallbackToolLimitNoText', { count })
    return `${header}${digest}`
  }

  if (trimmedRaw) {
    const excerpt = trimmedRaw.slice(0, 500)
    return `${t('gitAgent.agentFallbackUnparsedToolOutput')}${digest}\n\n\`\`\`text\n${excerpt}\n\`\`\``
  }

  if (toolExecutions.length > 0) {
    return `${t('gitAgent.agentFallbackEmptyAfterTools', { count: String(toolExecutions.length) })}${digest}`
  }

  return t('gitAgent.agentFallbackEmptyResponse')
}

const STALL_RETRY_EXCLUDED_RE = /(?:再试|重试|retry|try again|不存在|does not exist|not found)/i
const STALL_WAIT_PHRASE_RE = /(?:请稍候|请稍等|请稍后|稍候|稍等|正在处理|正在查询|让我检查|please wait|just a moment|hang on|one moment|let me check)/i

export const STALL_NUDGE_SYSTEM_PROMPT =
  'Do NOT output a placeholder wait message (such as "Please wait..."). Either invoke the required tool right now or provide the concrete result / ask the user to try again later without ellipsis.'

/**
 * Detect a short dead-end filler reply (e.g. "抱歉，我遇到了问题。请稍候...")
 * emitted without tool calls or actionable answers.
 */
export function isStallPlaceholderReply(content?: string): boolean {
  const trimmed = (content || '').trim()
  if (!trimmed || trimmed.length > 180) return false
  if (TOOL_BLOCK_PATTERN.test(trimmed) || trimmed.includes('```') || /^\s*[-*]\s+/m.test(trimmed)) return false
  if (STALL_RETRY_EXCLUDED_RE.test(trimmed)) return false
  return STALL_WAIT_PHRASE_RE.test(trimmed)
}

const FALLBACK_PREFIX_KEYS = [
  'agentFallbackCancelled',
  'agentFallbackEmptyResponse',
  'agentFallbackStalled',
  'agentFallbackUnparsedToolOutput',
  'agentFallbackToolLimitWithTools',
  'agentFallbackToolLimitNoText',
  'agentFallbackEmptyAfterTools',
] as const

/** Detect whether an assistant reply matches one of the built-in empty/unparsed/limit fallback notices. */
export function isFallbackAssistantMessage(content?: string): boolean {
  const trimmed = (content || '').trim()
  if (!trimmed) return true
  for (const locale of LOCALES) {
    const gitAgent = MESSAGES[locale]?.gitAgent
    if (!gitAgent) continue
    for (const key of FALLBACK_PREFIX_KEYS) {
      const template = gitAgent[key]
      if (!template) continue
      const staticPrefix = template.split('{count}')[0]?.trim()
      if (staticPrefix && trimmed.startsWith(staticPrefix)) return true
    }
  }
  return false
}

/** Canonical signature of a batch of tool calls to detect identical stuck loops without capping valid multi-step chains. */
export function buildToolCallSignature(calls: ReadonlyArray<{ function: { name: string; arguments: string } }>): string {
  return calls
    .map((c) => `${c.function.name}:${(c.function.arguments || '').trim()}`)
    .sort()
    .join('|')
}
