/** @jest-environment jsdom */
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { GitLogHeader } from '@/components/git/log-page/GitLogHeader'
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell'
import type { GitLogView, GitProjectView } from '@/lib/git/types'

let mockPathname = '/git'

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }),
}))

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
  useLocaleCode: () => 'en',
}))

let mockSessionState = {
  authEnabled: false,
  user: null as null | { id: string; username: string; displayName: string; role: 'admin' | 'developer' | 'viewer'; source: 'builtin' | 'external'; permissions?: string[] },
  needsSetup: false,
}

jest.mock('@/components/auth/AuthSessionProvider', () => ({
  useAuthSession: () => ({ session: mockSessionState, logout: jest.fn() }),
}))

jest.mock('@/components/downloads/DownloadCenter', () => ({
  DownloadCenter: () => null,
}))

jest.mock('@/components/layout/CanIUseBadge', () => ({
  CanIUseBadge: () => <span data-testid="caniuse-stub" />,
}))

jest.mock('@/components/theme/ThemeSwitcher', () => ({
  ThemeSwitcher: () => <span data-testid="theme-stub" />,
}))

jest.mock('@/components/i18n/LocaleSwitcher', () => ({
  LocaleSwitcher: () => <span data-testid="locale-stub" />,
}))

jest.mock('@/components/confirm/ConfirmProvider', () => ({
  useConfirm: () => jest.fn(),
  useOptionalConfirm: () => jest.fn(),
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}))

jest.mock('@/components/layout/useWorkspaceLogsWebMcp', () => ({
  useWorkspaceLogsWebMcp: jest.fn(),
}))

jest.mock('@/components/git/agent/AgentWorkspace', () => ({
  AgentWorkspace: () => (
    <aside data-agent-sidebar="" role="region" aria-label="Yggi">
      <div data-agent-header="">Yggi Header</div>
    </aside>
  ),
}))

jest.mock('@/components/git/agent/GitAgentBar', () => ({
  GitAgentBar: () => null,
}))

jest.mock('@/components/git/agent/spotlight/AgentSpotlightNavigator', () => ({
  AgentSpotlightNavigator: () => null,
}))

jest.mock('@/components/git/EdgeGitAuthModal', () => ({
  EdgeGitAuthModal: () => null,
}))

jest.mock('@/components/git/GitToolbar', () => ({
  GitToolbar: () => <div data-testid="toolbar-stub" />,
}))

jest.mock('@/lib/agent/agent-context', () => ({
  useAgent: () => ({ dockMode: 'collapsed', setDockMode: jest.fn(), isProcessing: false }),
  useOptionalAgent: () => ({ dockMode: 'collapsed', setDockMode: jest.fn(), isProcessing: false }),
}))

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  mockPathname = '/git'
  mockSessionState = { authEnabled: false, user: null, needsSetup: false }
  window.history.replaceState(null, '', '/git')
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  window.history.replaceState(null, '', '/')
  host.remove()
})

const EDGE_PROJECTS: GitProjectView[] = [
  {
    id: 'remote:github:org/demo',
    name: 'demo',
    group: 'Work',
    host: 'github',
    localPath: '',
    httpsUrl: 'https://github.com/org/demo.git',
    local: false,
    remote: true,
    authorized: true,
  },
]

const EMPTY_REF = { current: null }

function Harness() {
  const [menuOpen, setMenuOpen] = useState(false)
  const view: GitLogView = {
    repo: 'remote:github:org/demo',
    displayPath: 'org/demo',
    head: 'main',
    branch: 'main',
    branches: [],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits: [],
    hasMore: false,
    worktree: null,
    marks: {},
  }

  return (
    <WorkspaceHeaderProvider>
      <WorkspaceShell header={<WorkspaceHeader />}>
        <GitLogHeader
          inWorkspace
          view={view}
          viewRef={{ current: view }}
          busy={false}
          picking={false}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          closeMenu={() => setMenuOpen(false)}
          anchorRef={EMPTY_REF}
          projectFindRef={EMPTY_REF}
          projects={EDGE_PROJECTS}
          folders={['Work']}
          projectSearchRequest={0}
          load={jest.fn(async () => {})}
          routerPush={jest.fn()}
          chooseFolder={jest.fn(async () => {})}
          addRemote={jest.fn(async () => '')}
          cloneProject={jest.fn(async () => '')}
          createFolder={jest.fn(async () => '')}
          deleteFolder={jest.fn(async () => ({ error: '' }))}
          renameFolder={jest.fn(async () => '')}
          clearFolder={jest.fn(async () => '')}
          setProjectLabel={jest.fn(async () => '')}
          removeProject={jest.fn(async () => '')}
          moveProject={jest.fn(async () => '')}
          refreshProjects={jest.fn(async () => {})}
          silentRefresh={jest.fn(async () => {})}
          t={(key) => key}
        />
      </WorkspaceShell>
    </WorkspaceHeaderProvider>
  )
}

describe('WorkspaceHeader dropdowns and Agent sidebar isolation', () => {
  it('opens Edge project dropdown inside WorkspaceHeader slot without vertical overflow clipping', async () => {
    await act(async () => {
      root.render(<Harness />)
    })

    const header = host.querySelector('header')
    expect(header).not.toBeNull()

    const switcherBtn = header!.querySelector('[data-git-find="project-switcher"] button') as HTMLButtonElement | null
    expect(switcherBtn).not.toBeNull()

    await act(async () => {
      switcherBtn!.click()
    })

    const projectMenu = header!.querySelector('[data-git-find="project-menu"]') as HTMLElement | null
    expect(projectMenu).not.toBeNull()
    expect(projectMenu?.textContent).toContain('demo')

    // Every ancestor from the dropdown up to <header> must allow vertical overflow so `top-full` menu is visible
    let cursor = projectMenu?.parentElement
    while (cursor && cursor !== header?.parentElement) {
      expect(cursor.className).not.toMatch(/\boverflow-(hidden|y-hidden|clip|y-clip)\b/)
      cursor = cursor.parentElement
    }
  })

  it('keeps WorkspaceHeader scoped to the left column and mounts Agent sidebar as an independent right sibling', async () => {
    await act(async () => {
      root.render(<Harness />)
    })

    const header = host.querySelector('header')
    const agentSidebar = host.querySelector('[data-agent-sidebar]')
    expect(header).not.toBeNull()
    expect(agentSidebar).not.toBeNull()

    // Agent sidebar must NOT sit beneath <header> (i.e. not sharing WorkspaceHeader's parent column)
    expect(header!.parentElement).not.toBe(agentSidebar!.parentElement)
    expect(header!.parentElement!.parentElement).toBe(agentSidebar!.parentElement)
    expect(agentSidebar!.parentElement?.className).toContain('flex-row')
  })

  it('hides login control in local/personal mode and shows compact circular auth avatar when auth is enabled', async () => {
    // Personal Edge (/git with authEnabled: false) and Local workspace (/local/git) hide login control
    mockPathname = '/git'
    mockSessionState = { authEnabled: false, user: null, needsSetup: false }
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header a[href^="/login?"]')).toBeNull()

    mockPathname = '/local/git'
    mockSessionState = { authEnabled: true, user: null, needsSetup: false }
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header a[href^="/login?"]')).toBeNull()

    // Enterprise/auth-enabled non-local route shows compact Sign-In button and User Avatar when signed in
    mockPathname = '/git'
    mockSessionState = { authEnabled: true, user: null, needsSetup: false }
    await act(async () => {
      root.render(<Harness />)
    })

    const header = host.querySelector('header')!
    const settingsLink = header.querySelector('a[aria-label="gitAgent.settingsTitle"]')
    const loginLink = header.querySelector('a[href^="/login?"]')
    expect(settingsLink).not.toBeNull()
    expect(loginLink).not.toBeNull()
    expect(settingsLink!.compareDocumentPosition(loginLink!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(loginLink?.textContent?.trim()).toBe('')
    expect(loginLink?.className).toContain('rounded-full')
    expect(loginLink?.getAttribute('aria-label')).toBe('gitAgent.authLoginSubmit')

    mockSessionState = {
      authEnabled: true,
      needsSetup: false,
      user: { id: 'u1', username: 'david', displayName: 'David', role: 'admin', source: 'builtin' },
    }
    await act(async () => {
      root.render(<Harness />)
    })

    expect(header.querySelector('a[href^="/login?"]')).toBeNull()
    const userAvatarBtn = header.querySelector('button[aria-label="David"]')
    expect(userAvatarBtn).not.toBeNull()
    expect(settingsLink!.compareDocumentPosition(userAvatarBtn!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(userAvatarBtn?.textContent?.trim()).toBe('D')
    expect(userAvatarBtn?.className).toContain('rounded-full')
  })

  it('isolates Admin, Settings, and Edge/Local header chrome and hides Agent in /local/admin', async () => {
    const adminUser = {
      id: 'u1',
      username: 'david',
      displayName: 'David',
      role: 'admin' as const,
      permissions: ['users:manage'],
      disabled: false,
      source: 'builtin' as const,
      createdAt: 1,
      updatedAt: 1,
    }
    mockSessionState = {
      authEnabled: true,
      needsSetup: false,
      user: adminUser,
    }

    // Edge /git: shows Edge/Local mode switcher, Ready badge, and Settings, hides Admin Console even for admin users
    mockPathname = '/git'
    window.history.replaceState(null, '', '/git')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')?.getAttribute('data-driver-mode')).toBe('edge')
    expect(host.querySelector('header a[aria-label="gitAgent.adminConsoleTitle"]')).toBeNull()
    expect(host.querySelector('header [data-testid="caniuse-stub"]')).not.toBeNull()
    expect(host.querySelector('header a[aria-label="gitAgent.settingsTitle"]')).not.toBeNull()

    // Local /local/git: shows Edge/Local mode switcher and Settings (never Admin nav button) and hides Ready badge
    mockPathname = '/local/git'
    window.history.replaceState(null, '', '/local/git')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')?.getAttribute('data-driver-mode')).toBe('local')
    expect(host.querySelector('header a[aria-label="gitAgent.adminConsoleTitle"]')).toBeNull()
    expect(host.querySelector('header [data-testid="caniuse-stub"]')).toBeNull()
    expect(host.querySelector('header a[aria-label="gitAgent.settingsTitle"]')?.getAttribute('href')).toBe('/local/settings/models')

    // Local Settings /local/settings/models: keeps Edge/Local mode switcher and hides Admin Console
    mockPathname = '/local/settings/models'
    window.history.replaceState(null, '', '/local/settings/models')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')?.getAttribute('data-driver-mode')).toBe('local')
    expect(host.querySelector('header a[aria-label="gitAgent.adminConsoleTitle"]')).toBeNull()
    expect(host.querySelector('header a[aria-label="gitAgent.settingsTitle"]')).not.toBeNull()

    // Canonical /admin: keeps /local/git brand home link, hides Edge/Local switcher, Settings, Admin nav button, Ready badge, and Agent sidebar + toggle
    mockPathname = '/admin'
    window.history.replaceState(null, '', '/admin')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header a')?.getAttribute('href')).toBe('/local/git')
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')).toBeNull()
    expect(host.querySelector('header a[aria-label="gitAgent.settingsTitle"]')).toBeNull()
    expect(host.querySelector('header a[aria-label="gitAgent.adminConsoleTitle"]')).toBeNull()
    expect(host.querySelector('header [data-testid="caniuse-stub"]')).toBeNull()
    expect(host.querySelector('header button[aria-label="gitAgent.wakeYggi"]')).toBeNull()
    expect(host.querySelector('[data-agent-sidebar]')).toBeNull()
  })

  it('uses container queries on header so sidebar drag resizing hides text labels cleanly', async () => {
    mockPathname = '/git'
    window.history.replaceState(null, '', '/git')
    await act(async () => {
      root.render(<Harness />)
    })

    const header = host.querySelector('header')
    expect(header?.className).toContain('@container/header')
    const settingsSpan = header?.querySelector('a[aria-label="gitAgent.settingsTitle"] span')
    expect(settingsSpan?.className).toContain('@min-[1240px]/header:not-sr-only')
  })
})
