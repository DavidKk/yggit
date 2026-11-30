/** @jest-environment jsdom */
import React, { act, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useWorktreeShortcuts } from '@/components/git/commit-panel/useWorktreeShortcuts'
import { branchShortcutLabels, handleWorktreeFileStageShortcut, matchBranchShortcut, matchWorktreeShortcut, worktreeShortcutLabels } from '@/components/git/gitShortcuts'
import { useSidebarShortcuts } from '@/components/git/sidebar/useSidebarShortcuts'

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

describe('Branch & Worktree shortcuts', () => {
  it('formats platform shortcut labels and matches chords using event.code safely across dead keys', () => {
    expect(branchShortcutLabels(true)).toEqual({
      createBranch: '⌘B',
      locateCurrentBranch: '⌥⌘B',
      addRemote: '⌥⌘R',
      addWorktree: '⌥⌘W',
      search: '⌘F',
      checkout: '⌘↵',
    })
    expect(branchShortcutLabels(false)).toEqual({
      createBranch: 'Ctrl+B',
      locateCurrentBranch: 'Ctrl+Alt+B',
      addRemote: 'Ctrl+Alt+R',
      addWorktree: 'Ctrl+Alt+W',
      search: 'Ctrl+F',
      checkout: 'Ctrl+Enter',
    })

    expect(worktreeShortcutLabels(true)).toEqual({
      stageAll: '⌥⌘S',
      unstageAll: '⌥⌘U',
      focusCommitMessage: '⌥⌘M',
      toggleLayout: '⌥⌘V',
      aiCompose: '⌥⌘G',
      search: '⌘F',
      submit: '⌘↵',
    })
    expect(worktreeShortcutLabels(false)).toEqual({
      stageAll: 'Ctrl+Alt+S',
      unstageAll: 'Ctrl+Alt+U',
      focusCommitMessage: 'Ctrl+Alt+M',
      toggleLayout: 'Ctrl+Alt+V',
      aiCompose: 'Ctrl+Alt+G',
      search: 'Ctrl+F',
      submit: 'Ctrl+Enter',
    })

    expect(matchBranchShortcut({ key: 'b', code: 'KeyB', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 66 })).toBe('createBranch')
    // macOS Option+Cmd dead-key characters in event.key must still resolve by event.code
    expect(matchBranchShortcut({ key: '∫', code: 'KeyB', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 66 })).toBe(
      'locateCurrentBranch'
    )
    expect(matchBranchShortcut({ key: '®', code: 'KeyR', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 82 })).toBe('addRemote')
    expect(matchBranchShortcut({ key: '∑', code: 'KeyW', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 87 })).toBe('addWorktree')

    expect(matchWorktreeShortcut({ key: 'ß', code: 'KeyS', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 83 })).toBe('stageAll')
    expect(matchWorktreeShortcut({ key: '¨', code: 'KeyU', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 85 })).toBe('unstageAll')
    expect(matchWorktreeShortcut({ key: 'µ', code: 'KeyM', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 77 })).toBe(
      'focusCommitMessage'
    )
    expect(matchWorktreeShortcut({ key: '√', code: 'KeyV', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 86 })).toBe('toggleLayout')
    expect(matchWorktreeShortcut({ key: '©', code: 'KeyG', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, isComposing: false, keyCode: 71 })).toBe('aiCompose')
  })

  it('triggers sidebar shortcuts, guards editable/xterm focus, and navigates sidebar items vertically', async () => {
    const onCreateBranch = jest.fn()
    const onLocateCurrentBranch = jest.fn()
    const onAddRemote = jest.fn()
    const onAddWorktree = jest.fn()

    function SidebarHarness() {
      const asideRef = useRef<HTMLElement>(null)
      const { handleSidebarKeyDown } = useSidebarShortcuts({
        asideRef,
        onCreateBranch,
        onLocateCurrentBranch,
        onAddRemote,
        onAddWorktree,
      })

      return (
        <div>
          <aside ref={asideRef} data-git-sidebar data-git-tree-root onKeyDown={handleSidebarKeyDown}>
            <button type="button" data-git-tree-id="section:local">
              Local
            </button>
            <div role="treeitem" aria-selected={false} tabIndex={0} data-git-sidebar-branch="main">
              main
            </div>
            <div role="treeitem" aria-selected={false} tabIndex={0} data-git-sidebar-branch="feat/ui">
              feat/ui
            </div>
          </aside>
          <input data-testid="plain-input" />
          <div className="xterm">
            <input data-testid="term-input" />
          </div>
        </div>
      )
    }

    await act(async () => {
      root.render(<SidebarHarness />)
    })

    // Terminal focus blocks shortcuts
    const termInput = host.querySelector('[data-testid="term-input"]') as HTMLInputElement
    termInput.focus()
    await act(async () => {
      termInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', metaKey: true, bubbles: true, cancelable: true }))
    })
    expect(onCreateBranch).not.toHaveBeenCalled()

    // Editable input blocks Cmd+B
    const plainInput = host.querySelector('[data-testid="plain-input"]') as HTMLInputElement
    plainInput.focus()
    await act(async () => {
      plainInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', metaKey: true, bubbles: true, cancelable: true }))
    })
    expect(onCreateBranch).not.toHaveBeenCalled()

    // Document-level triggers work cleanly
    ;(document.activeElement as HTMLElement | null)?.blur()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', metaKey: true, bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', metaKey: true, altKey: true, bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }))
    })
    expect(onCreateBranch).toHaveBeenCalledTimes(1)
    expect(onLocateCurrentBranch).toHaveBeenCalledTimes(1)
    expect(onAddRemote).toHaveBeenCalledTimes(1)
    expect(onAddWorktree).toHaveBeenCalledTimes(1)

    // ArrowDown / ArrowUp / End / Home move focus through visible tree items
    const sectionBtn = host.querySelector('button[data-git-tree-id="section:local"]') as HTMLButtonElement
    const mainRow = host.querySelector('[data-git-sidebar-branch="main"]') as HTMLElement
    const featRow = host.querySelector('[data-git-sidebar-branch="feat/ui"]') as HTMLElement

    sectionBtn.focus()
    expect(document.activeElement).toBe(sectionBtn)

    await act(async () => {
      sectionBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(mainRow)

    await act(async () => {
      mainRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(featRow)

    await act(async () => {
      featRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(mainRow)

    await act(async () => {
      mainRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(sectionBtn)
  })

  it('triggers worktree shortcuts, navigates file rows, and stages/unstages focused files with Cmd/Ctrl+Enter', async () => {
    const onStageAll = jest.fn()
    const onUnstageAll = jest.fn()
    const onFocusCommitMessage = jest.fn()
    const onToggleLayout = jest.fn()
    const onAiCompose = jest.fn()
    const onStageFile = jest.fn()
    const onUnstageFile = jest.fn()

    function WorktreeHarness() {
      const panelRef = useRef<HTMLElement>(null)
      const { handlePanelKeyDown } = useWorktreeShortcuts({
        panelRef,
        isWorktree: true,
        hasUnstagedFiles: true,
        hasStagedFiles: true,
        onStageAll,
        onUnstageAll,
        onFocusCommitMessage,
        onToggleLayout,
        onAiCompose,
      })

      return (
        <aside ref={panelRef} data-git-tree-root onKeyDown={handlePanelKeyDown}>
          <button type="button" data-section-toggle="unstaged">
            Unstaged
          </button>
          <div data-git-file-path="src/a.ts">
            <button
              type="button"
              onKeyDown={(e) =>
                handleWorktreeFileStageShortcut(e, {
                  path: 'src/a.ts',
                  isWorktree: true,
                  isStagedSection: false,
                  onStage: onStageFile,
                  onUnstage: onUnstageFile,
                })
              }
            >
              a.ts
            </button>
          </div>
          <div data-git-file-path="src/b.ts">
            <button
              type="button"
              onKeyDown={(e) =>
                handleWorktreeFileStageShortcut(e, {
                  path: 'src/b.ts',
                  isWorktree: true,
                  isStagedSection: true,
                  onStage: onStageFile,
                  onUnstage: onUnstageFile,
                })
              }
            >
              b.ts
            </button>
          </div>
        </aside>
      )
    }

    await act(async () => {
      root.render(<WorktreeHarness />)
    })

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, altKey: true, bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', code: 'KeyU', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', metaKey: true, altKey: true, bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', metaKey: true, altKey: true, bubbles: true, cancelable: true }))
    })
    expect(onStageAll).toHaveBeenCalledTimes(1)
    expect(onUnstageAll).toHaveBeenCalledTimes(1)
    expect(onFocusCommitMessage).toHaveBeenCalledTimes(1)
    expect(onToggleLayout).toHaveBeenCalledTimes(1)
    expect(onAiCompose).toHaveBeenCalledTimes(1)

    const toggleBtn = host.querySelector('button[data-section-toggle="unstaged"]') as HTMLButtonElement
    const fileABtn = host.querySelector('[data-git-file-path="src/a.ts"] > button') as HTMLButtonElement
    const fileBBtn = host.querySelector('[data-git-file-path="src/b.ts"] > button') as HTMLButtonElement

    toggleBtn.focus()
    await act(async () => {
      toggleBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(fileABtn)

    await act(async () => {
      fileABtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }))
    })
    expect(onStageFile).toHaveBeenCalledWith('src/a.ts')

    await act(async () => {
      fileABtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(fileBBtn)

    await act(async () => {
      fileBBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    expect(onUnstageFile).toHaveBeenCalledWith('src/b.ts')
  })
})
