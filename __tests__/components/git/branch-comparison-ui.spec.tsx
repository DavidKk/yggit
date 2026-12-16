/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { BranchCompareHeader } from '@/components/git/commit-panel/BranchCompareHeader'
import { useBranchComparison } from '@/components/git/hooks/useBranchComparison'
import { buildGitSidebarTools } from '@/components/git/sidebar/webmcp-tools'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { type BranchComparisonSession, YGGIT_BRANCH_COMPARE_EVENT } from '@/lib/git/branch-compare'
import { buildBranchContextMenu } from '@/lib/git/branch-context-menu'
import { CONTEXT_MENU_PRESETS } from '@/lib/git/context-menu-config'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitLogView } from '@/lib/git/types'

function buildSampleView(): GitLogView {
  return {
    repo: '/tmp/ui-repo',
    displayPath: 'ui-repo',
    head: 'feat/ui',
    branch: 'feat/ui',
    primaryBranch: 'main',
    branches: [
      { name: 'feat/ui', tip: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', current: true, upstream: '' },
      { name: 'main', tip: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', current: false, upstream: '' },
      { name: 'stg/release', tip: 'cccccccccccccccccccccccccccccccccccccccc', current: false, upstream: '' },
    ],
    remotes: [{ name: 'origin/main', remote: 'origin', branch: 'main', tip: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }],
    commits: [
      {
        hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        short: 'aaaaaaa',
        parents: ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],
        author: 'Dev',
        date: '2026-12-16',
        subject: 'feat: ui changes',
        refs: ['HEAD -> feat/ui'],
      },
      {
        hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        short: 'bbbbbbb',
        parents: [],
        author: 'Dev',
        date: '2026-12-15',
        subject: 'chore: base',
        refs: ['main', 'origin/main'],
      },
    ],
    stashes: [],
    tags: [],
    worktrees: [],
    submodules: [],
    hasMore: false,
    worktree: { files: 2, insertions: 10, deletions: 3 },
    marks: {},
  }
}

describe('Branch overall changes UI & context menu / WebMCP entry points', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('exposes view-branch-changes at top level of single-branch context menu and invokes handler', () => {
    const onViewBranchChanges = jest.fn()
    const items = buildBranchContextMenu({
      target: 'branch',
      branchName: 'feat/ui',
      isCurrentBranch: true,
      config: {
        presetMode: 'standard',
        quickActions: CONTEXT_MENU_PRESETS.standard.quickActions,
        enabledGroups: CONTEXT_MENU_PRESETS.standard.enabledGroups,
        hideUnavailableCapabilities: true,
        dangerConfirm: true,
        agentActions: [],
      },
      onSoloBranch: jest.fn(),
      onViewBranchChanges,
    })

    const item = items.find((entry) => entry.key === 'view-branch-changes')
    expect(item).toBeDefined()
    item?.onSelect?.()
    expect(onViewBranchChanges).toHaveBeenCalledWith('feat/ui', false)
  })

  it('opens branch comparison via yggit_open_branch_comparison WebMCP tool with inferred base', () => {
    const view = buildSampleView()
    const receivedEvents: unknown[] = []
    const listener = (e: Event) => receivedEvents.push((e as CustomEvent).detail)
    window.addEventListener(YGGIT_BRANCH_COMPARE_EVENT, listener)

    try {
      const tools = buildGitSidebarTools(() => ({
        view,
        mode: 'local',
        selection: { kind: 'all' },
        sidebar: null,
        select: jest.fn(),
        openRepo: jest.fn(),
        historyBranches: [],
        setBranchFilter: async () => ({ ok: true }),
      }))

      const compareTool = tools.find((tool) => tool.name === 'yggit_open_branch_comparison')
      expect(compareTool).toBeDefined()

      const res = compareTool!.execute({
        target: { kind: 'local', name: 'feat/ui' },
        includeWorktree: true,
      })
      expect(res).toEqual({
        ok: true,
        status: 'opened',
        target: { kind: 'local', name: 'feat/ui' },
        base: { kind: 'remote', name: 'origin/main' },
        includeWorktree: true,
      })
      expect(receivedEvents).toHaveLength(1)
    } finally {
      window.removeEventListener(YGGIT_BRANCH_COMPARE_EVENT, listener)
    }
  })

  it('renders BranchCompareHeader with searchable base dropdown, swap button, worktree toggle, and Escape dismissal', async () => {
    const view = buildSampleView()
    const onSelectBase = jest.fn<void, [GitHistoryBranch]>()
    const onSwap = jest.fn()
    const onToggleIncludeWorktree = jest.fn<void, [boolean]>()
    const onQuoteAgent = jest.fn()
    const session: BranchComparisonSession = {
      base: { kind: 'remote', name: 'origin/main' },
      target: { kind: 'local', name: 'feat/ui' },
      baseSource: 'nearest-ancestor',
      includeWorktree: false,
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <BranchCompareHeader
            view={view}
            session={session}
            onSelectBase={onSelectBase}
            onSwap={onSwap}
            onToggleIncludeWorktree={onToggleIncludeWorktree}
            onQuoteAgent={onQuoteAgent}
          />
        </LocaleProvider>
      )
    })

    const unified = host.querySelector('[data-testid="branch-compare-unified-control"]')
    expect(unified).not.toBeNull()
    expect(host.querySelector('[data-testid="branch-compare-summary"]')).toBeNull()
    expect(host.querySelector('[data-testid="branch-compare-target-pill"]')?.textContent).toContain('feat/ui')

    // Swap button (single icon between base and target)
    await act(async () => {
      ;(host.querySelector('[data-testid="branch-compare-swap-btn"]') as HTMLButtonElement).click()
    })
    expect(onSwap).toHaveBeenCalledTimes(1)

    // Worktree switch (inline segment inside unified border when checked out)
    await act(async () => {
      ;(host.querySelector('[data-testid="branch-compare-worktree-switch"]') as HTMLButtonElement).click()
    })
    expect(onToggleIncludeWorktree).toHaveBeenCalledWith(true)

    // Quote to Yggi button at far right inside unified border
    await act(async () => {
      ;(host.querySelector('[data-testid="branch-compare-quote-btn"]') as HTMLButtonElement).click()
    })
    expect(onQuoteAgent).toHaveBeenCalledTimes(1)

    // Open searchable base dropdown, filter to stg/release, and select
    await act(async () => {
      ;(host.querySelector('[data-testid="branch-compare-base-trigger"]') as HTMLButtonElement).click()
    })
    expect(document.querySelector('[data-testid="branch-compare-base-popover"]')).not.toBeNull()

    await act(async () => {
      ;(document.querySelector('[data-testid="branch-compare-option-local-stg/release"]') as HTMLButtonElement).click()
    })
    expect(onSelectBase).toHaveBeenCalledWith({ kind: 'local', name: 'stg/release' })
    expect(document.querySelector('[data-testid="branch-compare-base-popover"]')).toBeNull()

    // Re-open dropdown and verify Escape closes only the dropdown
    await act(async () => {
      ;(host.querySelector('[data-testid="branch-compare-base-trigger"]') as HTMLButtonElement).click()
    })
    expect(document.querySelector('[data-testid="branch-compare-base-popover"]')).not.toBeNull()

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('[data-testid="branch-compare-base-popover"]')).toBeNull()
  })

  it('auto-selects the target branch on open and on swap so the graph scrolls to the corresponding commit node', async () => {
    const view = buildSampleView()
    const selectBranch = jest.fn<void, [GitHistoryBranch]>()
    let api: ReturnType<typeof useBranchComparison> | null = null

    function Harness() {
      api = useBranchComparison({
        view,
        commits: view.commits,
        selectedFile: '',
        setSelectedHash: jest.fn(),
        setSelectedFile: jest.fn(),
        setSelectedStatus: jest.fn(),
        setFilePanel: jest.fn(),
        setConflictViewActive: jest.fn(),
        setLineageHashes: jest.fn(),
        selectBranch,
      })
      return null
    }

    await act(async () => {
      root.render(<Harness />)
    })

    await act(async () => {
      api!.openForSingleBranch('stg/release', false)
    })
    expect(selectBranch).toHaveBeenLastCalledWith({ kind: 'local', name: 'stg/release' })

    await act(async () => {
      api!.swapBranches()
    })
    expect(selectBranch).toHaveBeenLastCalledWith({ kind: 'remote', name: 'origin/main' })
  })
})
