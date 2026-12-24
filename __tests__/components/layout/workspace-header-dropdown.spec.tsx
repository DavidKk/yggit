/** @jest-environment jsdom */
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { GitLogHeader } from '@/components/git/log-page/GitLogHeader'
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell'
import type { GitLogView, GitProjectView } from '@/lib/git/types'

let mockPathname = '/git'
const pushMock = jest.fn()

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: pushMock, replace: jest.fn(), refresh: jest.fn() }),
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

let mockTeamStatus: {
  connected: boolean
  paused?: boolean
  activeProfileId?: string | null
  profiles?: Array<{
    id: string
    label: string
    serverOrigin: string
    hasToken: boolean
    teamName?: string
    user?: { id: string; username: string; displayName: string; role: 'admin' | 'developer' | 'viewer' }
  }>
  serverOrigin?: string
  teamName?: string
  user?: { id: string; username: string; displayName: string; role: 'admin' | 'developer' | 'viewer' }
  savedUser?: { id: string; username: string; displayName: string; role: 'admin' | 'developer' | 'viewer' }
} = { connected: false }

const pauseTeamMock = jest.fn(async () => undefined)
const resumeTeamMock = jest.fn(async () => undefined)
const switchProfileMock = jest.fn(async () => undefined)
const logoutProfileMock = jest.fn(async () => undefined)
let probeProfilesImpl: undefined | (() => Promise<{ profiles: Record<string, boolean>; origins: Record<string, boolean> }>)

jest.mock('@/components/team/useTeamClientBinding', () => ({
  useTeamClientBinding: () => ({
    status: mockTeamStatus,
    isTeamAdmin: Boolean(mockTeamStatus.connected && mockTeamStatus.user?.role === 'admin'),
    syncPolicy: jest.fn(async () => undefined),
    pauseTeam: pauseTeamMock,
    resumeTeam: resumeTeamMock,
    switchProfile: switchProfileMock,
    logoutProfile: logoutProfileMock,
    logoutTeam: jest.fn(async () => undefined),
    ...(probeProfilesImpl ? { probeProfiles: probeProfilesImpl } : {}),
  }),
}))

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
  probeProfilesImpl = undefined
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

  it('unifies Settings and Account into one compact header menu across Personal, Auth, and Team modes', async () => {
    pushMock.mockClear()

    // Personal Edge (/git with authEnabled: false): single profile button, no standalone Settings link or login action
    mockPathname = '/git'
    mockSessionState = { authEnabled: false, user: null, needsSetup: false }
    await act(async () => {
      root.render(<Harness />)
    })
    const header = host.querySelector('header')!
    expect(header.querySelector('a[aria-label="gitAgent.settingsTitle"]')).toBeNull()
    const personalTrigger = header.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement
    expect(personalTrigger).not.toBeNull()
    await act(async () => {
      personalTrigger.click()
    })
    expect(document.body.querySelector('[data-testid="header-login-item"]')).toBeNull()
    const edgeSettingsItem = document.body.querySelector('[data-testid="header-settings-item"]') as HTMLElement
    expect(edgeSettingsItem).not.toBeNull()
    await act(async () => {
      edgeSettingsItem.click()
    })
    expect(pushMock).toHaveBeenCalledWith('/settings/models')

    // Local Personal (/local/git): opens Settings AND Connect Team Server inside the single unified menu
    pushMock.mockClear()
    mockPathname = '/local/git'
    mockSessionState = { authEnabled: true, user: null, needsSetup: false }
    await act(async () => {
      root.render(<Harness />)
    })
    const localTrigger = header.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement
    await act(async () => {
      localTrigger.click()
    })
    expect(document.body.querySelector('[data-testid="header-login-item"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="header-connect-team-item"]')).not.toBeNull()
    const localSettingsItem = document.body.querySelector('[data-testid="header-settings-item"]') as HTMLElement
    await act(async () => {
      localSettingsItem.click()
    })
    expect(pushMock).toHaveBeenCalledWith('/local/settings/models')

    // Enterprise/auth-enabled Edge route: unauthenticated menu shows Settings + Sign-In; signed in shows DisplayName
    mockPathname = '/git'
    mockSessionState = { authEnabled: true, user: null, needsSetup: false }
    await act(async () => {
      root.render(<Harness />)
    })
    await act(async () => {
      ;(header.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement).click()
    })
    expect(document.body.querySelector('[data-testid="header-settings-item"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="header-login-item"]')).not.toBeNull()
    await act(async () => {
      ;(header.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement).click()
    })

    mockSessionState = {
      authEnabled: true,
      needsSetup: false,
      user: { id: 'u1', username: 'david', displayName: 'David', role: 'admin', source: 'builtin' },
    }
    await act(async () => {
      root.render(<Harness />)
    })
    const userAvatarBtn = header.querySelector('button[aria-label="David"]')
    expect(userAvatarBtn).not.toBeNull()
    expect(userAvatarBtn?.textContent?.trim()).toBe('')

    // Local Client mode with Team Server configured: logged out shows Sign-In item; connected shows Team displayName
    mockPathname = '/local/git'
    window.history.replaceState(null, '', '/local/git')
    mockTeamStatus = { connected: false, serverOrigin: 'http://localhost:9010' }
    await act(async () => {
      root.render(<Harness />)
    })
    await act(async () => {
      ;(header.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement).click()
    })
    expect(document.body.querySelector('[data-testid="header-login-item"]')).not.toBeNull()
    await act(async () => {
      ;(header.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement).click()
    })

    mockTeamStatus = {
      connected: true,
      serverOrigin: 'http://localhost:9010',
      user: { id: 'tu1', username: 'teamadmin', displayName: 'Team Admin', role: 'admin' },
    }
    await act(async () => {
      root.render(<Harness />)
    })
    const teamAdminBtn = header.querySelector('button[aria-label="Team Admin"]')
    expect(teamAdminBtn).not.toBeNull()
    expect(teamAdminBtn?.textContent?.trim()).toBe('')
    mockTeamStatus = { connected: false }
  })

  it('shares header chrome and Agent sidebar with /admin while keeping Edge/Local switcher hidden', async () => {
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

    // Edge /git: shows Edge/Local mode switcher, Ready badge, and unified menu trigger
    mockPathname = '/git'
    window.history.replaceState(null, '', '/git')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')?.getAttribute('data-driver-mode')).toBe('edge')
    expect(host.querySelector('header a[aria-label="gitAgent.settingsTitle"]')).toBeNull()
    expect(host.querySelector('header [data-testid="caniuse-stub"]')).not.toBeNull()
    expect(host.querySelector('header [data-testid="header-user-menu-trigger"]')).not.toBeNull()

    // Local /local/git: shows Edge/Local mode switcher and unified menu trigger, hides Ready badge
    mockPathname = '/local/git'
    window.history.replaceState(null, '', '/local/git')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')?.getAttribute('data-driver-mode')).toBe('local')
    expect(host.querySelector('header [data-testid="caniuse-stub"]')).toBeNull()
    expect(host.querySelector('header [data-testid="header-user-menu-trigger"]')).not.toBeNull()

    // Local Settings /local/settings/models: keeps Edge/Local mode switcher and highlights unified menu trigger
    mockPathname = '/local/settings/models'
    window.history.replaceState(null, '', '/local/settings/models')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')?.getAttribute('data-driver-mode')).toBe('local')
    expect(host.querySelector('header [data-testid="header-user-menu-trigger"]')?.className).toContain('text-accent')

    // Canonical /admin: keeps /local/git brand home link, hides Edge/Local switcher and Ready badge, keeps highlighted user menu trigger and Agent sidebar + toggle
    mockPathname = '/admin'
    window.history.replaceState(null, '', '/admin')
    await act(async () => {
      root.render(<Harness />)
    })
    expect(host.querySelector('header a')?.getAttribute('href')).toBe('/local/git')
    expect(host.querySelector('header [data-testid="git-mode-switcher"]')).toBeNull()
    expect(host.querySelector('header [data-testid="header-user-menu-trigger"]')?.className).toContain('text-accent')
    expect(host.querySelector('header [data-testid="caniuse-stub"]')).toBeNull()
    expect(host.querySelector('header button[aria-label="gitAgent.wakeYggi"]')).not.toBeNull()
    expect(host.querySelector('[data-agent-sidebar]')).not.toBeNull()
  })

  it('uses container queries on header for responsive spacing', async () => {
    mockPathname = '/git'
    window.history.replaceState(null, '', '/git')
    await act(async () => {
      root.render(<Harness />)
    })

    const header = host.querySelector('header')
    expect(header?.className).toContain('@container/header')
    expect(header?.querySelector('[data-testid="header-user-menu-trigger"]')).not.toBeNull()
  })

  it('offers 1-click switch between Team Mode and Personal Mode in header menu without clearing credentials', async () => {
    pauseTeamMock.mockClear()
    resumeTeamMock.mockClear()
    mockPathname = '/local/git'
    window.history.replaceState(null, '', '/local/git')

    mockTeamStatus = {
      connected: true,
      paused: false,
      serverOrigin: 'http://localhost:9010',
      user: { id: 'u-1', username: 'davidjones', displayName: 'DavidJones', role: 'admin' },
    }
    await act(async () => {
      root.render(<Harness />)
    })

    const trigger = host.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement
    expect(trigger).not.toBeNull()
    await act(async () => {
      trigger.click()
    })

    const switchPersonalBtn = document.body.querySelector('[data-testid="header-switch-personal-item"]') as HTMLElement
    expect(switchPersonalBtn).not.toBeNull()
    await act(async () => {
      switchPersonalBtn.click()
    })
    expect(pauseTeamMock).toHaveBeenCalledTimes(1)

    mockTeamStatus = {
      connected: false,
      paused: true,
      serverOrigin: 'http://localhost:9010',
      savedUser: { id: 'u-1', username: 'davidjones', displayName: 'DavidJones', role: 'admin' },
    }
    await act(async () => {
      root.render(<Harness />)
    })

    const pausedTrigger = host.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement
    expect(pausedTrigger).not.toBeNull()
    await act(async () => {
      pausedTrigger.click()
    })

    const switchTeamBtn = document.body.querySelector('[data-testid="header-switch-team-item"]') as HTMLElement
    expect(switchTeamBtn).not.toBeNull()
    await act(async () => {
      switchTeamBtn.click()
    })
    expect(resumeTeamMock).toHaveBeenCalledTimes(1)

    mockTeamStatus = { connected: false }
  })

  it('supports 1-click multi-team server switching from unified header workspace menu', async () => {
    switchProfileMock.mockClear()
    mockPathname = '/local/git'
    window.history.replaceState(null, '', '/local/git')

    mockTeamStatus = {
      connected: true,
      paused: false,
      activeProfileId: 'srv_a',
      serverOrigin: 'http://team-a.local:9010',
      teamName: 'Core Team',
      user: { id: 'u-1', username: 'davidjones', displayName: 'DavidJones', role: 'admin' },
      profiles: [
        {
          id: 'srv_a',
          label: 'Core Team',
          teamName: 'Core Team',
          serverOrigin: 'http://team-a.local:9010',
          hasToken: true,
        },
        {
          id: 'srv_b',
          label: 'Delivery Team',
          teamName: 'Delivery Team',
          serverOrigin: 'http://team-b.local:9010',
          hasToken: true,
        },
      ],
    }
    await act(async () => {
      root.render(<Harness />)
    })

    const trigger = host.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement
    await act(async () => {
      trigger.click()
    })

    const teamBBtn = document.body.querySelector('[data-testid="header-workspace-team-srv_b"]') as HTMLElement
    expect(teamBBtn).not.toBeNull()
    await act(async () => {
      teamBBtn.click()
    })
    expect(switchProfileMock).toHaveBeenCalledWith('srv_b')

    await act(async () => {
      trigger.click()
    })
    const switchPersonalBtn = document.body.querySelector('[data-testid="header-switch-personal-item"]') as HTMLElement
    expect(switchPersonalBtn).not.toBeNull()
    await act(async () => {
      switchPersonalBtn.click()
    })
    expect(pauseTeamMock).toHaveBeenCalledTimes(1)

    mockTeamStatus = { connected: false }
  })

  it('shows username + TEAM/PERSONAL tag only when logged in, omits Workspaces heading, and disables offline Team Servers on dropdown pre-check', async () => {
    switchProfileMock.mockClear()
    mockPathname = '/local/git'
    window.history.replaceState(null, '', '/local/git')

    // 1. Logged out without saved user -> no top status label
    mockTeamStatus = { connected: false }
    await act(async () => {
      root.render(<Harness />)
    })
    const trigger = host.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement
    await act(async () => {
      trigger.click()
    })
    expect(document.body.querySelector('[data-testid="header-user-status-label"]')).toBeNull()
    await act(async () => {
      trigger.click()
    })

    // 2. Paused personal view with savedUser + offline Team Server -> PERSONAL tag, no Workspaces heading, offline Team item disabled
    probeProfilesImpl = jest.fn(async () => ({
      profiles: { srv_local: false },
      origins: { 'http://localhost:9010': false },
    }))
    mockTeamStatus = {
      connected: false,
      paused: true,
      serverOrigin: 'http://localhost:9010',
      savedUser: { id: 'u-1', username: 'davidjones', displayName: 'DavidJones', role: 'admin' },
      profiles: [
        {
          id: 'srv_local',
          label: '本地测试',
          teamName: '本地测试',
          serverOrigin: 'http://localhost:9010',
          hasToken: true,
        },
      ],
    }
    await act(async () => {
      root.render(<Harness />)
    })
    await act(async () => {
      ;(host.querySelector('[data-testid="header-user-menu-trigger"]') as HTMLButtonElement).click()
    })

    expect(probeProfilesImpl).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toContain('gitAgent.teamWorkspaceSwitcherHeading')
    const statusLabel = document.body.querySelector('[data-testid="header-user-status-label"]')
    expect(statusLabel?.textContent).toContain('DavidJones')
    expect(statusLabel?.textContent).toContain('gitAgent.teamHeaderTagPersonal')

    const offlineTeamItem = document.body.querySelector('[data-testid="header-workspace-team-srv_local"]') as HTMLElement
    expect(offlineTeamItem).not.toBeNull()
    expect(offlineTeamItem.textContent).toContain('gitAgent.teamServerOfflineBadge')
    expect(offlineTeamItem.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      offlineTeamItem.click()
    })
    expect(switchProfileMock).not.toHaveBeenCalled()

    // 3. Connected to Team Server -> shows TEAM tag
    mockTeamStatus = {
      connected: true,
      paused: false,
      activeProfileId: 'srv_local',
      serverOrigin: 'http://localhost:9010',
      user: { id: 'u-1', username: 'davidjones', displayName: 'DavidJones', role: 'admin' },
      profiles: [
        {
          id: 'srv_local',
          label: '本地测试',
          teamName: '本地测试',
          serverOrigin: 'http://localhost:9010',
          hasToken: true,
        },
      ],
    }
    probeProfilesImpl = jest.fn(async () => ({
      profiles: { srv_local: true },
      origins: { 'http://localhost:9010': true },
    }))
    await act(async () => {
      root.render(<Harness />)
    })
    const activeStatusLabel = document.body.querySelector('[data-testid="header-user-status-label"]')
    expect(activeStatusLabel?.textContent).toContain('DavidJones')
    expect(activeStatusLabel?.textContent).toContain('gitAgent.teamHeaderTagTeam')

    mockTeamStatus = { connected: false }
  })
})
