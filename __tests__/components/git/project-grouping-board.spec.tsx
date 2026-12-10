/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

import { AgentSuggestionCard } from '@/components/git/agent/AgentSuggestionCard'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import { defaultAgentPermissionStore } from '@/lib/agent/permissions'
import type { AgentPersistedSuggestionCard, AgentProjectGroupingCardData } from '@/lib/agent/types'
import { LOCALE_STORAGE_KEY } from '@/lib/i18n/locales'

jest.mock('@/lib/git/driver', () => ({
  getGitDriver: () => ({
    getProjects: async () => ({
      projects: [
        { id: 'hex-id-1', name: 'legacy-api', group: '个人项目' },
        { id: 'hex-id-2', name: 'legacy-web', group: '个人项目' },
      ],
      folders: ['个人项目', '工作项目'],
    }),
  }),
}))

function buildAgentCtx(overrides: Partial<AgentContextValue> = {}): AgentContextValue {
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
    setPermissionGroupRule: jest.fn(),
    pendingApproval: null,
    resolvePendingApproval: jest.fn(async () => {}),
    dockMode: 'dock-right',
    setDockMode: jest.fn(),
    sessionId: 'sess_grouping_ui',
    messages: [],
    isProcessing: false,
    sendMessage: jest.fn(async () => {}),
    retryMessage: jest.fn(async () => {}),
    clearMessages: jest.fn(),
    activeResultSummary: null,
    activeRepo: '',
    setActiveRepo: jest.fn(),
    modelFilter: DEFAULT_MODEL_FILTER,
    setModelFilter: jest.fn(),
    ...overrides,
  }
}

function buildGroupingCard(): AgentPersistedSuggestionCard {
  const plan: AgentProjectGroupingCardData = {
    sourceGroupName: '个人项目',
    totalProjects: 3,
    existingGroups: ['个人项目', '工作项目'],
    items: [
      { projectId: 'p1', projectName: 'orders-api', currentGroup: '个人项目', targetGroup: '后端微服务', originalTargetGroup: '后端微服务', excluded: false },
      { projectId: 'p2', projectName: 'billing-api', currentGroup: '个人项目', targetGroup: '后端微服务', originalTargetGroup: '后端微服务', excluded: false },
      { projectId: 'p3', projectName: 'yggdrasil', currentGroup: '个人项目', targetGroup: '基础架构与运维', originalTargetGroup: '基础架构与运维', excluded: false },
    ],
  }
  return {
    id: 'card_grouping_test',
    title: '应用智能分组方案（3 个项目 · 2 个分组）',
    reason: '仅调整 Yggit 侧栏项目分组归类',
    projectGroupingPlan: plan,
    status: 'active',
    createdAt: 1,
    actions: [
      {
        id: 'apply_project_grouping',
        label: '应用分组 (3)',
        kind: 'invoke_tool',
        tone: 'primary',
        toolName: 'apply_project_grouping',
        toolArgs: {
          groupsToCreate: ['后端微服务', '基础架构与运维'],
          moves: [
            { projectId: 'p1', targetGroup: '后端微服务' },
            { projectId: 'p2', targetGroup: '后端微服务' },
            { projectId: 'p3', targetGroup: '基础架构与运维' },
          ],
        },
      },
    ],
  }
}

describe('ProjectGroupingBoard inside AgentSuggestionCard', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'zh')
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    window.localStorage.removeItem(LOCALE_STORAGE_KEY)
  })

  it('lists groups/projects, supports dragging projects across groups and excluding items before applying', async () => {
    const triggerSuggestionAction = jest.fn(async () => {})
    const updateSuggestionCardPlan = jest.fn()
    const card = buildGroupingCard()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx({ triggerSuggestionAction, updateSuggestionCardPlan })}>
            <AgentSuggestionCard messageId="msg_1" suggestionCard={card} />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.querySelector('[data-testid="project-grouping-board"]')).not.toBeNull()
    expect(host.textContent).toContain('orders-api')
    expect(host.textContent).toContain('yggdrasil')

    // Drag p2 (billing-api) from 后端微服务 into 基础架构与运维
    const dragItem = host.querySelector('[data-testid="grouping-item-p2"]') as HTMLElement
    const targetGroupEl = host.querySelector('[data-testid="grouping-group-基础架构与运维"]') as HTMLElement
    expect(dragItem).not.toBeNull()
    expect(targetGroupEl).not.toBeNull()

    const dtData = new Map<string, string>()
    const dataTransfer = {
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: (k: string, v: string) => dtData.set(k, v),
      getData: (k: string) => dtData.get(k) || '',
    }

    await act(async () => {
      dragItem.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer }))
      targetGroupEl.dispatchEvent(Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer }))
      targetGroupEl.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }))
      dragItem.dispatchEvent(new Event('dragend', { bubbles: true }))
    })

    expect(targetGroupEl.textContent).toContain('billing-api')
    expect(updateSuggestionCardPlan).toHaveBeenCalled()

    // Exclude p1 (orders-api) so it is skipped
    const skipBtn = host.querySelector('button[aria-label="去掉此项目（暂不处理）: orders-api"]') as HTMLButtonElement
    expect(skipBtn).not.toBeNull()
    await act(async () => {
      skipBtn.click()
    })

    expect(host.querySelector('[data-testid="grouping-skipped-tray"]')?.textContent).toContain('暂不处理 (1)')
    expect(host.textContent).toContain('应用分组 (2)')

    // Click Apply button and verify edited grouping plan is forwarded
    const applyBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('应用分组 (2)')) as HTMLButtonElement
    expect(applyBtn).toBeDefined()
    await act(async () => {
      applyBtn.click()
    })

    expect(triggerSuggestionAction).toHaveBeenCalledTimes(1)
    const optionsArg = (triggerSuggestionAction.mock.calls[0] as unknown[])[3] as { projectGroupingPlan: AgentProjectGroupingCardData }
    const activeMoves = optionsArg.projectGroupingPlan.items.filter((i) => !i.excluded)
    expect(activeMoves).toHaveLength(2)
    expect(activeMoves.find((i) => i.projectId === 'p2')?.targetGroup).toBe('基础架构与运维')
  })

  it('supports excluding, restoring, and resetting modified grouping plans via icon button', async () => {
    const card = buildGroupingCard()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx()}>
            <AgentSuggestionCard messageId="msg_2" suggestionCard={card} />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    // Skip p1 then restore all
    const skipBtn = host.querySelector('button[aria-label="去掉此项目（暂不处理）: orders-api"]') as HTMLButtonElement
    await act(async () => {
      skipBtn.click()
    })
    expect(host.textContent).toContain('应用分组 (2)')

    const resetIconBtn = host.querySelector('button[aria-label="重置"]') as HTMLButtonElement
    expect(resetIconBtn).not.toBeNull()
    expect(resetIconBtn.textContent?.trim()).toBe('')
    await act(async () => {
      resetIconBtn.click()
    })
    expect(host.querySelector('[data-testid="grouping-skipped-tray"]')).toBeNull()
    expect(host.textContent).toContain('应用分组 (3)')

    // Also test restore all from skipped tray
    await act(async () => {
      ;(host.querySelector('button[aria-label="去掉此项目（暂不处理）: orders-api"]') as HTMLButtonElement).click()
    })
    expect(host.textContent).toContain('应用分组 (2)')
    const restoreAllBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('全部恢复')) as HTMLButtonElement
    await act(async () => {
      restoreAllBtn.click()
    })
    expect(host.querySelector('[data-testid="grouping-skipped-tray"]')).toBeNull()
    expect(host.textContent).toContain('应用分组 (3)')
  })

  it('hydrates legacy saved grouping cards missing projectName from catalog driver', async () => {
    const legacyCard: AgentPersistedSuggestionCard = {
      id: 'sess_legacy_card',
      title: '应用智能分组方案（2 个项目 · 1 个分组）',
      status: 'active',
      createdAt: 1,
      actions: [
        {
          id: 'apply_project_grouping',
          label: '应用分组 (2)',
          kind: 'invoke_tool',
          tone: 'primary',
          toolName: 'apply_project_grouping',
          toolArgs: {
            groupsToCreate: ['后端微服务'],
            moves: [
              { projectId: 'hex-id-1', targetGroup: '后端微服务' },
              { projectId: 'hex-id-2', targetGroup: '后端微服务' },
            ],
          },
        },
      ],
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentContext.Provider value={buildAgentCtx()}>
            <AgentSuggestionCard messageId="msg_legacy" suggestionCard={legacyCard} />
          </AgentContext.Provider>
        </LocaleProvider>
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(host.textContent).toContain('legacy-api')
    expect(host.textContent).toContain('legacy-web')
  })

  it('auto-collapses an expanded folder on hover during drag and preserves custom intra-group ordering', async () => {
    jest.useFakeTimers()
    try {
      const card = buildGroupingCard()
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="zh">
            <AgentContext.Provider value={buildAgentCtx()}>
              <AgentSuggestionCard messageId="msg_3" suggestionCard={card} />
            </AgentContext.Provider>
          </LocaleProvider>
        )
      })

      const dragItem = host.querySelector('[data-testid="grouping-item-p2"]') as HTMLElement
      const groupHeader = host.querySelector('[data-testid="grouping-group-header-后端微服务"]') as HTMLElement
      const toggleBtn = groupHeader.querySelector('button[aria-expanded]') as HTMLButtonElement
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

      const dtData = new Map<string, string>()
      const dataTransfer = {
        types: ['text/plain'],
        effectAllowed: 'move',
        dropEffect: 'move',
        setData: (k: string, v: string) => dtData.set(k, v),
        getData: (k: string) => dtData.get(k) || '',
      }

      await act(async () => {
        dragItem.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer }))
        groupHeader.dispatchEvent(Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer }))
      })

      await act(async () => {
        jest.advanceTimersByTime(700)
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')

      // Hovering again while collapsed auto-expands after delay
      await act(async () => {
        groupHeader.dispatchEvent(new Event('dragleave', { bubbles: true }))
        groupHeader.dispatchEvent(Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer }))
      })
      await act(async () => {
        jest.advanceTimersByTime(700)
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

      // Reorder p2 above p1 inside 后端微服务 (upper half of p1)
      const p1Row = host.querySelector('[data-testid="grouping-item-p1"]') as HTMLElement
      p1Row.getBoundingClientRect = () => ({ top: 100, height: 28, left: 0, right: 200, bottom: 128, width: 200, x: 0, y: 100, toJSON: () => ({}) })
      await act(async () => {
        p1Row.dispatchEvent(Object.assign(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 102 }), { dataTransfer }))
        p1Row.dispatchEvent(Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 102 }), { dataTransfer }))
        dragItem.dispatchEvent(new MouseEvent('dragend', { bubbles: true }))
      })

      const rowsInBackend = Array.from(host.querySelectorAll('[data-testid="grouping-group-后端微服务"] [data-testid^="grouping-item-"]')).map((el) =>
        el.getAttribute('data-testid')
      )
      expect(rowsInBackend).toEqual(['grouping-item-p2', 'grouping-item-p1'])
    } finally {
      jest.useRealTimers()
    }
  })
})
