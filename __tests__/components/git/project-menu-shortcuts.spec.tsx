/** @jest-environment jsdom */
import React, { act, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { matchProjectMenuShortcut, projectMenuShortcutLabels } from '@/components/git/project-menu/projectMenuShortcuts'
import { useProjectMenuShortcuts } from '@/components/git/project-menu/useProjectMenuShortcuts'
import type { GitProjectView } from '@/lib/git/types'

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

describe('Project menu shortcuts', () => {
  it('formats platform shortcut labels and matches chords using event.code safely across dead keys', () => {
    expect(projectMenuShortcutLabels(true)).toEqual({
      toggleMenu: '⌘K',
      openLocal: '⌘O',
      addRemote: '⌘⇧O',
      importGroup: '⌥⌘O',
      createFolder: '⌥⌘N',
      search: '⌘F',
    })
    expect(projectMenuShortcutLabels(false)).toEqual({
      toggleMenu: 'Ctrl+K',
      openLocal: 'Ctrl+O',
      addRemote: 'Ctrl+Shift+O',
      importGroup: 'Ctrl+Alt+O',
      createFolder: 'Ctrl+Alt+N',
      search: 'Ctrl+F',
    })

    expect(matchProjectMenuShortcut({ key: 'k', code: 'KeyK', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })).toBe('toggleMenu')
    expect(matchProjectMenuShortcut({ key: 'o', code: 'KeyO', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })).toBe('openLocal')
    expect(matchProjectMenuShortcut({ key: 'O', code: 'KeyO', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false })).toBe('importGroup')
    // macOS Option+Cmd+O / Option+Cmd+N may emit 'ø' / '˜' in event.key; event.code still matches cleanly
    expect(matchProjectMenuShortcut({ key: 'ø', code: 'KeyO', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false })).toBe('importGroup')
    expect(matchProjectMenuShortcut({ key: '˜', code: 'KeyN', metaKey: true, ctrlKey: false, altKey: true, shiftKey: false })).toBe('createFolder')
    expect(matchProjectMenuShortcut({ key: 'O', code: 'KeyO', metaKey: false, ctrlKey: true, altKey: false, shiftKey: true })).toBe('addRemote')
  })

  it('triggers global actions and supports Arrow/Enter list navigation in Project Menu', async () => {
    const onAddLocal = jest.fn()
    const onOpenAddRemote = jest.fn()
    const onOpenImportGroup = jest.fn()
    const onOpenCreateFolder = jest.fn()
    const onActivateWorkdesk = jest.fn()
    const onOpenTarget = jest.fn()
    const onCloneProject = jest.fn()

    const projects: GitProjectView[] = [
      {
        id: 'p1',
        name: 'alpha',
        group: 'Work',
        host: 'github',
        localPath: '/repos/alpha',
        httpsUrl: 'https://github.com/org/alpha.git',
        local: true,
        remote: true,
        authorized: true,
      },
      {
        id: 'p2',
        name: 'beta',
        group: 'Work',
        host: 'github',
        localPath: '',
        httpsUrl: '',
        local: false,
        remote: false,
        authorized: false,
      },
    ]

    function Harness() {
      const [open, setOpen] = useState(false)
      const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ Work: true })
      const panelRef = useRef<HTMLDivElement>(null)
      const { highlightedKey } = useProjectMenuShortcuts({
        open,
        busy: false,
        modalOpen: false,
        suppressListNav: false,
        query: '',
        visibleFolders: ['Work'],
        openGroups,
        setOpenGroups,
        listed: projects,
        listedTemporary: [],
        temporaryExpanded: true,
        panelRef,
        onShow: () => setOpen(true),
        onClose: () => setOpen(false),
        onAddLocal,
        onOpenAddRemote,
        onOpenImportGroup,
        onOpenCreateFolder,
        onActivateWorkdesk,
        onOpenTarget,
        onCloneProject,
      })
      return (
        <div ref={panelRef} data-open={String(open)} data-highlighted={highlightedKey || ''} data-work-expanded={String(openGroups.Work !== false)}>
          <div className="xterm">
            <input data-testid="terminal-input" />
          </div>
        </div>
      )
    }

    await act(async () => {
      root.render(<Harness />)
    })

    const el = () => host.firstElementChild as HTMLElement

    // Cmd+O opens local project directly
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', metaKey: true, bubbles: true }))
    })
    expect(onAddLocal).toHaveBeenCalledTimes(1)

    // Chords inside xterm terminal are ignored
    const xtermInput = host.querySelector('[data-testid="terminal-input"]') as HTMLElement
    await act(async () => {
      xtermInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true }))
    })
    expect(onAddLocal).toHaveBeenCalledTimes(1)

    // Cmd+Shift+O / Opt+Cmd+O / Opt+Cmd+N open menu & respective forms
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'O', code: 'KeyO', metaKey: true, shiftKey: true, bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ø', code: 'KeyO', metaKey: true, altKey: true, bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '˜', code: 'KeyN', metaKey: true, altKey: true, bubbles: true }))
    })
    expect(onOpenAddRemote).toHaveBeenCalledTimes(1)
    expect(onOpenImportGroup).toHaveBeenCalledTimes(1)
    expect(onOpenCreateFolder).toHaveBeenCalledTimes(1)
    expect(el().dataset.open).toBe('true')

    // ArrowDown: workdesk -> folder:Work -> p1 -> p2, then Enter triggers clone for p2 (no target)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('workdesk')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('folder:Work')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:p1')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:p2')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onCloneProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }))

    // ArrowLeft collapses folder & highlights folder:Work; ArrowRight re-expands; ArrowDown selects p1 & Enter opens it
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:p1')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    })
    expect(el().dataset.workExpanded).toBe('false')
    expect(el().dataset.highlighted).toBe('folder:Work')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(el().dataset.workExpanded).toBe('true')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:p1')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onOpenTarget).toHaveBeenCalledWith('/repos/alpha')

    // Cmd+K toggles closed
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: true, bubbles: true }))
    })
    expect(el().dataset.open).toBe('false')
  })
})
