/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { GitAgentAssistiveReminder } from '@/components/git/agent/GitAgentAssistiveReminder'
import type { ProactiveReminder } from '@/lib/agent/useWorkdeskProactiveReminder'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockDismiss = jest.fn()
const mockAccept = jest.fn().mockResolvedValue(undefined)
const mockQuote = jest.fn()
const mockViewTask = jest.fn()

let mockReminder: ProactiveReminder | null = {
  id: 'test_sync_main',
  cardId: 'sync-default-branches',
  repoId: 'test_repo',
  repoAlias: 'admin',
  branchName: 'main',
  summary: '落后 5 个提交',
  title: '默认分支同步',
  message: '默认分支 main 检测到远端有更新，是否需要 Agent 帮忙同步？',
  actionLabel: '帮忙同步',
  agentPrompt: '请帮我同步 main 分支',
  detailsUrl: '/workdesk/tasks/sync-default-branches',
  dismiss: mockDismiss,
  accept: mockAccept,
  quote: mockQuote,
  viewTask: mockViewTask,
}

let mockIsProcessing = false

jest.mock('@/lib/agent/useWorkdeskProactiveReminder', () => ({
  useWorkdeskProactiveReminder: () => ({
    reminder: mockReminder,
    isProcessing: mockIsProcessing,
  }),
}))

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => {
    if (key === 'gitAgent.proactiveBadge') return '工作台待办提醒'
    if (key === 'gitAgent.proactiveActionView') return '查看任务'
    if (key === 'gitAgent.proactiveActionQuote') return '引用追问'
    if (key === 'gitAgent.proactiveDismiss') return '稍后再说'
    if (key === 'common.close') return '关闭'
    return key
  },
}))

describe('GitAgentAssistiveReminder', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsProcessing = false
    mockReminder = {
      id: 'test_sync_main',
      cardId: 'sync-default-branches',
      repoId: 'test_repo',
      repoAlias: 'admin',
      branchName: 'main',
      summary: '落后 5 个提交',
      title: '默认分支同步',
      message: '默认分支 main 检测到远端有更新，是否需要 Agent 帮忙同步？',
      actionLabel: '帮忙同步',
      agentPrompt: '请帮我同步 main 分支',
      detailsUrl: '/workdesk?card=sync-default-branches',
      dismiss: mockDismiss,
      accept: mockAccept,
      quote: mockQuote,
      viewTask: mockViewTask,
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  describe('floating variant', () => {
    it('renders floating card with message and buttons when reminder exists', () => {
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="floating" />)
      })

      expect(host.textContent).toContain('Yggi')
      expect(host.textContent).toContain('默认分支 main 检测到远端有更新，是否需要 Agent 帮忙同步？')
      expect(host.textContent).toContain('帮忙同步')
      expect(host.textContent).toContain('查看任务')
      expect(host.textContent).toContain('稍后再说')
    })

    it('does not render when isBarExpanded is true', () => {
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="floating" isBarExpanded={true} />)
      })
      expect(host.children.length).toBe(0)
    })

    it('does not render when isProcessing is true', () => {
      mockIsProcessing = true
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="floating" />)
      })
      expect(host.children.length).toBe(0)
    })

    it('clicking primary action calls accept', () => {
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="floating" />)
      })

      const buttons = Array.from(host.querySelectorAll('button'))
      const syncBtn = buttons.find((b) => b.textContent?.includes('帮忙同步'))
      expect(syncBtn).toBeDefined()

      act(() => {
        syncBtn?.click()
      })
      expect(mockAccept).toHaveBeenCalledTimes(1)
    })

    it('clicking view task calls viewTask', () => {
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="floating" />)
      })

      const buttons = Array.from(host.querySelectorAll('button'))
      const viewBtn = buttons.find((b) => b.textContent?.includes('查看任务'))
      expect(viewBtn).toBeDefined()

      act(() => {
        viewBtn?.click()
      })
      expect(mockViewTask).toHaveBeenCalledTimes(1)
    })

    it('clicking quote action calls quote', () => {
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="floating" />)
      })

      const buttons = Array.from(host.querySelectorAll('button'))
      const quoteBtn = buttons.find((b) => b.textContent?.includes('引用追问'))
      expect(quoteBtn).toBeDefined()

      act(() => {
        quoteBtn?.click()
      })
      expect(mockQuote).toHaveBeenCalledTimes(1)
    })

    it('clicking dismiss or close button calls dismiss', () => {
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="floating" />)
      })

      const buttons = Array.from(host.querySelectorAll('button'))
      const dismissBtn = buttons.find((b) => b.textContent?.includes('稍后再说'))
      expect(dismissBtn).toBeDefined()

      act(() => {
        dismissBtn?.click()
      })
      expect(mockDismiss).toHaveBeenCalledTimes(1)

      const closeBtn = buttons.find((b) => b.getAttribute('aria-label') === '关闭')
      expect(closeBtn).toBeDefined()

      act(() => {
        closeBtn?.click()
      })
      expect(mockDismiss).toHaveBeenCalledTimes(2)
    })
  })

  describe('embedded variant', () => {
    it('renders embedded banner properly inside parent container', () => {
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="embedded" />)
      })

      expect(host.textContent).toContain('工作台待办提醒')
      expect(host.textContent).toContain('默认分支 main 检测到远端有更新，是否需要 Agent 帮忙同步？')
      expect(host.textContent).toContain('帮忙同步')
      expect(host.textContent).toContain('引用追问')

      const quoteBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('引用追问'))
      act(() => {
        quoteBtn?.click()
      })
      expect(mockQuote).toHaveBeenCalledTimes(1)
    })

    it('returns null when reminder is null', () => {
      mockReminder = null
      act(() => {
        root.render(<GitAgentAssistiveReminder variant="embedded" />)
      })
      expect(host.children.length).toBe(0)
    })

    it('renders safe inline markdown links, clickable commit chips, and blocks unsafe schemes', () => {
      const locateListener = jest.fn()
      window.addEventListener('yggit:locate_commit', locateListener)
      mockReminder = {
        ...mockReminder!,
        message: '提交 [a3f91c2] 存在冲突，[查看详情](/workdesk/tasks/card_merge/items/item_01)，禁止 [xss](javascript:alert(1))。',
      }

      act(() => {
        root.render(<GitAgentAssistiveReminder variant="embedded" />)
      })

      const commitBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'a3f91c2')
      expect(commitBtn).toBeDefined()
      act(() => {
        commitBtn?.click()
      })
      expect(locateListener).toHaveBeenCalledTimes(1)

      const anchors = Array.from(host.querySelectorAll('a'))
      expect(anchors).toHaveLength(1)
      expect(anchors[0].getAttribute('href')).toBe('/workdesk/tasks/card_merge/items/item_01')
      expect(anchors[0].textContent).toBe('查看详情')
      expect(host.textContent).toContain('[xss](javascript:alert(1))')

      window.removeEventListener('yggit:locate_commit', locateListener)
    })
  })
})
