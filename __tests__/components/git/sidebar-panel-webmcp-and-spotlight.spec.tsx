/** @jest-environment jsdom */
import React, { act, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import type { ConfirmRequest } from '@/components/confirm/ConfirmProvider'
import { GitSidebar } from '@/components/git/GitSidebar'
import { useGitSidebarWebMcp } from '@/components/git/sidebar/useGitSidebarWebMcp'
import { projectTurnTools } from '@/lib/agent/project-turn-tools'
import { SpotlightProvider } from '@/lib/agent/spotlight-context'
import { getGitDriver } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const confirmMock = jest.fn<Promise<boolean>, [ConfirmRequest]>()
jest.mock('next/navigation', () => ({ usePathname: () => window.location.pathname, useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/components/confirm/ConfirmProvider', () => ({ useOptionalConfirm: () => confirmMock }))
jest.mock('@/components/i18n/LocaleProvider', () => ({ useT: () => (key: string) => key }))
jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}))

function createRichView(repo = '/private/alpha'): GitLogView {
  return {
    repo,
    displayPath: repo,
    branch: 'main',
    head: 'main',
    branches: [{ name: 'main', current: true, tip: '1'.repeat(40), upstream: 'origin/main' }],
    remotes: [{ name: 'origin/main', remote: 'origin', branch: 'main', tip: '1'.repeat(40) }],
    stashes: [{ name: 'stash@{0}', hash: 'a'.repeat(40), base: 'b'.repeat(40), date: '2026-12-03', subject: 'WIP feature changes' }],
    tags: [{ name: 'v1.2.0', tip: 'c'.repeat(40) }],
    worktrees: [
      { path: '/private/alpha', branch: 'main', head: '1'.repeat(40), current: true },
      { path: '/private/alpha-wt', branch: 'feat/wt', head: 'd'.repeat(40), current: false },
      { path: '/private/alpha-missing', branch: 'stale-wt', head: 'e'.repeat(40), current: false, prunable: true, prunableReason: 'gitdir file points to non-existent location' },
    ],
    submodules: [{ path: 'packages/shared-ui', repo: '/private/alpha/packages/shared-ui', hash: 'f'.repeat(40), describe: 'v0.9.1' }],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }
}

describe('Sidebar panel WebMCP tools and Spotlight annotations', () => {
  const registeredTools = new Map<string, WebMcpToolDefinition>()
  const openRepo = jest.fn()
  const switchWorktree = jest.fn()
  const refreshAfterStash = jest.fn(async () => {})
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    registeredTools.clear()
    openRepo.mockReset()
    switchWorktree.mockReset()
    refreshAfterStash.mockReset()
    confirmMock.mockReset()
    confirmMock.mockResolvedValue(true)
    localStorage.clear()
    window.history.replaceState(null, '', '/local/git/alpha')
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: {
        registerTool: (tool: WebMcpToolDefinition, { signal }: { signal: AbortSignal }) => {
          registeredTools.set(tool.name, tool)
          signal.addEventListener('abort', () => registeredTools.delete(tool.name), { once: true })
          return Promise.resolve()
        },
      },
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    localStorage.clear()
    jest.restoreAllMocks()
  })

  function Harness({ view }: { view: GitLogView }) {
    const mcp = useGitSidebarWebMcp({
      view,
      selection: { kind: 'all' },
      select: jest.fn(),
      openRepo,
      switchWorktree,
      historyBranches: [],
      setBranchFilter: async () => ({ ok: true }),
      cancelLocate: jest.fn(),
      refreshAfterStash,
    })
    useLayoutEffect(() => {
      // Allow ref synchronization
    }, [mcp])
    return (
      <GitSidebar
        view={view}
        selection={{ kind: 'all' }}
        onSelect={jest.fn()}
        onOpenRepo={openRepo}
        onSwitchWorktree={switchWorktree}
        controlsRef={mcp.sidebarControls}
        width={280}
      />
    )
  }

  async function renderHarness(view: GitLogView) {
    await act(async () => {
      root.render(
        <SpotlightProvider>
          <Harness view={view} />
        </SpotlightProvider>
      )
    })
  }

  it('exposes stash, tag, worktree, submodule, and mark tools to both WebMCP and built-in Agent', async () => {
    const view = createRichView()
    await renderHarness(view)

    const session = projectTurnTools('local', view.repo, false)
    const agentToolNames = new Set(session.definitions.map((t) => t.function.name))

    for (const expectedName of [
      'yggit_save_stash',
      'yggit_apply_stash',
      'yggit_pop_stash',
      'yggit_drop_stash',
      'yggit_edit_stash_message',
      'yggit_set_stash_hidden',
      'yggit_create_tag',
      'yggit_delete_tag',
      'yggit_set_tag_hidden',
      'yggit_switch_worktree',
      'yggit_create_worktree',
      'yggit_remove_worktree',
      'yggit_prune_worktrees',
      'yggit_open_submodule',
      'yggit_mark_sidebar_items',
      'yggit_select_sidebar_item',
      'yggit_filter_sidebar_section',
    ]) {
      expect(registeredTools.has(expectedName)).toBe(true)
      expect(agentToolNames.has(expectedName)).toBe(true)
    }
  })

  it('executes stash save, tag create/delete/hide, worktree switch/create/remove/prune, and submodule open cleanly', async () => {
    const view = createRichView()
    const driver = getGitDriver('local')
    const stashSpy = jest.spyOn(driver, 'stash').mockResolvedValue({ ok: true, message: 'Saved' })
    const createTagSpy = jest.spyOn(driver, 'createTag').mockResolvedValue({ ok: true, message: 'Tagged' })
    const deleteTagSpy = jest.spyOn(driver, 'deleteTag').mockResolvedValue({ ok: true, message: 'Deleted tag' })
    const addWtSpy = jest.spyOn(driver, 'addWorktree').mockResolvedValue({ ok: true, message: 'Added worktree' })
    const removeWtSpy = jest.spyOn(driver, 'removeWorktree').mockResolvedValue({ ok: true, message: 'Removed worktree' })
    const pruneWtSpy = jest.spyOn(driver, 'pruneWorktrees').mockResolvedValue({ ok: true, message: 'Pruned', count: 1 })

    await renderHarness(view)

    await expect(registeredTools.get('yggit_save_stash')!.execute({ message: 'WIP cleanup' })).resolves.toMatchObject({ ok: true, action: 'save' })
    expect(stashSpy).toHaveBeenCalledWith(view.repo, { action: 'save', message: 'WIP cleanup', paths: undefined })

    await expect(registeredTools.get('yggit_create_tag')!.execute({ name: 'v1.3.0', target: 'HEAD', message: 'Release' })).resolves.toMatchObject({
      ok: true,
      name: 'v1.3.0',
    })
    expect(createTagSpy).toHaveBeenCalledWith(view.repo, 'v1.3.0', { target: 'HEAD', message: 'Release' })

    await expect(registeredTools.get('yggit_delete_tag')!.execute({ name: 'v1.2.0' })).resolves.toMatchObject({ ok: true, name: 'v1.2.0' })
    expect(deleteTagSpy).toHaveBeenCalledWith(view.repo, 'v1.2.0', undefined)

    await expect(registeredTools.get('yggit_set_tag_hidden')!.execute({ name: 'v1.2.0', hidden: true })).resolves.toMatchObject({ ok: true, hidden: true })

    const wtList = (await registeredTools.get('yggit_list_sidebar_items')!.execute({ section: 'worktree' })) as {
      items: Array<{ id: string; branch: string; current?: boolean }>
    }
    const secondary = wtList.items.find((w) => w.branch === 'feat/wt')!
    const missing = wtList.items.find((w) => w.branch === 'stale-wt')!

    const switchRes = await registeredTools.get('yggit_switch_worktree')!.execute({ id: secondary.id })
    expect(switchRes).toMatchObject({ ok: true, status: 'accepted', branch: 'feat/wt' })
    expect(switchWorktree).toHaveBeenCalledWith('/private/alpha-wt')

    await expect(registeredTools.get('yggit_create_worktree')!.execute({ path: '../alpha-wt2', branch: 'feat/wt2' })).resolves.toMatchObject({
      ok: true,
      action: 'create_worktree',
    })
    expect(addWtSpy).toHaveBeenCalledWith(view.repo, '../alpha-wt2', 'feat/wt2')

    await expect(registeredTools.get('yggit_remove_worktree')!.execute({ id: secondary.id })).resolves.toMatchObject({
      ok: true,
      action: 'remove_worktree',
      branch: 'feat/wt',
    })
    expect(removeWtSpy).toHaveBeenCalledWith(view.repo, '/private/alpha-wt')

    await expect(registeredTools.get('yggit_prune_worktrees')!.execute({ ids: [missing.id] })).resolves.toMatchObject({ ok: true, count: 1 })
    expect(pruneWtSpy).toHaveBeenCalledWith(view.repo, ['/private/alpha-missing'])

    await expect(registeredTools.get('yggit_open_submodule')!.execute({ id: 'packages/shared-ui' })).resolves.toMatchObject({ ok: true, id: 'packages/shared-ui' })
    expect(openRepo).toHaveBeenCalledWith('/private/alpha/packages/shared-ui')
  })

  it('marks stash, tag, worktree, and submodule rows in GitSidebar with annotation badges and popovers', async () => {
    const view = createRichView()
    await renderHarness(view)

    const wtList = (await registeredTools.get('yggit_list_sidebar_items')!.execute({ section: 'worktree' })) as {
      items: Array<{ id: string; branch: string }>
    }
    const featWt = wtList.items.find((w) => w.branch === 'feat/wt')!

    let markResult: unknown
    await act(async () => {
      markResult = await registeredTools.get('yggit_mark_sidebar_items')!.execute({
        targets: [
          { section: 'stash', id: 'stash@{0}', role: 'primary', evidenceGrade: 'Fact', reason: 'Uncommitted hotfix stashed here' },
          { section: 'tag', id: 'v1.2.0', role: 'related', evidenceGrade: 'Derived', reason: 'Baseline release tag for hotfix' },
          { section: 'worktree', id: featWt.id, role: 'candidate', evidenceGrade: 'Hypothesis', reason: 'Parallel worktree touching auth' },
          { section: 'submodule', id: 'packages/shared-ui', role: 'related', evidenceGrade: 'Fact', reason: 'Updated UI package dependency' },
        ],
      })
    })

    // Host filesystem path must never leak in the WebMCP result payload
    expect(JSON.stringify(markResult)).not.toContain('/private/')
    expect(markResult).toMatchObject({ ok: true, count: 4 })

    // Sections expanded automatically and spotlit badges rendered on matching rows
    const spotlitRows = host.querySelectorAll('[data-sidebar-spotlit="true"]')
    expect(spotlitRows.length).toBe(4)

    // Clicking a badge reveals the diagnostic reason in AnnotationPopover
    const firstBadge = spotlitRows[0].querySelector('button[aria-label^="Agent Annotation"]') as HTMLButtonElement
    expect(firstBadge).not.toBeNull()
    await act(async () => {
      firstBadge.click()
    })
    expect(host.textContent).toContain('Uncommitted hotfix stashed here')

    // Clearing removes all sidebar marks
    await act(async () => {
      await registeredTools.get('yggit_mark_sidebar_items')!.execute({ targets: [] })
    })
    expect(host.querySelectorAll('[data-sidebar-spotlit="true"]').length).toBe(0)
  })
})
