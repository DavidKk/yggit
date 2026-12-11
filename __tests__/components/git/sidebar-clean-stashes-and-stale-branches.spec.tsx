/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// @ts-expect-error act flag for jest jsdom
globalThis.IS_REACT_ACT_ENVIRONMENT = true

import { GitSidebar } from '@/components/git/GitSidebar'
import { getGitDriver } from '@/lib/git/driver'
import { loadIgnoredHygiene } from '@/lib/git/hygiene-ignore'
import type { GitLogView } from '@/lib/git/types'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

const mockNotifySuccess = jest.fn()
const mockNotifyError = jest.fn()

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({ success: mockNotifySuccess, error: mockNotifyError, info: jest.fn() }),
}))

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: jest.fn(() => 'local'),
  getGitDriver: jest.fn(() => ({})),
  useGitDriver: jest.fn(() => ({ mode: 'local', isEdge: false, isLocal: true })),
}))

jest.mock('@/lib/git/ui-prefs', () => {
  const real = jest.requireActual<typeof import('@/lib/git/ui-prefs')>('@/lib/git/ui-prefs')
  const openState = { local: true, remote: false, stash: true, tag: false, worktree: true, submodule: false }
  const setter = jest.fn()
  return {
    ...real,
    useGitUiReady: () => true,
    useGitUiPref: (_key: string, fallback: unknown) => {
      if (fallback && typeof fallback === 'object' && 'worktree' in fallback) {
        return [openState, setter]
      }
      return [fallback, setter]
    },
  }
})

describe('GitSidebar grouped merged & abandoned cleanup modals with auto-ignore', () => {
  let host: HTMLDivElement
  let root: Root

  const baseView: GitLogView = {
    repo: '/repo/demo',
    displayPath: '/repo/demo',
    head: 'main',
    branch: 'main',
    primaryBranch: 'main',
    branches: [
      { name: 'main', upstream: 'origin/main', current: true, tip: '1111111111111111111111111111111111111111' },
      { name: 'feat/merged', upstream: '', current: false, tip: '2222222222222222222222222222222222222222', mergedIntoPrimary: true },
      {
        name: 'feat/old-small',
        upstream: '',
        current: false,
        tip: '3333333333333333333333333333333333333333',
        date: '2020-01-01T00:00:00.000Z',
        aheadPrimary: 1,
        behindPrimary: 2,
      },
      {
        name: 'feat/old-diverged',
        upstream: '',
        current: false,
        tip: '4444444444444444444444444444444444444444',
        date: '2020-01-01T00:00:00.000Z',
        aheadPrimary: 3,
        behindPrimary: 25,
      },
      { name: 'feat/wt-merged', upstream: '', current: false, tip: '5555', mergedIntoPrimary: true },
      { name: 'feat/wt-gone', upstream: '', current: false, tip: '6666', mergedIntoPrimary: false },
    ],
    remotes: [],
    tags: [],
    stashes: [
      {
        name: 'stash@{0}',
        hash: 'aaaa0000',
        base: 'base0',
        date: new Date().toISOString(),
        subject: 'WIP on feat/merged: cleanup merged branch stash',
      },
      {
        name: 'stash@{1}',
        hash: 'bbbb1111',
        base: 'base1',
        date: new Date().toISOString(),
        subject: 'WIP on feat/old-diverged: active work recent',
      },
      {
        name: 'stash@{2}',
        hash: 'cccc2222',
        base: 'base2',
        date: '2020-01-01T00:00:00.000Z',
        subject: 'WIP on feat/active: super old stash',
        commitsBehind: 22,
      },
      {
        name: 'stash@{3}',
        hash: 'dddd3333',
        base: 'base3',
        date: '2020-01-01T00:00:00.000Z',
        subject: 'WIP on feat/quiet: old stash low activity',
        commitsBehind: 3,
      },
    ],
    worktrees: [
      { path: '/repo/demo', head: '1111', branch: 'main', current: true },
      { path: '/wt/merged', head: '5555', branch: 'feat/wt-merged', current: false },
      { path: '/wt/gone', head: '6666', branch: 'feat/wt-gone', current: false, prunable: true },
    ],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }

  beforeEach(() => {
    window.localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    jest.clearAllMocks()
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('places unified cleanup icons leftmost and hover-only across local, stash, and worktree sections, separating merged vs abandoned lists and persisting unchecked items as ignore exceptions', async () => {
    const mockStash = jest.fn(async () => ({ ok: true, message: 'dropped' }))
    const mockDeleteBranch = jest.fn(async () => ({ ok: true, message: 'deleted' }))
    const mockPruneWorktrees = jest.fn(async () => ({ ok: true, message: 'pruned', count: 1 }))
    const mockRemoveWorktree = jest.fn(async () => ({ ok: true, message: 'removed' }))
    ;(getGitDriver as jest.Mock).mockReturnValue({
      stash: mockStash,
      deleteBranch: mockDeleteBranch,
      pruneWorktrees: mockPruneWorktrees,
      removeWorktree: mockRemoveWorktree,
    })
    const onRefresh = jest.fn(async () => undefined)

    await act(async () => {
      root.render(<GitSidebar view={baseView} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />)
    })

    // 1. All section action strips are hover-only (`opacity-0 group-hover/sec:opacity-100`) and cleanup icon is leftmost
    for (const sec of ['local', 'stash', 'worktree'] as const) {
      const strip = host.querySelector(`[data-git-section-tools="${sec}"]`) as HTMLDivElement | null
      expect(strip).not.toBeNull()
      expect(strip!.className).toContain('opacity-0')
      expect(strip!.className).toContain('group-hover/sec:opacity-100')
    }
    expect(host.querySelector('[data-git-section-tools="local"] button')?.getAttribute('aria-label')).toContain('git.operations.cleanMergedBranchesAction')
    expect(host.querySelector('[data-git-section-tools="stash"] button')?.getAttribute('aria-label')).toContain('git.operations.cleanStaleStashesAction')
    expect(host.querySelector('[data-git-section-tools="worktree"] button')?.getAttribute('aria-label')).toContain('git.operations.pruneWorktreesAction')

    // 2. Open Stash modal: shows TWO separate lists (merged vs abandoned); leave abandoned stash@{2} unchecked -> gets IGNORED!
    const cleanStashBtn = host.querySelector('button[aria-label*="git.operations.cleanStaleStashesAction"]') as HTMLButtonElement
    await act(async () => {
      cleanStashBtn.click()
    })

    const mergedStashGroup = document.body.querySelector('[data-testid="cleanup-group-merged"]')
    const abandonedStashGroup = document.body.querySelector('[data-testid="cleanup-group-abandoned"]')
    expect(mergedStashGroup?.textContent).toContain('stash@{0}')
    expect(abandonedStashGroup?.textContent).toContain('stash@{2}')
    expect(document.body.textContent).not.toContain('stash@{1}')
    expect(document.body.textContent).not.toContain('stash@{3}')

    const confirmStashBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('git.operations.pruneWorktreesConfirmBtn')
    ) as HTMLButtonElement
    await act(async () => {
      confirmStashBtn.click()
    })

    expect(mockStash.mock.calls).toEqual([['/repo/demo', { action: 'drop', index: 0 }]])
    // Unchecked stash@{2} (hash cccc2222) is saved to Ignore exceptions and no longer shown on re-render!
    expect(loadIgnoredHygiene('/repo/demo').stashes).toEqual(['cccc2222'])

    // Verify cleanWorktree modal shows BOTH merged worktree and missing worktree groups,
    // defaults "delete merged branch" ON and "delete unmerged branch" OFF!
    const cleanWtBtn = host.querySelector('button[aria-label*="git.operations.pruneWorktreesAction"]') as HTMLButtonElement
    await act(async () => {
      cleanWtBtn.click()
    })
    expect(document.body.querySelector('[data-testid="cleanup-group-merged"]')?.textContent).toContain('feat/wt-merged')
    expect(document.body.querySelector('[data-testid="cleanup-group-abandoned"]')?.textContent).toContain('feat/wt-gone')
    const mergedBranchOption = Array.from(document.body.querySelectorAll('label')).find((el) => el.textContent?.includes('git.operations.worktreeAlsoDeleteMergedBranches'))
    const unmergedBranchOption = Array.from(document.body.querySelectorAll('label')).find((el) => el.textContent?.includes('git.operations.worktreeAlsoDeleteUnmergedBranches'))
    expect((mergedBranchOption?.querySelector('input[type="checkbox"]') as HTMLInputElement | null)?.checked).toBe(true)
    expect((unmergedBranchOption?.querySelector('input[type="checkbox"]') as HTMLInputElement | null)?.checked).toBe(false)

    const confirmWtBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.pruneWorktreesConfirmBtn')) as HTMLButtonElement
    await act(async () => {
      confirmWtBtn.click()
    })
    expect(mockPruneWorktrees).toHaveBeenCalledWith('/repo/demo', ['/wt/gone'])
    expect(mockRemoveWorktree).toHaveBeenCalledWith('/repo/demo', '/wt/merged', { allowActive: true, force: false })
    expect(mockDeleteBranch).toHaveBeenCalledWith('/repo/demo', 'feat/wt-merged', false)
    expect(mockDeleteBranch).not.toHaveBeenCalledWith('/repo/demo', 'feat/wt-gone', true)

    // 3. Open Local Branches modal: shows BOTH merged & abandoned groups; check feat/old-diverged and uncheck nothing -> deletes both!
    const cleanLocalBtn = host.querySelector('button[aria-label*="git.operations.cleanMergedBranchesAction"]') as HTMLButtonElement
    await act(async () => {
      cleanLocalBtn.click()
    })
    const cbDiverged = document.body.querySelector('input[type="checkbox"][aria-label="feat/old-diverged"]') as HTMLInputElement | null
    expect(cbDiverged).not.toBeNull()
    expect(cbDiverged!.checked).toBe(false)
    await act(async () => {
      cbDiverged!.click()
    })
    const confirmLocalBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('git.operations.pruneWorktreesConfirmBtn')
    ) as HTMLButtonElement
    await act(async () => {
      confirmLocalBtn.click()
    })
    expect(mockDeleteBranch).toHaveBeenCalledWith('/repo/demo', 'feat/merged', false)
    expect(mockDeleteBranch).toHaveBeenCalledWith('/repo/demo', 'feat/old-diverged', true)
  })

  it('defaults single missing-worktree branch checkbox checked only when merged and warns/cleans linked worktree when deleting branch folder', async () => {
    const mockRemoveWorktree = jest.fn(async () => ({ ok: true, message: 'removed' }))
    const mockDeleteBranch = jest.fn(async () => ({ ok: true, message: 'deleted' }))
    ;(getGitDriver as jest.Mock).mockReturnValue({ removeWorktree: mockRemoveWorktree, deleteBranch: mockDeleteBranch })
    const onRefresh = jest.fn(async () => undefined)

    await act(async () => {
      root.render(<GitSidebar view={baseView} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />)
    })

    // Click missing worktree warning icon for feat/wt-gone (unmerged -> checkbox defaults false)
    const goneBtn = host.querySelector('button[aria-label*="git.operations.missingWorktreeAction"]') as HTMLButtonElement | null
    expect(goneBtn).not.toBeNull()
    await act(async () => {
      goneBtn!.click()
    })
    const singleBranchCheckbox = Array.from(document.body.querySelectorAll('label'))
      .find((el) => el.textContent?.includes('git.operations.worktreeAlsoDeleteBranch'))
      ?.querySelector('input[type="checkbox"]') as HTMLInputElement | null
    expect(singleBranchCheckbox).not.toBeNull()
    expect(singleBranchCheckbox!.checked).toBe(false)
    await act(async () => {
      singleBranchCheckbox!.click()
    })
    const removeRecordBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.missingWorktreeRemove')) as HTMLButtonElement
    await act(async () => {
      removeRecordBtn.click()
    })
    expect(mockRemoveWorktree).toHaveBeenCalledWith('/repo/demo', '/wt/gone')
    expect(mockDeleteBranch).toHaveBeenCalledWith('/repo/demo', 'feat/wt-gone', true)

    // Right-click `feat` folder -> batch delete warns about linked worktrees (/wt/merged, /wt/gone) and cleans them first
    const featFolder = host.querySelector('[data-git-tree-id="local:feat"]') as HTMLElement
    expect(featFolder).not.toBeNull()
    await act(async () => {
      featFolder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
    })
    const folderDeleteBtn = document.body.querySelector('[data-menu-key="delete-folder-branches"]') as HTMLElement
    expect(folderDeleteBtn).not.toBeNull()
    await act(async () => {
      folderDeleteBtn.click()
    })
    expect(document.body.textContent).toContain('git.operations.deleteBranchLinkedWorktreesWarning')

    // Close batch folder modal, right-click active linked worktree -> shows Delete Worktree and cleans + deletes merged branch
    const cancelBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('common.cancel')) as HTMLButtonElement
    await act(async () => {
      cancelBtn.click()
    })
    const mergedWtRow = Array.from(host.querySelectorAll('[role="treeitem"]')).find((el) => el.textContent?.includes('feat/wt-merged')) as HTMLElement
    expect(mergedWtRow).toBeDefined()
    await act(async () => {
      mergedWtRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }))
    })
    const deleteWtBtn = document.body.querySelector('[data-menu-key="delete-worktree"]') as HTMLElement | null
    expect(deleteWtBtn).not.toBeNull()

    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      await act(async () => {
        deleteWtBtn!.click()
      })
      expect(mockRemoveWorktree).toHaveBeenCalledWith('/repo/demo', '/wt/merged', { allowActive: true, force: true })
      expect(mockDeleteBranch).toHaveBeenCalledWith('/repo/demo', 'feat/wt-merged', false)
    } finally {
      confirmSpy.mockRestore()
    }
  })

  it('excludes dirty merged worktrees from cleanup modal and requires secondary confirmation on manual delete', async () => {
    const mockRemoveWorktree = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, message: "fatal: '/wt/dirty-merged' contains modified or untracked files, use --force to delete it" })
      .mockResolvedValueOnce({ ok: true, message: 'removed force' })
    const mockDeleteBranch = jest.fn(async () => ({ ok: true, message: 'deleted' }))
    ;(getGitDriver as jest.Mock).mockReturnValue({ removeWorktree: mockRemoveWorktree, deleteBranch: mockDeleteBranch })

    const dirtyView: GitLogView = {
      ...baseView,
      branches: [
        ...baseView.branches.filter((b) => b.name !== 'feat/wt-merged'),
        { name: 'feat/wt-dirty-merged', upstream: '', current: false, tip: '8888888888888888888888888888888888888888', mergedIntoPrimary: true },
      ],
      worktrees: [
        { path: '/repo/demo', head: '1111111111111111111111111111111111111111', branch: 'main', current: true },
        { path: '/wt/dirty-merged', head: '8888888888888888888888888888888888888888', branch: 'feat/wt-dirty-merged', current: false, dirty: true, dirtyCount: 12 },
      ],
    }

    await act(async () => {
      root.render(<GitSidebar view={dirtyView} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={jest.fn()} />)
    })

    // Dirty worktree is NOT offered in the cleanup button even though its branch has mergedIntoPrimary=true
    expect(host.querySelector('button[aria-label*="git.operations.pruneWorktreesAction"]')).toBeNull()

    // Right-click dirty worktree -> Delete Worktree shows dirty warning + secondary confirm before force=true
    const dirtyWtRow = Array.from(host.querySelectorAll('[role="treeitem"]')).find((el) => el.textContent?.includes('feat/wt-dirty-merged')) as HTMLElement
    expect(dirtyWtRow).toBeDefined()
    await act(async () => {
      dirtyWtRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }))
    })
    const deleteWtBtn = document.body.querySelector('[data-menu-key="delete-worktree"]') as HTMLElement | null
    expect(deleteWtBtn).not.toBeNull()

    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      await act(async () => {
        deleteWtBtn!.click()
      })
      expect(confirmSpy).toHaveBeenCalledTimes(2)
      expect(confirmSpy.mock.calls[0]?.[0]).toContain('git.operations.worktreeDirtyWarning')
      expect(confirmSpy.mock.calls[1]?.[0]).toContain('git.operations.forceDeleteDirtyWorktreeDesc')
      expect(mockRemoveWorktree).toHaveBeenNthCalledWith(1, '/repo/demo', '/wt/dirty-merged', { allowActive: true, force: false })
      expect(mockRemoveWorktree).toHaveBeenNthCalledWith(2, '/repo/demo', '/wt/dirty-merged', { allowActive: true, force: true })
      expect(mockDeleteBranch).toHaveBeenCalledWith('/repo/demo', 'feat/wt-dirty-merged', false)
    } finally {
      confirmSpy.mockRestore()
    }
  })
})
