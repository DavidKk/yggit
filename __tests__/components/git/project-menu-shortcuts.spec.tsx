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

  it('navigates matching search results with ArrowUp/ArrowDown and opens on Enter while focused inside search input', async () => {
    const onOpenTarget = jest.fn()
    const onCloneProject = jest.fn()
    const searchProjects: GitProjectView[] = [
      {
        id: 's1',
        name: 'layout-scripts-sline',
        group: '个人项目',
        host: 'gitlab',
        localPath: '/repos/layout-scripts-sline',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: false,
      },
      {
        id: 's2',
        name: 'sline-theme-editor',
        group: '个人项目',
        host: 'gitlab',
        localPath: '/repos/sline-theme-editor',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: false,
      },
    ]

    function SearchHarness() {
      const panelRef = useRef<HTMLDivElement>(null)
      const [query, setQuery] = useState('')
      const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ 个人项目: true })
      const listed = searchProjects.filter((p) => p.name.includes(query.trim().toLowerCase()))
      const { highlightedKey } = useProjectMenuShortcuts({
        open: true,
        busy: false,
        modalOpen: false,
        suppressListNav: false,
        query,
        visibleFolders: ['个人项目'],
        openGroups,
        setOpenGroups,
        listed,
        listedTemporary: [],
        temporaryExpanded: false,
        panelRef,
        onShow: jest.fn(),
        onClose: jest.fn(),
        onAddLocal: jest.fn(),
        onOpenAddRemote: jest.fn(),
        onOpenImportGroup: jest.fn(),
        onOpenCreateFolder: jest.fn(),
        onActivateWorkdesk: jest.fn(),
        onOpenTarget,
        onCloneProject,
      })
      return (
        <div ref={panelRef} data-highlighted={highlightedKey || ''}>
          <div data-git-search-dropdown="">
            <input data-testid="search-input" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
      )
    }

    await act(async () => {
      root.render(<SearchHarness />)
    })

    const el = () => host.firstElementChild as HTMLElement
    const searchInput = host.querySelector('[data-testid="search-input"]') as HTMLInputElement

    // Simulate typing "sline" in search box
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(searchInput, 'sline')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // Auto-highlights the first matching project
    expect(el().dataset.highlighted).toBe('project:s1')

    // ArrowDown moves cleanly to second project (skipping folder header)
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:s2')

    // ArrowUp moves back to first project
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:s1')

    // ArrowDown again selects second project, Enter opens it
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onOpenTarget).toHaveBeenCalledWith('/repos/sline-theme-editor')
  })

  it('supports Finder-style type-ahead jump to first matching project, cycling, and auto-expanding collapsed folders without focus outlines', async () => {
    const onOpenTarget = jest.fn()
    const projects: GitProjectView[] = [
      {
        id: 'p-z',
        name: 'zeta-tools',
        group: 'Backend',
        host: 'gitlab',
        localPath: '/repos/zeta-tools',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: false,
      },
      {
        id: 'p-a1',
        name: 'admin',
        group: 'Backend',
        host: 'gitlab',
        localPath: '/repos/admin',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: false,
      },
      {
        id: 'p-a2',
        name: 'api-gateway',
        group: 'Backend',
        host: 'gitlab',
        localPath: '/repos/api-gateway',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: false,
      },
      {
        id: 'p-t1',
        name: 'ticket-janitor',
        group: 'CollapsedGroup',
        host: 'gitlab',
        localPath: '/repos/ticket-janitor',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: false,
      },
    ]

    function TypeAheadHarness() {
      const panelRef = useRef<HTMLDivElement>(null)
      const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
        Backend: true,
        CollapsedGroup: false,
      })
      const { highlightedKey } = useProjectMenuShortcuts({
        open: true,
        busy: false,
        modalOpen: false,
        suppressListNav: false,
        query: '',
        visibleFolders: ['Backend', 'CollapsedGroup'],
        openGroups,
        setOpenGroups,
        listed: projects,
        listedTemporary: [],
        temporaryExpanded: false,
        panelRef,
        onShow: jest.fn(),
        onClose: jest.fn(),
        onAddLocal: jest.fn(),
        onOpenAddRemote: jest.fn(),
        onOpenImportGroup: jest.fn(),
        onOpenCreateFolder: jest.fn(),
        onActivateWorkdesk: jest.fn(),
        onOpenTarget,
        onCloneProject: jest.fn(),
      })
      return (
        <div ref={panelRef} data-highlighted={highlightedKey || ''} data-collapsed-expanded={String(openGroups.CollapsedGroup !== false)}>
          {projects
            .filter((p) => openGroups[p.group] !== false)
            .map((p) => (
              <div key={p.id} data-project-nav-key={`project:${p.id}`}>
                <button type="button" data-testid={`btn-${p.id}`} className="outline-none focus-visible:ring-0">
                  {p.name}
                </button>
              </div>
            ))}
        </div>
      )
    }

    await act(async () => {
      root.render(<TypeAheadHarness />)
    })

    const el = () => host.firstElementChild as HTMLElement

    // Typing 'a' without Cmd+F immediately highlights & focuses the first 'a*' project (admin)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:p-a1')
    expect((document.activeElement as HTMLElement)?.dataset.testid).toBe('btn-p-a1')

    // Pressing 'a' again cycles to the next 'a*' project (api-gateway)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    })
    expect(el().dataset.highlighted).toBe('project:p-a2')
    expect((document.activeElement as HTMLElement)?.dataset.testid).toBe('btn-p-a2')

    // Unmatched single char waits cleanly; pressing 't' jumps to 'ticket-janitor' inside collapsed folder & expands it
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }))
    })
    expect(el().dataset.collapsedExpanded).toBe('true')
    expect(el().dataset.highlighted).toBe('project:p-t1')
    expect((document.activeElement as HTMLElement)?.dataset.testid).toBe('btn-p-t1')

    // Pressing Enter opens the focused match
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onOpenTarget).toHaveBeenCalledWith('/repos/ticket-janitor')
  })
})
