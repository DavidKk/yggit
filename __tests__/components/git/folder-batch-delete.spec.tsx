/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { GitSidebar } from '@/components/git/GitSidebar'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { getGitDriver } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'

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
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const mockView: GitLogView = {
  repo: '/path/to/repo',
  displayPath: 'repo',
  head: 'feature/current',
  branch: 'feature/current',
  branches: [
    { name: 'feature/current', current: true, tip: '1111111', upstream: '' },
    { name: 'feature/feat-a', current: false, tip: '2222222', upstream: '' },
    { name: 'feature/feat-b', current: false, tip: '3333333', upstream: '' },
    { name: 'main', current: false, tip: '0000000', upstream: '' },
  ],
  remotes: [
    { name: 'origin/remote-group/feat-x', remote: 'origin', branch: 'remote-group/feat-x', tip: '4444444' },
    { name: 'origin/remote-group/feat-y', remote: 'origin', branch: 'remote-group/feat-y', tip: '5555555' },
  ],
  tags: [],
  stashes: [],
  worktrees: [],
  submodules: [],
  commits: [],
  hasMore: false,
  marks: {},
  worktree: null,
}

describe('GitSidebar folder batch deletion & menu order', () => {
  it('shows batch delete for local folder and skips current branch', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider>
          <GitSidebar view={mockView} selection={{ kind: 'all' }} width={250} onSelect={jest.fn()} onOpenRepo={jest.fn()} />
        </NotificationProvider>
      )
    })

    // Find the 'feature' folder item
    const folder = host.querySelector('[data-git-tree-id="local:feature"]') as HTMLElement
    expect(folder).not.toBeNull()

    // Trigger context menu
    await act(async () => {
      folder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }))
    })

    // Find delete-folder-branches action
    const deleteBtn = document.querySelector('[data-menu-key="delete-folder-branches"]') as HTMLElement
    expect(deleteBtn).not.toBeNull()
    expect(deleteBtn.textContent).toContain('2') // feature/feat-a and feature/feat-b (skipping feature/current)

    // Click delete to open modal
    await act(async () => {
      deleteBtn.click()
    })

    // Verify modal is open
    expect(document.body.textContent).toContain('feature/current')
    expect(document.body.textContent).toContain('feature/feat-a')
    expect(document.body.textContent).toContain('feature/feat-b')
  })

  it('does NOT offer delete-folder-branches on remote folders', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider>
          <GitSidebar view={mockView} selection={{ kind: 'all' }} width={250} onSelect={jest.fn()} onOpenRepo={jest.fn()} />
        </NotificationProvider>
      )
    })

    // Open remote section
    const remoteSecBtn = host.querySelector('[data-git-tree-id="section:remote"]') as HTMLElement
    expect(remoteSecBtn).not.toBeNull()
    await act(async () => {
      remoteSecBtn.click()
    })

    const remoteFolder = host.querySelector('[data-git-tree-id="remote:origin:remote-group"]') as HTMLElement
    if (remoteFolder) {
      await act(async () => {
        remoteFolder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }))
      })
      const deleteBtn = document.querySelector('[data-menu-key="delete-folder-branches"]')
      expect(deleteBtn).toBeNull()
    }
  })

  it('deletes all branches across nested subfolders once (preventing double submit) while skipping current branch', async () => {
    let resolveFirst!: (val: { ok: boolean; message: string }) => void
    const firstPromise = new Promise<{ ok: boolean; message: string }>((r) => {
      resolveFirst = r
    })
    const deleteBranch = jest
      .fn()
      .mockImplementationOnce(() => firstPromise)
      .mockResolvedValue({ ok: true, message: 'deleted' })
    jest.mocked(getGitDriver).mockReturnValue({ deleteBranch } as never)

    const nestedView: GitLogView = {
      ...mockView,
      head: 'feature/sub/current',
      branch: 'feature/sub/current',
      branches: [
        { name: 'feature/sub/current', current: true, tip: '1111111', upstream: '' },
        { name: 'feature/sub/a', current: false, tip: '2222222', upstream: '' },
        { name: 'feature/sub/deep/b', current: false, tip: '3333333', upstream: '' },
        { name: 'feature/top-c', current: false, tip: '4444444', upstream: '' },
      ],
    }
    const onRefresh = jest.fn(async () => {})

    await act(async () => {
      root.render(
        <NotificationProvider>
          <GitSidebar view={nestedView} selection={{ kind: 'all' }} width={250} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />
        </NotificationProvider>
      )
    })

    const rootFolder = host.querySelector('[data-git-tree-id="local:feature"]') as HTMLElement
    expect(rootFolder).not.toBeNull()
    await act(async () => {
      rootFolder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }))
    })

    // Right-clicking a folder offers Expand/Collapse All instead of single Expand group
    expect(document.querySelector('[data-menu-key="toggle-folder"]')).toBeNull()
    const toggleAllBtn = document.querySelector('[data-menu-key="toggle-folder-all"]') as HTMLElement | null
    expect(toggleAllBtn).not.toBeNull()
    expect(host.querySelector('[data-git-tree-id="local:feature/sub"]')).not.toBeNull()

    // Collapse all nested folders, then verify Expand All expands both root and nested folders again
    await act(async () => {
      toggleAllBtn!.click()
    })
    expect(host.querySelector('[data-git-tree-id="local:feature/sub"]')).toBeNull()

    await act(async () => {
      rootFolder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }))
    })
    const expandAllBtn = document.querySelector('[data-menu-key="toggle-folder-all"]') as HTMLElement
    await act(async () => {
      expandAllBtn.click()
    })
    expect(host.querySelector('[data-git-tree-id="local:feature/sub/deep"]')).not.toBeNull()

    await act(async () => {
      rootFolder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }))
    })

    const quotedEvents: Array<{ reference?: { kind?: string; folder?: string; title?: string }; prompt?: string }> = []
    const onAgentOpen = (evt: Event) => {
      quotedEvents.push((evt as CustomEvent).detail)
    }
    window.addEventListener('yggit:agent_open', onAgentOpen)
    const quoteFolderBtn = document.querySelector('[data-menu-key="quote-folder-to-agent"]') as HTMLElement
    expect(quoteFolderBtn).not.toBeNull()
    await act(async () => {
      quoteFolderBtn.click()
    })
    window.removeEventListener('yggit:agent_open', onAgentOpen)
    expect(quotedEvents).toHaveLength(1)
    expect(quotedEvents[0].reference?.kind).toBe('folder')
    expect(quotedEvents[0].reference?.folder).toBe('feature')
    expect(quotedEvents[0].prompt).toContain('feature/sub/a')
    expect(quotedEvents[0].prompt).toContain('feature/top-c')

    await act(async () => {
      rootFolder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }))
    })

    const deleteMenuBtn = document.querySelector('[data-menu-key="delete-folder-branches"]') as HTMLElement
    expect(deleteMenuBtn).not.toBeNull()
    expect(deleteMenuBtn.textContent).toContain('3')

    await act(async () => {
      deleteMenuBtn.click()
    })

    const confirmBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('3')) as HTMLButtonElement
    expect(confirmBtn).toBeDefined()

    // Rapid double-click must not launch duplicate deletion loop
    await act(async () => {
      confirmBtn.click()
      confirmBtn.click()
    })
    expect(deleteBranch).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveFirst({ ok: true, message: 'deleted' })
    })

    expect(deleteBranch).toHaveBeenCalledTimes(3)
    expect(deleteBranch).toHaveBeenCalledWith('/path/to/repo', 'feature/sub/a', true)
    expect(deleteBranch).toHaveBeenCalledWith('/path/to/repo', 'feature/sub/deep/b', true)
    expect(deleteBranch).toHaveBeenCalledWith('/path/to/repo', 'feature/top-c', true)
    expect(deleteBranch).not.toHaveBeenCalledWith('/path/to/repo', 'feature/sub/current', true)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })
})
