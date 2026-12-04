/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AdminPageContent } from '@/components/admin/AdminPageContent'
import { AuthSessionProvider } from '@/components/auth/AuthSessionProvider'
import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { SettingsSideNav } from '@/components/git/agent/settings/SettingsSideNav'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import { type AuthSessionStatus, canAccessAdminUsersSettings, ROLE_PERMISSIONS } from '@/lib/auth/types'

const replaceMock = jest.fn()
const pushMock = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: pushMock }),
  usePathname: () => '/local/admin',
  useSearchParams: () => new URLSearchParams(),
}))

function buildSession(overrides: Partial<AuthSessionStatus>): AuthSessionStatus {
  return {
    authEnabled: true,
    envLocked: false,
    authMode: 'builtin',
    signetEnabled: false,
    needsSetup: false,
    storageAvailable: true,
    passwordLoginAvailable: true,
    envAdminConfigured: false,
    user: null,
    ...overrides,
  }
}

describe('Admin-only Users & Access settings', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    replaceMock.mockClear()
    pushMock.mockClear()
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    globalThis.fetch = originalFetch
  })

  it('allows admin users and pre-setup bootstrap only, blocking developer/viewer and anonymous gated users', () => {
    expect(canAccessAdminUsersSettings(buildSession({ authEnabled: false, user: null }))).toBe(true)
    expect(canAccessAdminUsersSettings(buildSession({ authEnabled: true, user: null }))).toBe(false)
    expect(
      canAccessAdminUsersSettings(
        buildSession({
          user: {
            id: 'u-dev',
            username: 'dev',
            displayName: 'Dev',
            role: 'developer',
            permissions: [...ROLE_PERMISSIONS.developer],
            disabled: false,
            source: 'builtin',
            createdAt: 1,
            updatedAt: 1,
          },
        })
      )
    ).toBe(false)
    expect(
      canAccessAdminUsersSettings(
        buildSession({
          authEnabled: false,
          user: {
            id: 'u-view',
            username: 'viewer',
            displayName: 'Viewer',
            role: 'viewer',
            permissions: [...ROLE_PERMISSIONS.viewer],
            disabled: false,
            source: 'builtin',
            createdAt: 1,
            updatedAt: 1,
          },
        })
      )
    ).toBe(false)
    expect(
      canAccessAdminUsersSettings(
        buildSession({
          user: {
            id: 'u-admin',
            username: 'admin',
            displayName: 'Admin',
            role: 'admin',
            permissions: [...ROLE_PERMISSIONS.admin],
            disabled: false,
            source: 'builtin',
            createdAt: 1,
            updatedAt: 1,
          },
        })
      )
    ).toBe(true)
  })

  it('hides Users nav link and blocks UsersSettingsSection for non-admin users', async () => {
    const fetchSpy = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }) as Response)
    globalThis.fetch = fetchSpy

    const devSession = buildSession({
      authEnabled: true,
      user: {
        id: 'u-dev',
        username: 'dev',
        displayName: 'Dev',
        role: 'developer',
        permissions: [...ROLE_PERMISSIONS.developer],
        disabled: false,
        source: 'builtin',
        createdAt: 1,
        updatedAt: 1,
      },
    })

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <NotificationProvider>
              <ConfirmProvider>
                <AuthSessionProvider initialSession={devSession}>
                  <WorkspaceHeaderProvider>
                    <AdminPageContent section="users" />
                  </WorkspaceHeaderProvider>
                </AuthSessionProvider>
              </ConfirmProvider>
            </NotificationProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    expect(host.querySelector('a[href*="/admin"]')).toBeNull()
    expect(host.textContent).toContain('仅限管理员访问')
    expect(fetchSpy).not.toHaveBeenCalledWith('/api/auth/users', expect.anything())
  })

  it('keeps SettingsSideNav completely free of admin Users links even for admin users, while AdminPageContent shows it for admin', async () => {
    const adminSession = buildSession({
      authEnabled: true,
      user: {
        id: 'u-admin',
        username: 'admin',
        displayName: 'Admin',
        role: 'admin',
        permissions: [...ROLE_PERMISSIONS.admin],
        disabled: false,
        source: 'builtin',
        createdAt: 1,
        updatedAt: 1,
      },
    })

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en" initialPreference="en">
          <AuthSessionProvider initialSession={adminSession}>
            <SettingsSideNav activeSection="models" />
          </AuthSessionProvider>
        </LocaleProvider>
      )
    })

    expect(host.querySelector('a[href*="/settings/users"]')).toBeNull()
    expect(host.querySelector('a[href*="/admin"]')).toBeNull()
    expect(host.querySelector('a[href="/local/settings/about"]')).not.toBeNull()

    globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }) as Response)

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en" initialPreference="en">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <NotificationProvider>
              <ConfirmProvider>
                <AuthSessionProvider initialSession={adminSession}>
                  <WorkspaceHeaderProvider>
                    <AdminPageContent section="users" />
                  </WorkspaceHeaderProvider>
                </AuthSessionProvider>
              </ConfirmProvider>
            </NotificationProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    expect(host.querySelector('aside[aria-label="Admin Console Navigation"] a[href="/admin"]')).not.toBeNull()
    expect(host.querySelector('aside[aria-label="Admin Console Navigation"] a[href="/local/settings/about"]')).not.toBeNull()
  })
})
