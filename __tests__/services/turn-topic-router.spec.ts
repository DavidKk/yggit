import { classifyIncomingChatTurn, type TurnRoutingContext } from '@/services/agent/turn-topic-router'

function baseContext(overrides?: Partial<TurnRoutingContext>): TurnRoutingContext {
  return {
    prompt: 'Check status',
    activeRuns: [],
    recentFinishedRuns: [],
    ...overrides,
  }
}

describe('classifyIncomingChatTurn (4-tier topic & intent router)', () => {
  it('uses explicit_binding for explicit mode and explicit targetRunId bindings', async () => {
    const steerExplicit = await classifyIncomingChatTurn(
      baseContext({
        prompt: 'Stop that',
        explicitMode: 'steer',
        activeRuns: [{ runId: 'r1', title: 'Watch branch', startedAt: 100 }],
      })
    )
    expect(steerExplicit.decision).toBe('steer_active')
    expect(steerExplicit.targetRunId).toBe('r1')
    expect(steerExplicit.source).toBe('explicit_binding')

    const newExplicit = await classifyIncomingChatTurn(
      baseContext({
        prompt: 'New check',
        explicitMode: 'new',
        activeRuns: [{ runId: 'r1', title: 'Watch branch', startedAt: 100 }],
      })
    )
    expect(newExplicit.decision).toBe('new_topic')
    expect(newExplicit.source).toBe('explicit_binding')

    const quoteActive = await classifyIncomingChatTurn(
      baseContext({
        prompt: 'Only check release branch instead',
        quotedMessageRunId: 'r1',
        activeRuns: [{ runId: 'r1', title: 'Watch branch', startedAt: 100 }],
      })
    )
    expect(quoteActive.decision).toBe('steer_active')
    expect(quoteActive.targetRunId).toBe('r1')
    expect(quoteActive.source).toBe('explicit_binding')

    const quoteFinished = await classifyIncomingChatTurn(
      baseContext({
        prompt: 'Tell me more about item 2',
        quotedMessageRunId: 'r_done',
        recentFinishedRuns: [{ runId: 'r_done', title: 'Security check', summary: 'Found 2 leaks', finishedAt: 200 }],
      })
    )
    expect(quoteFinished.decision).toBe('followup_completed')
    expect(quoteFinished.targetRunId).toBe('r_done')
    expect(quoteFinished.source).toBe('explicit_binding')
  })

  it('fast-paths cleanly to new_topic when no active runs exist', async () => {
    const classifierSpy = jest.fn()
    const result = await classifyIncomingChatTurn(baseContext({ prompt: 'List stashes' }), {
      classifierOverride: classifierSpy,
    })
    expect(result.decision).toBe('new_topic')
    expect(result.source).toBe('fast_path')
    expect(classifierSpy).not.toHaveBeenCalled()
  })

  it('routes natural-language interruption cues via small-model classifier instead of keyword heuristics', async () => {
    const classifierSpy = jest.fn(async () => JSON.stringify({ decision: 'steer_active', targetRunId: 'r1', confidence: 0.92, reason: 'User cancels active scan' }))
    const result = await classifyIncomingChatTurn(
      baseContext({
        prompt: '算了别查了',
        activeRuns: [{ runId: 'r1', title: 'Scan repo', startedAt: 100 }],
      }),
      { classifierOverride: classifierSpy }
    )
    expect(classifierSpy).toHaveBeenCalledTimes(1)
    expect(result.decision).toBe('steer_active')
    expect(result.targetRunId).toBe('r1')
    expect(result.source).toBe('small_model')
  })

  it('routes ambiguous prompts via small-model classifier and enforces safety fallbacks', async () => {
    const activeRuns = [{ runId: 'run_alpha', title: 'Group cleanup', startedAt: 100 }]

    // High-confidence steer from small classifier -> steer_active
    const highSteer = await classifyIncomingChatTurn(baseContext({ prompt: 'Exclude repo-x from that group', activeRuns }), {
      classifierOverride: async () => JSON.stringify({ decision: 'steer_active', targetRunId: 'run_alpha', confidence: 0.91, reason: 'Modifies active run scope' }),
    })
    expect(highSteer.decision).toBe('steer_active')
    expect(highSteer.targetRunId).toBe('run_alpha')
    expect(highSteer.source).toBe('small_model')

    // Low-confidence steer -> safe fallback to new_topic (never interrupt active background work)
    const lowConfSteer = await classifyIncomingChatTurn(baseContext({ prompt: 'What is current git status?', activeRuns }), {
      classifierOverride: async () => JSON.stringify({ decision: 'steer_active', targetRunId: 'run_alpha', confidence: 0.52, reason: 'Uncertain' }),
    })
    expect(lowConfSteer.decision).toBe('new_topic')
    expect(lowConfSteer.source).toBe('safe_fallback')

    // Classifier timeout -> safe fallback to new_topic
    const timedOut = await classifyIncomingChatTurn(baseContext({ prompt: 'Explain rebase vs merge', activeRuns }), {
      timeoutMs: 30,
      classifierOverride: (_prompt, signal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
          const t = setTimeout(() => resolve('{"decision":"steer_active","confidence":0.95}'), 300)
          t.unref?.()
        }),
    })
    expect(timedOut.decision).toBe('new_topic')
    expect(timedOut.source).toBe('safe_fallback')
  })
})
