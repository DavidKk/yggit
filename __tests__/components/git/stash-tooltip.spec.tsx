/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { GitSidebar } from '@/components/git/GitSidebar'
import { StashRow } from '@/components/git/graph/GraphSpecialRows'
import { formatStashTimestamp, StashTooltipContent } from '@/components/git/sidebar/StashTooltipContent'
import type { graphScene } from '@/lib/git/graph-scene'
import type { GitLogView, GitStash } from '@/lib/git/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('next/navigation', () => ({ usePathname: () => '/local/git/alpha', useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}))

describe('Stash hover Tooltip with full name and creation time', () => {
  const sampleStash: GitStash = {
    name: 'stash@{0}',
    hash: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
    base: '1'.repeat(40),
    date: '2026-12-03T02:45:12.000Z',
    subject: 'WIP on feature/long-branch-name: preserve authentication token refresh retries',
  }

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: jest.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })),
    })
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('formats creation timestamp with both exact local time and relative label', () => {
    const formatted = formatStashTimestamp(sampleStash.date, 'en')
    expect(formatted).toContain('2026')
    expect(formatted).toContain('·')
    expect(formatStashTimestamp('', 'en')).toBe('')
  })

  it('displays full stash name and creation time in Tooltip when hovering a sidebar stash row', async () => {
    const view: GitLogView = {
      repo: '/private/alpha',
      displayPath: '~/alpha',
      branch: 'main',
      head: 'main',
      branches: [{ name: 'main', current: true, tip: '1'.repeat(40), upstream: '' }],
      remotes: [],
      tags: [],
      stashes: [sampleStash],
      worktrees: [{ path: '/private/alpha', branch: 'main', head: '1'.repeat(40), current: true }],
      submodules: [],
      commits: [],
      hasMore: false,
      marks: {},
      worktree: null,
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(<GitSidebar view={view} selection={{ kind: 'all' }} onSelect={jest.fn()} onOpenRepo={jest.fn()} width={280} />)
      })

      const stashSectionBtn = host.querySelector<HTMLButtonElement>('[data-git-tree-id="section:stash"]')
      expect(stashSectionBtn).not.toBeNull()
      await act(async () => {
        stashSectionBtn!.click()
      })

      const stashRow = host.querySelector<HTMLElement>('[data-sidebar-item-key="stash:stash@{0}"]')
      expect(stashRow).not.toBeNull()
      expect(stashRow?.getAttribute('title')).toBeNull()

      await act(async () => {
        stashRow!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        stashRow!.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
      })

      const tooltip = document.body.querySelector('[role="tooltip"]')
      expect(tooltip).not.toBeNull()
      expect(tooltip?.textContent).toContain(sampleStash.subject)
      expect(tooltip?.textContent).toContain('stash@{0}')
      expect(tooltip?.textContent).toContain('a1b2c3d')
      expect(tooltip?.textContent).toContain(formatStashTimestamp(sampleStash.date, 'en'))
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('displays full stash name and creation time in Tooltip when hovering a graph StashRow', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const fakeScene = {
      stashPoints: new Map([[sampleStash.hash, { lane: 0, color: 0 }]]),
    } as unknown as ReturnType<typeof graphScene>

    try {
      await act(async () => {
        root.render(
          <ul>
            <StashRow stash={sampleStash} scene={fakeScene} findNeedle="" contextMenu={null} columns="80px 40px 1fr" setContextMenu={jest.fn()} />
          </ul>
        )
      })

      const label = host.querySelector<HTMLElement>('[data-git-commit-hash] span.truncate')
      expect(label).not.toBeNull()
      expect(label?.getAttribute('title')).toBeNull()

      await act(async () => {
        label!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        label!.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
      })

      const tooltip = document.body.querySelector('[role="tooltip"]')
      expect(tooltip).not.toBeNull()
      expect(tooltip?.textContent).toContain(sampleStash.subject)
      expect(tooltip?.textContent).toContain('stash@{0}')
      expect(tooltip?.textContent).toContain(formatStashTimestamp(sampleStash.date, 'en'))
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('renders StashTooltipContent safely even when stash has no date or subject', async () => {
    const minimalStash: GitStash = { name: 'stash@{2}', hash: '', base: '', date: '', subject: '' }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(<StashTooltipContent stash={minimalStash} />)
      })
      expect(host.textContent).toContain('stash@{2}')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
