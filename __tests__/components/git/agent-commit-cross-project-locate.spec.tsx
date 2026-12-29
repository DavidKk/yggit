/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentFormattedMessage } from '@/components/git/agent/AgentFormattedMessage'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import { defaultAgentPermissionStore } from '@/lib/agent/permissions'
import { buildProjectLookupMap } from '@/lib/agent/project-route-resolver'
import { SpotlightContext, type SpotlightContextValue } from '@/lib/agent/spotlight-context'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockRouterPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush, replace: jest.fn(), back: jest.fn(), refresh: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/local/git',
}))

function buildAgentCtx(activeRepo: string): AgentContextValue {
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
    messages: [],
    isProcessing: false,
    sendMessage: jest.fn(async () => {}),
    retryMessage: jest.fn(async () => {}),
    clearMessages: jest.fn(),
    activeResultSummary: null,
    activeRepo,
    setActiveRepo: jest.fn(),
    modelFilter: DEFAULT_MODEL_FILTER,
    setModelFilter: jest.fn(),
    sessionId: 'sess_my1hdx9m_7qlgex',
    sessions: [],
    switchSession: jest.fn(),
    createNewSession: jest.fn(),
    renameSession: jest.fn(),
    deleteSession: jest.fn(),
    resolveApprovalCard: jest.fn(async () => {}),
    triggerSuggestionAction: jest.fn(async () => {}),
    dismissSuggestionCard: jest.fn(),
    updateSuggestionCardPlan: jest.fn(),
  }
}

function buildSpotlightCtx(focusTarget: jest.Mock, setSpotlightTargets: jest.Mock, targets: SpotlightContextValue['targets'] = []): SpotlightContextValue {
  return {
    active: targets.length > 0,
    targets,
    targetsMap: new Map(targets.map((target) => [target.hash.toLowerCase(), target])),
    currentIndex: 0,
    currentTarget: targets[0] ?? null,
    focusedHash: targets[0]?.hash ?? null,
    codeAnnotation: null,
    setSpotlightTargets,
    clearSpotlight: jest.fn(),
    nextTarget: jest.fn(),
    prevTarget: jest.fn(),
    focusTarget,
    setFocusedHash: jest.fn(),
    setCodeAnnotation: jest.fn(),
    clearCodeAnnotation: jest.fn(),
    registerNavigateHandler: jest.fn(() => () => {}),
    sidebarProjectLookup: buildProjectLookupMap([
      {
        id: 'repo-layout',
        name: 'layout-design-editor',
        label: 'layout-design-editor',
        group: '',
        host: 'gitlab',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/frontend/layout-design-editor.git',
        localPath: '/repos/layout-design-editor',
        local: true,
        remote: true,
        authorized: true,
      },
      {
        id: 'repo-theme',
        name: 'sline-theme-editor',
        label: 'sline-theme-editor',
        group: '',
        host: 'gitlab',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor.git',
        localPath: '/repos/sline-theme-editor',
        local: true,
        remote: true,
        authorized: true,
      },
    ]),
  }
}

describe('Cross-project commit hash chip switching & leading-hash inline code', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    mockRouterPush.mockClear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    window.getSelection()?.removeAllRanges()
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('auto-switches project with locate payload on /git when message sourceRepo differs, even with outside text selected', async () => {
    window.history.replaceState(null, '', '/local/git/git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor')
    const focusTarget = jest.fn()
    const setSpotlightTargets = jest.fn()
    const openEvents: Array<{ target: string; locate?: string; spotlight?: boolean }> = []
    const onOpenProject = (e: Event) => openEvents.push((e as CustomEvent<{ target: string; locate?: string; spotlight?: boolean }>).detail)
    window.addEventListener('yggit:open_project', onOpenProject)

    const outsideParagraph = document.createElement('p')
    outsideParagraph.textContent = 'unrelated selected text outside chip'
    document.body.appendChild(outsideParagraph)
    const range = document.createRange()
    range.selectNodeContents(outsideParagraph)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx(focusTarget, setSpotlightTargets)}>
            <AgentContext.Provider value={buildAgentCtx('/repos/sline-theme-editor')}>
              <AgentFormattedMessage
                sourceRepo="/repos/layout-design-editor"
                content="HEAD 是 `f4f37308`，合入提交为 `785181cc Merge branch 'feature/JZY-3497' into stg/normal`。"
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    const buttons = Array.from(host.querySelectorAll('button'))
    const headBtn = buttons.find((btn) => btn.textContent === 'f4f37308')
    const mergeBtn = buttons.find((btn) => btn.textContent === '785181cc')
    expect(headBtn).toBeDefined()
    expect(mergeBtn).toBeDefined()
    expect(headBtn?.getAttribute('aria-label')).toContain('layout-design-editor')

    await act(async () => {
      headBtn!.click()
      mergeBtn!.click()
    })

    window.removeEventListener('yggit:open_project', onOpenProject)
    outsideParagraph.remove()

    expect(focusTarget).not.toHaveBeenCalled()
    expect(openEvents).toEqual([
      { target: '/repos/layout-design-editor', locate: 'f4f37308', spotlight: true },
      { target: '/repos/layout-design-editor', locate: '785181cc', spotlight: true },
    ])
  })

  it('activates spotlight to dim neighbors when clicking a commit chip in the same repo, and reuses active multi-target spotlight', async () => {
    window.history.replaceState(null, '', '/local/git/git.inshopline.com/shopline/center-1/website/frontend/layout-design-editor')
    const focusTarget = jest.fn()
    const setSpotlightTargets = jest.fn()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx(focusTarget, setSpotlightTargets)}>
            <AgentContext.Provider value={buildAgentCtx('/repos/layout-design-editor')}>
              <AgentFormattedMessage sourceRepo="/repos/layout-design-editor" content="查看提交 `fc5741bb`。" />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    const commitBtn = Array.from(host.querySelectorAll('button')).find((btn) => btn.textContent === 'fc5741bb')
    expect(commitBtn).toBeDefined()
    await act(async () => {
      commitBtn!.click()
    })
    expect(setSpotlightTargets).toHaveBeenCalledWith([{ hash: 'fc5741bb', shortHash: 'fc5741b', role: 'primary', evidenceGrade: 'Fact', reason: 'fc5741b' }])
    expect(focusTarget).not.toHaveBeenCalled()

    setSpotlightTargets.mockClear()
    const existingTargets = [
      { hash: 'fc5741bb1234567890abcdef1234567890abcdef', shortHash: 'fc5741b', role: 'primary' as const, evidenceGrade: 'Fact' as const, reason: 'JZY-3497' },
      { hash: 'f4f373081234567890abcdef1234567890abcdef', shortHash: 'f4f3730', role: 'related' as const, evidenceGrade: 'Fact' as const, reason: 'HEAD' },
    ]
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx(focusTarget, setSpotlightTargets, existingTargets)}>
            <AgentContext.Provider value={buildAgentCtx('/repos/layout-design-editor')}>
              <AgentFormattedMessage sourceRepo="/repos/layout-design-editor" content="查看提交 `fc5741bb`。" />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })
    await act(async () => {
      Array.from(host.querySelectorAll('button'))
        .find((btn) => btn.textContent === 'fc5741bb')!
        .click()
    })
    expect(setSpotlightTargets).not.toHaveBeenCalled()
    expect(focusTarget).toHaveBeenCalledWith(existingTargets[0].hash)
  })
})
