/**
 * Shared runtime budget, wall-clock deadline (default 10 minutes), and identical-loop detector
 * so complex multi-step Agent runs are never cut off by tiny round counts while staying bounded against hangs.
 */

export const AGENT_RUN_TIMEOUT_MS = 10 * 60 * 1000
export const MAX_CONSECUTIVE_DUPLICATE_ROUNDS = 3

export class RunTimeoutError extends Error {
  readonly timeoutMs: number
  constructor(timeoutMs: number) {
    super(`Agent run timed out after ${Math.round(timeoutMs / 1000)}s`)
    this.name = 'AbortError'
    this.timeoutMs = timeoutMs
  }
}

export interface RunDeadlineController {
  readonly signal: AbortSignal
  didTimeout: () => boolean
  remainingMs: () => number
  cleanup: () => void
}

/**
 * Create a wall-clock timeout controller (default 10 minutes) that also mirrors an optional parent AbortSignal.
 */
export function createRunDeadlineController(timeoutMs = AGENT_RUN_TIMEOUT_MS, parentSignal?: AbortSignal): RunDeadlineController {
  const controller = new AbortController()
  const startedAt = Date.now()
  let timedOut = false

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason)
  }

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason)
  }
  parentSignal?.addEventListener('abort', onParentAbort, { once: true })

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort(new RunTimeoutError(timeoutMs))
        }, timeoutMs)
      : null

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    remainingMs: () => Math.max(0, timeoutMs - (Date.now() - startedAt)),
    cleanup: () => {
      if (timer !== null) clearTimeout(timer)
      parentSignal?.removeEventListener('abort', onParentAbort)
    },
  }
}

/**
 * Detect stuck consecutive repeats where BOTH the tool calls and their outputs are identical,
 * allowing arbitrarily deep multi-step chains and pagination (where offsets/args or results evolve).
 */
export function createStuckLoopDetector(maxConsecutiveRepeats = MAX_CONSECUTIVE_DUPLICATE_ROUNDS) {
  let lastRoundKey = ''
  let repeats = 0

  return {
    recordRound(callSignature: string, outcomeDigest: string): boolean {
      const roundKey = `${callSignature}=>${outcomeDigest}`
      repeats = roundKey === lastRoundKey ? repeats + 1 : 1
      lastRoundKey = roundKey
      return repeats >= maxConsecutiveRepeats
    },
  }
}
