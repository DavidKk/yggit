/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { GitSidebar } from '@/components/git/GitSidebar'
import { computeNextSoloBranches } from '@/components/git/hooks/useSoloBranchQuerySync'
import { GitLogHistoryPane } from '@/components/git/log-page/GitLogHistoryPane'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitLogView } from '@/lib/git/types'

jest.mock('@/components/git/GitHistory', () => ({
  GitHistory: () => <div data-testid="git-history-stub" />,
}))

jest.mock('@/components/git/GitMergePanel', () => ({
  GitMergePanel: () => null,
}))

function buildSampleView(): GitLogView {
  return {
    repo: '/tmp/demo-repo',
    displayPath: 'demo-repo',
    head: 'feat/a',
    branch: 'feat/a',
    branches: [
      { name: 'feat/a', tip: '1111111111111111111111111111111111111111', current: true, upstream: '' },
      { name: 'stg/normal', tip: '2222222222222222222222222222222222222222', current: false, upstream: '' },
      { name: 'master', tip: '3333333333333333333333333333333333333333', current: false, upstream: '' },
    ],
    remotes: [{ name: 'origin/main', remote: 'origin', branch: 'main', tip: '3333333333333333333333333333333333333333' }],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits: [
      {
        hash: '1111111111111111111111111111111111111111',
        short: '1111111',
        parents: ['3333333333333333333333333333333333333333'],
        refs: ['HEAD -> feat/a'],
        author: 'Dev',
        date: '2026-12-16',
        subject: 'feat a commit',
      },
      {
        hash: '2222222222222222222222222222222222222222',
        short: '2222222',
        parents: ['3333333333333333333333333333333333333333'],
        refs: ['stg/normal'],
        author: 'Dev',
        date: '2026-12-15',
        subject: 'stg commit',
      },
    ],
    hasMore: false,
    worktree: null,
    marks: {},
  }
}

describe('multi-branch solo focus without top header banner', () => {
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

  it('accumulates multiple solo branches, removes individual branches on toggle, and clears all on null', () => {
    const view = buildSampleView()
    let active: GitHistoryBranch[] = []

    active = computeNextSoloBranches(active, 'feat/a', false, view)
    expect(active).toEqual([{ kind: 'local', name: 'feat/a' }])

    active = computeNextSoloBranches(active, 'stg/normal', false, view)
    expect(active).toEqual([
      { kind: 'local', name: 'feat/a' },
      { kind: 'local', name: 'stg/normal' },
    ])

    active = computeNextSoloBranches(active, 'origin/main', undefined, view)
    expect(active).toEqual([
      { kind: 'local', name: 'feat/a' },
      { kind: 'local', name: 'stg/normal' },
      { kind: 'remote', name: 'origin/main' },
    ])

    // Toggling feat/a removes only feat/a while keeping stg/normal and origin/main focused
    active = computeNextSoloBranches(active, 'feat/a', false, view)
    expect(active).toEqual([
      { kind: 'local', name: 'stg/normal' },
      { kind: 'remote', name: 'origin/main' },
    ])

    // Passing null clears all focused branches
    expect(computeNextSoloBranches(active, null, undefined, view)).toEqual([])
  })

  it('renders single branch name for 1 solo branch and count summary for multiple solo branches in top toolbar header with 1-click clear', async () => {
    const view = buildSampleView()
    const onClearBranchFilter = jest.fn()
    const singleBranch: GitHistoryBranch[] = [{ kind: 'local', name: 'feat/a' }]
    const multiBranches: GitHistoryBranch[] = [
      { kind: 'local', name: 'feat/a' },
      { kind: 'local', name: 'stg/normal' },
    ]

    const renderPane = (branches: GitHistoryBranch[]) =>
      root.render(
        <LocaleProvider initialLocale="zh">
          <GitLogHistoryPane
            sectionLabel="History"
            emptyTitle="Empty"
            emptyMessage="No commits"
            emptyHint=""
            scopeMiss={false}
            error=""
            view={view}
            scope="yggit-tips:1111111111111111111111111111111111111111,2222222222222222222222222222222222222222"
            filterBranches={branches}
            onClearBranchFilter={onClearBranchFilter}
            commits={view.commits}
            segments={[]}
            hasMore={false}
            hasPrev={false}
            startIndex={0}
            highlight="feat/a"
            lineageHashes={null}
            lineageSet={null}
            selectedHash=""
            selected={null}
            conflicts={{}}
            historyScrollRef={{ current: null }}
            focusRequest={null}
            locateStatus={null}
            soloBranch={branches.length === 1 ? branches[0]! : null}
            soloBranches={branches}
            soloRemote={null}
            hiddenRemotes={[]}
            onJumpToLocated={jest.fn()}
            onCancelLocate={jest.fn()}
            onDismissLocate={jest.fn()}
            onJumpTop={jest.fn()}
            onHistoryInteraction={jest.fn()}
            onBranchHoverStart={jest.fn()}
            onBranchHoverEnd={jest.fn()}
            onOpenConflictView={jest.fn()}
            onSoloBranch={jest.fn()}
            onCheckoutBranch={jest.fn()}
            onCreateBranch={jest.fn()}
            onDeleteBranch={jest.fn()}
            onRenameBranch={jest.fn()}
            onPushBranch={jest.fn()}
            onPullBranch={jest.fn()}
            onPage={jest.fn()}
            onPagePrepend={jest.fn()}
            onAppendSegment={jest.fn()}
            onPrependSegment={jest.fn()}
            onMergeSegment={jest.fn()}
            onRefresh={jest.fn()}
            onSetLineageHashes={jest.fn()}
            onLocateCommit={jest.fn()}
            onSetSelectedHash={jest.fn()}
            onSetSelectedFile={jest.fn()}
            onSetSelectedStatus={jest.fn()}
            onSetConflictViewActive={jest.fn()}
          />
        </LocaleProvider>
      )

    await act(async () => {
      renderPane(singleBranch)
    })
    let header = host.querySelector('[data-testid="solo-branch-toolbar-header"]')
    expect(header).not.toBeNull()
    expect(header?.textContent).toContain('feat/a')
    expect(header?.textContent).toContain('取消只看')

    await act(async () => {
      renderPane(multiBranches)
    })
    header = host.querySelector('[data-testid="solo-branch-toolbar-header"]')
    expect(header).not.toBeNull()
    expect(header?.textContent).toContain('当前只看 2 个分支')
    expect(header?.textContent).not.toContain('feat/a, stg/normal')

    const clearAllBtn = host.querySelector<HTMLButtonElement>('[data-testid="solo-branch-clear-all"]')
    expect(clearAllBtn).not.toBeNull()
    await act(async () => {
      clearAllBtn!.click()
    })
    expect(onClearBranchFilter).toHaveBeenCalledTimes(1)
  })

  it('shows pure eye-icon solo indicators (without trailing X) on multiple sidebar branches and supports multi-select solo context action', async () => {
    const view = buildSampleView()
    const onSoloBranch = jest.fn()
    const onSetSoloBranches = jest.fn()
    const activeSolo: GitHistoryBranch[] = [
      { kind: 'local', name: 'feat/a' },
      { kind: 'local', name: 'stg/normal' },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <GitSidebar
                view={view}
                selection={{ kind: 'local', name: 'feat/a' }}
                width={260}
                soloBranch={null}
                soloBranches={activeSolo}
                onSoloBranch={onSoloBranch}
                onSetSoloBranches={onSetSoloBranches}
                onSelect={jest.fn()}
                onOpenRepo={jest.fn()}
              />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const rowBadges = host.querySelectorAll<HTMLElement>('[data-testid="sidebar-branch-solo-badge"]')
    expect(rowBadges).toHaveLength(2)
    for (const badge of Array.from(rowBadges)) {
      expect(badge.textContent?.trim()).toBe('')
      expect(badge.querySelector('svg')).not.toBeNull()
    }

    // Clicking a single branch's eye icon unsolos just that branch
    await act(async () => {
      rowBadges[0]!.click()
    })
    expect(onSoloBranch).toHaveBeenCalledWith('feat/a', false)

    // Cmd+Click two branches (`feat/a` and `master`) and open right-click menu -> "只看选中分支 (2)"
    const rowFeatA = host.querySelector<HTMLElement>('[data-sidebar-item-key="local:feat/a"]')
    const rowMaster = host.querySelector<HTMLElement>('[data-sidebar-item-key="local:master"]')
    expect(rowFeatA).not.toBeNull()
    expect(rowMaster).not.toBeNull()

    await act(async () => {
      rowFeatA!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      rowMaster!.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))
    })
    await act(async () => {
      rowMaster!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 80, clientY: 80 }))
    })

    const menuText = document.body.textContent || ''
    expect(menuText).toContain('只看选中分支 (2)')
    const soloSelectedBtn = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"], button')).find((el) => el.textContent?.includes('只看选中分支 (2)'))
    expect(soloSelectedBtn).toBeDefined()

    onSetSoloBranches.mockClear()
    await act(async () => {
      soloSelectedBtn!.click()
    })
    expect(onSetSoloBranches).toHaveBeenCalledWith([
      { kind: 'local', name: 'feat/a' },
      { kind: 'local', name: 'master' },
    ])
  })
})
