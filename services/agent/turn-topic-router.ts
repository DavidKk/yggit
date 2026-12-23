import type { ActiveServerLlmTarget } from './active-server-profile'
import { callServerLlmStep } from './server-llm'

export type TurnRoutingDecisionKind = 'new_topic' | 'steer_active' | 'followup_completed'

export interface TurnRoutingContext {
  prompt: string
  explicitMode?: 'auto' | 'new' | 'steer'
  explicitTargetRunId?: string
  quotedMessageRunId?: string
  activeRuns: Array<{
    runId: string
    title: string
    phaseLabel?: string
    startedAt: number
  }>
  recentFinishedRuns: Array<{
    runId: string
    title: string
    summary: string
    finishedAt: number
  }>
  recentConversationTail?: Array<{
    role: 'user' | 'assistant'
    content: string
    runId?: string
  }>
}

export interface TurnRoutingResult {
  decision: TurnRoutingDecisionKind
  targetRunId?: string
  confidence: number
  reason: string
  source: 'fast_path' | 'explicit_binding' | 'heuristic' | 'small_model' | 'safe_fallback'
}

const ROUTER_TIMEOUT_MS = 600
const MIN_STEER_CONFIDENCE = 0.78

export type SmallRouterClassifier = (prompt: string, signal: AbortSignal) => Promise<string>

function findMatchedRunId(candidates: Array<{ runId: string }>, runId?: string): string | undefined {
  const clean = runId?.trim()
  if (!clean) return undefined
  return candidates.find((c) => c.runId === clean)?.runId
}

function parseRouterJsonReply(raw: string): { decision?: string; targetRunId?: string; confidence?: number; reason?: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const jsonMatch = trimmed.match(/\{[\s\S]*\}/)
  if (!jsonMatch) return null
  try {
    return JSON.parse(jsonMatch[0]) as { decision?: string; targetRunId?: string; confidence?: number; reason?: string }
  } catch {
    return null
  }
}

/**
 * Classifies an incoming chat message into `new_topic`, `steer_active`, or `followup_completed`.
 * Uses a 4-tier fast-to-smart pipeline and safely falls back to `new_topic` on timeout or ambiguity
 * so background tasks are never interrupted unintentionally.
 */
export async function classifyIncomingChatTurn(
  ctx: TurnRoutingContext,
  options?: {
    llmTarget?: ActiveServerLlmTarget | null
    classifierOverride?: SmallRouterClassifier
    timeoutMs?: number
  }
): Promise<TurnRoutingResult> {
  const trimmedPrompt = ctx.prompt.trim()
  const activeMatch = findMatchedRunId(ctx.activeRuns, ctx.explicitTargetRunId || ctx.quotedMessageRunId)
  const finishedMatch = findMatchedRunId(ctx.recentFinishedRuns, ctx.explicitTargetRunId || ctx.quotedMessageRunId)

  // Tier 0: Explicit binding / explicit mode override
  if (ctx.explicitMode === 'steer' && (activeMatch || ctx.activeRuns[0]?.runId)) {
    return {
      decision: 'steer_active',
      targetRunId: activeMatch || ctx.activeRuns[0].runId,
      confidence: 1,
      reason: 'Explicit steer action targeting active run',
      source: 'explicit_binding',
    }
  }
  if (ctx.explicitMode === 'new') {
    return {
      decision: 'new_topic',
      confidence: 1,
      reason: 'Explicit new-topic dispatch',
      source: 'explicit_binding',
    }
  }
  if (activeMatch) {
    return {
      decision: 'steer_active',
      targetRunId: activeMatch,
      confidence: 0.98,
      reason: 'Message directly quotes or targets an active run',
      source: 'explicit_binding',
    }
  }
  if (finishedMatch) {
    return {
      decision: 'followup_completed',
      targetRunId: finishedMatch,
      confidence: 0.96,
      reason: 'Message directly quotes or targets a recently finished run',
      source: 'explicit_binding',
    }
  }

  // Tier 1: Fast path when nothing is active (no keyword guessing; explicit bindings already ran in Tier 0)
  if (ctx.activeRuns.length === 0) {
    return {
      decision: 'new_topic',
      confidence: 1,
      reason: 'No active runs in session',
      source: 'fast_path',
    }
  }

  // Tier 2: Bounded small-model classification with strict timeout & safe fallback
  const llmTarget = options?.llmTarget
  const hasClassifier = Boolean(options?.classifierOverride || llmTarget)
  if (!hasClassifier) {
    return {
      decision: 'new_topic',
      confidence: 0.7,
      reason: 'No lightweight router model configured; preserving active runs in background',
      source: 'safe_fallback',
    }
  }

  const controller = new AbortController()
  const timeoutMs = Math.max(100, options?.timeoutMs ?? ROUTER_TIMEOUT_MS)
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()

  try {
    const routerPrompt = JSON.stringify({
      newMessage: trimmedPrompt.slice(0, 400),
      activeRuns: ctx.activeRuns.map((r) => ({ runId: r.runId, title: r.title.slice(0, 80), phase: r.phaseLabel?.slice(0, 80) })),
      recentFinishedRuns: ctx.recentFinishedRuns.slice(0, 3).map((r) => ({ runId: r.runId, title: r.title.slice(0, 80), summary: r.summary.slice(0, 120) })),
      recentTail: (ctx.recentConversationTail ?? []).slice(-4).map((m) => ({ role: m.role, text: m.content.slice(0, 140), runId: m.runId })),
    })

    let rawContent = ''
    if (options?.classifierOverride) {
      rawContent = await options.classifierOverride(routerPrompt, controller.signal)
    } else if (llmTarget) {
      const res = await callServerLlmStep({
        config: llmTarget.config,
        profileId: llmTarget.profileId,
        signal: controller.signal,
        messages: [
          {
            id: 'router_sys',
            role: 'system',
            createdAt: Date.now(),
            content:
              'Classify the user message strictly into JSON {"decision":"new_topic"|"steer_active"|"followup_completed","targetRunId"?:string,"confidence":number,"reason":string}. Only choose "steer_active" if the user clearly modifies or cancels an active run.',
          },
          {
            id: 'router_user',
            role: 'user',
            createdAt: Date.now(),
            content: routerPrompt,
          },
        ],
      })
      rawContent = res.content || ''
    }

    const parsed = parseRouterJsonReply(rawContent)
    const confidence = typeof parsed?.confidence === 'number' && Number.isFinite(parsed.confidence) ? parsed.confidence : 0
    if (parsed?.decision === 'steer_active' && confidence >= MIN_STEER_CONFIDENCE) {
      const matched = findMatchedRunId(ctx.activeRuns, parsed.targetRunId) || (ctx.activeRuns.length === 1 ? ctx.activeRuns[0].runId : undefined)
      if (matched) {
        return {
          decision: 'steer_active',
          targetRunId: matched,
          confidence,
          reason: typeof parsed.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim() : 'Classified as steering active task',
          source: 'small_model',
        }
      }
    }
    if (parsed?.decision === 'followup_completed') {
      const matchedFinished = findMatchedRunId(ctx.recentFinishedRuns, parsed.targetRunId) || ctx.recentFinishedRuns[0]?.runId
      if (matchedFinished) {
        return {
          decision: 'followup_completed',
          targetRunId: matchedFinished,
          confidence,
          reason: typeof parsed.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim() : 'Classified as follow-up on completed task',
          source: 'small_model',
        }
      }
    }
    return {
      decision: 'new_topic',
      confidence: Math.max(0.7, confidence),
      reason: typeof parsed?.reason === 'string' && parsed.reason.trim() ? parsed.reason.trim() : 'Classified as independent new question',
      source: parsed?.decision === 'steer_active' ? 'safe_fallback' : 'small_model',
    }
  } catch {
    return {
      decision: 'new_topic',
      confidence: 0.7,
      reason: 'Topic router timed out or failed; safely treating input as new concurrent topic',
      source: 'safe_fallback',
    }
  } finally {
    clearTimeout(timer)
  }
}
