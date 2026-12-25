/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentApprovalBanner } from '@/components/git/agent/AgentApprovalBanner'
import { AgentWorkspace } from '@/components/git/agent/AgentWorkspace'
import { GitAgentQuickCard } from '@/components/git/agent/GitAgentQuickCard'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { type AgentOpenEventDetail, quoteBranchFolderToAgent } from '@/lib/agent/agent-quote'
import { resolveFallbackAssistantContent, translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { formatReferencedUserMessage, getQuotedMessage } from '@/lib/agent/message-reference'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import { defaultAgentPermissionStore } from '@/lib/agent/permissions'
import type { AgentChatMessage } from '@/lib/agent/types'
import { LOCALE_STORAGE_KEY } from '@/lib/i18n/locales'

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

  it('renders a branch folder as a short Chinese quote and keeps the full ref list in model context', async () => {
    const branches = Array.from({ length: 7 }, (_, index) => `merge/snapshot-${index + 1}`)
    const capture = jest.fn()
    const originalLocale = localStorage.getItem(LOCALE_STORAGE_KEY)
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, 'zh')
      window.addEventListener('yggit:agent_open', capture, { once: true })
      quoteBranchFolderToAgent('merge', branches)
    } finally {
      if (originalLocale === null) localStorage.removeItem(LOCALE_STORAGE_KEY)
      else localStorage.setItem(LOCALE_STORAGE_KEY, originalLocale)
    }
    const { reference } = (capture.mock.calls[0][0] as CustomEvent<AgentOpenEventDetail>).detail
    const request = '里面的分支有哪些已经合并到 test 或者 release？'
    const quotedMessage = getQuotedMessage(reference ?? null, request)
    const message: AgentChatMessage = { id: 'quote-user', role: 'user', content: request, quotedMessage }
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx([message])}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })
    const rendered = host.querySelector('#agent-msg-quote-user')
    expect(rendered?.children[0].textContent).toContain('本地分支目录「merge」（7 个分支）')
    expect(rendered?.children[1].textContent).toBe(request)
    const modelInput = formatReferencedUserMessage(request, message.quotedMessage)
    for (const branch of branches) {
      expect(rendered?.textContent).not.toContain(branch)
      expect(modelInput).toContain(branch)
    }
    expect(modelInput).toContain(request)
    expect(modelInput).not.toContain('请检查这些分支')
  })

  it('renders branch deletion checkboxes and sends the selected ref IDs', async () => {
    const ctx = buildAgentCtx([])
    const resolvePendingApproval = jest.fn(async () => {})
    const branchCandidates = [
      { id: 'refs/heads/merge/a', kind: 'local' as const, name: 'merge/a' },
      { id: 'refs/heads/merge/b', kind: 'local' as const, name: 'merge/b' },
    ]
    const pendingApproval = {
      id: 'branch-approval',
      tool: 'yggit_cleanup_branches',
      source: 'client' as const,
      risk: 'destructive' as const,
      args: { kind: 'local' },
      summary: 'Delete branches',
      commandPreview: 'yggit_cleanup_branches',
      createdAt: 1,
      branchCandidates,
    }
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={{ ...ctx, pendingApproval, resolvePendingApproval }}>
            <AgentApprovalBanner />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })
    const checkboxes = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
    expect(checkboxes).toHaveLength(3)
    expect(checkboxes[1].getAttribute('aria-label')).toContain('merge/a')
    expect(checkboxes[2].getAttribute('aria-label')).toContain('merge/b')
    const submit = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === translateForLocale('zh')('gitAgent.approvalApproveSelected'))
    await act(async () => checkboxes[0].click())
    expect(submit?.disabled).toBe(true)
    await act(async () => checkboxes[2].click())
    expect(submit?.disabled).toBe(false)
    await act(async () => submit?.click())
    expect(resolvePendingApproval).toHaveBeenCalledWith(true, { selectedIds: ['refs/heads/merge/b'] })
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

  it('switches Send button to an enabled Stop button while processing with empty input and invokes stopRun', async () => {
    const stopMock = jest.fn()
    const ctx: AgentContextValue = {
      ...buildAgentCtx([{ id: 'u1', role: 'user', content: '找出已经合并到 master 的分支', createdAt: 1 }]),
      isProcessing: true,
      stopRun: stopMock,
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={ctx}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const stopBtn = host.querySelector('button[aria-label="停止"]') as HTMLButtonElement | null
    expect(stopBtn).not.toBeNull()
    expect(stopBtn?.disabled).toBe(false)
    expect(stopBtn?.type).toBe('button')

    await act(async () => {
      stopBtn!.click()
    })
    expect(stopMock).toHaveBeenCalledTimes(1)
  })

  it('allows typing while processing, switches Stop back to Send, and steers immediately on submit', async () => {
    const stopMock = jest.fn()
    const sendMock = jest.fn(async () => {})
    const ctx: AgentContextValue = {
      ...buildAgentCtx([{ id: 'u1', role: 'user', content: '找出已经合并到 master 的分支', createdAt: 1 }]),
      isProcessing: true,
      stopRun: stopMock,
      sendMessage: sendMock,
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={ctx}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const textarea = host.querySelector('textarea') as HTMLTextAreaElement | null
    expect(textarea).not.toBeNull()
    expect(textarea?.disabled).toBe(false)

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea!, '只看本地分支')
      textarea!.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const sendBtn = host.querySelector('button[aria-label="发送"]') as HTMLButtonElement | null
    expect(sendBtn).not.toBeNull()
    expect(sendBtn?.disabled).toBe(false)
    expect(sendBtn?.type).toBe('submit')
    expect(host.querySelector('button[aria-label="停止"]')).toBeNull()

    await act(async () => {
      sendBtn!.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(sendMock).toHaveBeenCalledWith('只看本地分支', 'repo', undefined)
    expect(stopMock).not.toHaveBeenCalled()
    expect(textarea?.value).toBe('')
  })

  it('hides finished intermediate tool_calls assistant prose when a later assistant reply exists', async () => {
    const messages: AgentChatMessage[] = [
      { id: 'u-1', role: 'user', content: '当前有多少 HOTFIX 已经合并到 test 但未合并到 master?' },
      {
        id: 'a-interim',
        role: 'assistant',
        content: '中间轮回复：已有 1 个 hotfix 分支。',
        tool_calls: [
          {
            id: 'call_dup',
            type: 'function',
            function: { name: 'yggit_audit_branches', arguments: '{"kind":"local"}' },
          },
        ],
      },
      {
        id: 't-dup',
        role: 'tool',
        tool_call_id: 'call_dup',
        name: 'yggit_audit_branches',
        content: JSON.stringify({ status: 'invalid_arguments' }),
      },
      {
        id: 'a-final',
        role: 'assistant',
        content: '最终总结：仅有 hotfix/v26.12.04/ECBUG-64707 已合并到 test 但未合并到 master。',
      },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx(messages)}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).not.toContain('中间轮回复：已有 1 个 hotfix 分支。')
    expect(host.textContent).toContain('最终总结：仅有 hotfix/v26.12.04/ECBUG-64707 已合并到 test 但未合并到 master。')
  })

  it('hides bottom action icons until hovering the outer message block and animates streaming status dots', async () => {
    jest.useFakeTimers()
    try {
      const messages: AgentChatMessage[] = [
        {
          id: 'a-done',
          role: 'assistant',
          content: '测试回答',
          createdAt: 1000,
          durationMs: 420,
        },
        {
          id: 'u-stream',
          role: 'user',
          content: '帮我分析分支',
          createdAt: 2000,
        },
        {
          id: 'a-stream',
          role: 'assistant',
          content: '',
          isStreaming: true,
          statusTool: { name: 'check_branch_containment' },
        },
      ]

      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="zh">
            <AgentContext.Provider value={buildAgentCtx(messages)}>
              <AgentWorkspace />
            </AgentContext.Provider>
          </LocaleProvider>
        )
      })

      const block = host.querySelector('#agent-msg-a-done')
      expect(block?.className).toContain('group')
      const copyBtn = block?.querySelector('button[aria-label="复制回答"]')
      const actionBar = copyBtn?.closest('div')
      expect(actionBar?.className).toContain('opacity-0')
      expect(actionBar?.className).toContain('group-hover:opacity-100')
      expect(actionBar?.className).toContain('focus-within:opacity-100')

      const streamBlock = host.querySelector('#agent-msg-a-stream')
      expect(streamBlock?.textContent).toMatch(/\.{1}$/)
      await act(async () => {
        jest.advanceTimersByTime(400)
      })
      expect(streamBlock?.textContent).toMatch(/\.{2}$/)
      await act(async () => {
        jest.advanceTimersByTime(400)
      })
      expect(streamBlock?.textContent).toMatch(/\.{3}$/)
    } finally {
      jest.useRealTimers()
    }
  })

  it('requires entering or picking a branch via InputSuggestion before confirming target branch', async () => {
    const triggerSuggestionAction = jest.fn(async () => {})
    const messages: AgentChatMessage[] = [
      {
        id: 'a-pick',
        role: 'assistant',
        content: '未精确匹配到目标分支，请输入或选择具体分支。',
        suggestionCard: {
          id: 'sug_pick_1',
          title: '确认目标分支',
          branchTargetPicker: {
            targetArgKey: 'targetBranch',
            toolName: 'check_branch_containment',
            baseArgs: { sourceBranch: 'feature/JZY-3479/batch-bind', targetBranch: 'RELEASE' },
            candidates: ['origin/release/v26.12.08', 'origin/release/v26.12.09'],
            allBranches: ['origin/release/v26.12.08', 'origin/release/v26.12.09', 'master'],
          },
          actions: [
            {
              id: 'act_confirm_target_branch',
              label: '确认',
              tone: 'primary',
              kind: 'select_branch_target',
              toolName: 'check_branch_containment',
            },
          ],
          status: 'active',
          createdAt: 1000,
        },
      },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={{ ...buildAgentCtx(messages), triggerSuggestionAction }}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const confirmBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('确认')) as HTMLButtonElement
    expect(confirmBtn).toBeTruthy()
    expect(confirmBtn.disabled).toBe(true)

    const combobox = host.querySelector('input[role="combobox"]') as HTMLInputElement
    await act(async () => {
      combobox.focus()
    })
    // Typing partial search filter keeps Confirm disabled until an option from suggestions is chosen.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(combobox, 'release')
      combobox.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(confirmBtn.disabled).toBe(true)

    const option = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) => el.textContent?.includes('origin/release/v26.12.09')) as HTMLElement
    expect(option).toBeTruthy()

    await act(async () => {
      option.click()
    })
    expect(combobox.value).toBe('origin/release/v26.12.09')
    expect(confirmBtn.disabled).toBe(false)

    await act(async () => {
      confirmBtn.click()
    })
    expect(triggerSuggestionAction).toHaveBeenCalledWith('a-pick', 'act_confirm_target_branch', undefined, {
      selectedBranch: 'origin/release/v26.12.09',
    })

    // Once triggered, card continues displaying the confirmed target branch name instead of hiding it.
    const triggeredMessages: AgentChatMessage[] = [
      {
        ...messages[0],
        suggestionCard: {
          ...messages[0].suggestionCard!,
          branchTargetPicker: {
            ...messages[0].suggestionCard!.branchTargetPicker!,
            selectedBranch: 'origin/release/v26.12.09',
          },
          status: 'triggered',
          triggeredActionId: 'act_confirm_target_branch',
        },
      },
    ]
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={{ ...buildAgentCtx(triggeredMessages), triggerSuggestionAction }}>
            <AgentWorkspace />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })
    const confirmedBadge = host.querySelector('[data-testid="confirmed-target-branch"]')
    expect(confirmedBadge?.textContent).toContain('origin/release/v26.12.09')
  })
})
