/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentProvider, useAgent } from '@/lib/agent/agent-context'
import type { AgentContextValue } from '@/lib/agent/agent-context-types'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import { buildSteeredConversationHistory, shouldAcceptExternalThreadUpdate } from '@/lib/agent/steer-history'
import type { AgentChatMessage } from '@/lib/agent/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/lib/agent/openapi-client', () => ({
  testAgentConnection: jest.fn(),
  sendAgentCompletion: jest.fn(),
}))

jest.mock('@/lib/agent/spotlight-context', () => ({
  useOptionalSpotlight: () => null,
}))

const mockSendAgentCompletion = sendAgentCompletion as jest.MockedFunction<typeof sendAgentCompletion>

interface AgentHarnessRef {
  current: AgentContextValue | null
}

function Harness({ agentRef }: { agentRef: AgentHarnessRef }) {
  agentRef.current = useAgent()
  return null
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('Agent immediate steering and stale server thread guard', () => {
  let root: Root | null = null
  let host: HTMLDivElement | null = null

  beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    if (root) {
      const mountedRoot = root
      act(() => {
        mountedRoot.unmount()
      })
    }
    host?.remove()
    root = null
    host = null
    localStorage.clear()
    jest.restoreAllMocks()
  })

  it('normalizes in-flight history when steering by dropping empty placeholders and dangling tool calls', () => {
    const history: AgentChatMessage[] = [
      { id: 'u1', role: 'user', content: '找出已经合并到 master 的分支', createdAt: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'tc_done', type: 'function', function: { name: 'get_merged_branches', arguments: '{}' } },
          { id: 'tc_pending', type: 'function', function: { name: 'yggit_audit_branches', arguments: '{}' } },
        ],
        createdAt: 2,
      },
      { id: 't1', role: 'tool', tool_call_id: 'tc_done', name: 'get_merged_branches', content: '{"ok":true}', createdAt: 3 },
      { id: 'a2', role: 'assistant', content: '', isStreaming: true, createdAt: 4 },
    ]
    const nextUser: AgentChatMessage = { id: 'u2', role: 'user', content: '改为只列本地分支', createdAt: 5 }

    const steered = buildSteeredConversationHistory(history, nextUser)
    expect(steered).toHaveLength(4)
    expect(steered[1]?.tool_calls?.map((tc) => tc.id)).toEqual(['tc_done'])
    expect(steered[1]?.isStreaming).toBe(false)
    expect(steered[2]?.id).toBe('t1')
    expect(steered[3]).toEqual(nextUser)
  })

  it('rejects stale or cross-session non-running external thread updates while allowing newer server updates', () => {
    expect(
      shouldAcceptExternalThreadUpdate({
        hasActiveLocalRun: true,
        externalUpdatedAt: 9999,
        externalSessionId: 'sess_new',
        externalRunStatus: 'completed',
        localUpdatedAt: 1000,
        localMessagesCount: 2,
        currentSessionId: 'sess_cur',
      })
    ).toBe(false)

    // Stale server thread from sess_mx7t4hnx_bkt1yo must not overwrite newer Browser AI session
    expect(
      shouldAcceptExternalThreadUpdate({
        hasActiveLocalRun: false,
        externalUpdatedAt: 1000,
        externalSessionId: 'sess_mx7t4hnx_bkt1yo',
        externalRunStatus: 'failed',
        localUpdatedAt: 5000,
        localMessagesCount: 2,
        currentSessionId: 'sess_mx8ek8sc_s20us3',
      })
    ).toBe(false)

    // Different session must not overwrite an active empty rotated session either
    expect(
      shouldAcceptExternalThreadUpdate({
        hasActiveLocalRun: false,
        externalUpdatedAt: 6000,
        externalSessionId: 'sess_old',
        externalRunStatus: 'failed',
        localUpdatedAt: 5000,
        localMessagesCount: 0,
        currentSessionId: 'sess_new',
      })
    ).toBe(false)

    // Running/active update for a DIFFERENT session must NOT hijack the currently active session
    expect(
      shouldAcceptExternalThreadUpdate({
        hasActiveLocalRun: false,
        externalUpdatedAt: 9999,
        externalSessionId: 'sess_other_running',
        externalRunStatus: 'running',
        localUpdatedAt: 5000,
        localMessagesCount: 2,
        currentSessionId: 'sess_cur',
      })
    ).toBe(false)

    // Genuine newer completion for the SAME session is accepted
    expect(
      shouldAcceptExternalThreadUpdate({
        hasActiveLocalRun: false,
        externalUpdatedAt: 6000,
        externalSessionId: 'sess_cur',
        externalRunStatus: 'completed',
        localUpdatedAt: 5000,
        localMessagesCount: 2,
        currentSessionId: 'sess_cur',
      })
    ).toBe(true)
  })

  it('immediately aborts an in-flight turn and steers to the new prompt without queueing', async () => {
    let firstSignal: AbortSignal | undefined
    let firstReject!: (err: Error) => void

    mockSendAgentCompletion
      .mockImplementationOnce(
        ({ signal }) =>
          new Promise((_, reject) => {
            firstSignal = signal
            firstReject = reject
          })
      )
      .mockImplementationOnce(async ({ messages }) => {
        const userPrompts = messages.filter((m) => m.role === 'user').map((m) => m.content)
        expect(userPrompts).toEqual(['找出已经合并到 master 的分支', '只要本地分支'])
        return {
          id: 'resp_steer',
          content: '已按新要求列出本地已合并分支。',
          usage: { promptTokens: 2, completionTokens: 2, totalTokens: 4 },
          latencyMs: 5,
        }
      })

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const agentRef: AgentHarnessRef = { current: null }

    act(() => {
      root!.render(
        <AgentProvider currentRepo="/repo/steer-test">
          <Harness agentRef={agentRef} />
        </AgentProvider>
      )
    })

    let turn1Promise!: Promise<void>
    act(() => {
      turn1Promise = agentRef.current!.sendMessage('找出已经合并到 master 的分支')
    })

    await act(async () => {
      for (let i = 0; i < 6 && !firstSignal; i += 1) {
        await flushMicrotasks()
      }
    })
    expect(firstSignal?.aborted).toBe(false)
    expect(agentRef.current!.isProcessing).toBe(true)

    // User immediately steers with a new instruction while Turn 1 is still pending
    await act(async () => {
      await agentRef.current!.sendMessage('只要本地分支')
      await flushMicrotasks()
    })

    expect(firstSignal?.aborted).toBe(true)
    // Late failure of the superseded Turn 1 must not clobber Turn 2's reply
    await act(async () => {
      firstReject(new DOMException('The operation was aborted.', 'AbortError') as unknown as Error)
      await turn1Promise
      await flushMicrotasks()
    })

    expect(agentRef.current!.isProcessing).toBe(false)
    expect(agentRef.current!.messages.map((m) => [m.role, m.content])).toEqual([
      ['user', '找出已经合并到 master 的分支'],
      ['user', '只要本地分支'],
      ['assistant', '已按新要求列出本地已合并分支。'],
    ])
  })

  it('keeps Session A title and messages isolated when switching away from running Session B', async () => {
    let bResolve!: (value: Awaited<ReturnType<typeof sendAgentCompletion>>) => void
    mockSendAgentCompletion
      .mockResolvedValueOnce({
        id: 'resp_a',
        content: 'Session A finished reply.',
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        latencyMs: 3,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            bResolve = resolve
          })
      )

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const agentRef: AgentHarnessRef = { current: null }

    act(() => {
      root!.render(
        <AgentProvider currentRepo="/repo/session-isolation">
          <Harness agentRef={agentRef} />
        </AgentProvider>
      )
    })

    // Turn in Session A
    await act(async () => {
      await agentRef.current!.sendMessage('Session A prompt title')
      await flushMicrotasks()
    })
    const sessA = agentRef.current!.sessionId!

    // Create Session B and start running B
    act(() => {
      agentRef.current!.createNewSession?.()
    })
    const sessB = agentRef.current!.sessionId!
    expect(sessB).not.toBe(sessA)

    let turnBPromise!: Promise<void>
    act(() => {
      turnBPromise = agentRef.current!.sendMessage('Session B running title')
    })
    await act(async () => {
      await flushMicrotasks()
    })

    // Switch back to Session A while B is still pending/running
    act(() => {
      agentRef.current!.switchSession?.(sessA)
    })
    await act(async () => {
      bResolve({
        id: 'resp_b',
        content: 'Session B finished reply.',
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        latencyMs: 3,
      })
      await turnBPromise
      await flushMicrotasks()
    })

    const snapA = agentRef.current!.sessions?.find((s) => s.sessionId === sessA)
    const snapB = agentRef.current!.sessions?.find((s) => s.sessionId === sessB)
    expect(snapA?.title).toBe('Session A prompt title')
    expect(snapB?.title).toBe('Session B running title')
    expect(snapB?.messages.map((m) => m.content)).toEqual(['Session B running title', 'Session B finished reply.'])
    expect(agentRef.current!.messages.map((m) => m.content)).toEqual(['Session A prompt title', 'Session A finished reply.'])
  })

  it('does not abort or time out running Session A when switching to Session B and running B concurrently', async () => {
    let signalA: AbortSignal | undefined
    let resolveA!: (value: Awaited<ReturnType<typeof sendAgentCompletion>>) => void
    let resolveB!: (value: Awaited<ReturnType<typeof sendAgentCompletion>>) => void

    mockSendAgentCompletion
      .mockImplementationOnce(({ signal }) => {
        signalA = signal
        return new Promise((resolve) => {
          resolveA = resolve
        })
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveB = resolve
          })
      )

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const agentRef: AgentHarnessRef = { current: null }

    act(() => {
      root!.render(
        <AgentProvider currentRepo="/repo/concurrent-sessions">
          <Harness agentRef={agentRef} />
        </AgentProvider>
      )
    })

    const sessA = agentRef.current!.sessionId!
    let turnAPromise!: Promise<void>
    act(() => {
      turnAPromise = agentRef.current!.sendMessage('Session A deep analysis')
    })
    await act(async () => {
      for (let i = 0; i < 6 && !signalA; i += 1) {
        await flushMicrotasks()
      }
    })
    expect(signalA?.aborted).toBe(false)
    expect(agentRef.current!.isProcessing).toBe(true)

    // Switch to a brand new Session B while Session A is analyzing
    act(() => {
      agentRef.current!.createNewSession?.()
    })
    const sessB = agentRef.current!.sessionId!
    expect(sessB).not.toBe(sessA)
    expect(signalA?.aborted).toBe(false)
    expect(agentRef.current!.isProcessing).toBe(false)
    expect(agentRef.current!.runningSessionIds).toEqual([sessA])

    // Start Session B concurrently while Session A is still running
    let turnBPromise!: Promise<void>
    act(() => {
      turnBPromise = agentRef.current!.sendMessage('Session B parallel question')
    })
    await act(async () => {
      await flushMicrotasks()
    })
    expect(signalA?.aborted).toBe(false)
    expect(agentRef.current!.runningSessionIds).toEqual(expect.arrayContaining([sessA, sessB]))

    // Complete Session A in the background while viewing Session B
    await act(async () => {
      resolveA({
        id: 'resp_a_done',
        content: 'Session A completed after switch.',
        usage: { promptTokens: 2, completionTokens: 2, totalTokens: 4 },
        latencyMs: 5,
      })
      await turnAPromise
      await flushMicrotasks()
    })

    // Complete Session B
    await act(async () => {
      resolveB({
        id: 'resp_b_done',
        content: 'Session B completed concurrently.',
        usage: { promptTokens: 2, completionTokens: 2, totalTokens: 4 },
        latencyMs: 5,
      })
      await turnBPromise
      await flushMicrotasks()
    })

    expect(agentRef.current!.messages.map((m) => m.content)).toEqual(['Session B parallel question', 'Session B completed concurrently.'])
    const snapA = agentRef.current!.sessions?.find((s) => s.sessionId === sessA)
    const snapB = agentRef.current!.sessions?.find((s) => s.sessionId === sessB)
    expect(snapA?.messages.map((m) => m.content)).toEqual(['Session A deep analysis', 'Session A completed after switch.'])
    expect(snapB?.messages.map((m) => m.content)).toEqual(['Session B parallel question', 'Session B completed concurrently.'])
  })
})
