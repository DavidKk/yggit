/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentFormattedMessage } from '@/components/git/agent/AgentFormattedMessage'
import { AgentSpotlightNavigator } from '@/components/git/agent/spotlight/AgentSpotlightNavigator'
import { buildGitBranchAuditTools } from '@/components/git/sidebar/branch-audit-webmcp-tools'
import { buildGitStashTools } from '@/components/git/sidebar/stash-webmcp-tools'
import { useSidebarLocate } from '@/components/git/sidebar/useSidebarLocate'
import { buildGitSidebarTools } from '@/components/git/sidebar/webmcp-tools'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { compactToolResultForModel, getContextBudgetSpec } from '@/lib/agent/context-compaction'
import { SpotlightProvider, useSpotlight } from '@/lib/agent/spotlight-context'
import { buildStashSidebarAnnotations, ensureCompleteStashAuditReply } from '@/lib/agent/stash-audit-helper'
import * as focusFlashModule from '@/lib/git/focus-flash'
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

    // Compact budget keeps ALL 40 items in compactSummaryRows so truncatedForContext becomes false (preventing repeat audit loops)
    const compacted = compactToolResultForModel(audited, getContextBudgetSpec('compact').maxToolResultChars)
    const parsedCompacted = JSON.parse(compacted) as { compactSummaryRows?: string[]; truncatedForContext?: boolean; items: unknown[] }
    expect(parsedCompacted.compactSummaryRows).toHaveLength(40)
    expect(parsedCompacted.truncatedForContext).toBe(false)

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

  it('does not re-trigger focus flash on focusedSidebarItem when parent callbacks or view arrays re-render', async () => {
    const flashSpy = jest.spyOn(focusFlashModule, 'triggerFocusFlash').mockImplementation(() => () => {})

    function SidebarHarness({ tick }: { tick: number }) {
      const asideRef = React.useRef<HTMLElement | null>(null)
      const spotlight = useSpotlight()
      const view = React.useMemo(
        () =>
          ({
            repo: '/tmp/repo',
            branches: [],
            remotes: [],
            tags: [],
            worktrees: [],
            submodules: [],
            commits: [],
            stashes: [{ name: 'stash@{1}', hash: '1'.repeat(40), base: '0'.repeat(40), date: '2026-11-20T00:00:00Z', subject: `tick-${tick}` }],
          }) as unknown as GitLogView,
        [tick]
      )
      // Deliberately create unstable callbacks like useGitLogNavigation.select on every render
      const unstableSelect = () => {}
      const unstableSetOpen = () => {}
      const unstableSetFolders = () => {}
      const unstableSetRemotes = () => {}
      const unstableSetQueries = () => {}

      useSidebarLocate({
        asideRef,
        ready: true,
        view,
        spotlight,
        setOpen: unstableSetOpen,
        setOpenFolders: unstableSetFolders,
        setOpenRemotes: unstableSetRemotes,
        setQueries: unstableSetQueries,
        onSelect: unstableSelect,
      })

      const { setSidebarSpotlightTargets } = spotlight
      React.useEffect(() => {
        if (tick === 0) {
          setSidebarSpotlightTargets?.([{ section: 'stash', id: 'stash@{1}', label: 'WIP', role: 'primary', evidenceGrade: 'Fact', reason: '12d' }])
        }
      }, [tick, setSidebarSpotlightTargets])

      return (
        <aside ref={asideRef}>
          <div data-sidebar-item-key="stash:stash@{1}">stash item</div>
        </aside>
      )
    }

    act(() => {
      root.render(
        <SpotlightProvider>
          <SidebarHarness tick={0} />
        </SpotlightProvider>
      )
    })

    await act(async () => {
      await new Promise((r) => setTimeout(r, 40))
    })
    const initialCalls = flashSpy.mock.calls.length
    expect(initialCalls).toBe(1)

    // Re-render parent multiple times simulating streaming Agent reply updates / unstable onSelect refs
    for (const tick of [1, 2, 3]) {
      act(() => {
        root.render(
          <SpotlightProvider>
            <SidebarHarness tick={tick} />
          </SpotlightProvider>
        )
      })
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30))
      })
    }

    expect(flashSpy.mock.calls.length).toBe(1)
    flashSpy.mockRestore()
  })

  it('safely drops only stashes older than minAgeDays in descending order via yggit_cleanup_stale_stashes', async () => {
    const nowMs = Date.now()
    const stashes = [
      { name: 'stash@{0}', hash: '0'.repeat(40), base: 'a'.repeat(40), date: new Date(nowMs - 3 * 86_400_000).toISOString(), subject: 'On main: recent 3d' },
      { name: 'stash@{1}', hash: '1'.repeat(40), base: 'a'.repeat(40), date: new Date(nowMs - 95 * 86_400_000).toISOString(), subject: 'On feat/a: old 95d' },
      { name: 'stash@{2}', hash: '2'.repeat(40), base: 'a'.repeat(40), date: new Date(nowMs - 180 * 86_400_000).toISOString(), subject: 'On feat/b: old 180d' },
    ]
    const fakeView: GitLogView = {
      repo: '/tmp/test-cleanup-repo',
      displayPath: '/tmp/test-cleanup-repo',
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

    const droppedCalls: Array<{ index: number; expectedHash: string }> = []
    const driverMod = await import('@/lib/git/driver')
    const stashSpy = jest.fn(async (_repo: string, opts: { action: string; index?: number; expectedHash?: string }) => {
      if (opts.action === 'drop' && typeof opts.index === 'number' && opts.expectedHash) {
        droppedCalls.push({ index: opts.index, expectedHash: opts.expectedHash })
      }
      return { ok: true, message: 'dropped' }
    })
    const getDriverSpy = jest.spyOn(driverMod, 'getGitDriver').mockReturnValue({ stash: stashSpy } as unknown as ReturnType<typeof driverMod.getGitDriver>)

    const confirmStash = jest.fn(async () => true)
    const refreshAfterStash = jest.fn(async () => {})
    const tools = new Map(buildGitStashTools('local', () => ({ view: fakeView, confirmStash, refreshAfterStash })).map((tool) => [tool.name, tool]))

    try {
      const res = (await tools.get('yggit_cleanup_stale_stashes')!.execute({ minAgeDays: 90 })) as {
        ok: boolean
        matchedCount: number
        droppedCount: number
        droppedIds: string[]
      }
      expect(res.ok).toBe(true)
      expect(res.matchedCount).toBe(2)
      expect(res.droppedCount).toBe(2)
      expect(res.droppedIds).toEqual(['stash@{2}', 'stash@{1}'])
      // Must drop descending by index so stash@{1} index never shifts before deletion, leaving recent stash@{0} untouched
      expect(droppedCalls).toEqual([
        { index: 2, expectedHash: '2'.repeat(40) },
        { index: 1, expectedHash: '1'.repeat(40) },
      ])
      expect(confirmStash).toHaveBeenCalledTimes(1)
      expect(refreshAfterStash).toHaveBeenCalledTimes(1)
    } finally {
      getDriverSpy.mockRestore()
    }
  })

  it('supports filtering and dropping stashes by calendar month or explicit ids without minAgeDays', async () => {
    const year = new Date().getFullYear()
    const stashes = [
      { name: 'stash@{0}', hash: 'a'.repeat(40), base: '1'.repeat(40), date: `${year}-10-05T10:00:00Z`, subject: 'On main: oct' },
      { name: 'stash@{1}', hash: 'b'.repeat(40), base: '1'.repeat(40), date: `${year}-09-28T10:00:00Z`, subject: 'On feat/sep1: sep late' },
      { name: 'stash@{2}', hash: 'c'.repeat(40), base: '1'.repeat(40), date: `${year}-09-03T10:00:00Z`, subject: 'On feat/sep2: sep early' },
      { name: 'stash@{3}', hash: 'd'.repeat(40), base: '1'.repeat(40), date: `${year}-08-19T10:00:00Z`, subject: 'On feat/aug: aug' },
    ]
    const fakeView: GitLogView = {
      repo: '/tmp/test-month-cleanup',
      displayPath: '/tmp/test-month-cleanup',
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

    const droppedCalls: number[] = []
    const driverMod = await import('@/lib/git/driver')
    const stashSpy = jest.fn(async (_repo: string, opts: { action: string; index?: number }) => {
      if (opts.action === 'drop' && typeof opts.index === 'number') {
        droppedCalls.push(opts.index)
      }
      return { ok: true, message: 'dropped' }
    })
    const getDriverSpy = jest.spyOn(driverMod, 'getGitDriver').mockReturnValue({ stash: stashSpy } as unknown as ReturnType<typeof driverMod.getGitDriver>)

    const sidebarTools = new Map(
      buildGitSidebarTools(() => ({
        view: fakeView,
        mode: 'local',
        selection: { kind: 'all' },
        sidebar: null,
        select: jest.fn(),
        openRepo: jest.fn(),
        openHistoryCommit: jest.fn(),
        historyBranches: [],
        setBranchFilter: jest.fn(),
      })).map((tool) => [tool.name, tool])
    )
    const confirmStash = jest.fn(async () => true)
    const refreshAfterStash = jest.fn(async () => {})
    const stashTools = new Map(buildGitStashTools('local', () => ({ view: fakeView, confirmStash, refreshAfterStash })).map((tool) => [tool.name, tool]))

    try {
      // Audit only September stashes
      const auditedSep = sidebarTools.get('yggit_audit_stashes')!.execute({ month: `${year}-09` }) as {
        matching: number
        items: Array<{ id: string }>
      }
      expect(auditedSep.matching).toBe(2)
      expect(auditedSep.items.map((item) => item.id)).toEqual(['stash@{1}', 'stash@{2}'])

      // Empty filter must fail safely instead of dropping everything
      const emptyCall = (await stashTools.get('yggit_cleanup_stale_stashes')!.execute({})) as { ok: boolean; error?: { code?: string } }
      expect(emptyCall.ok).toBe(false)
      expect(emptyCall.error?.code).toBe('invalid_input')

      // Drop only September stashes via bare month string ("9")
      const sepDrop = (await stashTools.get('yggit_cleanup_stale_stashes')!.execute({ month: '9' })) as {
        ok: boolean
        matchedCount: number
        droppedCount: number
        droppedIds: string[]
      }
      expect(sepDrop.ok).toBe(true)
      expect(sepDrop.matchedCount).toBe(2)
      expect(sepDrop.droppedCount).toBe(2)
      expect(sepDrop.droppedIds).toEqual(['stash@{2}', 'stash@{1}'])
      expect(droppedCalls).toEqual([2, 1])

      // Drop by explicit IDs without requiring minAgeDays
      droppedCalls.length = 0
      const idDrop = (await stashTools.get('yggit_cleanup_stale_stashes')!.execute({ ids: ['stash@{0}'] })) as {
        ok: boolean
        droppedIds: string[]
      }
      expect(idDrop.ok).toBe(true)
      expect(idDrop.droppedIds).toEqual(['stash@{0}'])
      expect(droppedCalls).toEqual([0])

      // Filter stashes by source branch and inspect changed file counts in paginated batches
      const auditedBranch = sidebarTools.get('yggit_audit_stashes')!.execute({ branch: 'feat/sep1' }) as {
        matching: number
        items: Array<{ id: string }>
      }
      expect(auditedBranch.matching).toBe(1)
      expect(auditedBranch.items[0]?.id).toBe('stash@{1}')

      const readDiffSpy = jest.fn(async ({ hash }: { hash: string }) => ({
        hash,
        files:
          hash === 'b'.repeat(40)
            ? [{ status: 'M', path: 'one.ts', oldPath: '' }]
            : [
                { status: 'M', path: 'a.ts', oldPath: '' },
                { status: 'M', path: 'b.ts', oldPath: '' },
                { status: 'A', path: 'c.ts', oldPath: '' },
              ],
        patch: '',
        truncated: false,
      }))
      getDriverSpy.mockReturnValue({ stash: stashSpy, readCommitDiff: readDiffSpy } as unknown as ReturnType<typeof driverMod.getGitDriver>)

      const batchOne = (await stashTools.get('yggit_inspect_stashes_files')!.execute({ offset: 0, limit: 2 })) as {
        ok: boolean
        totalCandidates: number
        hasMore: boolean
        nextOffset: number | null
        items: Array<{ id: string; changedFilesCount: number }>
      }
      expect(batchOne.ok).toBe(true)
      expect(batchOne.totalCandidates).toBe(4)
      expect(batchOne.hasMore).toBe(true)
      expect(batchOne.nextOffset).toBe(2)
      expect(batchOne.items.map((item) => [item.id, item.changedFilesCount])).toEqual([
        ['stash@{0}', 3],
        ['stash@{1}', 1],
      ])

      const smallFiles = (await stashTools.get('yggit_inspect_stashes_files')!.execute({ maxFiles: 2, limit: 10 })) as {
        matching: number
        items: Array<{ id: string; changedFilesCount: number }>
      }
      expect(smallFiles.matching).toBe(1)
      expect(smallFiles.items[0]?.id).toBe('stash@{1}')
    } finally {
      getDriverSpy.mockRestore()
    }
  })

  it('turns mentioned local and remote branches into clickable locate chips that focus the sidebar branch', () => {
    const onSelect = jest.fn()
    const setOpen = jest.fn()
    const setOpenFolders = jest.fn()
    const setOpenRemotes = jest.fn()
    const setQueries = jest.fn()

    const fakeView: GitLogView = {
      repo: '/tmp/test-branch-focus-repo',
      displayPath: '/tmp/test-branch-focus-repo',
      head: 'master',
      branch: 'master',
      branches: [
        { name: 'master', current: true, ahead: 0, behind: 0 },
        { name: 'hotfix/2026-11-20-local-render-paid-theme-access', current: false, ahead: 0, behind: 0 },
      ],
      remotes: [{ name: 'origin/feature/JZY-3011/metaobject', remote: 'origin', branch: 'feature/JZY-3011/metaobject', ahead: 0, behind: 0 }],
      tags: [],
      worktrees: [],
      submodules: [],
      commits: [],
      stashes: [],
    } as unknown as GitLogView

    function BranchLocateHarness() {
      const spotlight = useSpotlight()
      const asideRef = React.useRef<HTMLElement | null>(null)
      const { locateFocus } = useSidebarLocate({
        asideRef,
        ready: true,
        view: fakeView,
        spotlight,
        setOpen,
        setOpenFolders,
        setOpenRemotes,
        setQueries,
        onSelect,
      })

      return (
        <aside ref={asideRef} data-locate-key={locateFocus?.itemKey || ''}>
          <AgentFormattedMessage
            content={[
              '以下是已合并到 master 分支的分支列表：',
              '',
              '- hotfix/2026-11-20-local-render-paid-theme-access',
              '- `origin/feature/JZY-3011/metaobject`',
              '- 非分支文件路径 lib/agent/tools.ts 不会被误识别。',
            ].join('\n')}
          />
        </aside>
      )
    }

    act(() => {
      root.render(
        <SpotlightProvider>
          <BranchLocateHarness />
        </SpotlightProvider>
      )
    })

    const buttons = [...host.querySelectorAll('button')]
    const localBtn = buttons.find((b) => b.textContent?.includes('hotfix/2026-11-20-local-render-paid-theme-access'))
    const remoteBtn = buttons.find((b) => b.textContent?.includes('origin/feature/JZY-3011/metaobject'))
    const filePathBtn = buttons.find((b) => b.textContent?.includes('lib/agent/tools.ts'))

    expect(localBtn).toBeDefined()
    expect(remoteBtn).toBeDefined()
    expect(filePathBtn).toBeUndefined()

    act(() => {
      localBtn!.click()
    })
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'local', name: 'hotfix/2026-11-20-local-render-paid-theme-access' })
    expect(host.querySelector('aside')?.getAttribute('data-locate-key')).toBe('local:hotfix/2026-11-20-local-render-paid-theme-access')

    act(() => {
      remoteBtn!.click()
    })
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'remote', name: 'origin/feature/JZY-3011/metaobject' })
    expect(host.querySelector('aside')?.getAttribute('data-locate-key')).toBe('remote:origin/feature/JZY-3011/metaobject')
  })

  it('audits and batch-cleans local and remote branches via WebMCP while protecting the checked-out branch', async () => {
    const nowIso = new Date().toISOString()
    const oldIso = new Date(Date.now() - 45 * 86_400_000).toISOString()
    const fakeView: GitLogView = {
      repo: '/tmp/test-branch-audit-repo',
      displayPath: 'test-branch-audit-repo',
      head: 'master',
      branch: 'master',
      branches: [
        { name: 'master', current: true, tip: '1'.repeat(40), ahead: 0, behind: 0 },
        { name: 'hotfix/stale-one', current: false, tip: '2'.repeat(40), ahead: 0, behind: 0 },
        { name: 'feat/fresh-two', current: false, tip: '1'.repeat(40), ahead: 1, behind: 0 },
      ],
      remotes: [{ name: 'origin/hotfix/stale-remote', remote: 'origin', branch: 'hotfix/stale-remote', tip: '2'.repeat(40) }],
      tags: [],
      stashes: [],
      worktrees: [],
      submodules: [],
      commits: [
        { hash: '1'.repeat(40), short: '1111111', subject: 'recent', author: 'Dev', date: nowIso, parents: [], refs: [] },
        { hash: '2'.repeat(40), short: '2222222', subject: 'old', author: 'Dev', date: oldIso, parents: [], refs: [] },
      ],
    } as unknown as GitLogView

    const driverMod = await import('@/lib/git/driver')
    const deleteBranchSpy = jest.fn(async () => ({ ok: true, message: 'deleted' }))
    const spyDriver = jest.spyOn(driverMod, 'getGitDriver').mockReturnValue({ deleteBranch: deleteBranchSpy } as unknown as ReturnType<typeof driverMod.getGitDriver>)
    try {
      const tools = new Map(
        buildGitBranchAuditTools('local', () => ({
          view: fakeView,
          confirmCleanupBranches: async () => true,
          refreshAfterBranchAction: async () => {},
        })).map((t) => [t.name, t])
      )

      const audited = (await tools.get('yggit_audit_branches')!.execute({ minAgeDays: 30, prefix: 'hotfix/' })) as {
        ok: boolean
        matching: number
        items: Array<{ name: string; kind: string }>
        sidebarSpotlightTargets: Array<{ section: string; id: string }>
      }
      expect(audited.ok).toBe(true)
      expect(audited.matching).toBe(2)
      expect(audited.items.map((i) => `${i.kind}:${i.name}`)).toEqual(['local:hotfix/stale-one', 'remote:origin/hotfix/stale-remote'])
      expect(audited.sidebarSpotlightTargets).toHaveLength(2)

      const cleaned = (await tools.get('yggit_cleanup_branches')!.execute({ names: ['master', 'hotfix/stale-one', 'origin/hotfix/stale-remote'] })) as {
        ok: boolean
        deletedCount: number
        deletedNames: string[]
        skippedCurrentBranch?: string
      }
      expect(cleaned.ok).toBe(true)
      expect(cleaned.skippedCurrentBranch).toBe('master')
      expect(cleaned.deletedCount).toBe(2)
      expect(cleaned.deletedNames).toEqual(['hotfix/stale-one', 'origin/hotfix/stale-remote'])
      expect(deleteBranchSpy).toHaveBeenNthCalledWith(1, '/tmp/test-branch-audit-repo', 'hotfix/stale-one', false, undefined)
      expect(deleteBranchSpy).toHaveBeenNthCalledWith(2, '/tmp/test-branch-audit-repo', 'origin/hotfix/stale-remote', false, {
        isRemote: true,
        remote: 'origin',
      })
    } finally {
      spyDriver.mockRestore()
    }
  })

  it('renders bracketed, inline-code, and bare commit hashes as clickable jump controls in AgentFormattedMessage', () => {
    const onNavigateCommit = jest.fn()

    function CommitJumpHarness() {
      const { registerNavigateHandler } = useSpotlight()
      React.useEffect(() => registerNavigateHandler(onNavigateCommit), [registerNavigateHandler])
      return (
        <AgentFormattedMessage
          content={['最近合并节点（共 1 条，当前返回 1 条）：[72021925]', '- 提交 `deadbeef` 尚未合入，共同祖先 abc1234', '- 日期 `20261208` 与单号 JZY-3479 不会被误判。'].join(
            '\n'
          )}
        />
      )
    }

    act(() => {
      root.render(
        <SpotlightProvider>
          <CommitJumpHarness />
        </SpotlightProvider>
      )
    })

    const buttons = [...host.querySelectorAll('button')]
    const bracketHashBtn = buttons.find((b) => b.textContent === '72021925')
    const inlineHashBtn = buttons.find((b) => b.textContent === 'deadbeef')
    const bareHashBtn = buttons.find((b) => b.textContent === 'abc1234')
    const dateBtn = buttons.find((b) => b.textContent === '20261208')
    const jiraBtn = buttons.find((b) => b.textContent === 'JZY-3479')

    expect(bracketHashBtn).toBeDefined()
    expect(inlineHashBtn).toBeDefined()
    expect(bareHashBtn).toBeDefined()
    expect(dateBtn).toBeUndefined()
    expect(jiraBtn).toBeUndefined()

    act(() => {
      bracketHashBtn!.click()
    })
    expect(onNavigateCommit).toHaveBeenLastCalledWith('72021925')

    act(() => {
      inlineHashBtn!.click()
    })
    expect(onNavigateCommit).toHaveBeenLastCalledWith('deadbeef')

    act(() => {
      bareHashBtn!.click()
    })
    expect(onNavigateCommit).toHaveBeenLastCalledWith('abc1234')
  })
})
