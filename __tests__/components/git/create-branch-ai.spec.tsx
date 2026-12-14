/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { CreateBranchModal } from '@/components/git/GitBranchModal'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { buildHeuristicBranchNames, sanitizeGitBranchName, suggestBranchNamesWithAi } from '@/lib/agent/branch-namer'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'

jest.mock('@/lib/agent/openapi-client', () => {
  const actual = jest.requireActual<typeof import('@/lib/agent/openapi-client')>('@/lib/agent/openapi-client')
  return {
    ...actual,
    sendAgentCompletion: jest.fn(),
  }
})

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, nextValue: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, nextValue)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Branch naming with Agent & CreateBranchModal UX', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('sanitizes branch names, builds heuristic ticket branches avoiding collisions, and parses AI JSON replies', async () => {
    expect(sanitizeGitBranchName('  "fix: JZY-120 broken..path//here" ')).toBe('fix-JZY-120-broken-path/here')

    const heuristic = buildHeuristicBranchNames({
      description: 'JZY-3476 修复左侧树 copy paste mismatch',
      existingBranches: ['main', 'feature/JZY-100/init', 'fix/JZY-3476/copy-paste-mismatch'],
    })
    expect(heuristic.usedAi).toBe(false)
    expect(heuristic.primary).toBe('fix/JZY-3476')
    expect(heuristic.suggestions).not.toHaveLength(0)

    jest.mocked(sendAgentCompletion).mockResolvedValueOnce({
      id: 'resp-1',
      content: '```json\n{"primary":"feature/JZY-3476/tree-copy-paste","suggestions":["feature/JZY-3476/tree-copy-paste","fix/tree-copy"]}\n```',
      toolCalls: [],
      usage: { promptTokens: 20, completionTokens: 22, totalTokens: 42 },
    })

    const aiRes = await suggestBranchNamesWithAi({
      description: 'JZY-3476 修复复制粘贴错位',
      currentBranch: 'main',
      existingBranches: ['main', 'feature/JZY-100/demo'],
      config: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test',
        temperature: 0.2,
      } as never,
    })

    expect(aiRes.usedAi).toBe(true)
    expect(aiRes.primary).toBe('feature/JZY-3476/tree-copy-paste')
    expect(aiRes.suggestions).toEqual(['feature/JZY-3476/tree-copy-paste', 'fix/tree-copy'])
  })

  it('supports switching CreateBranchModal input to multi-line Agent description, disabling submit during AI entry, and submitting generated branch', async () => {
    const onSubmit = jest.fn(async () => {})
    const onClose = jest.fn()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en" initialPreference="en">
          <CreateBranchModal open repo="/tmp/demo" currentBranch="main" existingBranches={['main', 'feat/old-work']} onClose={onClose} onSubmit={onSubmit} />
        </LocaleProvider>
      )
    })

    const toggleBtn = document.body.querySelector('[data-ai-toggle="enter"]') as HTMLButtonElement | null
    expect(toggleBtn).not.toBeNull()
    await act(async () => {
      toggleBtn?.click()
    })

    // Form submit button must remain disabled while in multi-line AI description mode
    const createBtn = [...document.body.querySelectorAll('button[type="submit"]')][0] as HTMLButtonElement
    expect(createBtn.disabled).toBe(true)

    const area = document.body.querySelector('[data-ai-prompt-panel] textarea') as HTMLTextAreaElement
    await act(async () => {
      setNativeValue(area, 'JZY-501 fix retry loop timeout')
    })

    await act(async () => {
      ;(document.body.querySelector('[data-ai-generate]') as HTMLButtonElement).click()
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const branchInput = document.body.querySelector('#create-branch-name-input') as HTMLInputElement | null
    expect(branchInput).not.toBeNull()
    expect(branchInput?.value).toContain('JZY-501')
    expect(createBtn.disabled).toBe(false)

    // Submit form directly after reviewing generated branch name
    await act(async () => {
      createBtn.click()
    })
    expect(onSubmit).toHaveBeenCalledWith(branchInput?.value, undefined, true)
  })

  it('injects enabled branch_naming Skill standards into suggestBranchNamesWithAi system prompt and skips disabled ones', async () => {
    jest.mocked(sendAgentCompletion).mockClear()
    jest.mocked(sendAgentCompletion).mockResolvedValueOnce({
      id: 'resp-skill-on',
      content: '{"primary":"feat/dark-mode-toggle","suggestions":["feat/dark-mode-toggle"]}',
      toolCalls: [],
    })

    await suggestBranchNamesWithAi({
      description: 'Add dark mode toggle in header',
      currentBranch: 'main',
      existingBranches: ['main'],
      config: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test',
        temperature: 0.2,
      } as never,
    })

    const sentWithSkill = jest.mocked(sendAgentCompletion).mock.calls[0]?.[0]?.messages?.[0]?.content || ''
    expect(sentWithSkill).toContain('Conventional Branch Naming')

    jest.mocked(sendAgentCompletion).mockClear()
    jest.mocked(sendAgentCompletion).mockResolvedValueOnce({
      id: 'resp-skill-off',
      content: '{"primary":"fix/null-check","suggestions":["fix/null-check"]}',
      toolCalls: [],
    })

    await suggestBranchNamesWithAi({
      description: 'Handle null branch item',
      currentBranch: 'main',
      existingBranches: ['main'],
      skills: [],
      config: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test',
        temperature: 0.2,
      } as never,
    })

    const sentWithoutSkill = jest.mocked(sendAgentCompletion).mock.calls[0]?.[0]?.messages?.[0]?.content || ''
    expect(sentWithoutSkill).not.toContain('Conventional Branch Naming')
  })
})
