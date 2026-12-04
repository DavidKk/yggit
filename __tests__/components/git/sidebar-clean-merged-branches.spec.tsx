/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// @ts-expect-error act flag for jest jsdom
globalThis.IS_REACT_ACT_ENVIRONMENT = true

import { GitSidebar } from '@/components/git/GitSidebar'
import { getGitDriver } from '@/lib/git/driver'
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
  const openLocal = { local: true, remote: false, stash: false, tag: false, worktree: false, submodule: false }
  const setter = jest.fn()
  return {
    ...real,
    useGitUiReady: () => true,
    useGitUiPref: (_key: string, fallback: unknown) => {
      if (fallback && typeof fallback === 'object' && 'worktree' in fallback) {
        return [openLocal, setter]
      }
      return [fallback, setter]
    },
  }
})

describe('GitSidebar one-click cleanup for merged local branches', () => {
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
      { name: 'feature/wip', upstream: '', current: false, tip: '2222222222222222222222222222222222222222' },
    ],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [
      { path: '/repo/demo', head: '1111111111111111111111111111111111111111', branch: 'main', current: true },
      { path: '/tmp/wt-checked', head: '3333333333333333333333333333333333333333', branch: 'feature/merged-in-wt', current: false },
    ],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }

  beforeEach(() => {
    jest.clearAllMocks()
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

  it('shows eraser button only when cleanable merged local branches exist and deletes selected branches via modal', async () => {
    const deleteBranch = jest.fn(async () => ({ ok: true, message: 'deleted' }))
    jest.mocked(getGitDriver).mockReturnValue({ deleteBranch } as never)
    const onRefresh = jest.fn(async () => undefined)

    // No merged branches -> no cleanup button
    act(() => {
      root.render(<GitSidebar view={baseView} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />)
    })
    expect(host.querySelector('button[aria-label*="git.operations.cleanMergedBranchesAction"]')).toBeNull()

    // With merged branches (including one checked out in a linked worktree which must be excluded)
    const withMergedView: GitLogView = {
      ...baseView,
      branches: [
        ...baseView.branches,
        { name: 'feature/merged-a', upstream: 'origin/feature/merged-a', current: false, tip: 'aaaa', mergedIntoPrimary: true, author: 'alice', date: '2026-12-01' },
        { name: 'hotfix/merged-b', upstream: '', current: false, tip: 'bbbb', mergedIntoPrimary: true },
        { name: 'feature/merged-in-wt', upstream: '', current: false, tip: '3333', mergedIntoPrimary: true },
      ],
    }

    act(() => {
      root.render(<GitSidebar view={withMergedView} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />)
    })

    const cleanHeaderBtn = host.querySelector('button[aria-label*="git.operations.cleanMergedBranchesAction"]') as HTMLButtonElement | null
    expect(cleanHeaderBtn).not.toBeNull()

    act(() => {
      cleanHeaderBtn?.click()
    })

    // Both cleanable branches shown; branch checked out in active worktree is excluded
    const cbA = document.body.querySelector('input[type="checkbox"][aria-label="feature/merged-a"]') as HTMLInputElement | null
    const cbB = document.body.querySelector('input[type="checkbox"][aria-label="hotfix/merged-b"]') as HTMLInputElement | null
    const cbWt = document.body.querySelector('input[type="checkbox"][aria-label="feature/merged-in-wt"]') as HTMLInputElement | null
    expect(cbA?.checked).toBe(true)
    expect(cbB?.checked).toBe(true)
    expect(cbWt).toBeNull()

    // Uncheck hotfix/merged-b so only feature/merged-a is deleted
    act(() => {
      cbB?.click()
    })

    const confirmBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.pruneWorktreesConfirmBtn')) as
      HTMLButtonElement | undefined
    expect(confirmBtn).toBeDefined()

    await act(async () => {
      confirmBtn?.click()
    })

    expect(deleteBranch).toHaveBeenCalledTimes(1)
    expect(deleteBranch).toHaveBeenCalledWith('/repo/demo', 'feature/merged-a', false)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(mockNotifySuccess).toHaveBeenCalled()
  })

  it('falls back to force delete (-D) when git branch -d refuses due to diverged origin tracking ref', async () => {
    const deleteBranch = jest
      .fn()
      .mockRejectedValueOnce(
        new Error(
          "警告：并未删除分支 'feature/JZY-3093/rollouts'，虽然它已经合并到 HEAD，然而却尚未被合并到分支 'refs/remotes/origin/feature/JZY-3093/rollouts'\n错误：分支 'feature/JZY-3093/rollouts' 没有完全合并"
        )
      )
      .mockResolvedValueOnce({ ok: true, message: 'deleted force' })
    const onRefresh = jest.fn()
    ;(getGitDriver as jest.Mock).mockReturnValue({ deleteBranch })

    const viewWithMerged: GitLogView = {
      ...baseView,
      branches: [...baseView.branches, { name: 'feature/JZY-3093/rollouts', upstream: 'origin/feature/JZY-3093/rollouts', current: false, tip: '1111', mergedIntoPrimary: true }],
    }

    act(() => {
      root.render(<GitSidebar view={viewWithMerged} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />)
    })

    const cleanHeaderBtn = host.querySelector('button[aria-label*="git.operations.cleanMergedBranchesAction"]') as HTMLButtonElement | null
    act(() => {
      cleanHeaderBtn?.click()
    })

    const confirmBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.pruneWorktreesConfirmBtn')) as
      HTMLButtonElement | undefined
    await act(async () => {
      confirmBtn?.click()
    })

    expect(deleteBranch).toHaveBeenNthCalledWith(1, '/repo/demo', 'feature/JZY-3093/rollouts', false)
    expect(deleteBranch).toHaveBeenNthCalledWith(2, '/repo/demo', 'feature/JZY-3093/rollouts', true)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(mockNotifySuccess).toHaveBeenCalled()
  })
})
