/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentWorkspace } from '@/components/git/agent/AgentWorkspace'
import { GitAgentQuickCard } from '@/components/git/agent/GitAgentQuickCard'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { resolveFallbackAssistantContent, translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import { defaultAgentPermissionStore } from '@/lib/agent/permissions'
import type { AgentChatMessage } from '@/lib/agent/types'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/local/git/repo',
  useSearchParams: () => new URLSearchParams(),
}))

function buildAgentCtx(messages: AgentChatMessage[], retryMessage = jest.fn(async () => {})): AgentContextValue {
  const defaultStore = defaultAgentPermissionStore()
  return {
    config: DEFAULT_MODEL_PROFILE.config,
    profiles: [DEFAULT_MODEL_PROFILE],
    activeProfileId: DEFAULT_MODEL_PROFILE.id,
    saveProfile: jest.fn(),
    deleteProfile: jest.fn(),
    selectProfile: jest.fn(),
    toggleProfileEnabled: jest.fn(),
    redactionOptions: DEFAULT_REDACTION_OPTIONS,
    setRedactionOptions: jest.fn(),
    permissionMode: 'ask_dangerous',
    setPermissionMode: jest.fn(),
    permissionConfig: defaultStore.local,
    permissionStore: defaultStore,
    setPermissionRule: jest.fn(),
    setPermissionScopeQuickAction: jest.fn(),
    pendingApproval: null,
    resolvePendingApproval: jest.fn(async () => {}),
    dockMode: 'dock-right',
    setDockMode: jest.fn(),
    sessionId: 'sess_test_123',
    messages,
    isProcessing: false,
    sendMessage: jest.fn(async () => {}),
    retryMessage,
    clearMessages: jest.fn(),
    activeResultSummary: null,
    activeRepo: 'repo',
    setActiveRepo: jest.fn(),
    modelFilter: DEFAULT_MODEL_FILTER,
    setModelFilter: jest.fn(),
  }
}

describe('Fallback empty/tool-limit replies render clickable retry controls', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    HTMLElement.prototype.scrollIntoView = jest.fn()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    jest.resetAllMocks()
  })

  it('renders an inline clickable retry button after empty fallback notice in AgentWorkspace and invokes retryMessage', async () => {
    const tZh = translateForLocale('zh')
    const fallbackText = resolveFallbackAssistantContent({ rawContent: '', toolExecutions: [] }, tZh)
    const retryMock = jest.fn(async () => {})
    const msgs: AgentChatMessage[] = [
      { id: 'u1', role: 'user', content: '当前项目有哪些超过 10 天的 STASH？', createdAt: 1 },
      { id: 'a1', role: 'assistant', content: fallbackText, isFallback: true, createdAt: 2 },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx(msgs, retryMock)}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const paragraph = [...host.querySelectorAll('p')].find((el) => el.textContent?.includes('模型本次未返回任何有效内容'))
    expect(paragraph).toBeDefined()
    const retryBtn = paragraph!.querySelector('button')
    expect(retryBtn?.textContent?.trim()).toBe('重试')
    expect(retryBtn?.querySelector('svg')).toBeNull()
    expect(retryBtn?.className).toContain('[line-height:inherit]')
    expect(retryBtn?.className).toContain('[font-size:inherit]')
    expect(retryBtn?.className).toContain('underline')

    await act(async () => {
      retryBtn!.click()
    })
    expect(retryMock).toHaveBeenCalledWith('a1')
  })

  it('renders a retry button after multi-line fallback digest in GitAgentQuickCard and invokes onRetry', async () => {
    const tEn = translateForLocale('en')
    const digestText = resolveFallbackAssistantContent(
      {
        hitToolLimit: true,
        rawContent: '```tool_code\n{"name":"yggit_audit_stashes","arguments":{}}\n```',
        toolExecutions: [{ name: 'yggit_audit_stashes', ok: true, outputPreview: '{"total":3}' }],
      },
      tEn
    )
    const onRetry = jest.fn()
    const userMsg: AgentChatMessage = { id: 'u2', role: 'user', content: 'Check stashes', createdAt: 1 }
    const assistantMsg: AgentChatMessage = { id: 'a2', role: 'assistant', content: digestText, isFallback: true, createdAt: 2 }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en">
          <AgentContext.Provider value={buildAgentCtx([userMsg, assistantMsg])}>
            <GitAgentQuickCard
              isOpen
              isCollapsing={false}
              isProcessing={false}
              lastUserMessage={userMsg}
              lastAssistantMessage={assistantMsg}
              onCollapseCard={jest.fn()}
              onDockRight={jest.fn()}
              onRetry={onRetry}
            />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const retryBtn = [...host.querySelectorAll('button')].find((btn) => btn.textContent?.trim() === 'Retry')
    expect(retryBtn).toBeDefined()
    expect(retryBtn?.querySelector('svg')).toBeNull()

    await act(async () => {
      retryBtn!.click()
    })
    expect(onRetry).toHaveBeenCalledWith('a2')
  })

  it('allows quoting normal assistant and user messages as "引用" while hiding quote button on error and empty-notice messages', async () => {
    const tZh = translateForLocale('zh')
    const emptyText = resolveFallbackAssistantContent({ rawContent: '', toolExecutions: [] }, tZh)
    const msgs: AgentChatMessage[] = [
      { id: 'u1', role: 'user', content: '自己说的问题', createdAt: 1 },
      { id: 'a_ok', role: 'assistant', content: '正常的助手回复', createdAt: 2 },
      { id: 'a_err', role: 'assistant', content: 'Missing Authorization header', isError: true, createdAt: 3 },
      { id: 'a_empty', role: 'assistant', content: emptyText, isFallback: true, createdAt: 4 },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx(msgs)}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const userEl = host.querySelector('#agent-msg-u1')!
    const okEl = host.querySelector('#agent-msg-a_ok')!
    const errEl = host.querySelector('#agent-msg-a_err')!
    const emptyEl = host.querySelector('#agent-msg-a_empty')!

    expect(userEl.querySelector('button[aria-label="引用"]')).not.toBeNull()
    expect(okEl.querySelector('button[aria-label="引用"]')).not.toBeNull()
    expect(errEl.querySelector('button[aria-label="引用"]')).toBeNull()
    expect(errEl.innerHTML).toContain('border-l-fail')
    const errRetryBtn = [...errEl.querySelectorAll('button')].find((btn) => btn.textContent?.trim() === '重试')
    expect(errRetryBtn).toBeDefined()
    expect(errRetryBtn?.querySelector('svg')).toBeNull()
    expect(emptyEl.querySelector('button[aria-label="引用"]')).toBeNull()
  })

  it('displays Session ID button in sidebar header and Run ID button below assistant messages with copy support', async () => {
    const writeText = jest.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })

    const msgs: AgentChatMessage[] = [
      { id: 'u1', role: 'user', content: '查一下分支状态', sessionId: 'sess_test_123', runId: 'run_test_456', createdAt: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: '一切正常',
        sessionId: 'sess_test_123',
        runId: 'run_test_456',
        traceId: 'trace_test_789',
        createdAt: 2,
      },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx(msgs)}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const sessionBtn = host.querySelector('button[aria-label="会话切换与 Session ID"]') as HTMLButtonElement | null
    expect(sessionBtn).not.toBeNull()
    await act(async () => {
      sessionBtn!.click()
    })
    const copyHeaderSessionBtn = document.body.querySelector('button[aria-label="复制 ID"]') as HTMLButtonElement | null
    expect(copyHeaderSessionBtn).not.toBeNull()
    await act(async () => {
      copyHeaderSessionBtn!.click()
    })
    expect(writeText).toHaveBeenCalledWith('sess_test_123')

    const assistantEl = host.querySelector('#agent-msg-a1')!
    const runBtn = assistantEl.querySelector('button[aria-label="查看与复制 Session / Run / Trace ID"]') as HTMLButtonElement | null
    expect(runBtn).not.toBeNull()
    await act(async () => {
      runBtn!.click()
    })
    const copyRunIdBtn = document.body.querySelector('button[aria-label="复制 ID: 运行 ID"]') as HTMLButtonElement | null
    expect(copyRunIdBtn).not.toBeNull()
    await act(async () => {
      copyRunIdBtn!.click()
    })
    expect(writeText).toHaveBeenCalledWith('run_test_456')
  })
})
