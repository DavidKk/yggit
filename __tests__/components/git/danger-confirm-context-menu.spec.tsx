/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider, useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useCommitPanelContextMenus } from '@/components/git/commit-panel/useCommitPanelContextMenus'
import { FloatingMenu } from '@/components/git/FloatingMenu'
import { buildCommitContextItems } from '@/components/git/graph/graphContextItems'
import { useGitBranchActions } from '@/components/git/hooks/useGitBranchActions'
import { useBranchContextMenu } from '@/components/git/sidebar/useBranchContextMenu'
import { useSidebarContextMenus } from '@/components/git/sidebar/useSidebarContextMenus'
import type { FloatingMenuItem } from '@/lib/git/branch-context-menu'
import { DEFAULT_CONTEXT_MENU_CONFIG } from '@/lib/git/context-menu-config'
import { getGitDriver } from '@/lib/git/driver'
import type { GitCommit, GitLogView } from '@/lib/git/types'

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
  jest.clearAllMocks()
})

const mockCommit: GitCommit = {
  hash: 'abcdef1234567890abcdef1234567890abcdef12',
  short: 'abcdef1',
  subject: 'feat: test commit',
  author: 'Tester',
  date: '2026-12-02',
  parents: ['1234567'],
  refs: ['feat/test'],
}

const mockView: GitLogView = {
  repo: '/repo/demo',
  displayPath: 'demo',
  head: 'main',
  branch: 'main',
  branches: [
    { name: 'main', current: true, tip: mockCommit.hash, upstream: 'origin/main' },
    { name: 'feat/test', current: false, tip: mockCommit.hash, upstream: '' },
  ],
  remotes: [{ name: 'origin/main', remote: 'origin', branch: 'main', tip: mockCommit.hash }],
  remoteSources: [{ name: 'origin', url: 'https://github.com/org/demo.git' }],
  tags: [{ name: 'v1.0.0', tip: mockCommit.hash }],
  stashes: [{ name: 'stash@{0}', subject: 'WIP stash', hash: '9999999', base: mockCommit.hash, date: '2026-12-02' }],
  worktrees: [],
  submodules: [],
  commits: [mockCommit],
  hasMore: false,
  marks: {},
  worktree: null,
}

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

async function clickCancelButton() {
  const btn = document.body.querySelector<HTMLButtonElement>('[role="dialog"] button:not([data-modal-initial="confirm"])')
  expect(btn).not.toBeNull()
  await act(async () => {
    btn?.click()
  })
}

async function clickConfirmButton() {
  const btn = document.body.querySelector<HTMLButtonElement>('[role="dialog"] [data-modal-initial="confirm"]')
  expect(btn).not.toBeNull()
  await act(async () => {
    btn?.click()
  })
}

async function triggerAndOpenModal(trigger: () => unknown): Promise<{ done: Promise<void> | undefined }> {
  let done: Promise<void> | undefined
  await act(async () => {
    done = trigger() as Promise<void> | undefined
  })
  return { done }
}

describe('Danger context menu single-click -> confirm modal flow', () => {
  it('executes dangerous FloatingMenu items on the first click without inline click-twice state', async () => {
    const onSelect = jest.fn()
    const onClose = jest.fn()

    await act(async () => {
      root.render(
        <FloatingMenu
          anchor={{ x: 20, y: 20 }}
          ariaLabel="Branch actions"
          color="var(--accent)"
          onClose={onClose}
          items={[
            {
              key: 'delete-branch',
              label: 'Delete branch (feat/test)',
              danger: true,
              onSelect,
            },
          ]}
        />
      )
    })

    const btn = document.body.querySelector<HTMLButtonElement>('[data-menu-key="delete-branch"]')
    expect(btn).not.toBeNull()
    expect(btn?.textContent).toContain('Delete branch (feat/test)')

    await act(async () => {
      btn?.click()
    })

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('prompts once with Confirm modal for delete-branch, reset, revert, delete-tag, drop-stash, remove-remote, undo-commit, and restore-file', async () => {
    const deleteBranch = jest.fn(async () => ({ ok: true, message: 'Deleted' }))
    const reset = jest.fn(async () => ({ ok: true, message: 'Reset ok' }))
    const revert = jest.fn(async () => ({ ok: true, message: 'Reverted' }))
    const deleteTag = jest.fn(async () => ({ ok: true, message: 'Tag deleted' }))
    const stash = jest.fn(async () => ({ ok: true, message: 'Stash dropped' }))
    const removeRemote = jest.fn(async () => ({ ok: true, message: 'Remote removed' }))
    const undo = jest.fn(async () => ({ ok: true, message: 'Undone' }))
    const restoreFile = jest.fn(async () => ({ ok: true, message: 'Restored' }))

    jest.mocked(getGitDriver).mockReturnValue({
      deleteBranch,
      reset,
      revert,
      deleteTag,
      stash,
      removeRemote,
      undo,
      restoreFile,
    } as unknown as ReturnType<typeof getGitDriver>)

    const notify = { success: jest.fn(), error: jest.fn(), info: jest.fn() }
    let menuItems: FloatingMenuItem[] = []
    let branchApi!: ReturnType<typeof useGitBranchActions>
    let openBranchMenu!: ReturnType<typeof useBranchContextMenu>
    let sidebarMenus!: ReturnType<typeof useSidebarContextMenus>
    let commitMenus!: ReturnType<typeof useCommitPanelContextMenus>
    let confirmFn: ReturnType<typeof useOptionalConfirm> = null

    function Harness() {
      confirmFn = useOptionalConfirm()
      branchApi = useGitBranchActions({
        view: mockView,
        loadRef: { current: jest.fn(async () => {}) },
        notification: notify,
        setBusy: jest.fn(),
        setProgressStage: jest.fn(),
        setRenameModal: jest.fn(),
        setCreateBranchModal: jest.fn(),
      })

      openBranchMenu = useBranchContextMenu({
        view: mockView,
        isEdge: false,
        contextConfig: DEFAULT_CONTEXT_MENU_CONFIG,
        notify,
        onDeleteBranch: branchApi.handleDeleteBranch,
        setSetUpstreamBranch: jest.fn(),
        setPinnedBranches: jest.fn(),
        pinnedBranches: [],
        setHiddenBranches: jest.fn(),
        hiddenBranches: [],
        onSelect: jest.fn(),
        setContextMenu: (m) => {
          menuItems = m?.items || []
        },
      })

      sidebarMenus = useSidebarContextMenus({
        view: mockView,
        soloRemote: null,
        hiddenRemotes: [],
        openRemotes: {},
        setOpenRemotes: jest.fn(),
        remoteDefault: false,
        toggleFolder: jest.fn(),
        setContextMenu: (m) => {
          menuItems = m?.items || []
        },
        setHiddenStashes: jest.fn(),
        copyValue: jest.fn(),
        setDeleteFolderModal: jest.fn(),
        setEditRemoteState: jest.fn(),
        notify,
      })

      commitMenus = useCommitPanelContextMenus({
        repo: mockView.repo,
        commit: mockCommit,
        isWorktree: false,
        changedFiles: [],
        openPaths: new Set(),
        toggleFolder: jest.fn(),
        handleStage: jest.fn(),
        handleUnstage: jest.fn(),
        handleDiscard: jest.fn(),
        handleIgnore: jest.fn(),
        handleCreatePatch: jest.fn(),
        reloadDiff: jest.fn(),
        onSelect: jest.fn(),
        setNewFileDialog: jest.fn(),
        setContextMenu: (m) => {
          menuItems = m?.items || []
        },
        notify,
      })

      return null
    }

    await act(async () => {
      root.render(
        <ConfirmProvider>
          <Harness />
        </ConfirmProvider>
      )
    })

    const fakeEvent = { preventDefault: jest.fn(), stopPropagation: jest.fn(), clientX: 10, clientY: 10 } as unknown as React.MouseEvent

    // 1. Delete branch: single call opens Confirm modal; cancel skips, confirm deletes
    await act(async () => {
      openBranchMenu(fakeEvent, { name: 'feat/test', path: 'feat/test', current: false, tip: mockCommit.hash, upstream: '' }, 'local')
    })
    const deleteBranchItem = findMenuItem(menuItems, 'delete-branch')
    expect(deleteBranchItem).toBeDefined()
    const cancelDelete = await triggerAndOpenModal(() => deleteBranchItem?.onSelect?.())
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    expect(deleteBranch).not.toHaveBeenCalled()
    await clickCancelButton()
    await act(async () => {
      await cancelDelete.done
    })
    expect(deleteBranch).not.toHaveBeenCalled()

    const confirmDelete = await triggerAndOpenModal(() => deleteBranchItem?.onSelect?.())
    await clickConfirmButton()
    await act(async () => {
      await confirmDelete.done
    })
    expect(deleteBranch).toHaveBeenCalledWith('/repo/demo', 'feat/test')

    // Branch panel context menu must NOT leak commit/rollback/reset operations
    expect(findMenuItem(menuItems, 'menu-commit-group')).toBeUndefined()
    expect(findMenuItem(menuItems, 'menu-rollback-group')).toBeUndefined()
    expect(findMenuItem(menuItems, 'reset-soft')).toBeUndefined()
    expect(findMenuItem(menuItems, 'revert-commit')).toBeUndefined()

    // 2. Log commit context menu: Reset soft & Revert commit require single Confirm modal
    const logCommitItems = buildCommitContextItems({
      commit: mockCommit,
      branchNames: ['feat/test'],
      target: 'commit',
      repo: '/repo/demo',
      remoteNames: [],
      worktreeBranches: ['main'],
      currentBranch: 'main',
      contextConfig: DEFAULT_CONTEXT_MENU_CONFIG,
      t: ((k: string) => k) as never,
      notify,
      confirmModal: confirmFn,
    })
    const resetSoftItem = findMenuItem(logCommitItems, 'reset-soft')
    const resetSoft = await triggerAndOpenModal(() => resetSoftItem?.onSelect?.())
    expect(reset).not.toHaveBeenCalled()
    await clickConfirmButton()
    await act(async () => {
      await resetSoft.done
    })
    expect(reset).toHaveBeenCalledWith('/repo/demo', mockCommit.hash, 'soft')

    const revertItem = findMenuItem(logCommitItems, 'revert-commit')
    const revertRun = await triggerAndOpenModal(() => revertItem?.onSelect?.())
    expect(revert).not.toHaveBeenCalled()
    await clickConfirmButton()
    await act(async () => {
      await revertRun.done
    })
    expect(revert).toHaveBeenCalledWith('/repo/demo', mockCommit.hash)

    // 3. Delete tag requires Confirm modal
    await act(async () => {
      sidebarMenus.handleTagContextMenu(fakeEvent, { name: 'v1.0.0', tip: mockCommit.hash })
    })
    const deleteTagItem = findMenuItem(menuItems, 'delete-tag')
    const deleteTagRun = await triggerAndOpenModal(() => deleteTagItem?.onSelect?.())
    expect(deleteTag).not.toHaveBeenCalled()
    await clickConfirmButton()
    await act(async () => {
      await deleteTagRun.done
    })
    expect(deleteTag).toHaveBeenCalledWith('/repo/demo', 'v1.0.0')

    // 4. Drop stash requires Confirm modal
    await act(async () => {
      sidebarMenus.handleStashContextMenu(fakeEvent, mockView.stashes[0])
    })
    const dropStashItem = findMenuItem(menuItems, 'drop-stash')
    const dropStashRun = await triggerAndOpenModal(() => dropStashItem?.onSelect?.())
    expect(stash).not.toHaveBeenCalled()
    await clickConfirmButton()
    await act(async () => {
      await dropStashRun.done
    })
    expect(stash).toHaveBeenCalledWith('/repo/demo', { action: 'drop', index: 0, message: undefined })

    // 5. Remove remote requires Confirm modal
    await act(async () => {
      sidebarMenus.handleRemoteGroupContextMenu(fakeEvent, { source: 'origin', count: 1, tree: [] })
    })
    const removeRemoteItem = findMenuItem(menuItems, 'remove-remote')
    const removeRemoteRun = await triggerAndOpenModal(() => removeRemoteItem?.onSelect?.())
    expect(removeRemote).not.toHaveBeenCalled()
    await clickConfirmButton()
    await act(async () => {
      await removeRemoteRun.done
    })
    expect(removeRemote).toHaveBeenCalledWith('/repo/demo', 'origin')

    // 6. Undo commit in graph context menu requires Confirm modal
    const commitMenuItems = buildCommitContextItems({
      commit: mockCommit,
      branchNames: ['main'],
      target: 'commit',
      repo: mockView.repo,
      remoteNames: ['origin'],
      worktreeBranches: [],
      contextConfig: DEFAULT_CONTEXT_MENU_CONFIG,
      t: ((key: string) => key) as never,
      notify,
      headCommitHash: mockCommit.hash,
      confirmModal: confirmFn,
    })
    const undoCommitItem = findMenuItem(commitMenuItems, 'undo-commit')
    expect(undoCommitItem?.danger).toBe(true)
    const undoRun = await triggerAndOpenModal(() => undoCommitItem?.onSelect?.())
    expect(undo).not.toHaveBeenCalled()
    await clickConfirmButton()
    await act(async () => {
      await undoRun.done
    })
    expect(undo).toHaveBeenCalledWith('/repo/demo')

    // 7. Restore file from commit in commit panel requires Confirm modal
    await act(async () => {
      commitMenus.handleFileContextMenu(fakeEvent, 'src/app.ts', 'app.ts', 'M')
    })
    const restoreFileItem = findMenuItem(menuItems, 'restore-file')
    expect(restoreFileItem?.danger).toBe(true)
    const restoreRun = await triggerAndOpenModal(() => restoreFileItem?.onSelect?.())
    expect(restoreFile).not.toHaveBeenCalled()
    await clickConfirmButton()
    await act(async () => {
      await restoreRun.done
    })
    expect(restoreFile).toHaveBeenCalledWith('/repo/demo', mockCommit.hash, 'src/app.ts')

    // 8. Delete local branch blocked by diverged upstream prompts second force-delete confirm and retries with force=true
    deleteBranch.mockClear()
    deleteBranch
      .mockRejectedValueOnce(
        new Error(
          "警告：并未删除分支 'feat/upstream-diverged'，虽然它已经合并到 HEAD，然而却尚未被合并到分支 'refs/remotes/origin/feat/upstream-diverged'\n错误：分支 'feat/upstream-diverged' 没有完全合并"
        )
      )
      .mockResolvedValueOnce({ ok: true, message: 'force deleted' })

    await act(async () => {
      openBranchMenu(fakeEvent, { name: 'feat/upstream-diverged', path: 'feat/upstream-diverged', current: false, tip: mockCommit.hash, upstream: '' }, 'local')
    })
    const deleteDivergedItem = findMenuItem(menuItems, 'delete-branch')
    const deleteDivergedRun = await triggerAndOpenModal(() => deleteDivergedItem?.onSelect?.())
    // First modal: confirm standard delete
    await clickConfirmButton()
    // Second modal opens asking to force delete (-D)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    await clickConfirmButton()
    await act(async () => {
      await deleteDivergedRun.done
    })
    expect(deleteBranch).toHaveBeenNthCalledWith(1, '/repo/demo', 'feat/upstream-diverged')
    expect(deleteBranch).toHaveBeenNthCalledWith(2, '/repo/demo', 'feat/upstream-diverged', true)
  })

  it('refreshes the panel after deleting a branch with runWithGraphRollback and force fallback', async () => {
    const deleteBranch = jest
      .fn()
      .mockRejectedValueOnce(new Error("error: The branch 'feat/rollback-sync' is not fully merged."))
      .mockResolvedValueOnce({ ok: true, message: 'force deleted' })
    const onRefresh = jest.fn(async () => {})
    const runWithGraphRollback = jest.fn(async (_updater: unknown, execute: () => Promise<unknown>) => {
      await execute()
      return true
    })
    ;(getGitDriver as jest.Mock).mockReturnValue({ deleteBranch })

    let api!: ReturnType<typeof useGitBranchActions>
    function Harness() {
      api = useGitBranchActions({
        view: mockView,
        loadRef: { current: jest.fn(async () => {}) },
        onRefresh,
        notification: { success: jest.fn(), error: jest.fn() },
        setBusy: jest.fn(),
        setProgressStage: jest.fn(),
        setRenameModal: jest.fn(),
        setCreateBranchModal: jest.fn(),
        runWithGraphRollback: runWithGraphRollback as never,
      })
      return null
    }

    await act(async () => {
      root.render(
        <ConfirmProvider>
          <Harness />
        </ConfirmProvider>
      )
    })

    const run = await triggerAndOpenModal(() => api.handleDeleteBranch('feat/rollback-sync'))
    await clickConfirmButton()
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    await clickConfirmButton()
    await act(async () => {
      await run.done
    })

    expect(deleteBranch).toHaveBeenNthCalledWith(2, '/repo/demo', 'feat/rollback-sync', true)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })
})
