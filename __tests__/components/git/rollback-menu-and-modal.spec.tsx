/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { MenuSettingsSection } from '@/components/git/agent/settings/MenuSettingsSection'
import { FloatingMenu } from '@/components/git/FloatingMenu'
import { RollbackStrategyModal } from '@/components/git/rollback/RollbackStrategyModal'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { assessAgentToolCall } from '@/lib/agent/permissions'
import { buildBranchContextMenu } from '@/lib/git/branch-context-menu'
import { CONTEXT_MENU_STORAGE_KEY, DEFAULT_CONTEXT_MENU_CONFIG, loadContextMenuConfig } from '@/lib/git/context-menu-config'
import type { RollbackImpactReport } from '@/lib/git/rollback-types'
import type { GitCommit } from '@/lib/git/types'

const sampleCommit: GitCommit = {
  hash: '1111111111111111111111111111111111111111',
  short: '1111111',
  parents: ['0000000000000000000000000000000000000000', '2222222222222222222222222222222222222222'],
  author: 'alice',
  date: '2026-12-13',
  refs: ['main'],
  subject: 'Merge feature/auth into main',
}

describe('Rollback context menu reorganization, hover card, settings & secondary confirm modal', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    window.history.pushState(null, '', '/')
    window.localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('separates forward commit ops from rollback & recovery group and attaches hover notes', () => {
    const items = buildBranchContextMenu({
      target: 'commit',
      commit: sampleCommit,
      branchName: 'main',
      repo: '/tmp/demo',
      config: DEFAULT_CONTEXT_MENU_CONFIG,
    })

    const commitGroup = items.find((i) => i.key === 'menu-commit-group')
    const rollbackGroup = items.find((i) => i.key === 'menu-rollback-group')

    expect(commitGroup).toBeDefined()
    expect(commitGroup?.children?.some((c) => c.key === 'cherry-pick')).toBe(true)
    expect(commitGroup?.children?.some((c) => c.key === 'revert-commit')).toBe(false)

    expect(rollbackGroup).toBeDefined()
    const keys = rollbackGroup?.children?.map((c) => c.key) || []
    expect(keys).toEqual(
      expect.arrayContaining(['rollback-wizard', 'revert-commit', 'rollback-isolated-mr', 'rollback-cherry-pick-rebuild', 'rollback-file-3way', 'reset-soft', 'reset-mixed'])
    )
    const wizardItem = rollbackGroup?.children?.find((c) => c.key === 'rollback-wizard')
    expect(wizardItem?.howItWorks).toBeTruthy()
    expect(wizardItem?.defectWarning).toBeTruthy()

    // Branch panel / Branch RefChip (target: 'branch') must never surface Commit Operations or Rollback/Reset
    const branchItems = buildBranchContextMenu({
      target: 'branch',
      commit: sampleCommit,
      branchName: 'main',
      repo: '/tmp/demo',
      config: DEFAULT_CONTEXT_MENU_CONFIG,
    })
    expect(branchItems.find((i) => i.key === 'menu-commit-group')).toBeUndefined()
    expect(branchItems.find((i) => i.key === 'menu-rollback-group')).toBeUndefined()
    expect(branchItems.find((i) => i.key === 'cherry-pick')).toBeUndefined()

    // Commit belonging to another branch (isCommitOnCurrentBranch: false) keeps Commit Ops (e.g. cherry-pick) but hides Rollback/Reset
    const otherBranchCommitItems = buildBranchContextMenu({
      target: 'commit',
      commit: sampleCommit,
      branchName: 'feature/other',
      isCommitOnCurrentBranch: false,
      repo: '/tmp/demo',
      config: DEFAULT_CONTEXT_MENU_CONFIG,
      onUndoCommit: jest.fn(),
    })
    expect(otherBranchCommitItems.find((i) => i.key === 'menu-commit-group')).toBeDefined()
    expect(otherBranchCommitItems.find((i) => i.key === 'menu-rollback-group')).toBeUndefined()
    expect(otherBranchCommitItems.find((i) => i.key === 'undo-commit')).toBeUndefined()
  })

  it('displays non-interactive FloatingMenuHoverCard when hovering a leaf menu item with explanations', async () => {
    jest.useFakeTimers()
    const items = [
      {
        key: 'revert-commit',
        label: 'Revert Commit',
        howItWorks: 'Applies inverse 3-way patch.',
        defectWarning: 'Defect: re-merge may drop old commits.',
        defectTone: 'warn' as const,
        onSelect: jest.fn(),
      },
    ]

    await act(async () => {
      root.render(<FloatingMenu anchor={{ x: 40, y: 40 }} ariaLabel="Actions" color="var(--accent)" onClose={jest.fn()} items={items} />)
    })

    const btn = document.body.querySelector('button[data-menu-key="revert-commit"]') as HTMLButtonElement | null
    expect(btn).not.toBeNull()
    const wrapper = btn?.parentElement
    await act(async () => {
      wrapper?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      jest.advanceTimersByTime(220)
    })

    const card = document.body.querySelector('[data-git-floating-hovercard]')
    expect(card).not.toBeNull()
    expect(card?.className).toContain('pointer-events-none')
    expect(card?.textContent).toContain('Applies inverse 3-way patch.')
    expect(card?.textContent).toContain('Defect: re-merge may drop old commits.')
  })

  it('renders rollback explanations in MenuSettingsSection and persists strategy toggles', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en" initialPreference="en">
          <NotificationProvider>
            <ConfirmProvider>
              <MenuSettingsSection />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('Rollback Strategies & Defect Warnings')
    expect(host.textContent).toContain('Safe Rollback Wizard')
    const resetSwitch = host.querySelector('[data-rollback-action-id="reset-commit"] button[role="switch"]') as HTMLButtonElement | null
    expect(resetSwitch).not.toBeNull()

    await act(async () => {
      resetSwitch?.click()
    })

    expect(window.localStorage.getItem(CONTEXT_MENU_STORAGE_KEY)).toBeTruthy()
    expect(loadContextMenuConfig().disabledRollbackActions).toContain('reset-commit')
  })

  it('requires explicit secondary confirmation in RollbackStrategyModal before calling POST /api/git/rollback', async () => {
    window.history.pushState(null, '', '/local/git/demo')
    const mockReport: RollbackImpactReport = {
      repo: '/tmp/demo',
      branch: 'main',
      headOid: '9999999999999999999999999999999999999999',
      targetCommit: {
        hash: sampleCommit.hash,
        shortHash: '1111111',
        subject: sampleCommit.subject,
        author: 'alice',
        parents: sampleCommit.parents,
        isMerge: true,
        files: ['app.ts'],
      },
      pushedToRemote: true,
      behindRemoteCount: 0,
      isTargetBranchProtectedHint: true,
      subsequentCommitCount: 1,
      subsequentTouchingCommits: [
        {
          hash: '3333333333333333333333333333333333333333',
          shortHash: '3333333',
          subject: 'feat: bob follow up',
          author: 'bob',
          date: '2026-12-13',
          overlappingFiles: ['app.ts'],
        },
      ],
      cherryPickQueue: [
        {
          hash: '3333333333333333333333333333333333333333',
          shortHash: '3333333',
          subject: 'feat: bob follow up',
          author: 'bob',
          date: '2026-12-13',
          isMerge: false,
          selectedByDefault: true,
        },
      ],
      recommendedStrategy: 'cherry_pick_rebuild',
      assessments: {
        safe_revert: { strategy: 'safe_revert', available: true, recommended: false, predictedConflictFiles: [], erasedCommits: [], defects: [] },
        isolated_revert_mr: { strategy: 'isolated_revert_mr', available: true, recommended: false, predictedConflictFiles: [], erasedCommits: [], defects: [] },
        cherry_pick_rebuild: {
          strategy: 'cherry_pick_rebuild',
          available: true,
          recommended: true,
          predictedConflictFiles: [],
          erasedCommits: [],
          defects: [{ severity: 'info', code: 'REQUIRES_TREE_SYNC_NOT_PLAIN_MERGE', summaryKey: 'git.rollback.defectTreeSyncExportHint' }],
        },
        file_3way_revert: { strategy: 'file_3way_revert', available: true, recommended: false, predictedConflictFiles: [], erasedCommits: [], defects: [] },
        local_reset: { strategy: 'local_reset', available: true, recommended: false, predictedConflictFiles: [], erasedCommits: [], defects: [] },
      },
    }

    const origFetch = (globalThis as { fetch?: typeof fetch }).fetch
    const fetchMock = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const makeResp = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
      if (url.includes('mode=status')) {
        return makeResp({ ok: true, session: null })
      }
      if (url.includes('mode=probe')) {
        return makeResp({ ok: true, report: mockReport })
      }
      return makeResp({ ok: true, message: 'done', createdBranch: 'rollback/main-1111111' })
    })
    ;(globalThis as { fetch: unknown }).fetch = fetchMock
    try {
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en" initialPreference="en">
            <NotificationProvider>
              <ConfirmProvider>
                <RollbackStrategyModal open repo="/tmp/demo" hash={sampleCommit.hash} onClose={jest.fn()} />
              </ConfirmProvider>
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      // Flush probe promise microtasks
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(document.body.textContent).toContain('bob follow up')
      const executeBtn = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes('Confirm & Execute Rollback')) as HTMLButtonElement | undefined
      expect(executeBtn).toBeDefined()
      expect(executeBtn?.disabled).toBe(true)

      const confirmCheckbox = document.body.querySelector('input[type="checkbox"]:not([aria-label])') as HTMLInputElement | null
      const allCheckboxes = [...document.body.querySelectorAll('button[role="checkbox"], input[type="checkbox"]')] as HTMLElement[]
      const secondaryCheck = allCheckboxes[allCheckboxes.length - 1]
      expect(secondaryCheck || confirmCheckbox).toBeTruthy()
      await act(async () => {
        ;(secondaryCheck || confirmCheckbox)?.click()
      })

      expect(executeBtn?.disabled).toBe(false)
      await act(async () => {
        executeBtn?.click()
      })

      const postCall = fetchMock.mock.calls.find(([url, init]) => String(url).includes('/api/git/rollback') && init?.method === 'POST')
      expect(postCall).toBeDefined()
      expect(JSON.parse(String(postCall?.[1]?.body))).toMatchObject({
        action: 'start',
        repo: '/tmp/demo',
        hash: sampleCommit.hash,
        strategy: 'cherry_pick_rebuild',
      })
    } finally {
      ;(globalThis as { fetch?: typeof fetch }).fetch = origFetch
    }
  })

  it('classifies rollback MCP tools safely (probe readonly, execute destructive requiring approval)', () => {
    expect(assessAgentToolCall('probe_rollback_impact', { hash: sampleCommit.hash }).risk).toBe('readonly')
    expect(assessAgentToolCall('yggit_probe_rollback_impact', { hash: sampleCommit.hash }).risk).toBe('readonly')
    expect(assessAgentToolCall('execute_rollback_strategy', { hash: sampleCommit.hash, strategy: 'cherry_pick_rebuild' }).risk).toBe('destructive')
    expect(assessAgentToolCall('yggit_execute_rollback_strategy', { hash: sampleCommit.hash, strategy: 'local_reset' }).risk).toBe('destructive')
  })
})
