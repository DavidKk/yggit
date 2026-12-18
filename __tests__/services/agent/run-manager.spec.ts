import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { DEFAULT_AGENT_CONFIG } from '@/lib/agent/types'
import { cancelServerAgentRun, clearServerAgentThread, getServerAgentThread, startServerAgentRun, subscribeServerAgentThread } from '@/services/agent/run-manager'
import { writeServerAgentThread } from '@/services/agent/run-store'

describe('LOCAL server agent RunManager', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-agent-runs-'))
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('keeps executing and persists final messages even after all subscribers disconnect', async () => {
    const projectKey = 'local:remote:git.example.com/team/repo'
    let resolveLlm!: (val: { id: string; content: string; latencyMs: number }) => void
    let triggerDelta!: (chunk: string) => void

    const { runId, thread } = startServerAgentRun({
      projectKey,
      messages: [
        { id: 'u1', role: 'user', content: 'Summarize status', createdAt: 1 },
        { id: 'a1', role: 'assistant', content: '', isStreaming: true, createdAt: 2 },
      ],
      assistantMsgId: 'a1',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: async ({ onDelta }) => {
        triggerDelta = (c) => onDelta?.(c)
        return new Promise((resolve) => {
          resolveLlm = resolve
        })
      },
    })

    expect(runId).toBe('a1')
    expect(thread.activeRun?.status).toBe('running')

    // Allows concurrent runs in the same project/session up to the cap (MAX_CONCURRENT_RUNS_PER_THREAD = 3),
    // and enforces the concurrency cap on the 4th active run.
    let resolve2!: (val: { id: string; content: string; latencyMs: number }) => void
    let resolve3!: (val: { id: string; content: string; latencyMs: number }) => void
    startServerAgentRun({
      projectKey,
      messages: [
        { id: 'u1', role: 'user', content: 'Summarize status', createdAt: 1 },
        { id: 'a1', role: 'assistant', content: '', isStreaming: true, createdAt: 2 },
        { id: 'u2', role: 'user', content: 'Concurrent 2', createdAt: 3 },
        { id: 'a2', role: 'assistant', content: '', isStreaming: true, createdAt: 4 },
      ],
      assistantMsgId: 'a2',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: () =>
        new Promise((r) => {
          resolve2 = r
        }),
    })
    startServerAgentRun({
      projectKey,
      messages: [
        { id: 'u3', role: 'user', content: 'Concurrent 3', createdAt: 5 },
        { id: 'a3', role: 'assistant', content: '', isStreaming: true, createdAt: 6 },
      ],
      assistantMsgId: 'a3',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: () =>
        new Promise((r) => {
          resolve3 = r
        }),
    })
    expect(() =>
      startServerAgentRun({
        projectKey,
        messages: [
          { id: 'u4', role: 'user', content: 'Concurrent 4 (exceeds cap)', createdAt: 7 },
          { id: 'a4', role: 'assistant', content: '', isStreaming: true, createdAt: 8 },
        ],
        assistantMsgId: 'a4',
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
        dataDir: tempDir,
      })
    ).toThrow(/Maximum concurrent runs/)
    resolve2({ id: 'resp_2', content: 'Done 2', latencyMs: 5 })
    resolve3({ id: 'resp_3', content: 'Done 3', latencyMs: 5 })
    await new Promise((r) => setTimeout(r, 20))

    // Subscribe like Tab B, receive live delta, then unsubscribe (simulates closing all browser tabs mid-run)
    const seen: string[] = []
    const unsubscribe = subscribeServerAgentThread(projectKey, (t) => {
      seen.push(t.messages[1]?.content || '')
    })

    triggerDelta('Checking ')
    await new Promise((r) => setTimeout(r, 15))
    unsubscribe()

    // LLM finishes after subscriber already disconnected
    resolveLlm({ id: 'resp_done', content: 'Checking Done! Branch is clean.', latencyMs: 12 })
    await new Promise((r) => setTimeout(r, 30))

    // Reopening later reads completed thread cleanly from disk
    const persisted = getServerAgentThread(projectKey, { dataDir: tempDir })
    expect(persisted.activeRun?.status).toBe('completed')
    const msgA1 = persisted.messages.find((m) => m.id === 'a1')
    const msgA2 = persisted.messages.find((m) => m.id === 'a2')
    const msgA3 = persisted.messages.find((m) => m.id === 'a3')
    expect(msgA1?.content).toBe('Checking Done! Branch is clean.')
    expect(msgA2?.content).toBe('Done 2')
    expect(msgA3?.content).toBe('Done 3')
    expect(Boolean(msgA1?.isStreaming)).toBe(false)
    expect(seen.some((s) => s.includes('Checking'))).toBe(true)

    clearServerAgentThread(projectKey, { dataDir: tempDir })
    expect(getServerAgentThread(projectKey, { dataDir: tempDir }).messages).toEqual([])
  })

  it('cancels an active run explicitly and reconciles stale interrupted runs on restart', async () => {
    const projectKey = 'local:path:/tmp/test-cancel'
    let capturedSignal: AbortSignal | undefined

    startServerAgentRun({
      projectKey,
      messages: [
        { id: 'u1', role: 'user', content: 'Long task', createdAt: 1 },
        { id: 'a_cancel', role: 'assistant', content: '', isStreaming: true, createdAt: 2 },
      ],
      assistantMsgId: 'a_cancel',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: ({ signal }) => {
        capturedSignal = signal
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })
        })
      },
    })

    await new Promise((r) => setTimeout(r, 15))
    expect(cancelServerAgentRun('a_cancel')).toBe(true)
    expect(capturedSignal?.aborted).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(getServerAgentThread(projectKey, { dataDir: tempDir }).activeRun?.status).toBe('cancelled')

    // Simulate orphaned running state left on disk across a server restart
    const orphanedKey = 'local:path:/tmp/orphaned'
    writeServerAgentThread(
      {
        version: 1,
        projectKey: orphanedKey,
        updatedAt: Date.now(),
        seq: 1,
        messages: [
          { id: 'u1', role: 'user', content: 'Hi', createdAt: 1 },
          { id: 'a_orphan', role: 'assistant', content: 'Partial...', isStreaming: true, createdAt: 2 },
        ],
        activeResultSummary: null,
        activeRun: {
          runId: 'a_orphan',
          projectKey: orphanedKey,
          status: 'running',
          startedAt: Date.now() - 5000,
          updatedAt: Date.now() - 5000,
          uiEffects: [],
        },
        lastCompletedRunId: null,
      },
      { dataDir: tempDir }
    )

    const recovered = getServerAgentThread(orphanedKey, { dataDir: tempDir })
    expect(recovered.activeRun?.status).toBe('interrupted')
    expect(Boolean(recovered.messages[1]?.isStreaming)).toBe(false)
  })

  it('allows independent sessions on the same projectKey to run concurrently without aborting or conflicting', async () => {
    const projectKey = 'local:path:/tmp/concurrent-sessions'
    let signalA: AbortSignal | undefined
    let resolveA!: (val: { id: string; content: string; latencyMs: number }) => void
    let resolveB!: (val: { id: string; content: string; latencyMs: number }) => void

    startServerAgentRun({
      projectKey,
      sessionId: 'sess_alpha',
      messages: [
        { id: 'u_a', role: 'user', content: 'Analyze A', sessionId: 'sess_alpha', createdAt: 1 },
        { id: 'a_alpha', role: 'assistant', content: '', sessionId: 'sess_alpha', isStreaming: true, createdAt: 2 },
      ],
      assistantMsgId: 'a_alpha',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: ({ signal }) => {
        signalA = signal
        return new Promise((resolve) => {
          resolveA = resolve
        })
      },
    })

    // Starting Session B on the same projectKey succeeds concurrently without 409 conflict
    startServerAgentRun({
      projectKey,
      sessionId: 'sess_beta',
      messages: [
        { id: 'u_b', role: 'user', content: 'Analyze B', sessionId: 'sess_beta', createdAt: 3 },
        { id: 'a_beta', role: 'assistant', content: '', sessionId: 'sess_beta', isStreaming: true, createdAt: 4 },
      ],
      assistantMsgId: 'a_beta',
      config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      dataDir: tempDir,
      llmRunner: () =>
        new Promise((resolve) => {
          resolveB = resolve
        }),
    })

    await new Promise((r) => setTimeout(r, 15))
    expect(signalA?.aborted).toBe(false)

    resolveB({ id: 'resp_b', content: 'Result B', latencyMs: 10 })
    await new Promise((r) => setTimeout(r, 20))
    expect(signalA?.aborted).toBe(false)

    resolveA({ id: 'resp_a', content: 'Result A', latencyMs: 12 })
    await new Promise((r) => setTimeout(r, 20))

    const threadA = getServerAgentThread(projectKey, { dataDir: tempDir, sessionId: 'sess_alpha' })
    const threadB = getServerAgentThread(projectKey, { dataDir: tempDir, sessionId: 'sess_beta' })
    expect(threadA.activeRun?.status).toBe('completed')
    expect(threadB.activeRun?.status).toBe('completed')
    expect(threadA.messages[1]?.content).toBe('Result A')
    expect(threadB.messages[1]?.content).toBe('Result B')
  })
})
