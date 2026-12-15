/** @jest-environment jsdom */

import React, { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/local/git/github/octocat/repo',
}))

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { GitProjectMenu } from '@/components/git/GitProjectMenu'
import { buildProjectContextItems } from '@/components/git/project-menu/projectMenuContextItems'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { isDesktopApp } from '@/lib/desktop-bridge'
import type { GitProjectView } from '@/lib/git/types'

const t = ((key: string) => {
  if (key === 'git.project.openInNewTab') return 'Open in new tab'
  if (key === 'git.project.groupAction') return 'Actions'
  return key
}) as unknown as Parameters<typeof buildProjectContextItems>[0]['t']

const localProject: GitProjectView = {
  id: 'p1',
  name: 'ticket-janitor',
  group: 'AI',
  host: 'gitlab',
  localPath: '/Users/dev/ticket-janitor',
  httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/ai/ticket-janitor.git',
  local: true,
  remote: true,
  authorized: true,
}

const offlineLocalProject: GitProjectView = {
  id: 'p2',
  name: 'offline-repo',
  group: 'Local',
  host: 'local',
  localPath: '/Users/dev/offline-repo',
  httpsUrl: '',
  local: true,
  remote: false,
  authorized: false,
}

const unclonedGitLabProject: GitProjectView = {
  id: 'p3',
  name: 'uncloned-gitlab',
  group: 'Remote',
  host: 'gitlab',
  localPath: '',
  httpsUrl: 'https://git.inshopline.com/shopline/uncloned.git',
  local: false,
  remote: true,
  authorized: true,
}

describe('Project list context menu open-in-new-tab capability', () => {
  const originalOpen = window.open

  afterEach(() => {
    window.open = originalOpen
    delete (window as Window & { yggitDesktop?: unknown }).yggitDesktop
  })

  it('includes open-new-tab in Web mode and opens the canonical project route in _blank', () => {
    const openMock = jest.fn()
    window.open = openMock

    const items = buildProjectContextItems({
      project: localProject,
      isEdge: false,
      isDesktop: false,
      t,
      copyValue: jest.fn(),
      onEditLabel: jest.fn(),
      onOpenLocalFolder: jest.fn(),
      onRequestRemoveProject: jest.fn(),
      canRemove: true,
    })

    const newTabItem = items.find((item) => item.key === 'open-new-tab')
    expect(newTabItem).toBeDefined()
    expect(newTabItem?.label).toBe('Open in new tab')
    newTabItem?.onSelect?.()

    expect(openMock).toHaveBeenCalledTimes(1)
    expect(openMock).toHaveBeenCalledWith(
      'http://localhost/local/git/git.inshopline.com/shopline/center-1/website/ai/ticket-janitor?remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fcenter-1%2Fwebsite%2Fai%2Fticket-janitor.git',
      '_blank',
      'noopener,noreferrer'
    )
  })

  it('supports offline local repos and hides open-new-tab for uncloned GitLab repos', () => {
    const openMock = jest.fn()
    window.open = openMock

    const offlineItems = buildProjectContextItems({
      project: offlineLocalProject,
      isEdge: false,
      isDesktop: false,
      t,
      copyValue: jest.fn(),
      onEditLabel: jest.fn(),
      onOpenLocalFolder: jest.fn(),
      onRequestRemoveProject: jest.fn(),
      canRemove: false,
    })

    const offlineNewTab = offlineItems.find((item) => item.key === 'open-new-tab')
    expect(offlineNewTab).toBeDefined()
    offlineNewTab?.onSelect?.()
    expect(openMock).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/localhost\/local\/git\/l_/), '_blank', 'noopener,noreferrer')

    const unclonedItems = buildProjectContextItems({
      project: unclonedGitLabProject,
      isEdge: false,
      isDesktop: false,
      t,
      copyValue: jest.fn(),
      onEditLabel: jest.fn(),
      onOpenLocalFolder: jest.fn(),
      onRequestRemoveProject: jest.fn(),
      canRemove: false,
    })
    expect(unclonedItems.find((item) => item.key === 'open-new-tab')).toBeUndefined()
  })

  it('omits open-new-tab in Desktop APP mode via desktop bridge detection', () => {
    expect(isDesktopApp()).toBe(false)
    ;(window as Window & { yggitDesktop?: unknown }).yggitDesktop = {
      runtime: 'electron',
      serviceMode: 'app',
    }
    expect(isDesktopApp()).toBe(true)

    const items = buildProjectContextItems({
      project: localProject,
      isEdge: false,
      t,
      copyValue: jest.fn(),
      onEditLabel: jest.fn(),
      onOpenLocalFolder: jest.fn(),
      onRequestRemoveProject: jest.fn(),
      canRemove: true,
    })

    expect(items.find((item) => item.key === 'open-new-tab')).toBeUndefined()
  })

  it('does not dismiss portal FloatingMenu on capture pointerdown before click fires open-new-tab in GitProjectMenu', async () => {
    const openMock = jest.fn()
    window.open = openMock

    const container = document.createElement('div')
    document.body.appendChild(container)
    let root: Root | null = null
    const anchorRef = createRef<HTMLButtonElement>()
    const onClose = jest.fn()

    await act(async () => {
      root = createRoot(container)
      root.render(
        <LocaleProvider initialLocale="en">
          <NotificationProvider>
            <ConfirmProvider>
              <div>
                <button ref={anchorRef} type="button">
                  Switcher
                </button>
                <GitProjectMenu
                  open
                  anchorRef={anchorRef}
                  currentPath=""
                  projects={[localProject]}
                  folders={['AI']}
                  busy={false}
                  onClose={onClose}
                  onShow={jest.fn()}
                  onOpen={jest.fn()}
                  onAddLocal={jest.fn()}
                  onAddRemote={jest.fn(async () => '')}
                  onClone={jest.fn(async () => '')}
                  onCreateFolder={jest.fn(async () => '')}
                  onDeleteFolder={jest.fn(async () => ({ error: '' }))}
                  onMoveProject={jest.fn(async () => '')}
                />
              </div>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const projectRow = container.querySelector('[data-project-nav-key="project:p1"]')
    expect(projectRow).not.toBeNull()

    await act(async () => {
      projectRow!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }))
    })

    const newTabBtn = document.body.querySelector<HTMLButtonElement>('[data-menu-key="open-new-tab"]')
    expect(newTabBtn).not.toBeNull()

    // Simulate real browser capture pointerdown -> click sequence inside FloatingMenu portal
    const PointerCtor = window.PointerEvent ?? window.MouseEvent
    await act(async () => {
      newTabBtn!.dispatchEvent(new PointerCtor('pointerdown', { bubbles: true, cancelable: true }))
    })

    // Menu button must still be mounted after pointerdown so click runs cleanly
    expect(document.body.querySelector('[data-menu-key="open-new-tab"]')).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => {
      newTabBtn!.click()
    })

    expect(openMock).toHaveBeenCalledTimes(1)
    expect(openMock).toHaveBeenCalledWith(
      'http://localhost/local/git/git.inshopline.com/shopline/center-1/website/ai/ticket-janitor?remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fcenter-1%2Fwebsite%2Fai%2Fticket-janitor.git',
      '_blank',
      'noopener,noreferrer'
    )

    await act(async () => {
      root?.unmount()
    })
    container.remove()
  })

  it('hides remove-project when right-clicking the currently open project', () => {
    const baseOpts = {
      project: localProject,
      isEdge: false,
      isDesktop: false,
      t,
      copyValue: jest.fn(),
      onEditLabel: jest.fn(),
      onOpenLocalFolder: jest.fn(),
      onRequestRemoveProject: jest.fn(),
      canRemove: true,
    }

    const inactiveItems = buildProjectContextItems({ ...baseOpts, isCurrentProject: false })
    expect(inactiveItems.find((i) => i.key === 'remove-project')).toBeDefined()

    const currentItems = buildProjectContextItems({ ...baseOpts, isCurrentProject: true })
    expect(currentItems.find((i) => i.key === 'remove-project')).toBeUndefined()
    expect(currentItems.find((i) => i.key === 'open-new-tab')).toBeDefined()
  })

  it('opens and focuses project search on Cmd+F even when rendered outside GitLogPage (e.g. Workdesk)', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    let root: Root | null = null
    const anchorRef = createRef<HTMLButtonElement>()

    await act(async () => {
      root = createRoot(container)
      root.render(
        <LocaleProvider initialLocale="en">
          <NotificationProvider>
            <ConfirmProvider>
              <div>
                <button ref={anchorRef} type="button">
                  Switcher
                </button>
                <GitProjectMenu
                  open
                  activeWorkdesk
                  anchorRef={anchorRef}
                  currentPath=""
                  projects={[localProject]}
                  folders={['AI']}
                  busy={false}
                  onClose={jest.fn()}
                  onShow={jest.fn()}
                  onOpen={jest.fn()}
                  onAddLocal={jest.fn()}
                  onAddRemote={jest.fn(async () => '')}
                  onClone={jest.fn(async () => '')}
                  onCreateFolder={jest.fn(async () => '')}
                  onDeleteFolder={jest.fn(async () => ({ error: '' }))}
                  onMoveProject={jest.fn(async () => '')}
                />
              </div>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    // Initially search dropdown input is closed
    expect(document.body.querySelector('[data-git-search-dropdown] input')).toBeNull()

    const findEvent = new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true, cancelable: true })
    await act(async () => {
      window.dispatchEvent(findEvent)
      await new Promise((resolve) => setTimeout(resolve, 60))
    })

    expect(findEvent.defaultPrevented).toBe(true)
    const searchInput = document.body.querySelector<HTMLInputElement>('[data-git-search-dropdown] input')
    expect(searchInput).not.toBeNull()
    expect(document.activeElement).toBe(searchInput)

    await act(async () => {
      root?.unmount()
    })
    container.remove()
  })
})
