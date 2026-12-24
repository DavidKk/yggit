/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentSuggestionCard } from '@/components/git/agent/AgentSuggestionCard'
import { AgentContext, type AgentContextValue } from '@/lib/agent/agent-context'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { compactHistoryForModel } from '@/lib/agent/context-compaction'
import { assessAgentToolCall } from '@/lib/agent/permissions'
import { executeSuggestionCardTool, SUGGESTION_CARD_TOOL_NAME } from '@/lib/agent/suggestion-card-tool'
import type { AgentPersistedSuggestionCard } from '@/lib/agent/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => translateForLocale('zh'),
  useLocaleCode: () => 'zh',
}))

describe('propose_follow_up_actions tool and AgentSuggestionCard', () => {
  it('validates tool names, caps actions at 3, and classifies risk as readonly', () => {
    expect(assessAgentToolCall(SUGGESTION_CARD_TOOL_NAME).risk).toBe('readonly')

    const allowed = new Set(['yggit_cleanup_branches', 'sync_branch', SUGGESTION_CARD_TOOL_NAME])
    const res = executeSuggestionCardTool(
      {
        title: '发现 2 个已合入 origin/master 的本地分支',
        reason: '代码均已进入远端主干，可安全清理。',
        actions: [
          { label: '清理这 2 个本地分支', kind: 'invoke_tool', toolName: 'yggit_cleanup_branches', toolArgs: { kind: 'local', onlyMerged: true } },
          { label: '越权工具过滤测试', kind: 'invoke_tool', toolName: 'non_existent_tool' },
          { label: '禁止自递归', kind: 'invoke_tool', toolName: SUGGESTION_CARD_TOOL_NAME },
          { label: '同步本地 master', kind: 'invoke_tool', toolName: 'sync_branch', toolArgs: { branch: 'master' } },
          { label: '查看详情', kind: 'send_prompt', prompt: '查看最后一次合入提交' },
          { label: '超出上限项', kind: 'send_prompt', prompt: 'extra item' },
        ],
      },
      allowed
    )

    expect(res.ok).toBe(true)
    expect(res.suggestionCard?.actions).toHaveLength(3)
    expect(res.suggestionCard?.actions.map((a) => a.label)).toEqual(['清理这 2 个本地分支', '同步本地 master', '查看详情'])
    expect(res.suggestionCard?.actions[0].tone).toBe('danger')
  })

  it('summarizes dismissed suggestion cards during model history compaction', () => {
    const compacted = compactHistoryForModel(
      [
        {
          id: 'a1',
          role: 'assistant',
          content: '以上为已合并分支。',
          suggestionCard: {
            id: 'sug_1',
            title: '清理 7 个本地已合并分支',
            actions: [{ id: 'act_1', label: '立即清理', kind: 'invoke_tool', toolName: 'yggit_cleanup_branches' }],
            status: 'dismissed',
            createdAt: 1,
          },
          createdAt: 1,
        },
        { id: 'u2', role: 'user', content: '继续看看其他分支', createdAt: 2 },
      ],
      'standard'
    )

    expect(compacted[0]?.content).toContain('[Suggestion Card (dismissed): 清理 7 个本地已合并分支 (立即清理)]')
  })

  it('triggers and dismisses suggestion actions in UI cleanly', async () => {
    const triggerSuggestionAction = jest.fn().mockResolvedValue(undefined)
    const dismissSuggestionCard = jest.fn()
    const card: AgentPersistedSuggestionCard = {
      id: 'sug_ui_1',
      title: '建议清理已合入 origin/master 的本地分支',
      reason: '共发现 2 个已合入本地分支。',
      actions: [
        { id: 'act_clean', label: '清理本地分支', tone: 'danger', kind: 'invoke_tool', toolName: 'yggit_cleanup_branches' },
        { id: 'act_sync', label: '同步 master', tone: 'primary', kind: 'invoke_tool', toolName: 'sync_branch' },
      ],
      status: 'active',
      createdAt: 1,
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      await act(async () => {
        root.render(
          <AgentContext.Provider value={{ triggerSuggestionAction, dismissSuggestionCard } as unknown as AgentContextValue}>
            <AgentSuggestionCard messageId="msg_1" suggestionCard={card} />
          </AgentContext.Provider>
        )
      })

      expect(host.textContent).toContain('建议清理已合入 origin/master 的本地分支')
      const buttons = Array.from(host.querySelectorAll('button'))
      const cleanBtn = buttons.find((b) => b.textContent?.includes('清理本地分支'))
      const dismissBtn = host.querySelector('button[aria-label="忽略建议"]')

      expect(cleanBtn).toBeTruthy()
      expect(dismissBtn).toBeTruthy()

      await act(async () => {
        cleanBtn?.click()
      })
      expect(triggerSuggestionAction).toHaveBeenCalledWith('msg_1', 'act_clean')

      await act(async () => {
        ;(dismissBtn as HTMLButtonElement | null)?.click()
      })
      expect(dismissSuggestionCard).toHaveBeenCalledWith('msg_1')
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })

  it('renders Radio options with Confirm button for single-choice send_prompt cards and Checkbox options for multiple selectionMode', async () => {
    const triggerSuggestionAction = jest.fn().mockResolvedValue(undefined)
    const singleCard: AgentPersistedSuggestionCard = {
      id: 'sug_radio_1',
      title: '合并重复的后端分组',
      reason: '存在分组重叠',
      actions: [
        { id: 'opt_1', label: '确认：sl-backend 并入后端微服务', kind: 'send_prompt', prompt: '方案 1' },
        { id: 'opt_2', label: '改为：后端微服务并入 sl-backend', kind: 'send_prompt', prompt: '方案 2' },
      ],
      status: 'active',
      createdAt: 1,
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      await act(async () => {
        root.render(
          <AgentContext.Provider value={{ triggerSuggestionAction } as unknown as AgentContextValue}>
            <AgentSuggestionCard messageId="msg_radio" suggestionCard={singleCard} />
          </AgentContext.Provider>
        )
      })

      const radios = host.querySelectorAll<HTMLInputElement>('input[type="radio"]')
      expect(radios).toHaveLength(3) // 2 options + Custom reply
      expect(radios[0].checked).toBe(true)

      await act(async () => {
        radios[1].click()
      })
      expect(triggerSuggestionAction).not.toHaveBeenCalled()

      const confirmBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === '确认')
      expect(confirmBtn).toBeTruthy()
      await act(async () => {
        confirmBtn!.click()
      })
      expect(triggerSuggestionAction).toHaveBeenCalledWith('msg_radio', 'opt_2')

      // Custom reply option reveals input, sends customPrompt on confirm, and Skip button dismisses cleanly
      triggerSuggestionAction.mockClear()
      const dismissSpy = jest.fn()
      await act(async () => {
        root.render(
          <AgentContext.Provider value={{ triggerSuggestionAction, dismissSuggestionCard: dismissSpy } as unknown as AgentContextValue}>
            <AgentSuggestionCard messageId="msg_custom" suggestionCard={{ ...singleCard, id: 'sug_custom_1' }} />
          </AgentContext.Provider>
        )
      })
      const customRadios = host.querySelectorAll<HTMLInputElement>('input[type="radio"]')
      await act(async () => {
        customRadios[2].click()
      })
      const customInput = host.querySelector<HTMLInputElement>('[data-testid="suggestion-custom-input"]')
      expect(customInput).not.toBeNull()
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
        setter?.call(customInput, '单独新建 GitHub / 个人云服务 分组')
        customInput!.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const customConfirmBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === '确认')
      await act(async () => {
        customConfirmBtn!.click()
      })
      expect(triggerSuggestionAction).toHaveBeenCalledWith('msg_custom', '__custom__', undefined, {
        customPrompt: '单独新建 GitHub / 个人云服务 分组',
      })
      const skipBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === '跳过')
      expect(skipBtn).toBeTruthy()
      await act(async () => {
        skipBtn!.click()
      })
      expect(dismissSpy).toHaveBeenCalledWith('msg_custom')

      // Multi-select mode renders Checkboxes and combines selected send_prompt options cleanly
      triggerSuggestionAction.mockClear()
      const multiCard: AgentPersistedSuggestionCard = {
        ...singleCard,
        id: 'sug_multi_1',
        selectionMode: 'multiple',
      }
      await act(async () => {
        root.render(
          <AgentContext.Provider value={{ triggerSuggestionAction } as unknown as AgentContextValue}>
            <AgentSuggestionCard messageId="msg_multi" suggestionCard={multiCard} />
          </AgentContext.Provider>
        )
      })

      const checkboxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      expect(checkboxes).toHaveLength(3) // 2 options + Custom reply
      await act(async () => {
        checkboxes[0].click()
        checkboxes[1].click()
      })
      const multiConfirmBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('确认 (2)'))
      expect(multiConfirmBtn).toBeTruthy()
      await act(async () => {
        multiConfirmBtn!.click()
      })
      expect(triggerSuggestionAction).toHaveBeenCalledWith('msg_multi', '__custom__', undefined, {
        customPrompt: '方案 1\n方案 2',
      })

      // Once triggered/confirmed, all choice controls and confirm/dismiss buttons are locked
      triggerSuggestionAction.mockClear()
      await act(async () => {
        root.render(
          <AgentContext.Provider value={{ triggerSuggestionAction, dismissSuggestionCard: jest.fn() } as unknown as AgentContextValue}>
            <AgentSuggestionCard messageId="msg_done" suggestionCard={{ ...singleCard, id: 'sug_done_1', status: 'triggered', triggeredActionId: 'opt_1' }} />
          </AgentContext.Provider>
        )
      })
      const lockedRadios = host.querySelectorAll<HTMLInputElement>('input[type="radio"]')
      expect(lockedRadios[0].checked).toBe(true)
      expect(lockedRadios[0].disabled).toBe(true)
      expect(lockedRadios[1].disabled).toBe(true)
      expect(host.querySelector('button[aria-label="忽略建议"]')).toBeNull()
      const lockedConfirmBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === '确认')
      expect(lockedConfirmBtn?.disabled).toBe(true)
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })

  it('renders selectable branchCandidates inside AgentSuggestionCard and forwards checked branch IDs', async () => {
    const triggerSuggestionAction = jest.fn().mockResolvedValue(undefined)
    const dismissSuggestionCard = jest.fn()
    const card: AgentPersistedSuggestionCard = {
      id: 'sug_branches_1',
      title: '建议清理 2 个可删除分支',
      reason: '以下分支已合入 origin/master，可勾选需要删除的分支。',
      branchCandidates: [
        { id: 'refs/heads/hotfix/one', name: 'hotfix/one', kind: 'local', date: '2026-12-01', ageDays: 4, mergedIntoTarget: true },
        { id: 'refs/heads/hotfix/two', name: 'hotfix/two', kind: 'local', date: '2026-12-02', ageDays: 3, mergedIntoTarget: true },
      ],
      actions: [
        {
          id: 'act_clean',
          label: '删除所选分支',
          tone: 'danger',
          kind: 'invoke_tool',
          toolName: 'yggit_cleanup_branches',
          toolArgs: { kind: 'local', onlyMerged: true, names: ['hotfix/one', 'hotfix/two'] },
        },
      ],
      status: 'active',
      createdAt: 1,
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      await act(async () => {
        root.render(
          <AgentContext.Provider value={{ triggerSuggestionAction, dismissSuggestionCard } as unknown as AgentContextValue}>
            <AgentSuggestionCard messageId="msg_branches" suggestionCard={card} />
          </AgentContext.Provider>
        )
      })

      expect(host.textContent).toContain('待删除分支（已选 2/2）')
      expect(host.textContent).toContain('hotfix/one')
      expect(host.textContent).toContain('hotfix/two')

      const checkboxes = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      expect(checkboxes).toHaveLength(3)

      // Uncheck the first branch so only refs/heads/hotfix/two remains selected
      await act(async () => {
        checkboxes[1].click()
      })
      expect(host.textContent).toContain('待删除分支（已选 1/2）')

      const cleanBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('删除所选分支')) as HTMLButtonElement | undefined
      expect(cleanBtn?.disabled).toBe(false)

      await act(async () => {
        cleanBtn?.click()
      })
      expect(triggerSuggestionAction).toHaveBeenCalledWith('msg_branches', 'act_clean', undefined, {
        selectedIds: ['refs/heads/hotfix/two'],
      })

      // Unchecking all branches disables the delete button
      await act(async () => {
        checkboxes[2].click()
      })
      expect(cleanBtn?.disabled).toBe(true)
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })

  it('renders interactive prefix suggestions and filter controls for zero-match branch cards', async () => {
    const triggerSuggestionAction = jest.fn(async () => {})
    const dismissSuggestionCard = jest.fn()
    const card: AgentPersistedSuggestionCard = {
      id: 'sug_refine_1',
      title: '未找到匹配的分支',
      reason: '可点击仓库常见前缀或手动输入关键字重新查询。',
      branchFilterPrompt: {
        kind: 'all',
        patterns: ['feat/*'],
        mergedInto: 'test',
        notMergedInto: 'master',
        onlyMerged: true,
        suggestedPrefixes: [
          { prefix: 'feature/', count: 12 },
          { prefix: 'hotfix/', count: 4 },
        ],
      },
      actions: [
        {
          id: 'act_refine_branch_filter',
          label: '重新查询',
          tone: 'primary',
          kind: 'refine_branch_filter',
          toolName: 'yggit_audit_branches',
        },
      ],
      status: 'active',
      createdAt: Date.now(),
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      await act(async () => {
        root.render(
          <AgentContext.Provider value={{ triggerSuggestionAction, dismissSuggestionCard } as unknown as AgentContextValue}>
            <AgentSuggestionCard messageId="msg_refine" suggestionCard={card} />
          </AgentContext.Provider>
        )
      })

      expect(host.textContent).toContain('feature/')
      expect(host.textContent).toContain('hotfix/')

      const featureBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('feature/'))
      const localScopeBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '本地' || b.textContent === 'Local')
      expect(featureBtn).toBeDefined()
      expect(localScopeBtn).toBeDefined()

      await act(async () => {
        featureBtn?.click()
        localScopeBtn?.click()
      })

      const requeryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('重新查询'))
      await act(async () => {
        requeryBtn?.click()
      })

      expect(triggerSuggestionAction).toHaveBeenCalledWith('msg_refine', 'act_refine_branch_filter', undefined, {
        branchFilter: {
          kind: 'local',
          patterns: ['feat/*', 'feature/*'],
          mergedInto: 'test',
          notMergedInto: 'master',
          onlyMerged: true,
        },
      })
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })
})
