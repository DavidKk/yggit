/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentProvider, useAgent } from '@/lib/agent/agent-context'
import type { AgentContextValue } from '@/lib/agent/agent-context-types'
import {
  applyServerUiEffectsToSpotlight,
  applyToolExecutionSideEffects,
  DOCK_MODE_SESSION_STORAGE_KEY,
  readStoredDockMode,
  resolveUiNavigationRoute,
} from '@/lib/agent/agent-context-types'
import { compactHistoryForModel } from '@/lib/agent/context-compaction'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import type { AgentChatMessage } from '@/lib/agent/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

let mockPathname = '/local/workdesk/tasks/clean-merged-branches'
const mockPush = jest.fn((next: string) => {
  mockPathname = next.split('?')[0] || next
})

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), refresh: jest.fn(), prefetch: jest.fn() }),
}))

jest.mock('@/lib/agent/openapi-client', () => ({
  testAgentConnection: jest.fn(),
  sendAgentCompletion: jest.fn(),
}))

jest.mock('@/lib/agent/spotlight-context', () => ({
  useOptionalSpotlight: () => null,
}))

const mockSendAgentCompletion = sendAgentCompletion as jest.MockedFunction<typeof sendAgentCompletion>

function Harness({ agentRef }: { agentRef: { current: AgentContextValue | null } }) {
  agentRef.current = useAgent()
  return null
}

async function flushEffects() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })
}

describe('Unified cross-module service session & cross-domain navigation', () => {
  let root: Root | null = null
  let host: HTMLDivElement | null = null

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    jest.clearAllMocks()
    mockPathname = '/local/workdesk/tasks/clean-merged-branches'
    window.history.replaceState(null, '', mockPathname)
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ thread: null, runs: [] }),
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    if (root) {
      const r = root
      act(() => {
        r.unmount()
      })
    }
    host?.remove()
    root = null
    host = null
    localStorage.clear()
    sessionStorage.clear()
    jest.restoreAllMocks()
  })

  it('keeps the exact same active sessionId, messages, and open dockMode across Workdesk -> Project -> Settings switches', async () => {
    const agentRef: { current: AgentContextValue | null } = { current: null }
    mockSendAgentCompletion.mockResolvedValue({
      id: 'resp_wd_1',
      content: '已为您整理好待清理分支。',
      latencyMs: 5,
    })

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    await act(async () => {
      root!.render(
        <AgentProvider>
          <Harness agentRef={agentRef} />
        </AgentProvider>
      )
    })
    await flushEffects()

    const initialSessionId = agentRef.current!.sessionId
    expect(initialSessionId).toMatch(/^sess_/)

    await act(async () => {
      agentRef.current!.setDockMode('dock-right')
    })
    expect(readStoredDockMode()).toBe('dock-right')
    expect(sessionStorage.getItem(DOCK_MODE_SESSION_STORAGE_KEY)).toBe('dock-right')

    await act(async () => {
      await agentRef.current!.sendMessage('先看一下清理分支情况')
    })
    await flushEffects()

    expect(agentRef.current!.messages.length).toBeGreaterThanOrEqual(2)
    const msgCountBeforeJump = agentRef.current!.messages.length

    // Navigate from Workdesk into a specific Git repository page
    mockPathname = '/local/git/git.inshopline.com/shopline/center-1/website/backend/admin'
    window.history.replaceState(null, '', `${mockPathname}?remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fcenter-1%2Fwebsite%2Fbackend%2Fadmin.git`)
    await act(async () => {
      root!.render(
        <AgentProvider currentRepo="/repos/admin">
          <Harness agentRef={agentRef} />
        </AgentProvider>
      )
    })
    await flushEffects()

    // Session ID, visible messages, and drawer dockMode remain intact seamlessly
    expect(agentRef.current!.sessionId).toBe(initialSessionId)
    expect(agentRef.current!.messages).toHaveLength(msgCountBeforeJump)
    expect(agentRef.current!.dockMode).toBe('dock-right')
    expect(agentRef.current!.activeRepo).toBe('/repos/admin')

    // Navigating further to Settings still preserves the exact same active conversation
    mockPathname = '/local/settings/skills'
    window.history.replaceState(null, '', mockPathname)
    await act(async () => {
      root!.render(
        <AgentProvider>
          <Harness agentRef={agentRef} />
        </AgentProvider>
      )
    })
    await flushEffects()
    expect(agentRef.current!.sessionId).toBe(initialSessionId)
    expect(agentRef.current!.messages).toHaveLength(msgCountBeforeJump)
  })

  it('compacts older off-scope tool payloads aggressively while preserving current-scope tool details and stripping internal scope metadata', () => {
    const messages: AgentChatMessage[] = [
      { id: 'sys', role: 'system', content: 'System prompt' },
      { id: 'u1', role: 'user', content: 'Check Workdesk', scopeKey: 'local:global', scopeLabel: 'Workdesk' },
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        scopeKey: 'local:global',
        scopeLabel: 'Workdesk',
        tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'get_task_results', arguments: '{}' } }],
      },
      {
        id: 't1',
        role: 'tool',
        name: 'get_task_results',
        tool_call_id: 'tc1',
        scopeKey: 'local:global',
        scopeLabel: 'Workdesk',
        content: JSON.stringify({ items: Array.from({ length: 15 }, (_, idx) => ({ id: `w_${idx}`, repo: `svc-${idx}` })) }),
      },
      { id: 'u2', role: 'user', content: 'Check admin branches', scopeKey: 'local:remote:example.com/admin', scopeLabel: 'admin' },
      {
        id: 'a2',
        role: 'assistant',
        content: '',
        scopeKey: 'local:remote:example.com/admin',
        scopeLabel: 'admin',
        tool_calls: [{ id: 'tc2', type: 'function', function: { name: 'yggit_audit_branches', arguments: '{}' } }],
      },
      {
        id: 't2',
        role: 'tool',
        name: 'yggit_audit_branches',
        tool_call_id: 'tc2',
        scopeKey: 'local:remote:example.com/admin',
        scopeLabel: 'admin',
        content: '{"ok":true,"branches":["feat/current-target"]}',
      },
    ]

    const shaped = compactHistoryForModel(messages, 'compact', 'local:remote:example.com/admin')
    const offScopeTool = shaped.find((m) => m.tool_call_id === 'tc1')
    const inScopeTool = shaped.find((m) => m.tool_call_id === 'tc2')

    expect(offScopeTool?.content).toContain('[Compacted prior result from get_task_results [Workdesk]]')
    expect(inScopeTool?.content).toBe('{"ok":true,"branches":["feat/current-target"]}')
    for (const msg of shaped) {
      expect(msg.scopeKey).toBeUndefined()
      expect(msg.scopeLabel).toBeUndefined()
    }
  })

  it('routes cross-domain navigate_ui targets (workdesk, workdesk_task, workdesk_item, settings) and server open_project effects', () => {
    expect(resolveUiNavigationRoute({ target: 'workdesk' })).toBe('/workdesk')
    expect(resolveUiNavigationRoute({ target: 'workdesk_task', taskId: 'clean-merged-branches' })).toBe('/workdesk/tasks/clean-merged-branches')
    expect(resolveUiNavigationRoute({ target: 'workdesk_item', taskId: 'clean-merged-branches', itemId: 'item_1/a' })).toBe(
      '/workdesk/tasks/clean-merged-branches/items/item_1%2Fa'
    )
    expect(resolveUiNavigationRoute({ target: 'settings_skills' })).toBe('/settings/skills')

    mockPush.mockClear()
    const fakeRouter = { push: mockPush } as unknown as NonNullable<Parameters<typeof applyToolExecutionSideEffects>[0]['router']>
    const navigated = applyToolExecutionSideEffects({
      toolExec: {
        ok: true,
        result: {},
        uiNavigation: { target: 'workdesk_task', taskId: 'clean-merged-branches', reason: '查看工作台任务' },
      },
      mode: 'local',
      router: fakeRouter,
      spotlightCtx: null,
    })
    expect(navigated).toBe(true)
    expect(mockPush).toHaveBeenCalledWith('/local/workdesk/tasks/clean-merged-branches')

    mockPush.mockClear()
    applyServerUiEffectsToSpotlight([{ id: 'eff1', tool: 'open_project', args: { project: { id: 'admin', name: 'admin' }, url: '/git/example.com/admin' }, createdAt: 1 }], null, {
      mode: 'local',
      router: fakeRouter,
    })
    expect(mockPush).toHaveBeenCalledWith('/local/git/example.com/admin')
  })
})
