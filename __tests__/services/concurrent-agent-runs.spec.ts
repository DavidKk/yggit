import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { canDispatchConcurrentTurn, extractNonTerminalServerRunsFromPayload, reconcileServerActiveRuns } from '@/lib/agent/concurrent-chat-merge'
import { AGENT_MAX_CONCURRENT_RUNS, DEFAULT_AGENT_CONFIG } from '@/lib/agent/types'
import { getServerAgentThread, startServerAgentRun } from '@/services/agent/run-manager'
import { ConcurrentRunLimitError, mergeStepAdvanceIntoThreadMessages } from '@/services/agent/run-manager-concurrent'

describe('Concurrent multi-run execution & isolated state convergence', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-concurrent-runs-'))
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('runs multiple prompts concurrently in the same session without overwriting each other', async () => {
    const projectKey = 'local:path:/tmp/concurrent-same-session'
    const sessionId = 'sess_shared'
    let signalA: AbortSignal | undefined
    let resolveA!: (val: { id: string; content: string; latencyMs: number }) => void
    let resolveB!: (val: { id: string; content: string; latencyMs: number }) => void

    startServerAgentRun({
      projectKey,
      sessionId,
      messages: [
        { id: 'u1', role: 'user', content: 'Analyze conflicts', sessionId, runId: 'a1', createdAt: 1 },
        { id: 'a1', role: 'assistant', content: '', sessionId, runId: 'a1', isStreaming: true, createdAt: 2 },
      ],
      assistantMsgId: 'a1',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: ({ signal }) => {
        signalA = signal
        return new Promise((r) => {
          resolveA = r
        })
      },
    })

    // Dispatch Run B into the exact same session while Run A is still running
    startServerAgentRun({
      projectKey,
      sessionId,
      messages: [
        { id: 'u1', role: 'user', content: 'Analyze conflicts', sessionId, runId: 'a1', createdAt: 1 },
        { id: 'a1', role: 'assistant', content: '', sessionId, runId: 'a1', isStreaming: true, createdAt: 2 },
        { id: 'u2', role: 'user', content: 'What branch am I on?', sessionId, runId: 'a2', createdAt: 3 },
        { id: 'a2', role: 'assistant', content: '', sessionId, runId: 'a2', isStreaming: true, createdAt: 4 },
      ],
      assistantMsgId: 'a2',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      routingDecision: 'new_topic',
      llmRunner: () =>
        new Promise((r) => {
          resolveB = r
        }),
    })

    await new Promise((r) => setTimeout(r, 15))
    expect(signalA?.aborted).toBe(false)

    // Both active runs coexist cleanly in thread.activeRuns
    const midThread = getServerAgentThread(projectKey, { dataDir: tempDir, sessionId })
    expect(Object.keys(midThread.activeRuns ?? {})).toEqual(expect.arrayContaining(['a1', 'a2']))
    expect(midThread.activeRuns?.a1?.status).toBe('running')
    expect(midThread.activeRuns?.a2?.status).toBe('running')

    // Run B completes BEFORE Run A
    resolveB({ id: 'resp_b', content: 'You are on main.', latencyMs: 10 })
    await new Promise((r) => setTimeout(r, 20))

    const afterB = getServerAgentThread(projectKey, { dataDir: tempDir, sessionId })
    expect(afterB.activeRuns?.a2?.status).toBe('completed')
    expect(afterB.activeRuns?.a1?.status).toBe('running')
    expect(afterB.messages.find((m) => m.id === 'a2')?.content).toBe('You are on main.')
    expect(afterB.messages.find((m) => m.id === 'a1')?.isStreaming).toBe(true)

    // Run A finishes AFTER Run B and appends a trailing pushback message linked via parentTaskRunId
    resolveA({ id: 'resp_a', content: 'Found 0 conflicts.', latencyMs: 30 })
    await new Promise((r) => setTimeout(r, 20))

    const afterBoth = getServerAgentThread(projectKey, { dataDir: tempDir, sessionId })
    expect(afterBoth.activeRuns?.a1?.status).toBe('completed')
    const pushback = afterBoth.messages.find((m) => m.parentTaskRunId === 'a1')
    expect(pushback).toBeDefined()
    expect(pushback?.content).toBe('Found 0 conflicts.')
    expect(afterBoth.messages.some((m) => m.parentTaskRunId === 'a2')).toBe(false)
  })

  it('targets steer_active abort strictly to targetRunId without killing sibling runs', async () => {
    const projectKey = 'local:path:/tmp/targeted-steer'
    const sessionId = 'sess_steer'
    let signalA: AbortSignal | undefined
    let signalB: AbortSignal | undefined
    let resolveB!: (val: { id: string; content: string; latencyMs: number }) => void
    let resolveC!: (val: { id: string; content: string; latencyMs: number }) => void

    startServerAgentRun({
      projectKey,
      sessionId,
      messages: [
        { id: 'u1', role: 'user', content: 'Long scan A', sessionId, runId: 'a1', createdAt: 1 },
        { id: 'a1', role: 'assistant', content: '', sessionId, runId: 'a1', isStreaming: true, createdAt: 2 },
      ],
      assistantMsgId: 'a1',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: ({ signal }) => {
        signalA = signal
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })
        })
      },
    })

    startServerAgentRun({
      projectKey,
      sessionId,
      messages: [
        { id: 'u2', role: 'user', content: 'Side question B', sessionId, runId: 'a2', createdAt: 3 },
        { id: 'a2', role: 'assistant', content: '', sessionId, runId: 'a2', isStreaming: true, createdAt: 4 },
      ],
      assistantMsgId: 'a2',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      routingDecision: 'new_topic',
      llmRunner: ({ signal }) => {
        signalB = signal
        return new Promise((r) => {
          resolveB = r
        })
      },
    })

    await new Promise((r) => setTimeout(r, 15))

    // Steer specifically targeting a1
    startServerAgentRun({
      projectKey,
      sessionId,
      messages: [
        { id: 'u3', role: 'user', content: 'Stop A and check tags instead', sessionId, runId: 'a3', createdAt: 5 },
        { id: 'a3', role: 'assistant', content: '', sessionId, runId: 'a3', isStreaming: true, createdAt: 6 },
      ],
      assistantMsgId: 'a3',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      routingDecision: 'steer_active',
      targetRunId: 'a1',
      llmRunner: () =>
        new Promise((r) => {
          resolveC = r
        }),
    })

    await new Promise((r) => setTimeout(r, 15))
    expect(signalA?.aborted).toBe(true)
    expect(signalB?.aborted).toBe(false)

    resolveB({ id: 'rb', content: 'B still completed!', latencyMs: 5 })
    resolveC({ id: 'rc', content: 'Checked tags!', latencyMs: 5 })
    await new Promise((r) => setTimeout(r, 20))

    const finalThread = getServerAgentThread(projectKey, { dataDir: tempDir, sessionId })
    expect(finalThread.messages.find((m) => m.id === 'a2')?.content).toBe('B still completed!')
    expect(finalThread.messages.find((m) => m.id === 'a3')?.content).toBe('Checked tags!')
  })

  it('splices step advance messages in place without dropping sibling concurrent turns', () => {
    const initial = [
      { id: 'u1', role: 'user' as const, content: 'Run A', runId: 'a1' },
      { id: 'a1_step0', role: 'assistant' as const, content: '', runId: 'a1', isStreaming: true },
      { id: 'u2', role: 'user' as const, content: 'Run B', runId: 'a2' },
      { id: 'a2', role: 'assistant' as const, content: 'Partial B', runId: 'a2', isStreaming: true },
    ]
    const merged = mergeStepAdvanceIntoThreadMessages(initial, {
      activeAssistantId: 'a1_step0',
      assistantCompleted: { id: 'a1_step0', role: 'assistant', content: '', runId: 'a1', isStreaming: false },
      toolMessages: [{ id: 't1', role: 'tool', content: '{"ok":true}', tool_call_id: 'tc1', runId: 'a1' }],
      nextAssistantPlaceholder: { id: 'a1_step1', role: 'assistant', content: '', runId: 'a1', isStreaming: true },
    })
    expect(merged.map((m) => m.id)).toEqual(['u1', 'a1_step0', 't1', 'a1_step1', 'u2', 'a2'])
  })

  it('reconciles multi-run client active entries cleanly per scope', () => {
    const entries = extractNonTerminalServerRunsFromPayload(
      {
        projectKey: 'proj',
        activeRun: null,
        activeRuns: {
          r1: { runId: 'r1', projectKey: 'proj', status: 'running', executionMode: 'background_detached', startedAt: 10, updatedAt: 20, uiEffects: [] },
          r2: { runId: 'r2', projectKey: 'proj', status: 'awaiting_approval', startedAt: 15, updatedAt: 20, uiEffects: [] },
          r3: { runId: 'r3', projectKey: 'proj', status: 'completed', startedAt: 5, updatedAt: 19, uiEffects: [] },
        },
      },
      { scopeKey: 'proj::s1', sessionId: 's1' }
    )
    expect(entries.map((e) => e.runId)).toEqual(['r1', 'r2'])
    expect(entries[0]?.executionMode).toBe('background_detached')

    const prev = [
      { scopeKey: 'proj::other', projectKey: 'proj', sessionId: 'other', runId: 'r9', status: 'running' as const, startedAt: 1 },
      { scopeKey: 'proj::s1', projectKey: 'proj', sessionId: 's1', runId: 'r_old', status: 'running' as const, startedAt: 2 },
    ]
    const reconciled = reconcileServerActiveRuns(prev, { scopeKey: 'proj::s1', activeEntries: entries })
    expect(reconciled.map((e) => e.runId)).toEqual(['r9', 'r1', 'r2'])
    expect(canDispatchConcurrentTurn({ serverActiveCount: AGENT_MAX_CONCURRENT_RUNS, clientInFlightCount: 0, routingMode: 'auto' })).toBe(false)
    expect(canDispatchConcurrentTurn({ serverActiveCount: AGENT_MAX_CONCURRENT_RUNS, clientInFlightCount: 0, routingMode: 'steer' })).toBe(true)
    expect(new ConcurrentRunLimitError().status).toBe(429)
  })
})
