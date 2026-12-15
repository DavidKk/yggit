/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentProvider, useAgent } from '@/lib/agent/agent-context'
import type { AgentContextValue } from '@/lib/agent/agent-context-types'
import { AGENT_CHAT_RUN_STALE_MS, extractRepoHintFromLocation, normalizeThreadForTab, registerAgentChatProjectAlias, resolveAgentChatProjectKey } from '@/lib/agent/chat-storage'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import type { AgentChatMessage } from '@/lib/agent/types'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import type { GitLogView } from '@/lib/git/types'
import { LOCALE_STORAGE_KEY } from '@/lib/i18n/locales'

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

describe('Agent chat local persistence and cross-tab sync', () => {
  let mounts: Array<{ root: Root; host: HTMLDivElement }> = []

  function mountAgent(currentRepo?: string): AgentHarnessRef {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const agentRef: AgentHarnessRef = { current: null }
    act(() => {
      root.render(
        <AgentProvider currentRepo={currentRepo}>
          <Harness agentRef={agentRef} />
        </AgentProvider>
      )
    })
    mounts.push({ root, host })
    return agentRef
  }

  beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    mounts = []
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    for (const { root, host } of mounts) {
      act(() => {
        root.unmount()
      })
      host.remove()
    }
    mounts = []
    localStorage.clear()
  })

  it('unifies slug, remote URL, and aliased local path per driver mode while isolating edge from local', () => {
    const slug = 'git.inshopline.com/shopline/center-1/website/backend/admin'
    const remoteUrl = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'
    const localPath = '/Users/dev/sl-backend/admin'

    const edgeSlugKey = resolveAgentChatProjectKey(slug, null, 'edge')
    const edgeUrlKey = resolveAgentChatProjectKey(remoteUrl, null, 'edge')
    const localSlugKey = resolveAgentChatProjectKey(slug, null, 'local')

    expect(edgeSlugKey).toBe('edge:remote:git.inshopline.com/shopline/center-1/website/backend/admin')
    expect(edgeUrlKey).toBe(edgeSlugKey)
    expect(localSlugKey).toBe('local:remote:git.inshopline.com/shopline/center-1/website/backend/admin')
    expect(localSlugKey).not.toBe(edgeSlugKey)

    registerAgentChatProjectAlias(localPath, slug, 'local')
    expect(resolveAgentChatProjectKey(localPath, null, 'local')).toBe(localSlugKey)
    // Edge mode must not inherit a local-only path alias
    expect(resolveAgentChatProjectKey(localPath, null, 'edge')).toBe('edge:path:/Users/dev/sl-backend/admin')

    // Unrelated projects must never collide
    expect(resolveAgentChatProjectKey('/Users/dev/other/frontend', null, 'local')).not.toBe(localSlugKey)
    expect(resolveAgentChatProjectKey('git.inshopline.com/shopline/center-1/website/front/admin', null, 'local')).not.toBe(localSlugKey)
  })

  it('extracts repo hint from git URL path and query params', () => {
    expect(extractRepoHintFromLocation('/local/git/git.inshopline.com/shopline/admin', '?remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fadmin.git')).toBe(
      'https://git.inshopline.com/shopline/admin.git'
    )
    expect(extractRepoHintFromLocation('/local/git/git.inshopline.com/shopline/admin', '')).toBe('git.inshopline.com/shopline/admin')
    expect(extractRepoHintFromLocation('/settings/models', '')).toBe('')
  })

  it.each([
    ['zh', '列出 zhongjiahao 提交的、进了 test 还没进 master 的 hotfix', '看看哪些是本地的', '符合条件的本地分支（1 个）'],
    ['en', 'Which hotfix branches by zhongjiahao reached test but have yet to land in master?', 'Only check local branches now.', 'Matching local branches (1)'],
    ['ja', 'zhongjiahao の hotfix で、test に入っていて master には入っていないものを教えて', '今度はローカルだけ確認して', '条件に一致するローカルブランチ（1 件）'],
  ])('executes model-selected branch filters and rechecks local refs for a %s follow-up', async (locale, question, followUp, localHeading) => {
    window.history.replaceState(null, '', '/local/git/admin')
    localStorage.setItem(LOCALE_STORAGE_KEY, locale)
    const repo = '/repo/admin'
    const filters = { author: 'zhongjiahao', prefix: 'hotfix', mergedInto: 'test', notMergedInto: 'master' }
    const toolName = 'yggit_audit_branches'
    const callsAudit = (id: string, args: Record<string, unknown>) => ({
      id,
      content: '',
      toolCalls: [{ id: `call_${id}`, type: 'function' as const, function: { name: toolName, arguments: JSON.stringify(args) } }],
    })
    const local = { name: 'hotfix/v26.12.04/ECBUG-64707', kind: 'local', mergedIntoTarget: true }
    const remote = { ...local, name: `origin/${local.name}`, kind: 'remote' }
    mockSendAgentCompletion
      .mockResolvedValueOnce(callsAudit('response_1', { ...filters, kind: 'remote' }))
      .mockResolvedValueOnce({ id: 'response_2', content: remote.name })
      .mockResolvedValueOnce(callsAudit('response_3', { reusePreviousFilters: true, kind: 'local' }))
      .mockResolvedValueOnce({ id: 'response_4', content: `Local: ${remote.name}` })
    const execute = jest.fn(async ({ kind }: Record<string, unknown>) => ({
      ok: true,
      kind,
      filters,
      matchingLocal: kind === 'local' ? 1 : 0,
      matchingRemote: kind === 'local' ? 0 : 1,
      returned: 1,
      items: kind === 'local' ? [local] : [remote],
      mergedIntoRef: 'refs/heads/test',
      notMergedIntoRef: 'refs/heads/master',
    }))
    const unpublish = publishAgentProject({
      getProject: () => ({ mode: 'local', view: { repo } as GitLogView, confirmWrite: jest.fn(), refresh: jest.fn() }),
      tools: [
        {
          name: toolName,
          description: 'Audit branches',
          inputSchema: { type: 'object', properties: {} },
          annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
          execute,
        },
      ],
    })
    try {
      const agent = mountAgent(repo)
      await act(async () => {
        await agent.current!.sendMessage(question)
      })
      expect(agent.current!.messages.at(-1)?.content).toContain(remote.name)
      await act(async () => {
        await agent.current!.sendMessage(followUp)
      })
      expect(execute.mock.calls.map(([args]) => args)).toEqual([
        { ...filters, kind: 'remote' },
        { ...filters, kind: 'local' },
      ])
      expect(agent.current!.messages.at(-1)?.content).toContain(localHeading)
      expect(agent.current!.messages.at(-1)?.content).toContain(`- \`${local.name}\``)
      expect(agent.current!.messages.at(-1)?.content).not.toContain(remote.name)
      expect(mockSendAgentCompletion).toHaveBeenCalledTimes(4)
    } finally {
      unpublish()
    }
  })

  it('persists unified conversation across reloads and switching projects seamlessly', async () => {
    mockSendAgentCompletion.mockImplementation(async ({ onDelta }) => {
      onDelta?.('Admin reply')
      return { id: 'resp_1', content: 'Admin reply', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, latencyMs: 5 }
    })

    const tab1 = mountAgent('/repo/project-a')
    await act(async () => {
      await tab1.current!.sendMessage('Check branch in A')
    })

    expect(tab1.current!.messages).toHaveLength(2)
    expect(tab1.current!.messages[1]?.content).toBe('Admin reply')

    // Unmount and remount Project A (simulates page reload / reopening tab)
    act(() => {
      mounts[0].root.unmount()
    })
    const reloadedA = mountAgent('/repo/project-a')
    expect(reloadedA.current!.messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Check branch in A'],
      ['assistant', 'Admin reply'],
    ])

    // Opening Project B seamlessly keeps the same unified workspace session while switching activeRepo
    const projectB = mountAgent('/repo/project-b')
    expect(projectB.current!.sessionId).toBe(reloadedA.current!.sessionId)
    expect(projectB.current!.messages.map((m) => m.content)).toEqual(['Check branch in A', 'Admin reply'])
    expect(projectB.current!.activeRepo).toBe('/repo/project-b')

    // Switching activeRepo keeps unified conversation intact while binding the live target repository
    act(() => {
      projectB.current!.setActiveRepo('/repo/project-a')
    })
    expect(projectB.current!.activeRepo).toBe('/repo/project-a')
    expect(projectB.current!.messages.map((m) => m.content)).toEqual(['Check branch in A', 'Admin reply'])
  })

  it('syncs live running turn, streaming chunks, completion, follow-up context, and clearMessages across Tab A and Tab B', async () => {
    let resolveTurn1!: (val: { id: string; content: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number }; latencyMs: number }) => void
    let streamDelta: ((chunk: string) => void) | undefined

    mockSendAgentCompletion.mockImplementationOnce(({ onDelta }) => {
      streamDelta = onDelta
      return new Promise((resolve) => {
        resolveTurn1 = resolve
      })
    })

    const tabA = mountAgent('https://git.inshopline.com/shopline/center-1/website/backend/admin.git')
    const tabB = mountAgent('git.inshopline.com/shopline/center-1/website/backend/admin')

    // Start run in Tab A
    let turn1Promise!: Promise<void>
    act(() => {
      turn1Promise = tabA.current!.sendMessage('Sync master')
    })

    // Tab B immediately sees Tab A is running with the user prompt and streaming placeholder
    expect(tabB.current!.isProcessing).toBe(true)
    expect(tabB.current!.messages).toHaveLength(2)
    expect(tabB.current!.messages[0]?.content).toBe('Sync master')
    expect(tabB.current!.messages[1]?.isStreaming).toBe(true)

    // Tab B should not fire a duplicate concurrent turn while Tab A is running
    await act(async () => {
      await tabB.current!.sendMessage('Duplicate while running')
    })
    expect(mockSendAgentCompletion).toHaveBeenCalledTimes(1)

    // Allow executeAgentTurn's async skill/redaction prep to reach sendAgentCompletion
    await act(async () => {
      for (let i = 0; i < 5 && !streamDelta; i += 1) {
        await flushMicrotasks()
      }
    })
    expect(typeof streamDelta).toBe('function')

    // Tab A receives streamed delta chunks -> Tab B observes progressive updates
    await act(async () => {
      streamDelta?.('Syncing...')
      await new Promise((resolve) => setTimeout(resolve, 130))
    })
    expect(tabB.current!.messages[1]?.content).toContain('Syncing...')
    expect(tabB.current!.isProcessing).toBe(true)

    // Complete Tab A's turn
    await act(async () => {
      resolveTurn1({ id: 'resp_turn1', content: 'Syncing... Master updated.', usage: { promptTokens: 2, completionTokens: 2, totalTokens: 4 }, latencyMs: 10 })
      await turn1Promise
    })

    expect(tabA.current!.isProcessing).toBe(false)
    expect(tabB.current!.isProcessing).toBe(false)
    expect(tabB.current!.messages[1]?.content).toBe('Syncing... Master updated.')
    expect(Boolean(tabB.current!.messages[1]?.isStreaming)).toBe(false)

    // Now Tab B replies -> full conversation history from Tab A is passed to the LLM and synced back to Tab A
    mockSendAgentCompletion.mockImplementationOnce(async ({ messages: history, onDelta }) => {
      const userContents = history.filter((m) => m.role === 'user').map((m) => m.content)
      expect(userContents).toEqual(['Sync master', 'What changed?'])
      onDelta?.('12 commits pulled.')
      return { id: 'resp_turn2', content: '12 commits pulled.', usage: { promptTokens: 2, completionTokens: 2, totalTokens: 4 }, latencyMs: 5 }
    })

    await act(async () => {
      await tabB.current!.sendMessage('What changed?')
      await flushMicrotasks()
    })

    expect(tabA.current!.messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Sync master'],
      ['assistant', 'Syncing... Master updated.'],
      ['user', 'What changed?'],
      ['assistant', '12 commits pulled.'],
    ])

    // Clearing in Tab A clears Tab B cleanly
    act(() => {
      tabA.current!.clearMessages()
    })
    expect(tabA.current!.messages).toEqual([])
    expect(tabB.current!.messages).toEqual([])
  })

  it('syncs via browser StorageEvent fallback and finalizes stale crashed runs cleanly', () => {
    const tabB = mountAgent('/repo/storage-event-test')
    const key = 'edge:global'

    const storagePayload = {
      version: 1 as const,
      projectKey: key,
      updatedAt: Date.now(),
      seq: 3,
      ownerTabId: 'external_tab_xyz',
      running: {
        tabId: 'external_tab_xyz',
        runId: 'run_1',
        startedAt: Date.now(),
        heartbeatAt: Date.now(),
      },
      messages: [
        { id: 'u1', role: 'user', content: 'Hello from external tab', createdAt: 1 },
        { id: 'a1', role: 'assistant', content: 'Working on it', isStreaming: true, createdAt: 2 },
      ] satisfies AgentChatMessage[],
      activeResultSummary: null,
    }

    const serialized = JSON.stringify(storagePayload)
    localStorage.setItem(`yggit.agent.chat.v1:${key}`, serialized)
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: `yggit.agent.chat.v1:${key}`,
          newValue: serialized,
        })
      )
    })

    expect(tabB.current!.isProcessing).toBe(true)
    expect(tabB.current!.messages[0]?.content).toBe('Hello from external tab')
    expect(tabB.current!.messages[1]?.isStreaming).toBe(true)

    // Verify stale run detection clears dangling streaming state when heartbeat expires
    const staleNow = storagePayload.running.heartbeatAt + AGENT_CHAT_RUN_STALE_MS + 1000
    const normalized = normalizeThreadForTab(storagePayload, key, 'viewer_tab', staleNow)
    expect(normalized.isRemoteRunning).toBe(false)
    expect(normalized.messages[1]?.isStreaming).toBe(false)
  })

  it('recovers active Edge session messages from session archive when chat snapshot was wiped empty and supports re-selecting it', () => {
    const remoteRepo = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'
    expect(resolveAgentChatProjectKey(remoteRepo, null, 'edge')).toBe('edge:remote:git.inshopline.com/shopline/center-1/website/backend/admin')
    const key = 'edge:global'

    const sessA = 'sess_edge_recover_a'
    const sessB = 'sess_edge_recover_b'
    localStorage.setItem(`yggit.agent.session.v1:${key}`, sessA)
    localStorage.setItem(
      `yggit.agent.sessions.v1:${key}`,
      JSON.stringify([
        {
          sessionId: sessA,
          title: 'HOTFIX branches',
          updatedAt: 2000,
          messages: [
            { id: 'u1', role: 'user', content: '当前有多少 HOTFIX 分支', sessionId: sessA, createdAt: 1990 },
            { id: 'a1', role: 'assistant', content: '共找到 3 条分支', sessionId: sessA, createdAt: 2000 },
          ],
          activeResultSummary: '共找到 3 条分支',
        },
        {
          sessionId: sessB,
          title: 'Other chat',
          updatedAt: 1000,
          messages: [{ id: 'u2', role: 'user', content: '检查 test 分支', sessionId: sessB, createdAt: 1000 }],
          activeResultSummary: null,
        },
      ])
    )
    localStorage.setItem(
      `yggit.agent.chat.v1:${key}`,
      JSON.stringify({
        version: 1,
        projectKey: key,
        updatedAt: 2500,
        seq: 1796611244793,
        ownerTabId: 'old_tab',
        running: null,
        messages: [],
        activeResultSummary: null,
      })
    )

    const harness = mountAgent(remoteRepo)
    expect(harness.current!.sessionId).toBe(sessA)
    expect(harness.current!.messages.map((m) => m.content)).toEqual(['当前有多少 HOTFIX 分支', '共找到 3 条分支'])

    // Switching to another session and back preserves both sessions without wiping messages
    act(() => {
      harness.current!.switchSession?.(sessB)
    })
    expect(harness.current!.sessionId).toBe(sessB)
    expect(harness.current!.messages.map((m) => m.content)).toEqual(['检查 test 分支'])

    act(() => {
      harness.current!.switchSession?.(sessA)
    })
    expect(harness.current!.sessionId).toBe(sessA)
    expect(harness.current!.messages.map((m) => m.content)).toEqual(['当前有多少 HOTFIX 分支', '共找到 3 条分支'])
  })
})
