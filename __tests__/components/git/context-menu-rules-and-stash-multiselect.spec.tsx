/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { GitSidebar } from '@/components/git/GitSidebar'
import { buildCommitContextItems } from '@/components/git/graph/graphContextItems'
import { useAnimatedStashList } from '@/components/git/sidebar/useAnimatedStashList'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { buildBranchContextMenu, type FloatingMenuItem } from '@/lib/git/branch-context-menu'
import { DEFAULT_CONTEXT_MENU_CONFIG } from '@/lib/git/context-menu-config'
import { getGitDriver } from '@/lib/git/driver'
import { applyOptimisticStashDrop } from '@/lib/git/optimistic-updates'
import type { GitCommit, GitLogView, GitSelection, GitStash } from '@/lib/git/types'

jest.mock('@/lib/git/driver', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/driver')>('@/lib/git/driver')
  return {
    ...actual,
    getGitDriver: jest.fn(actual.getGitDriver),
  }
})

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  localStorage.clear()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  jest.clearAllMocks()
})

function findMenuItem(items: FloatingMenuItem[], key: string): FloatingMenuItem | undefined {
  for (const item of items) {
    if (item.key === key) return item
    if (item.children) {
      const hit = findMenuItem(item.children, key)
      if (hit) return hit
    }
  }
  return undefined
}

const mockCommit: GitCommit = {
  hash: '1122334455667788990011223344556677889900',
  short: '1122334',
  subject: 'feat: very long commit subject for graph truncation & cherry-pick verification',
  author: 'Tester',
  date: '2026-12-02',
  parents: ['0000000'],
  refs: ['feat/other'],
}

describe('Context menu rules, Cherry-pick wiring, and Stash multi-select batch drop', () => {
  it('hides new-branch on local branch right-click, hides checkout-branch on current branch, and exposes new-branch + working cherry-pick on commits', async () => {
    const localBranchItems = buildBranchContextMenu({
      target: 'branch',
      branchName: 'feat/other',
      isRemote: false,
      isCurrentBranch: false,
      commit: mockCommit,
      config: DEFAULT_CONTEXT_MENU_CONFIG,
    })
    expect(findMenuItem(localBranchItems, 'new-branch')).toBeUndefined()
    expect(findMenuItem(localBranchItems, 'checkout-branch')).toBeDefined()

    const currentBranchItems = buildBranchContextMenu({
      target: 'branch',
      branchName: 'main',
      isRemote: false,
      isCurrentBranch: true,
      commit: mockCommit,
      config: DEFAULT_CONTEXT_MENU_CONFIG,
    })
    expect(findMenuItem(currentBranchItems, 'checkout-branch')).toBeUndefined()
    expect(findMenuItem(currentBranchItems, 'new-branch')).toBeUndefined()

    const cherryPick = jest.fn(async () => ({ ok: true, message: 'Applied' }))
    const onRefresh = jest.fn(async () => {})
    jest.mocked(getGitDriver).mockReturnValue({ cherryPick } as unknown as ReturnType<typeof getGitDriver>)

    const commitItems = buildCommitContextItems({
      commit: mockCommit,
      branchNames: ['main'],
      target: 'commit',
      repo: '/repo/demo',
      remoteNames: ['origin'],
      worktreeBranches: ['main'],
      currentBranch: 'main',
      contextConfig: DEFAULT_CONTEXT_MENU_CONFIG,
      t: ((key: string) => key) as never,
      notify: { success: jest.fn(), error: jest.fn() },
      onRefresh,
    })

    // Current branch chip/commit hides checkout-branch while commit retains new-branch and top-level cherry-pick
    expect(findMenuItem(commitItems, 'checkout-branch')).toBeUndefined()
    expect(findMenuItem(commitItems, 'new-branch')).toBeDefined()
    const cherryPickItem = findMenuItem(commitItems, 'cherry-pick')
    expect(cherryPickItem).toBeDefined()

    await act(async () => {
      await cherryPickItem?.onSelect?.()
    })
    expect(cherryPick).toHaveBeenCalledWith('/repo/demo', mockCommit.hash)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('supports Cmd/Shift multi-select on stashes and drops selected stashes in descending index order after a single Confirm dialog', async () => {
    const stash = jest.fn(async (_repo: string, _opts: { action: string; index?: number; message?: string }) => ({ ok: true, message: 'Dropped' }))
    jest.mocked(getGitDriver).mockReturnValue({ stash } as unknown as ReturnType<typeof getGitDriver>)

    const mockView: GitLogView = {
      repo: '/repo/demo',
      displayPath: 'demo',
      head: 'main',
      branch: 'main',
      branches: [{ name: 'main', current: true, tip: mockCommit.hash, upstream: '' }],
      remotes: [],
      tags: [],
      stashes: [
        { name: 'stash@{0}', subject: 'First stash', hash: 'aaaa000', base: mockCommit.hash, date: '2026-12-02' },
        { name: 'stash@{1}', subject: 'Second stash', hash: 'bbbb111', base: mockCommit.hash, date: '2026-12-02' },
        { name: 'stash@{2}', subject: 'Third stash', hash: 'cccc222', base: mockCommit.hash, date: '2026-12-02' },
        { name: 'stash@{3}', subject: 'Fourth stash', hash: 'dddd333', base: mockCommit.hash, date: '2026-12-02' },
      ],
      worktrees: [],
      submodules: [],
      commits: [mockCommit],
      hasMore: false,
      marks: {},
      worktree: null,
    }

    localStorage.setItem('git.sections:/repo/demo', JSON.stringify({ local: false, remote: false, stash: true, tag: false, worktree: false, submodule: false }))

    const onSelect = jest.fn()
    const onRefresh = jest.fn(async () => {})

    function SidebarHarness() {
      const [selection, setSelection] = React.useState<GitSelection>({ kind: 'all' })
      return (
        <NotificationProvider>
          <ConfirmProvider>
            <GitSidebar
              view={mockView}
              selection={selection}
              width={280}
              onSelect={(sel) => {
                onSelect(sel)
                setSelection(sel)
              }}
              onOpenRepo={jest.fn()}
              onRefresh={onRefresh}
            />
          </ConfirmProvider>
        </NotificationProvider>
      )
    }

    await act(async () => {
      root.render(<SidebarHarness />)
    })

    const stashSectionBtn = host.querySelector<HTMLButtonElement>('[data-git-tree-id="section:stash"]')
    expect(stashSectionBtn).not.toBeNull()
    await act(async () => {
      stashSectionBtn?.click()
    })

    const stashRows = Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter((el) => el.dataset.sidebarItemKey?.startsWith('stash:stash@{'))
    expect(stashRows).toHaveLength(4)

    // Plain click stash@{0}, then Shift+Click stash@{2} (even with lingering browser selection) -> selects stash@{0..2}
    await act(async () => {
      stashRows[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const mousedownEv = new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true })
    await act(async () => {
      stashRows[2].dispatchEvent(mousedownEv)
      stashRows[2].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    expect(mousedownEv.defaultPrevented).toBe(true)

    const refreshedRows = Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter((el) => el.dataset.sidebarItemKey?.startsWith('stash:stash@{'))
    expect(refreshedRows[0].getAttribute('aria-selected')).toBe('true')
    expect(refreshedRows[1].getAttribute('aria-selected')).toBe('true')
    expect(refreshedRows[2].getAttribute('aria-selected')).toBe('true')
    expect(refreshedRows[3].getAttribute('aria-selected')).toBe('false')
    // Adjacent selected rows keep identical typography/padding and collapse shared horizontal seam to 1px
    for (const row of refreshedRows) {
      expect(row.className).not.toMatch(/\bfont-(medium|semibold|bold)\b/)
      expect(row.className).toContain('font-normal')
      expect(row.style.paddingLeft).toBe('22px')
    }
    expect(refreshedRows[0].className).toContain('inset_0_0_0_1px')
    expect(refreshedRows[1].className).not.toContain('inset_0_0_0_1px')
    expect(refreshedRows[1].className).toContain('inset_0_-1px_0_0')
    expect(refreshedRows[2].className).not.toContain('inset_0_0_0_1px')
    expect(refreshedRows[2].className).toContain('inset_0_-1px_0_0')

    // Right-click inside selection -> shows multi-select batch drop menu item
    await act(async () => {
      refreshedRows[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 80 }))
    })

    const batchDropBtn = document.body.querySelector<HTMLButtonElement>('[data-menu-key="drop-selected-stashes"]')
    expect(batchDropBtn).not.toBeNull()

    await act(async () => {
      batchDropBtn?.click()
    })

    // Confirm modal opens once; confirming drops stash@{2}, stash@{1}, stash@{0} in descending index order
    const confirmBtn = document.body.querySelector<HTMLButtonElement>('[role="dialog"] [data-modal-initial="confirm"]')
    expect(confirmBtn).not.toBeNull()
    expect(stash).not.toHaveBeenCalled()

    await act(async () => {
      confirmBtn?.click()
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(stash).toHaveBeenCalledTimes(3)
    expect(stash.mock.calls.map((c) => c[1])).toEqual([
      { action: 'drop', index: 2, message: undefined },
      { action: 'drop', index: 1, message: undefined },
      { action: 'drop', index: 0, message: undefined },
    ])
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('plays in-place exit and enter animations matching STAGED/UNSTAGED when dropping or adding stashes, and reindexes optimistically', async () => {
    jest.useFakeTimers()
    const baseStashes: GitStash[] = [
      { name: 'stash@{0}', subject: 'First', hash: 'h0', base: mockCommit.hash, date: '2026-12-02' },
      { name: 'stash@{1}', subject: 'Second', hash: 'h1', base: mockCommit.hash, date: '2026-12-02' },
      { name: 'stash@{2}', subject: 'Third', hash: 'h2', base: mockCommit.hash, date: '2026-12-02' },
    ]

    const optimistic = applyOptimisticStashDrop(
      {
        view: {
          repo: '/repo/demo',
          displayPath: 'demo',
          head: 'main',
          branch: 'main',
          branches: [],
          remotes: [],
          tags: [],
          stashes: baseStashes,
          worktrees: [],
          submodules: [],
          commits: [],
          hasMore: false,
          marks: {},
          worktree: null,
        },
        commits: [],
      },
      ['stash@{0}', 'stash@{2}']
    )
    expect(optimistic.view.stashes).toEqual([{ name: 'stash@{0}', subject: 'Second', hash: 'h1', base: mockCommit.hash, date: '2026-12-02' }])

    let latest: ReturnType<typeof useAnimatedStashList> = []
    function StashAnimHarness({ stashes, repo }: { stashes: GitStash[]; repo: string }) {
      latest = useAnimatedStashList(stashes, repo, 240)
      return (
        <div>
          {latest.map((s) => (
            <div key={s.hash} data-stash-hash={s.hash} className={s.isExiting ? 'git-row-exit' : s.isEntering ? 'git-row-enter' : ''} />
          ))}
        </div>
      )
    }

    await act(async () => {
      root.render(<StashAnimHarness stashes={baseStashes} repo="/repo/demo" />)
    })
    expect(latest.map((s) => ({ hash: s.hash, entering: Boolean(s.isEntering), exiting: Boolean(s.isExiting) }))).toEqual([
      { hash: 'h0', entering: false, exiting: false },
      { hash: 'h1', entering: false, exiting: false },
      { hash: 'h2', entering: false, exiting: false },
    ])

    // Drop stash@{1} -> h1 remains in middle slot with git-row-exit while h2 survives
    await act(async () => {
      root.render(<StashAnimHarness stashes={[baseStashes[0], { ...baseStashes[2], name: 'stash@{1}' }]} repo="/repo/demo" />)
    })
    expect(latest.map((s) => ({ hash: s.hash, exiting: Boolean(s.isExiting) }))).toEqual([
      { hash: 'h0', exiting: false },
      { hash: 'h1', exiting: true },
      { hash: 'h2', exiting: false },
    ])
    expect(host.querySelector('[data-stash-hash="h1"]')?.className).toBe('git-row-exit')

    // After 240ms animation finishes, exiting row cleans up cleanly
    await act(async () => {
      jest.advanceTimersByTime(250)
    })
    expect(latest.map((s) => s.hash)).toEqual(['h0', 'h2'])

    // Add a new stash -> marks new entry with git-row-enter
    const addedStash: GitStash = { name: 'stash@{0}', subject: 'New', hash: 'h3', base: mockCommit.hash, date: '2026-12-02' }
    await act(async () => {
      root.render(<StashAnimHarness stashes={[addedStash, baseStashes[0], { ...baseStashes[2], name: 'stash@{2}' }]} repo="/repo/demo" />)
    })
    expect(host.querySelector('[data-stash-hash="h3"]')?.className).toBe('git-row-enter')

    jest.useRealTimers()
  })

  it('supports Ctrl/Cmd multi-select and batch delete for both local and remote branches in GitSidebar', async () => {
    window.history.replaceState(null, '', '/local/git/demo')
    const deleteBranch = jest.fn(async () => ({ ok: true, message: 'deleted' }))
    ;(getGitDriver as jest.Mock).mockReturnValue({
      mode: 'local',
      isEdge: false,
      deleteBranch,
    })

    const onSelect = jest.fn()
    const onRefresh = jest.fn(async () => {})
    const view: GitLogView = {
      repo: '/repo/demo',
      displayPath: 'demo',
      head: 'main',
      branch: 'main',
      branches: [
        { name: 'main', tip: mockCommit.hash, ahead: 0, behind: 0, upstream: '', current: true },
        { name: 'feat/alpha', tip: mockCommit.hash, ahead: 0, behind: 0, upstream: '', current: false },
        { name: 'feat/beta', tip: mockCommit.hash, ahead: 0, behind: 0, upstream: '', current: false },
      ],
      remotes: [
        { name: 'origin/feat/remote-1', remote: 'origin', branch: 'feat/remote-1', tip: mockCommit.hash },
        { name: 'origin/feat/remote-2', remote: 'origin', branch: 'feat/remote-2', tip: mockCommit.hash },
      ],
      tags: [],
      stashes: [],
      worktrees: [],
      submodules: [],
      commits: [mockCommit],
      hasMore: false,
      marks: {},
      worktree: null,
    }

    await act(async () => {
      root.render(
        <NotificationProvider>
          <ConfirmProvider>
            <GitSidebar view={view} width={280} selection={{ kind: 'local', name: 'main' }} onSelect={onSelect} onOpenRepo={() => {}} onRefresh={onRefresh} />
          </ConfirmProvider>
        </NotificationProvider>
      )
    })

    const remoteSectionBtn = host.querySelector<HTMLButtonElement>('[data-git-tree-id="section:remote"]')
    if (remoteSectionBtn?.getAttribute('aria-expanded') === 'false') {
      await act(async () => {
        remoteSectionBtn.click()
      })
    }

    const findBranchRow = (key: string) => host.querySelector<HTMLElement>(`[data-sidebar-item-key="${key}"]`)!
    expect(findBranchRow('local:feat/alpha')).not.toBeNull()
    expect(findBranchRow('local:feat/beta')).not.toBeNull()
    expect(findBranchRow('remote:origin/feat/remote-1')).not.toBeNull()
    expect(findBranchRow('remote:origin/feat/remote-2')).not.toBeNull()

    // Select two local branches via Ctrl/Cmd+Click and batch delete them via context menu
    await act(async () => {
      findBranchRow('local:feat/alpha').click()
      findBranchRow('local:feat/beta').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    })
    expect(findBranchRow('local:feat/alpha').getAttribute('aria-selected')).toBe('true')
    expect(findBranchRow('local:feat/beta').getAttribute('aria-selected')).toBe('true')

    await act(async () => {
      findBranchRow('local:feat/beta').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }))
    })
    const localDeleteBtn = document.querySelector<HTMLElement>('[data-menu-key="delete-selected-branches"]')
    expect(localDeleteBtn).not.toBeNull()
    await act(async () => {
      localDeleteBtn!.click()
    })
    const confirmLocalBtn = [...document.body.querySelectorAll('button')].find((el) => el.closest('[role="dialog"]') && el.textContent?.includes('2')) as
      HTMLButtonElement | undefined
    expect(confirmLocalBtn).toBeDefined()
    await act(async () => {
      confirmLocalBtn!.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(deleteBranch).toHaveBeenNthCalledWith(1, '/repo/demo', 'feat/alpha', true)
    expect(deleteBranch).toHaveBeenNthCalledWith(2, '/repo/demo', 'feat/beta', true)

    // Select two remote branches via Ctrl/Cmd+Click and batch delete them
    deleteBranch.mockClear()
    await act(async () => {
      findBranchRow('remote:origin/feat/remote-1').click()
      findBranchRow('remote:origin/feat/remote-2').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    })
    expect(findBranchRow('remote:origin/feat/remote-1').getAttribute('aria-selected')).toBe('true')
    expect(findBranchRow('remote:origin/feat/remote-2').getAttribute('aria-selected')).toBe('true')

    await act(async () => {
      findBranchRow('remote:origin/feat/remote-2').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
    })
    const remoteDeleteBtn = document.querySelector<HTMLElement>('[data-menu-key="delete-selected-branches"]')
    expect(remoteDeleteBtn).not.toBeNull()
    await act(async () => {
      remoteDeleteBtn!.click()
    })
    const confirmRemoteBtn = [...document.body.querySelectorAll('button')].find((el) => el.closest('[role="dialog"]') && el.textContent?.includes('2')) as
      HTMLButtonElement | undefined
    expect(confirmRemoteBtn).toBeDefined()
    await act(async () => {
      confirmRemoteBtn!.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(deleteBranch).toHaveBeenNthCalledWith(1, '/repo/demo', 'origin/feat/remote-1', true, { isRemote: true })
    expect(deleteBranch).toHaveBeenNthCalledWith(2, '/repo/demo', 'origin/feat/remote-2', true, { isRemote: true })
  })

  it('supports Cmd/Shift multi-select on worktrees and prunes selected missing worktrees after Confirm dialog', async () => {
    const pruneWorktrees = jest.fn(async (_repo: string, paths?: string[]) => ({
      ok: true,
      message: 'Pruned',
      count: paths?.length ?? 0,
    }))
    jest.mocked(getGitDriver).mockReturnValue({ pruneWorktrees } as unknown as ReturnType<typeof getGitDriver>)

    const mockView: GitLogView = {
      repo: '/repo/demo',
      displayPath: 'demo',
      head: 'main',
      branch: 'main',
      branches: [{ name: 'main', current: true, tip: mockCommit.hash, upstream: '' }],
      remotes: [],
      tags: [],
      stashes: [],
      worktrees: [
        { path: '/repo/demo', branch: 'main', head: mockCommit.hash, current: true },
        { path: '/repo/wt-missing-1', branch: 'feat/wt-1', head: mockCommit.hash, current: false, prunable: true, prunableReason: 'gitdir file points to non-existent location' },
        { path: '/repo/wt-missing-2', branch: 'feat/wt-2', head: mockCommit.hash, current: false, prunable: true, prunableReason: 'gitdir file points to non-existent location' },
      ],
      submodules: [],
      commits: [mockCommit],
      hasMore: false,
      marks: {},
      worktree: null,
    }

    localStorage.setItem('git.sections:/repo/demo', JSON.stringify({ local: false, remote: false, stash: false, tag: false, worktree: true, submodule: false }))

    const onRefresh = jest.fn(async () => {})

    function WorktreeHarness() {
      const [selection, setSelection] = React.useState<GitSelection>({ kind: 'all' })
      return (
        <NotificationProvider>
          <ConfirmProvider>
            <GitSidebar view={mockView} selection={selection} width={280} onSelect={setSelection} onOpenRepo={jest.fn()} onRefresh={onRefresh} />
          </ConfirmProvider>
        </NotificationProvider>
      )
    }

    await act(async () => {
      root.render(<WorktreeHarness />)
    })

    const wtSectionBtn = host.querySelector<HTMLButtonElement>('[data-git-tree-id="section:worktree"]')
    await act(async () => {
      wtSectionBtn?.click()
    })

    const findWtRow = (wtPath: string) => host.querySelector<HTMLElement>(`[data-sidebar-item-key="worktree:${wtPath}"]`)!
    expect(findWtRow('/repo/demo')).not.toBeNull()
    expect(findWtRow('/repo/wt-missing-1')).not.toBeNull()
    expect(findWtRow('/repo/wt-missing-2')).not.toBeNull()

    // Click missing-1, then Shift+Click missing-2 -> contiguous range selected with collapsed 1px seam
    await act(async () => {
      findWtRow('/repo/wt-missing-1').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const shiftDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true })
    await act(async () => {
      findWtRow('/repo/wt-missing-2').dispatchEvent(shiftDown)
      findWtRow('/repo/wt-missing-2').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    expect(shiftDown.defaultPrevented).toBe(true)
    expect(findWtRow('/repo/demo').getAttribute('aria-selected')).toBe('false')
    expect(findWtRow('/repo/wt-missing-1').getAttribute('aria-selected')).toBe('true')
    expect(findWtRow('/repo/wt-missing-2').getAttribute('aria-selected')).toBe('true')
    expect(findWtRow('/repo/wt-missing-2').className).toContain('inset_0_-1px_0_0')

    // Right-click inside selection -> shows batch prune, Ask Yggi, Copy paths, Clear selection
    await act(async () => {
      findWtRow('/repo/wt-missing-2').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 80 }))
    })

    const batchPruneBtn = document.body.querySelector<HTMLElement>('[data-menu-key="prune-selected-worktrees"]')
    expect(batchPruneBtn).not.toBeNull()
    expect(document.body.querySelector('[data-menu-key="ask-agent-selected-worktrees"]')).not.toBeNull()
    expect(document.body.querySelector('[data-menu-key="copy-selected-worktree-paths"]')).not.toBeNull()
    expect(document.body.querySelector('[data-menu-key="clear-worktree-selection"]')).not.toBeNull()

    await act(async () => {
      batchPruneBtn?.click()
    })

    const confirmBtn = [...document.body.querySelectorAll('button')].find(
      (el) => el.closest('[role="dialog"]') && el.getAttribute('type') === 'button' && el.textContent?.match(/Clean|确认|清理/i)
    )
    expect(confirmBtn).toBeDefined()
    await act(async () => {
      confirmBtn?.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(pruneWorktrees).toHaveBeenCalledWith('/repo/demo', ['/repo/wt-missing-1', '/repo/wt-missing-2'])
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })
})
