/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { ModelChannelEditor } from '@/components/git/agent/settings/ModelChannelEditor'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { type AgentModelProfile, DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import { testAgentConnection } from '@/lib/agent/openapi-client'
import { defaultAgentPermissionStore } from '@/lib/agent/permissions'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/local/settings/models/test-profile',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/lib/agent/openapi-client', () => {
  const actual = jest.requireActual('@/lib/agent/openapi-client')
  return {
    ...actual,
    testAgentConnection: jest.fn(),
  }
})

function buildTestProfile(): AgentModelProfile {
  return {
    ...DEFAULT_MODEL_PROFILE,
    id: 'test-profile',
    name: 'DeepSeek Channel',
    config: {
      ...DEFAULT_MODEL_PROFILE.config,
      provider: 'openai',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      hasApiKey: true,
    },
  }
}

function buildAgentCtx(profile: AgentModelProfile): AgentContextValue {
  const defaultStore = defaultAgentPermissionStore()
  return {
    config: profile.config,
    profiles: [profile],
    activeProfileId: profile.id,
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
    dockMode: 'collapsed',
    setDockMode: jest.fn(),
    messages: [],
    isProcessing: false,
    sendMessage: jest.fn(),
    retryMessage: jest.fn(),
    clearMessages: jest.fn(),
    activeResultSummary: null,
    activeRepo: '',
    setActiveRepo: jest.fn(),
    modelFilter: DEFAULT_MODEL_FILTER,
    setModelFilter: jest.fn(),
  }
}

describe('ModelChannelEditor i18n for footer actions, hover tooltips, and delete confirmation', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    window.history.replaceState(null, '', '/local/settings/models/test-profile')
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    window.localStorage.clear()
    globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 401 })) as unknown as typeof fetch
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    globalThis.fetch = originalFetch
    jest.resetAllMocks()
  })

  it('renders localized zh footer labels, tooltips, pending test tooltip, and delete dialog', async () => {
    const profile = buildTestProfile()
    const mockedTest = testAgentConnection as jest.MockedFunction<typeof testAgentConnection>
    let resolveTest!: (val: { ok: boolean; latencyMs: number; error?: string }) => void
    mockedTest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTest = resolve
        })
    )

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AgentContext.Provider value={buildAgentCtx(profile)}>
                <ModelChannelEditor profile={profile} />
              </AgentContext.Provider>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('测试连接')
    expect(text).toContain('删除')
    expect(text).toContain('保存')
    expect(text).not.toContain('>Delete<')

    const deleteBtn = host.querySelector('button[aria-label="删除此模型配置"]') as HTMLButtonElement | null
    const saveBtn = host.querySelector('button[aria-label="保存模型渠道配置"]') as HTMLButtonElement | null
    const testBtn = host.querySelector('button[aria-label="测试连接"]') as HTMLButtonElement | null
    expect(deleteBtn).not.toBeNull()
    expect(saveBtn).not.toBeNull()
    expect(testBtn).not.toBeNull()

    await act(async () => {
      testBtn!.click()
    })

    expect(host.querySelector('button[aria-label="正在测试连接，请稍候…"]')).not.toBeNull()

    await act(async () => {
      resolveTest({ ok: true, latencyMs: 42 })
    })

    expect(host.querySelector('button[aria-label="连接成功 (42ms)"]')?.getAttribute('data-variant')).toBe('outline-ok')

    await act(async () => {
      ;(host.querySelector('button[aria-label="删除此模型配置"]') as HTMLButtonElement).click()
    })

    const bodyText = document.body.textContent || ''
    expect(bodyText).toContain('确定删除“DeepSeek Channel”吗？')
    expect(bodyText).toContain('此模型配置及其存储的凭据将被移除。')
    expect(bodyText).not.toContain('This model configuration and its stored credentials will be removed.')
  })

  it('renders localized ko footer actions, hover labels, and delete confirmation', async () => {
    const profile = buildTestProfile()
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="ko">
          <NotificationProvider>
            <ConfirmProvider>
              <AgentContext.Provider value={buildAgentCtx(profile)}>
                <ModelChannelEditor profile={profile} />
              </AgentContext.Provider>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('연결 테스트')
    expect(text).toContain('삭제')
    expect(text).toContain('저장')

    const deleteBtn = host.querySelector('button[aria-label="이 모델 구성 삭제"]') as HTMLButtonElement | null
    const saveBtn = host.querySelector('button[aria-label="모델 채널 구성 저장"]') as HTMLButtonElement | null
    expect(deleteBtn).not.toBeNull()
    expect(saveBtn).not.toBeNull()

    await act(async () => {
      deleteBtn!.click()
    })

    const bodyText = document.body.textContent || ''
    expect(bodyText).toContain('"DeepSeek Channel"을(를) 삭제하시겠습니까?')
    expect(bodyText).toContain('이 모델 구성과 저장된 자격 증명이 제거됩니다.')
  })

  it('localizes Missing Authorization header error tooltip when test connection fails in zh', async () => {
    const profile = buildTestProfile()
    const mockedTest = testAgentConnection as jest.MockedFunction<typeof testAgentConnection>
    mockedTest.mockResolvedValueOnce({ ok: false, latencyMs: 112, error: 'Missing Authorization header' })

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AgentContext.Provider value={buildAgentCtx(profile)}>
                <ModelChannelEditor profile={profile} />
              </AgentContext.Provider>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const testBtn = host.querySelector('button[aria-label="测试连接"]') as HTMLButtonElement
    await act(async () => {
      testBtn.click()
    })

    const failedBtn = host.querySelector('button[aria-label*="鉴权失败"]')
    expect(failedBtn).not.toBeNull()
    expect(failedBtn?.getAttribute('data-variant')).toBe('outline-fail')
    expect(host.querySelector('button[aria-label="Missing Authorization header"]')).toBeNull()
  })

  it('keeps standard h-8 height classes without flex-1 collapse on name and models endpoint inputs', async () => {
    const profile = buildTestProfile()
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AgentContext.Provider value={buildAgentCtx(profile)}>
                <ModelChannelEditor profile={profile} isNew />
              </AgentContext.Provider>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    for (const id of ['agent-model-name', 'agent-models-endpoint']) {
      const input = host.querySelector<HTMLInputElement>(`#${id}`)
      expect(input).not.toBeNull()
      const classes = input!.className.split(/\s+/)
      expect(classes).toContain('h-8')
      expect(classes).toContain('w-full')
      expect(classes).not.toContain('flex-1')
    }
  })
})
