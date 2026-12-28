/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// @ts-expect-error act flag for jest jsdom
globalThis.IS_REACT_ACT_ENVIRONMENT = true

import { GitSidebar } from '@/components/git/GitSidebar'
import { sidebarRowStateClass } from '@/components/git/sidebar/sidebarUtils'
import { getDriverMode, getGitDriver, useGitDriver } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}))

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: jest.fn(() => 'local'),
  getGitDriver: jest.fn(() => ({})),
  useGitDriver: jest.fn(() => ({ mode: 'local', isEdge: false, isLocal: true })),
}))

jest.mock('@/lib/git/ui-prefs', () => {
  const real = jest.requireActual<typeof import('@/lib/git/ui-prefs')>('@/lib/git/ui-prefs')
  const openWithWorktree = { local: true, remote: false, stash: false, tag: false, worktree: true, submodule: false }
  const setter = jest.fn()
  return {
    ...real,
    useGitUiReady: () => true,
    useGitUiPref: (_key: string, fallback: unknown) => {
      if (fallback && typeof fallback === 'object' && 'worktree' in fallback) {
        return [openWithWorktree, setter]
      }
      return [fallback, setter]
    },
  }
})

describe('GitSidebar worktree switching', () => {
  let host: HTMLDivElement
  let root: Root

  const baseView: GitLogView = {
    repo: '/repo/main',
    displayPath: '/repo/main',
    head: 'main',
    branch: 'main',
    branches: [{ name: 'main', upstream: '', current: true, tip: '1111111111111111111111111111111111111111' }],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [
      { path: '/repo/main', head: '1111111111111111111111111111111111111111', branch: 'main', current: true },
      { path: '/tmp/wt-r1', head: '2222222222222222222222222222222222222222', branch: 'feature/r1', current: false },
      {
        path: '/tmp/wt-gone',
        head: '3333333333333333333333333333333333333333',
        branch: 'feature/gone',
        current: false,
        prunable: true,
        prunableReason: 'gitdir file points to non-existent location',
      },
    ],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    jest.mocked(getDriverMode).mockReturnValue('local')
    jest.mocked(useGitDriver).mockReturnValue({ mode: 'local', isEdge: false, isLocal: true } as never)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    jest.clearAllMocks()
  })

  it('selects worktree on single click and switches cleanly on double click, action icon, or context menu in Local mode', async () => {
    const originalFetch = globalThis.fetch
    const fetchMock = jest.fn().mockResolvedValue({ ok: true } as Response)
    Object.assign(globalThis, { fetch: fetchMock })
    try {
      const onSelect = jest.fn()
      const onOpenRepo = jest.fn()
      const onSwitchWorktree = jest.fn()

      await act(async () => {
        root.render(<GitSidebar view={baseView} selection={{ kind: 'all' }} width={260} onSelect={onSelect} onOpenRepo={onOpenRepo} onSwitchWorktree={onSwitchWorktree} />)
      })

      const worktreeRows = Array.from(host.querySelectorAll('[role="treeitem"]')).filter(
        (el) => el.getAttribute('title')?.includes('/tmp/wt-') || el.getAttribute('title')?.includes('/repo/main')
      )
      const wtR1Row = worktreeRows.find((el) => el.textContent?.trim() === 'feature/r1') as HTMLElement | undefined
      const wtGoneRow = worktreeRows.find((el) => el.textContent?.trim() === 'feature/gone') as HTMLElement | undefined
      const wtMainRow = worktreeRows.find((el) => el.getAttribute('title')?.includes('/repo/main')) as HTMLElement | undefined

      expect(wtR1Row).toBeDefined()
      expect(wtGoneRow).toBeDefined()
      expect(wtMainRow).toBeDefined()
      // Worktree rows display branch names and prunable shows an interactive recovery button without folder/switch actions
      expect(wtMainRow?.textContent?.trim()).toBe('main')
      expect(wtR1Row?.textContent?.trim()).toBe('feature/r1')
      expect(wtGoneRow?.textContent?.trim()).toBe('feature/gone')
      expect(wtGoneRow?.querySelector('svg')).not.toBeNull()
      expect(wtGoneRow?.querySelector('button[aria-label*="git.operations.missingWorktreeAction"]')).not.toBeNull()
      expect(wtGoneRow?.querySelector('button[aria-label*="git.operations.openFolder"]')).toBeNull()
      expect(wtGoneRow?.querySelector('button[aria-label="git.operations.openWorktree"]')).toBeNull()
      expect(wtMainRow?.querySelector('button[aria-label="git.operations.exitWorktree"]')).toBeNull()

      // Hover action buttons on non-current worktree: clickable Open Folder + Switch Workspace
      const folderBtn = wtR1Row!.querySelector('button[aria-label*="git.operations.openFolder"]') as HTMLButtonElement | null
      const switchBtn = wtR1Row!.querySelector('button[aria-label="git.operations.openWorktree"]') as HTMLButtonElement | null
      expect(folderBtn).not.toBeNull()
      expect(folderBtn?.getAttribute('aria-label')).toContain('/tmp/wt-r1')
      expect(switchBtn).not.toBeNull()

      // Clicking the folder button opens the worktree path via /api/reveal without selecting or switching
      await act(async () => {
        folderBtn!.click()
      })
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/reveal',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ path: '/tmp/wt-r1', reveal: false }),
        })
      )
      expect(onSelect).not.toHaveBeenCalled()
      expect(onSwitchWorktree).not.toHaveBeenCalled()

      // Clicking the switch icon button switches directly to the linked worktree without selecting first
      await act(async () => {
        switchBtn!.click()
      })
      expect(onSwitchWorktree).toHaveBeenCalledWith('/tmp/wt-r1')
      expect(onSelect).not.toHaveBeenCalled()

      // Single click on non-current worktree only selects/locates without switching
      onSwitchWorktree.mockClear()
      await act(async () => {
        wtR1Row!.click()
      })
      expect(onSelect).toHaveBeenCalledWith({ kind: 'worktree', path: '/tmp/wt-r1' })
      expect(onSwitchWorktree).not.toHaveBeenCalled()
      expect(onOpenRepo).not.toHaveBeenCalled()

      // Double click switches directly to the linked worktree
      await act(async () => {
        wtR1Row!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      })
      expect(onSwitchWorktree).toHaveBeenCalledWith('/tmp/wt-r1')

      await act(async () => {
        wtMainRow!.click()
      })
      expect(onSelect).toHaveBeenCalledWith({ kind: 'worktree', path: '/repo/main' })
      // Current worktree still exposes Open Folder button (not Switch button)
      expect(wtMainRow!.querySelector('button[aria-label*="git.operations.openFolder"]')).not.toBeNull()
      expect(wtMainRow!.querySelector('button[aria-label="git.operations.openWorktree"]')).toBeNull()

      // Prunable worktree cannot switch even on double click
      onSelect.mockClear()
      onSwitchWorktree.mockClear()
      await act(async () => {
        wtGoneRow!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      })
      expect(onSwitchWorktree).not.toHaveBeenCalled()
      expect(onOpenRepo).not.toHaveBeenCalled()

      // Right-click on switchable worktree exposes categorized actions (workspace ops, locate view, agent, and copy group submenu)
      await act(async () => {
        wtR1Row!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }))
      })
      const openWorktreeBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.openWorktree'))
      const openFolderCtxBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.openFolder'))
      const locateBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.diff.locateInGraph'))
      const quoteBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.quoteWorktreeToAgent'))
      const copyGroupBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.groupCopy'))
      expect(openWorktreeBtn).toBeDefined()
      expect(openFolderCtxBtn).toBeDefined()
      expect(locateBtn).toBeDefined()
      expect(quoteBtn).toBeDefined()
      expect(copyGroupBtn).toBeDefined()
      const ctxMenu = document.body.querySelector('[data-git-floating-menu]')
      expect(ctxMenu?.querySelectorAll('[role="separator"]').length).toBeGreaterThanOrEqual(3)

      await act(async () => {
        openWorktreeBtn!.click()
      })
      expect(onSwitchWorktree).toHaveBeenCalledWith('/tmp/wt-r1')
    } finally {
      Object.assign(globalThis, { fetch: originalFetch })
    }
  })

  it('allows permission-checked worktree switching without host folder open button in Edge mode', async () => {
    jest.mocked(getDriverMode).mockReturnValue('edge')
    jest.mocked(useGitDriver).mockReturnValue({ mode: 'edge', isEdge: true, isLocal: false } as never)

    const onSelect = jest.fn()
    const onOpenRepo = jest.fn()
    const onSwitchWorktree = jest.fn()

    await act(async () => {
      root.render(<GitSidebar view={baseView} selection={{ kind: 'all' }} width={260} onSelect={onSelect} onOpenRepo={onOpenRepo} onSwitchWorktree={onSwitchWorktree} />)
    })

    const wtR1Row = Array.from(host.querySelectorAll('[role="treeitem"]')).find((el) => el.textContent?.trim() === 'feature/r1') as HTMLElement | undefined
    expect(wtR1Row).toBeDefined()
    expect(wtR1Row?.querySelector('button[aria-label*="openFolder"]')).toBeNull()
    expect(wtR1Row?.querySelector('button[aria-label="git.operations.openWorktree"]')).not.toBeNull()

    await act(async () => {
      wtR1Row!.click()
      wtR1Row!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(onSwitchWorktree).toHaveBeenCalledWith('/tmp/wt-r1')
    expect(onOpenRepo).not.toHaveBeenCalled()
    expect(onSelect).toHaveBeenCalledWith({ kind: 'worktree', path: '/tmp/wt-r1' })
  })

  it('shows Exit Worktree button and context menu action on active linked worktree to return to main worktree', async () => {
    const onSelect = jest.fn()
    const onSwitchWorktree = jest.fn()
    const linkedActiveView: GitLogView = {
      ...baseView,
      repo: '/tmp/wt-r1',
      head: 'feature/r1',
      branch: 'feature/r1',
      worktrees: baseView.worktrees.map((w) => ({ ...w, current: w.path === '/tmp/wt-r1' })),
    }

    await act(async () => {
      root.render(<GitSidebar view={linkedActiveView} selection={{ kind: 'all' }} width={260} onSelect={onSelect} onOpenRepo={jest.fn()} onSwitchWorktree={onSwitchWorktree} />)
    })

    const worktreeRows = Array.from(host.querySelectorAll('[role="treeitem"]')).filter(
      (el) => el.getAttribute('title')?.includes('/tmp/wt-') || el.getAttribute('title')?.includes('/repo/main')
    )
    const wtMainRow = worktreeRows.find((el) => el.getAttribute('title')?.includes('/repo/main')) as HTMLElement | undefined
    const wtR1Row = worktreeRows.find((el) => el.getAttribute('title')?.includes('/tmp/wt-r1')) as HTMLElement | undefined
    expect(wtMainRow?.querySelector('button[aria-label="git.operations.openWorktree"]')).not.toBeNull()
    expect(wtMainRow?.querySelector('button[aria-label="git.operations.exitWorktree"]')).toBeNull()

    const exitBtn = wtR1Row?.querySelector('button[aria-label="git.operations.exitWorktree"]') as HTMLButtonElement | null
    expect(exitBtn).not.toBeNull()
    await act(async () => {
      exitBtn!.click()
    })
    expect(onSwitchWorktree).toHaveBeenCalledWith('/repo/main')
    expect(onSelect).not.toHaveBeenCalled()

    onSwitchWorktree.mockClear()
    await act(async () => {
      wtR1Row!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }))
    })
    const exitCtxBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.exitWorktree'))
    expect(exitCtxBtn).toBeDefined()
    await act(async () => {
      exitCtxBtn!.click()
    })
    expect(onSwitchWorktree).toHaveBeenCalledWith('/repo/main')
  })

  it('uses distinct semantic tokens for hover, current, selected, and combined states', () => {
    const idle = sidebarRowStateClass({ current: false, active: false })
    const currentOnly = sidebarRowStateClass({ current: true, active: false })
    const selectedOnly = sidebarRowStateClass({ current: false, active: true })
    const currentAndSelected = sidebarRowStateClass({ current: true, active: true })

    expect(idle).toContain('hover:bg-[var(--overlay-06)]')
    expect(idle).not.toContain('--accent')
    expect(currentOnly).toContain('var(--ok)')
    expect(selectedOnly).toContain('--focus-contrast')
    expect(selectedOnly).not.toContain('var(--ok)')
    expect(currentAndSelected).toContain('var(--ok)')
    expect(currentAndSelected).toContain('text-ok')
    expect(currentAndSelected).not.toContain('--focus-contrast')

    const spotlitSelected = sidebarRowStateClass({ current: false, active: true, spotlit: 'primary' })
    const spotlitIdle = sidebarRowStateClass({ current: false, active: false, spotlit: 'secondary' })
    const spotlitCurrentSelected = sidebarRowStateClass({ current: true, active: true, spotlit: 'primary' })

    // Spotlit rows keep text, border, and background within the --accent family (never blue text on green bg)
    expect(spotlitSelected).toContain('text-accent')
    expect(spotlitSelected).toContain('--accent')
    expect(spotlitSelected).not.toContain('text-focus-contrast')
    expect(spotlitIdle).toContain('text-accent')
    expect(spotlitIdle).not.toContain('text-focus-contrast')
    expect(spotlitCurrentSelected).toContain('var(--ok)')
    expect(spotlitCurrentSelected).toContain('text-accent')
    expect(spotlitCurrentSelected).not.toContain('text-focus-contrast')
  })

  it('shows header prune button only when missing worktrees exist in Local mode and supports re-link, single removal, and batch prune modals', async () => {
    const repairWorktree = jest.fn(async () => ({ ok: true, message: 'repaired', path: '/tmp/wt-gone-moved' }))
    const removeWorktree = jest.fn(async () => ({ ok: true, message: 'removed' }))
    const pruneWorktrees = jest.fn(async () => ({ ok: true, message: 'pruned', count: 1 }))
    jest.mocked(getGitDriver).mockReturnValue({ repairWorktree, removeWorktree, pruneWorktrees } as never)

    const onRefresh = jest.fn(async () => {})
    const originalFetch = globalThis.fetch
    Object.assign(globalThis, {
      fetch: jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, path: '/tmp/wt-gone-moved' }) } as Response),
    })

    try {
      // 1. Clean repo (no prunable worktrees) must NOT show header cleanup button
      const cleanView: GitLogView = {
        ...baseView,
        worktrees: baseView.worktrees.filter((w) => !w.prunable),
      }
      await act(async () => {
        root.render(<GitSidebar view={cleanView} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />)
      })
      expect(host.querySelector('button[aria-label*="git.operations.pruneWorktreesAction"]')).toBeNull()

      // 2. Repo with multiple prunable worktrees shows header cleanup button; modal defaults all checked & allows unchecking items
      const multiMissingView: GitLogView = {
        ...baseView,
        worktrees: [...baseView.worktrees, { path: '/tmp/wt-gone-2', head: '4444444444444444444444444444444444444444', branch: 'feature/gone-2', current: false, prunable: true }],
      }
      await act(async () => {
        root.render(<GitSidebar view={multiMissingView} selection={{ kind: 'all' }} width={260} onSelect={jest.fn()} onOpenRepo={jest.fn()} onRefresh={onRefresh} />)
      })
      const pruneHeaderBtn = host.querySelector('button[aria-label*="git.operations.pruneWorktreesAction"]') as HTMLButtonElement | null
      expect(pruneHeaderBtn).not.toBeNull()
      await act(async () => {
        pruneHeaderBtn!.click()
      })
      const allCheckboxes = Array.from(document.body.querySelectorAll('[role="dialog"] input[type="checkbox"]')) as HTMLInputElement[]
      const selectAllBox = allCheckboxes[0]!
      const itemBoxes = allCheckboxes.slice(1)
      expect(selectAllBox.checked).toBe(true)
      expect(itemBoxes).toHaveLength(2)
      expect(itemBoxes.every((box) => box.checked)).toBe(true)

      // Toggle select all off -> confirm becomes disabled; toggle back on -> all selected
      await act(async () => {
        selectAllBox.click()
      })
      const confirmPruneBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('git.operations.pruneWorktreesConfirmBtn')
      ) as HTMLButtonElement
      expect(confirmPruneBtn.disabled).toBe(true)
      await act(async () => {
        selectAllBox.click()
      })
      expect(confirmPruneBtn.disabled).toBe(false)

      // Uncheck the second missing worktree so only the first is pruned
      await act(async () => {
        itemBoxes[1]!.click()
      })
      await act(async () => {
        confirmPruneBtn.click()
      })
      expect(pruneWorktrees).toHaveBeenCalledWith('/repo/main', ['/tmp/wt-gone'])
      expect(onRefresh).toHaveBeenCalledTimes(1)

      // 3. Clicking missing warning icon opens recovery modal: Remove Record removes only this entry
      const goneBtn = host.querySelector('button[aria-label*="git.operations.missingWorktreeAction"]') as HTMLButtonElement | null
      expect(goneBtn).not.toBeNull()
      await act(async () => {
        goneBtn!.click()
      })
      const removeRecordBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.missingWorktreeRemove')) as
        HTMLButtonElement | undefined
      expect(removeRecordBtn).toBeDefined()
      await act(async () => {
        removeRecordBtn!.click()
      })
      expect(removeWorktree).toHaveBeenCalledWith('/repo/main', '/tmp/wt-gone')
      expect(onRefresh).toHaveBeenCalledTimes(2)

      // 4. Double-clicking prunable row opens recovery modal: Re-link picks folder via /api/pick and calls repairWorktree
      const wtGoneRow = Array.from(host.querySelectorAll('[role="treeitem"]')).find((el) => el.textContent?.trim() === 'feature/gone') as HTMLElement
      await act(async () => {
        wtGoneRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      })
      const relinkBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.includes('git.operations.missingWorktreeRelink')) as
        HTMLButtonElement | undefined
      expect(relinkBtn).toBeDefined()
      await act(async () => {
        relinkBtn!.click()
      })
      expect(repairWorktree).toHaveBeenCalledWith('/repo/main', '/tmp/wt-gone', '/tmp/wt-gone-moved')
      expect(onRefresh).toHaveBeenCalledTimes(3)
    } finally {
      Object.assign(globalThis, { fetch: originalFetch })
    }
  })
})
