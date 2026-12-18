/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AdminConsoleShell } from '@/components/admin/AdminConsoleShell'
import { AdminGroupEditor } from '@/components/admin/AdminGroupEditor'
import { AdminGroupMembersEditor } from '@/components/admin/AdminGroupMembersEditor'
import { AdminGroupsPanel } from '@/components/admin/AdminGroupsPanel'
import { AdminSideNav } from '@/components/admin/AdminSideNav'
import { AdminTeamUserEditor } from '@/components/admin/AdminTeamUserEditor'
import { AdminTeamUsersPanel } from '@/components/admin/AdminTeamUsersPanel'
import { AuthSessionProvider } from '@/components/auth/AuthSessionProvider'
import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { AgentSettingsShell } from '@/components/git/agent/settings/AgentSettingsShell'
import { SettingsSideNav } from '@/components/git/agent/settings/SettingsSideNav'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import type { TeamGroupSummary, TeamUserSummary } from '@/lib/team/types'

const pushMock = jest.fn()
const replaceMock = jest.fn()

jest.mock('next/navigation', () => ({
  usePathname: () => '/local/settings/groups',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
  }),
}))

jest.mock('@/components/team/useTeamClientBinding', () => ({
  dispatchTeamBindingUpdated: jest.fn(),
  useTeamClientBinding: () => ({
    status: {
      connected: true,
      serverOrigin: 'http://localhost:9010',
      user: {
        id: 'usr_admin',
        username: 'davidjones',
        displayName: 'DavidJones',
        role: 'admin',
        permissions: ['repo:read', 'repo:write', 'agent:use', 'settings:read', 'users:manage', 'proxy:use'],
      },
    },
    loading: false,
    isTeamAdmin: true,
    isPersonalModelControlledByTeam: false,
    isPersonalRuleControlledByTeam: false,
    isModelLocked: false,
    isRuleLocked: false,
  }),
}))

const SAMPLE_USERS: TeamUserSummary[] = [
  {
    id: 'usr_admin',
    username: 'davidjones',
    displayName: 'DavidJones',
    role: 'admin',
    permissions: ['repo:read', 'repo:write', 'agent:use', 'settings:read', 'users:manage', 'proxy:use'],
    groupIds: ['grp_fe'],
    disabled: false,
    source: 'builtin',
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
  },
  {
    id: 'usr_bob',
    username: 'bob',
    displayName: 'Bob Dev',
    role: 'developer',
    permissions: ['repo:read', 'repo:write', 'agent:use', 'settings:read', 'proxy:use'],
    groupIds: [],
    disabled: false,
    source: 'builtin',
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
  },
]

const SAMPLE_GROUPS: TeamGroupSummary[] = [
  {
    id: 'grp_fe',
    name: '前端核心组',
    description: '独立站主题与编辑器研发',
    memberIds: ['usr_admin'],
    memberCount: 1,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
  },
]

describe('Team Group Management & /admin Form Consistency', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    pushMock.mockReset()
    replaceMock.mockReset()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    globalThis.fetch = originalFetch
  })

  it('separates Team Admin navigation (/admin/*) from Personal Settings navigation (/local/settings/*)', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <AuthSessionProvider
            initialSession={{
              authEnabled: false,
              envLocked: false,
              authMode: 'builtin',
              signetEnabled: false,
              needsSetup: false,
              storageAvailable: true,
              passwordLoginAvailable: true,
              envAdminConfigured: false,
              user: null,
            }}
          >
            <AdminSideNav activeSection="groups" />
          </AuthSessionProvider>
        </LocaleProvider>
      )
    })
    const groupLink = host.querySelector('a[href="/admin/groups"]')
    expect(groupLink).not.toBeNull()
    expect(groupLink?.getAttribute('aria-label')).toBe('分组管理')
    expect(groupLink?.getAttribute('aria-current')).toBe('page')
    expect(host.querySelector('aside')?.textContent || '').toBe('')
    const adminHrefs = Array.from(host.querySelectorAll('aside nav a')).map((el) => el.getAttribute('href'))
    expect(adminHrefs).toEqual(['/admin/users', '/admin/groups', '/admin/models', '/admin/oauth', '/admin/skills', '/admin/workspaces', '/admin/governance'])

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <AuthSessionProvider
            initialSession={{
              authEnabled: false,
              envLocked: false,
              authMode: 'builtin',
              signetEnabled: false,
              needsSetup: false,
              storageAvailable: true,
              passwordLoginAvailable: true,
              envAdminConfigured: false,
              user: null,
            }}
          >
            <SettingsSideNav activeSection="general" />
          </AuthSessionProvider>
        </LocaleProvider>
      )
    })
    const settingsHrefs = Array.from(host.querySelectorAll('aside nav a')).map((el) => el.getAttribute('href'))
    expect(settingsHrefs).toEqual([
      '/local/settings/general',
      '/local/settings/menus',
      '/local/settings/models',
      '/local/settings/prompts',
      '/local/settings/skills',
      '/local/settings/workdesk',
      '/local/settings/mcp',
      '/local/settings/security',
      '/local/settings/tokens',
      '/local/settings/auth',
      '/local/settings/privacy',
      '/local/settings/permissions',
      '/local/settings/storage',
      '/local/settings/team',
    ])

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <AuthSessionProvider
              initialSession={{
                authEnabled: false,
                envLocked: false,
                authMode: 'builtin',
                signetEnabled: false,
                needsSetup: false,
                storageAvailable: true,
                passwordLoginAvailable: true,
                envAdminConfigured: false,
                user: null,
              }}
            >
              <WorkspaceHeaderProvider>
                <AdminConsoleShell section="models">
                  <div />
                </AdminConsoleShell>
              </WorkspaceHeaderProvider>
            </AuthSessionProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })
    expect(host.querySelector('[data-testid="admin-scope-badge"]')?.textContent).toContain('团队生效 · 全员共用')
    expect(host.querySelector('[data-testid="admin-to-personal-settings-link"]')).toBeNull()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <AuthSessionProvider
              initialSession={{
                authEnabled: false,
                envLocked: false,
                authMode: 'builtin',
                signetEnabled: false,
                needsSetup: false,
                storageAvailable: true,
                passwordLoginAvailable: true,
                envAdminConfigured: false,
                user: null,
              }}
            >
              <WorkspaceHeaderProvider>
                <AgentSettingsShell section="general">
                  <div />
                </AgentSettingsShell>
              </WorkspaceHeaderProvider>
            </AuthSessionProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })
    expect(host.querySelector('[data-testid="settings-scope-badge"]')?.textContent).toBe('个人本机 · 仅当前设备')
    expect(host.querySelector('[data-testid="settings-to-admin-console-link"]')).toBeNull()
  })

  it('renders pure list card on AdminGroupsPanel with top-right Add Group button and routes to /new and /[id]', async () => {
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/team/proxy/admin/groups')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups: SAMPLE_GROUPS } }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }) as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AdminGroupsPanel />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('前端核心组')
    expect(host.textContent).toContain('1 人')
    expect(host.querySelectorAll('input').length).toBe(0)

    const addBtn = host.querySelector('[data-testid="admin-add-group-btn"]') as HTMLButtonElement
    await act(async () => addBtn.click())
    expect(pushMock).toHaveBeenCalledWith('/admin/groups/new')

    const rowBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('前端核心组'))
    await act(async () => rowBtn!.click())
    expect(pushMock).toHaveBeenCalledWith('/admin/groups/grp_fe')

    const membersBtn = host.querySelector('[data-testid="group-members-btn-grp_fe"]') as HTMLButtonElement
    await act(async () => membersBtn.click())
    expect(pushMock).toHaveBeenCalledWith('/admin/groups/grp_fe/members')
  })

  it('creates group with only name & description on AdminGroupEditor, and configures members separately on AdminGroupMembersEditor', async () => {
    const postBodies: Array<Record<string, unknown>> = []
    const patchBodies: Array<Record<string, unknown>> = []
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/team/proxy/admin/users')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { users: SAMPLE_USERS } }) } as Response
      }
      if (url.includes('/api/team/proxy/admin/groups')) {
        if (init?.method === 'POST') {
          postBodies.push(JSON.parse(String(init.body)))
          return { ok: true, status: 200, json: async () => ({ ok: true, data: { group: SAMPLE_GROUPS[0] } }) } as Response
        }
        if (init?.method === 'PATCH') {
          patchBodies.push(JSON.parse(String(init.body)))
          return { ok: true, status: 200, json: async () => ({ ok: true, data: { group: SAMPLE_GROUPS[0] } }) } as Response
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups: SAMPLE_GROUPS } }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }) as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AdminGroupEditor groupId="new" />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.querySelector('button[aria-label="分组成员"]')).toBeNull()
    expect(host.textContent).toContain('返回列表')
    expect(host.textContent).not.toContain('取消')

    const inputs = host.querySelectorAll('input[type="text"], input:not([type])')
    const nameInput = inputs[0] as HTMLInputElement
    const descInput = inputs[1] as HTMLInputElement
    await act(async () => {
      const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setVal?.call(nameInput, '基础架构组')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
      nameInput.dispatchEvent(new Event('change', { bubbles: true }))
      setVal?.call(descInput, 'CI/CD 与容器底座')
      descInput.dispatchEvent(new Event('input', { bubbles: true }))
      descInput.dispatchEvent(new Event('change', { bubbles: true }))
    })

    const form = host.querySelector('form')!
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(postBodies).toEqual([
      {
        name: '基础架构组',
        description: 'CI/CD 与容器底座',
      },
    ])
    expect(replaceMock).toHaveBeenCalledWith('/admin/groups')

    // Now test dedicated AdminGroupMembersEditor (/admin/groups/grp_fe/members)
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <AdminGroupMembersEditor groupId="grp_fe" />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('DavidJones')
    const selectTrigger = host.querySelector('button[aria-label="分组成员"]') as HTMLButtonElement
    expect(selectTrigger).not.toBeNull()
    await act(async () => selectTrigger.click())

    const bobOption = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) => el.textContent?.includes('@bob')) as HTMLElement
    expect(bobOption).toBeDefined()
    await act(async () => bobOption.click())

    const membersForm = host.querySelector('form')!
    await act(async () => {
      membersForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(patchBodies).toEqual([
      {
        id: 'grp_fe',
        memberIds: ['usr_admin', 'usr_bob'],
      },
    ])
  })

  it('renders direct role and multi-group checkbox Menu dropdowns on AdminTeamUsersPanel', async () => {
    const patchUserBodies: Array<Record<string, unknown>> = []
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/team/proxy/admin/users')) {
        if (init?.method === 'PATCH') {
          patchUserBodies.push(JSON.parse(String(init.body)))
          return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { users: SAMPLE_USERS } }) } as Response
      }
      if (url.includes('/api/team/proxy/admin/groups')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups: SAMPLE_GROUPS } }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }) as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <AdminTeamUsersPanel currentUserId="usr_admin" />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('DavidJones')
    expect(host.textContent).toContain('前端核心组')
    const openGroupsBtn = host.querySelector('[data-testid="admin-open-groups-btn"]') as HTMLButtonElement
    expect(openGroupsBtn).not.toBeNull()
    await act(async () => openGroupsBtn.click())
    expect(pushMock).toHaveBeenCalledWith('/admin/groups')
    const selfTrigger = host.querySelector('[data-testid="user-role-trigger-davidjones"]') as HTMLButtonElement
    const bobTrigger = host.querySelector('[data-testid="user-role-trigger-bob"]') as HTMLButtonElement
    expect(selfTrigger.disabled).toBe(true)
    expect(bobTrigger.disabled).toBe(false)
    expect(host.querySelectorAll('select').length).toBe(0)

    const bobGroupsTrigger = host.querySelector('[data-testid="user-groups-trigger-bob"]') as HTMLButtonElement
    expect(bobGroupsTrigger).not.toBeNull()
    expect(bobGroupsTrigger.textContent).toContain('分配分组')
    await act(async () => bobGroupsTrigger.click())

    const feMenuItem = Array.from(document.body.querySelectorAll('[role="menuitemcheckbox"]')).find((el) => el.textContent?.includes('前端核心组')) as HTMLElement
    expect(feMenuItem).toBeDefined()
    await act(async () => feMenuItem.click())

    expect(patchUserBodies).toEqual([
      {
        id: 'usr_bob',
        groupIds: ['grp_fe'],
      },
    ])
  })

  it('loads /admin/users/[id] cleanly even if isTeamMode hydrates from false to true', async () => {
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/auth/users')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, users: [] }) } as Response
      }
      if (url.includes('/api/team/proxy/admin/users')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { users: SAMPLE_USERS } }) } as Response
      }
      if (url.includes('/api/team/proxy/admin/groups')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups: SAMPLE_GROUPS } }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }) as typeof fetch

    const renderWithTeamMode = async (isTeamMode: boolean) => {
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="zh" initialPreference="zh">
            <NotificationProvider>
              <ConfirmProvider>
                <AuthSessionProvider
                  initialSession={{
                    authEnabled: false,
                    envLocked: false,
                    authMode: 'builtin',
                    signetEnabled: false,
                    needsSetup: false,
                    storageAvailable: true,
                    passwordLoginAvailable: true,
                    envAdminConfigured: false,
                    user: null,
                  }}
                >
                  <AdminTeamUserEditor userId="usr_admin" isTeamMode={isTeamMode} currentUserId="usr_admin" />
                </AuthSessionProvider>
              </ConfirmProvider>
            </NotificationProvider>
          </LocaleProvider>
        )
      })
    }

    await renderWithTeamMode(false)
    await renderWithTeamMode(true)

    expect(host.textContent).toContain('编辑成员：DavidJones')
    expect(host.textContent).toContain('返回列表')
    expect(host.textContent).not.toContain('未找到该成员账号')
  })
})
