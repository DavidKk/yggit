/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentFormattedMessage } from '@/components/git/agent/AgentFormattedMessage'
import { AgentSpotlightNavigator } from '@/components/git/agent/spotlight/AgentSpotlightNavigator'
import { buildGitSidebarTools } from '@/components/git/sidebar/webmcp-tools'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { compactToolResultForModel, getContextBudgetSpec } from '@/lib/agent/context-compaction'
import { SpotlightProvider, useSpotlight } from '@/lib/agent/spotlight-context'
import { buildStashSidebarAnnotations, ensureCompleteStashAuditReply } from '@/lib/agent/stash-audit-helper'
import type { GitLogView } from '@/lib/git/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => translateForLocale('zh'),
  useLocaleCode: () => 'zh',
}))
jest.mock('@/components/sk', () => ({
  Tooltip: ({ children, content }: { children: React.ReactNode; content?: React.ReactNode }) => (
    <span data-testid="tooltip-wrap">
      {children}
      {content ? <span data-testid="tooltip-hover-content">{content}</span> : null}
    </span>
  ),
}))

describe('Stash audit completeness, Sidebar Stash Spotlight, and clickable stash locate links', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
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

  it('builds sidebar spotlight targets from yggit_audit_stashes and preserves compact rows for 40+ items', () => {
    const nowMs = Date.now()
    const stashes = Array.from({ length: 41 }, (_, idx) => {
      const daysAgo = idx === 0 ? 3 : 10 + idx * 4
      const dateStr = new Date(nowMs - daysAgo * 86_400_000).toISOString()
      return {
        name: `stash@{${idx}}`,
        hash: `${idx}`.padStart(40, 'a'),
        base: '0'.repeat(40),
        date: dateStr,
        subject: `On feat/branch-${idx}: work item number ${idx}`,
      }
    })

    const fakeView: GitLogView = {
      repo: '/tmp/test-stash-repo',
      displayPath: '/tmp/test-stash-repo',
      head: 'main',
      branch: 'main',
      branches: [{ kind: 'local', name: 'main', current: true, ahead: 0, behind: 0 }],
      remotes: [],
      tags: [],
      worktrees: [],
      submodules: [],
      commits: [],
      stashes,
    } as unknown as GitLogView

    const tools = new Map(
      buildGitSidebarTools(() => ({
        view: fakeView,
        mode: 'local',
        selection: { kind: 'all' },
        sidebar: null,
        select: jest.fn(),
        openRepo: jest.fn(),
        historyBranches: [],
        setBranchFilter: jest.fn(),
      })).map((tool) => [tool.name, tool])
    )

    const audited = tools.get('yggit_audit_stashes')!.execute({ minAgeDays: 10 }) as {
      ok: boolean
      matching: number
      items: Array<{ id: string; ageDays: number; date: string; subject: string; baseKnown?: boolean; hidden?: boolean }>
      sidebarSpotlightTargets: Array<{ section: string; id: string; role: string }>
    }

    expect(audited.ok).toBe(true)
    expect(audited.matching).toBe(40)
    expect(audited.items[0].baseKnown).toBeUndefined()
    expect(audited.items[0].hidden).toBeUndefined()
    expect(audited.sidebarSpotlightTargets).toHaveLength(40)
    expect(audited.sidebarSpotlightTargets[0].section).toBe('stash')
    expect(audited.sidebarSpotlightTargets[audited.sidebarSpotlightTargets.length - 1].role).toBe('primary')

    // Compact budget keeps concise digest rows so weak models see all 40 matching stashes
    const compacted = compactToolResultForModel(audited, getContextBudgetSpec('compact').maxToolResultChars)
    const parsedCompacted = JSON.parse(compacted) as { compactSummaryRows?: string[]; items: unknown[] }
    expect(parsedCompacted.compactSummaryRows?.length || parsedCompacted.items.length).toBeGreaterThanOrEqual(30)

    // Safety net ensures omitted stashes (including >7 month old ones) are appended verbatim
    const partialReply = '发现 40 条超过 10 天的暂存，例如 `stash@{1}`。'
    const completed = ensureCompleteStashAuditReply(partialReply, audited.items, translateForLocale('zh'))
    expect(completed).toContain('stash@{1}')
    expect(completed).toContain('stash@{40}')
    expect(buildStashSidebarAnnotations(audited.items)).toHaveLength(40)
  })

  it('renders resolved stash names in AgentFormattedMessage with timestamp tooltips and drives AgentSpotlightNavigator stepper', () => {
    const onLocate = jest.fn()

    function Harness() {
      const { registerSidebarLocateHandler, setSidebarSpotlightTargets, setSidebarStashes } = useSpotlight()
      React.useEffect(() => registerSidebarLocateHandler?.(onLocate), [registerSidebarLocateHandler])
      React.useEffect(() => {
        setSidebarStashes?.([
          { name: 'stash@{1}', hash: '1'.repeat(40), base: '0'.repeat(40), date: '2026-11-20T10:15:00Z', subject: 'On hotfix/paid-theme: preserve paid theme' },
          { name: 'stash@{40}', hash: '4'.repeat(40), base: '0'.repeat(40), date: '2026-05-21T08:30:00Z', subject: 'On hotfix/v26.05.21: compare fix' },
        ])
        setSidebarSpotlightTargets?.([
          { section: 'stash', id: 'stash@{1}', label: 'On hotfix/paid-theme: preserve paid theme', role: 'candidate', evidenceGrade: 'Fact', reason: '2026-11-20 · 12d' },
          { section: 'stash', id: 'stash@{40}', label: 'On hotfix/v26.05.21: compare fix', role: 'primary', evidenceGrade: 'Fact', reason: '2026-05-21 · 196d' },
        ])
      }, [setSidebarSpotlightTargets, setSidebarStashes])
      return (
        <>
          <AgentSpotlightNavigator />
          <AgentFormattedMessage content={'- `stash@{1}` 最新一条\n- 早期旧暂存 stash@{40}（超 7 个月）'} />
        </>
      )
    }

    act(() => {
      root.render(
        <SpotlightProvider>
          <Harness />
        </SpotlightProvider>
      )
    })

    // Stepper pill renders sidebar highlight inspection with primary focused (2 / 2 -> stash@{40})
    const region = host.querySelector('[role="region"]')
    expect(region?.textContent).toContain('侧栏高亮巡检')
    expect(region?.textContent).toContain('2/2')
    expect(region?.textContent).toContain('stash@{40}')

    // Clicking Prev navigates to stash@{1} and triggers locate handler
    const prevBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Previous Marked Sidebar Item"]')
    act(() => {
      prevBtn?.click()
    })
    expect(onLocate).toHaveBeenCalledWith('stash', 'stash@{1}')

    // Pure UI secondary rendering converts raw `stash@{40}` -> real stash name and renders hover timestamp tooltip
    const chip40 = [...host.querySelectorAll<HTMLButtonElement>('li button')].find((btn) => btn.textContent?.includes('On hotfix/v26.05.21: compare fix'))
    expect(chip40).toBeTruthy()
    const hoverTip = chip40?.closest('[data-testid="tooltip-wrap"]')?.querySelector('[data-testid="tooltip-hover-content"]')
    expect(hoverTip?.textContent).toContain('stash@{40}')
    expect(hoverTip?.textContent).toContain('2026')
    act(() => {
      chip40?.click()
    })
    expect(onLocate).toHaveBeenCalledWith('stash', 'stash@{40}')
  })
})
