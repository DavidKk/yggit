import { getLocalModelSpec } from './local-models'
import { AGENT_PRESETS, type AgentChatMessage, type AgentToolDefinition, type EphemeralAgentConfig } from './types'

const STORAGE_KEY = 'yggit.agent.discovered_context_windows.v1'
const DEFAULT_BROWSER_AI_CONTEXT_WINDOW = 9_216
export const DEFAULT_UNKNOWN_CONTEXT_WINDOW = 200_000
export const COMPACT_SPLIT_CONTEXT_THRESHOLD = 16_384

type ContextWindowConfigKey = Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model' | 'contextWindow'>

const runtimeContextWindows = new Map<string, number>()

function buildCacheKey(config: Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model'>): string {
  const provider = (config.provider || '').trim()
  const baseUrl = (config.baseUrl || '').trim().replace(/\/+$/, '')
  const model = (config.model || '').trim()
  return `${provider}|${baseUrl}|${model}`
}

function hydrateFromStorageOnce(): void {
  if (typeof window === 'undefined' || runtimeContextWindows.size > 0) return
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, unknown>
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 512) {
        runtimeContextWindows.set(k, Math.trunc(v))
      }
    }
  } catch {
    // Ignore malformed localStorage cache
  }
}

function persistToStorage(): void {
  if (typeof window === 'undefined') return
  try {
    const obj: Record<string, number> = {}
    for (const [k, v] of runtimeContextWindows.entries()) {
      obj[k] = v
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore storage quota errors
  }
}

/** Record an empirically observed or error-learned context window limit (tokens) for a provider/model. */
export function recordKnownContextWindow(config: Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model'>, tokens: number): void {
  if (!Number.isFinite(tokens) || tokens < 512) return
  hydrateFromStorageOnce()
  const key = buildCacheKey(config)
  runtimeContextWindows.set(key, Math.trunc(tokens))
  persistToStorage()
}

export function getRecordedContextWindow(config: Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model'>): number | undefined {
  hydrateFromStorageOnce()
  return runtimeContextWindows.get(buildCacheKey(config))
}

export function clearRecordedContextWindows(): void {
  runtimeContextWindows.clear()
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Ignore storage errors
    }
  }
}

/**
 * Resolve effective context window in tokens:
 * 1. Explicit user setting on config wins
 * 2. Runtime-probed / catalog-discovered / overflow-learned limit cache
 * 3. Known browser runtime specs (`browser-ai`, `browser-local`)
 * 4. Fallback default of 200K tokens when upstream did not report a limit
 */
export function resolveEffectiveContextWindow(config: ContextWindowConfigKey): number {
  if (typeof config.contextWindow === 'number' && Number.isFinite(config.contextWindow) && config.contextWindow >= 512) {
    return Math.trunc(config.contextWindow)
  }

  const cached = getRecordedContextWindow(config)
  if (cached !== undefined) return cached

  if (config.provider === 'browser-local') {
    return getLocalModelSpec(config.model).contextWindow
  }

  if (config.provider === 'browser-ai') {
    return DEFAULT_BROWSER_AI_CONTEXT_WINDOW
  }

  return DEFAULT_UNKNOWN_CONTEXT_WINDOW
}

/** Estimate total prompt tokens safely across CJK and Latin/JSON payloads. */
export function estimatePromptTokens(messages: Pick<AgentChatMessage, 'content' | 'tool_calls'>[], tools?: AgentToolDefinition[]): number {
  let chars = 0
  for (const m of messages) {
    chars += m.content?.length || 0
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        chars += (tc.function.name?.length || 0) + (tc.function.arguments?.length || 0) + 16
      }
    }
  }
  if (tools && tools.length > 0) {
    try {
      chars += JSON.stringify(tools).length
    } catch {
      chars += tools.length * 400
    }
  }
  return Math.max(1, Math.ceil(chars / 3))
}

/** Detect upstream context/input token limit overflow errors (excluding transient rate limits). */
export function isContextOverflowError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  if (!msg) return false
  if (/rate[\s_-]?limit|requests per minute|tokens per minute|\btpm\b|\brpm\b/i.test(msg)) {
    return false
  }
  return /(context_length_exceeded|maximum context length|context window|max(?:imum)?\s*(?:input\s*)?tokens|input(?:_|\s+is\s+)?too\s+(?:large|long)|prompt\s+is\s+too\s+(?:long|large)|request\s+too\s+large|exceeds\s+(?:the\s+)?(?:model|token|context)\s+limit|token limit|QuotaExceededError)/i.test(
    msg
  )
}

/** Extract an explicit token limit integer from provider error text if present (e.g. "maximum context length is 16384 tokens"). */
export function extractContextWindowFromError(err: unknown): number | undefined {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  if (!msg) return undefined
  const patterns = [
    /(?:maximum context length|context window|max(?:imum)? input tokens?|limit)\s*(?:is|of|:|=)\s*(\d[\d,]*)\s*(?:tokens?)?/i,
    /(\d[\d,]*)\s*tokens?\s*(?:maximum|limit|window)/i,
  ]
  for (const re of patterns) {
    const match = msg.match(re)
    if (match?.[1]) {
      const parsed = Number(match[1].replace(/,/g, ''))
      if (Number.isFinite(parsed) && parsed >= 512 && parsed <= 10_000_000) {
        return Math.trunc(parsed)
      }
    }
  }
  return undefined
}

export interface SplitTurnDecision {
  split: boolean
  reason: 'force_overflow' | 'known_small_window' | 'estimated_exceeds_window' | 'passthrough'
  contextWindow: number
  estimatedTokens: number
}

/**
 * Decide whether a turn should run full passthrough vs. Planner + Isolated Split Execution:
 * - Unknown limits default to 200K and pass through directly unless estimated payload exceeds budget.
 * - Returned/runtime small-context models (e.g. Chrome built-in 9216, WebLLM 8192) or overflowing payloads split cleanly.
 */
export function shouldSplitTurnExecution(params: {
  config: ContextWindowConfigKey
  messages: Pick<AgentChatMessage, 'content' | 'tool_calls'>[]
  tools?: AgentToolDefinition[]
  forceSplit?: boolean
}): SplitTurnDecision {
  const estimatedTokens = estimatePromptTokens(params.messages, params.tools)
  const contextWindow = resolveEffectiveContextWindow(params.config)

  if (params.forceSplit) {
    return { split: true, reason: 'force_overflow', contextWindow, estimatedTokens }
  }

  if (AGENT_PRESETS[params.config.provider]?.isCli) {
    return { split: false, reason: 'passthrough', contextWindow, estimatedTokens }
  }

  if (contextWindow <= COMPACT_SPLIT_CONTEXT_THRESHOLD) {
    return { split: true, reason: 'known_small_window', contextWindow, estimatedTokens }
  }

  if (estimatedTokens > Math.floor(contextWindow * 0.72)) {
    return { split: true, reason: 'estimated_exceeds_window', contextWindow, estimatedTokens }
  }

  return { split: false, reason: 'passthrough', contextWindow, estimatedTokens }
}

/**
 * Determine whether a model configuration should be treated as a small/compact-context model.
 * Honors an explicit `isSmallModel` marker first, then falls back to small-context detection
 * (e.g. browser-ai, browser-local, or configured context window <= 16,384).
 */
export function isSmallModelConfig(config?: Partial<Pick<EphemeralAgentConfig, 'provider' | 'model' | 'baseUrl' | 'contextWindow' | 'isSmallModel'>> | null): boolean {
  if (!config) return false
  if (config.isSmallModel === true) return true
  if (!config.provider || !config.model) return false
  return (
    resolveEffectiveContextWindow({
      provider: config.provider,
      model: config.model,
      baseUrl: config.baseUrl,
      contextWindow: config.contextWindow,
    }) <= COMPACT_SPLIT_CONTEXT_THRESHOLD
  )
}
