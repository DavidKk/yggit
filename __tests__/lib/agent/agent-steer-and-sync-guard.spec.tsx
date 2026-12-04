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
})
