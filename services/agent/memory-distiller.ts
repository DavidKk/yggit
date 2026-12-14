import { resolveEpisodeScopeLabel, sanitizeMemoryText } from '@/lib/agent/episode-distiller'
import { extractJsonObject } from '@/lib/agent/intent-planner'
import type { AgentEpisodeRecord, AgentPatternKind, AgentPatternMemory } from '@/lib/agent/memory-types'
import type { AgentChatMessage, EphemeralAgentConfig } from '@/lib/agent/types'

import { upsertServerPattern } from './memory-store'
import type { ServerLlmStepOptions } from './server-llm'

const DEFAULT_IDLE_DELAY_MS = 5000

export interface DistillTurnInput {
  episode: AgentEpisodeRecord
  config: EphemeralAgentConfig
  profileId?: string
  dataDir?: string
  toolExecutions: Array<{ name: string; ok: boolean }>
  hadRejectedOrBlocked?: boolean
  idleDelayMs?: number
  llmRunner?: (opts: ServerLlmStepOptions) => Promise<{ content: string }>
}

const distillerState = globalThis as typeof globalThis & {
  __yggitMemoryDistillTimer?: ReturnType<typeof setTimeout>
  __yggitMemoryDistillInFlight?: boolean
  __yggitMemoryDistillPending?: DistillTurnInput | null
}

/**
 * Pure guardrail gate preventing failed, trivial, or user-rejected turns from polluting reusable Pattern Memory.
 */
export function isEligibleForPatternDistillation(input: Pick<DistillTurnInput, 'episode' | 'toolExecutions' | 'hadRejectedOrBlocked'>): boolean {
  if (input.hadRejectedOrBlocked) return false
  if (input.episode.outcome !== 'completed') return false
  const succeededTools = input.toolExecutions.filter((t) => t.ok).length
  if (succeededTools >= 2) return true
  if (succeededTools >= 1 && (input.episode.touchedFiles.length > 0 || input.episode.tags.length >= 2)) return true
  return false
}

function buildDistillMessages(episode: AgentEpisodeRecord): AgentChatMessage[] {
  const prompt = [
    'Distill ONE reusable engineering procedure, preference, or convention from this completed Agent turn as strict JSON:',
    '{"kind":"procedure|preference|convention","title":"<short title <= 70 chars>","patternDigest":"<3 concise bullet lines describing approach and guardrails, NO source code snippets>","referenceFiles":["path/to/file"],"tags":["tag1","tag2"]}',
    'Guardrails:',
    '- NEVER inline code blocks or raw credentials; only record file pointers and high-level workflow steps.',
    '- Include a reminder that callers must read live target files before editing code.',
    '',
    `Scope: ${episode.scopeLabel} (${episode.projectKey})`,
    `Branch: ${episode.branch || 'N/A'}`,
    `Title: ${episode.title}`,
    `Summary:\n${episode.summaryL1}`,
    `Touched files: ${episode.touchedFiles.join(', ') || 'none'}`,
    `Actions: ${episode.toolsUsed.join('; ') || 'none'}`,
  ].join('\n')

  return [
    {
      id: `distill_sys_${Date.now()}`,
      role: 'system',
      content: 'You distill concise, code-free procedural engineering patterns into valid JSON only.',
      createdAt: Date.now(),
    },
    {
      id: `distill_user_${Date.now()}`,
      role: 'user',
      content: sanitizeMemoryText(prompt),
      createdAt: Date.now(),
    },
  ]
}

/**
 * Execute one background pattern distillation pass and upsert into atomic server pattern store.
 */
export async function runPatternDistillationOnce(input: DistillTurnInput): Promise<AgentPatternMemory | null> {
  if (!isEligibleForPatternDistillation(input)) return null
  const runner = input.llmRunner ?? (await import('./server-llm')).callServerLlmStep
  const res = await runner({
    config: input.config,
    profileId: input.profileId,
    messages: buildDistillMessages(input.episode),
    tools: [],
  })
  const parsed = extractJsonObject(res.content || '')
  if (!parsed) return null

  const kindRaw = typeof parsed.kind === 'string' ? parsed.kind.trim().toLowerCase() : 'procedure'
  const kind: AgentPatternKind = kindRaw === 'preference' || kindRaw === 'convention' ? kindRaw : 'procedure'
  const rawTitle = typeof parsed.title === 'string' ? parsed.title.trim() : ''
  const rawDigest = typeof parsed.patternDigest === 'string' ? parsed.patternDigest.trim() : ''
  if (!rawTitle || !rawDigest) return null

  const refFiles = Array.isArray(parsed.referenceFiles)
    ? parsed.referenceFiles.filter((f): f is string => typeof f === 'string' && Boolean(f.trim())).slice(0, 10)
    : input.episode.touchedFiles
  const tags = Array.isArray(parsed.tags) ? parsed.tags.filter((t): t is string => typeof t === 'string' && Boolean(t.trim())).slice(0, 8) : input.episode.tags

  const now = Date.now()
  const pattern: AgentPatternMemory = {
    patternId: `pat_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    kind,
    title: sanitizeMemoryText(rawTitle).slice(0, 100),
    patternDigest: sanitizeMemoryText(rawDigest).slice(0, 900),
    sourceProjectKey: input.episode.projectKey,
    sourceScopeLabel: input.episode.scopeLabel || resolveEpisodeScopeLabel(input.episode.projectKey, input.episode.repoPath),
    referenceFiles: refFiles.map((f) => sanitizeMemoryText(f)),
    tags: tags.map((t) => sanitizeMemoryText(t)),
    createdAt: now,
    updatedAt: now,
  }

  return upsertServerPattern(pattern, { dataDir: input.dataDir })
}

async function flushPendingDistillation(): Promise<void> {
  if (distillerState.__yggitMemoryDistillInFlight) return
  const next = distillerState.__yggitMemoryDistillPending
  distillerState.__yggitMemoryDistillPending = null
  if (!next) return

  distillerState.__yggitMemoryDistillInFlight = true
  try {
    await runPatternDistillationOnce(next)
  } catch {
    // Non-fatal background distillation
  } finally {
    distillerState.__yggitMemoryDistillInFlight = false
    if (distillerState.__yggitMemoryDistillPending) {
      scheduleIdlePatternDistillation(distillerState.__yggitMemoryDistillPending)
    }
  }
}

/**
 * Throttled idle scheduler: waits >= 5s after the last active turn and limits global concurrency to 1 microtask.
 */
export function scheduleIdlePatternDistillation(input: DistillTurnInput): boolean {
  if (!isEligibleForPatternDistillation(input)) return false
  if (process.env.JEST_WORKER_ID && input.idleDelayMs === undefined && !input.llmRunner) {
    return false
  }
  distillerState.__yggitMemoryDistillPending = input
  if (distillerState.__yggitMemoryDistillTimer) {
    clearTimeout(distillerState.__yggitMemoryDistillTimer)
  }
  const delay = Math.max(0, input.idleDelayMs ?? DEFAULT_IDLE_DELAY_MS)
  distillerState.__yggitMemoryDistillTimer = setTimeout(() => {
    distillerState.__yggitMemoryDistillTimer = undefined
    void flushPendingDistillation()
  }, delay)
  if (typeof (distillerState.__yggitMemoryDistillTimer as { unref?: () => void }).unref === 'function') {
    ;(distillerState.__yggitMemoryDistillTimer as { unref?: () => void }).unref?.()
  }
  return true
}
