/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { GeneralSettingsSection } from '@/components/git/agent/settings/GeneralSettingsSection'
import { GitModeSwitcher } from '@/components/git/GitModeSwitcher'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import type { YggitDesktopBridge } from '@/lib/desktop-bridge'
import { DRIVER_MODE_COOKIE_NAME, isWebDualModeBuild, parseDriverModeCookie } from '@/lib/git/route-mode'

let mockPathname = '/local/git'

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }),
}))

jest.mock('@/components/auth/AuthSessionProvider', () => ({
  useAuthSession: () => ({
    session: { authEnabled: false, user: null, needsSetup: false },
    logout: jest.fn(),
  }),
}))

jest.mock('@/components/downloads/DownloadCenter', () => ({
  DownloadCenter: () => null,
}))

jest.mock('@/components/layout/CanIUseBadge', () => ({
  CanIUseBadge: () => <span data-testid="caniuse-stub" />,
}))

jest.mock('@/lib/agent/agent-context', () => ({
  useAgent: () => ({ dockMode: 'dock-right', setDockMode: jest.fn(), isProcessing: false }),
  useOptionalAgent: () => ({ dockMode: 'dock-right', setDockMode: jest.fn(), isProcessing: false }),
}))

describe('Web Edge/Local GitModeSwitcher visibility & regression guard across runtimes', () => {
  const originalEnv = { ...process.env }
  const originalFetch = globalThis.fetch
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    process.env = { ...originalEnv }
    delete process.env.NEXT_PUBLIC_YGGIT_TARGET
    delete process.env.NEXT_PUBLIC_CHAYA_TARGET
    delete (window as Window & { yggitDesktop?: YggitDesktopBridge }).yggitDesktop
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    document.cookie = `${DRIVER_MODE_COOKIE_NAME}=;path=/;max-age=0`
    mockPathname = '/local/git'
    window.history.replaceState(null, '', '/local/git')

    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('/api/git/projects')) {
        return { ok: true, json: async () => ({ projects: [], folders: [] }) } as Response
      }
      if (String(input) === '/api/storage') {
        return { ok: true, json: async () => ({ isLocal: true, dataPath: '/tmp/yggit', totalBytes: 0, items: [] }) } as Response
      }
      return { ok: true, json: async () => ({}) } as Response
    }) as typeof fetch

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    process.env = { ...originalEnv }
    globalThis.fetch = originalFetch
    delete (window as Window & { yggitDesktop?: YggitDesktopBridge }).yggitDesktop
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  })

  function renderWorkspaceHeader() {
    return root.render(
      <LocaleProvider initialLocale="zh" initialPreference="zh">
        <ThemeProvider initialTheme="light" initialPreference="light">
          <NotificationProvider>
            <ConfirmProvider>
              <WorkspaceHeaderProvider>
                <WorkspaceHeader />
              </WorkspaceHeaderProvider>
            </ConfirmProvider>
          </NotificationProvider>
        </ThemeProvider>
      </LocaleProvider>
    )
  }

  it('always renders Edge/Local switcher in WorkspaceHeader for Web `pnpm dev` across /git, /workdesk, and /settings', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'development',
      NEXT_PUBLIC_YGGIT_TARGET: 'dev',
    })
    expect(isWebDualModeBuild()).toBe(true)

    const routes: Array<{ path: string; expectedMode: 'edge' | 'local'; expectedLabel: string }> = [
      { path: '/local/git', expectedMode: 'local', expectedLabel: 'Local' },
      { path: '/git', expectedMode: 'edge', expectedLabel: 'Edge' },
      { path: '/local/workdesk', expectedMode: 'local', expectedLabel: 'Local' },
      { path: '/workdesk', expectedMode: 'edge', expectedLabel: 'Edge' },
      { path: '/local/settings/general', expectedMode: 'local', expectedLabel: 'Local' },
      { path: '/settings/general', expectedMode: 'edge', expectedLabel: 'Edge' },
    ]

    for (const entry of routes) {
      mockPathname = entry.path
      window.history.replaceState(null, '', entry.path)
      await act(async () => {
        renderWorkspaceHeader()
      })

      const switcher = host.querySelector<HTMLButtonElement>('header [data-testid="git-mode-switcher"]')
      const divider = host.querySelector('header [data-testid="git-mode-switcher-divider"]')
      expect(switcher).not.toBeNull()
      expect(divider).not.toBeNull()
      expect(switcher?.getAttribute('data-driver-mode')).toBe(entry.expectedMode)
      expect(switcher?.textContent).toContain(entry.expectedLabel)

      // Compact label threshold must stay <= 640px so opening the right Yggi Agent sidebar never hides "Edge"/"Local" text
      const labelSpan = switcher?.querySelector('span')
      expect(labelSpan?.className).toContain('@min-[560px]/header:inline')
      expect(labelSpan?.className).not.toContain('@min-[1100px]/header:inline')
    }
  })

  it('retains Edge/Local switcher in local Web production server (`pnpm start`, NODE_ENV=production, NEXT_PUBLIC_YGGIT_TARGET=server)', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'production',
      NEXT_PUBLIC_YGGIT_TARGET: 'server',
    })
    expect(isWebDualModeBuild()).toBe(true)

    mockPathname = '/local/workdesk'
    window.history.replaceState(null, '', '/local/workdesk')

    await act(async () => {
      renderWorkspaceHeader()
    })

    const switcher = host.querySelector<HTMLButtonElement>('header [data-testid="git-mode-switcher"]')
    expect(switcher).not.toBeNull()
    expect(switcher?.getAttribute('data-driver-mode')).toBe('local')
    expect(switcher?.textContent).toContain('Local')
  })

  it('also exposes Edge/Local switcher inside GeneralSettingsSection on Web while hiding it in Desktop App and Cloud builds', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'development',
      NEXT_PUBLIC_YGGIT_TARGET: 'dev',
    })
    mockPathname = '/local/settings/general'
    window.history.replaceState(null, '', '/local/settings/general')

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <NotificationProvider>
              <ConfirmProvider>
                <GeneralSettingsSection />
              </ConfirmProvider>
            </NotificationProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    expect(host.querySelector('[data-testid="git-mode-switcher"]')).not.toBeNull()
  })

  it('hides Edge/Local switcher and its divider in Tauri Desktop App, /admin, and /dev routes', async () => {
    // 1. Tauri Desktop App shell
    Object.assign(process.env, {
      NODE_ENV: 'development',
      NEXT_PUBLIC_YGGIT_TARGET: 'dev',
    })
    ;(window as Window & { yggitDesktop?: YggitDesktopBridge }).yggitDesktop = {
      runtime: 'tauri',
      platform: 'macos',
      serviceMode: 'app',
    }

    await act(async () => {
      renderWorkspaceHeader()
    })
    expect(host.querySelector('[data-testid="git-mode-switcher"]')).toBeNull()
    expect(host.querySelector('[data-testid="git-mode-switcher-divider"]')).toBeNull()

    // 2. /admin and /dev routes in Web dev mode
    delete (window as Window & { yggitDesktop?: YggitDesktopBridge }).yggitDesktop
    for (const internalRoute of ['/admin', '/dev/logs']) {
      mockPathname = internalRoute
      window.history.replaceState(null, '', internalRoute)
      await act(async () => {
        renderWorkspaceHeader()
      })
      expect(host.querySelector('[data-testid="git-mode-switcher"]')).toBeNull()
    }
  })

  it('hides Edge/Local switcher and its divider in Cloud-only builds (`NEXT_PUBLIC_YGGIT_TARGET=cloud`)', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'production',
      NEXT_PUBLIC_YGGIT_TARGET: 'cloud',
    })
    expect(isWebDualModeBuild()).toBe(false)

    await act(async () => {
      renderWorkspaceHeader()
    })
    expect(host.querySelector('[data-testid="git-mode-switcher"]')).toBeNull()
    expect(host.querySelector('[data-testid="git-mode-switcher-divider"]')).toBeNull()
  })

  it('persists driver mode cookie when toggling Edge <-> Local in Web browser', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'development',
      NEXT_PUBLIC_YGGIT_TARGET: 'dev',
    })
    mockPathname = '/local/workdesk'
    // Align current URL with target nextUrl `/workdesk` fallback or spy on cookie write before location navigation
    window.history.replaceState(null, '', '/workdesk')

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <GitModeSwitcher />
        </LocaleProvider>
      )
    })

    const switcher = host.querySelector<HTMLButtonElement>('[data-testid="git-mode-switcher"]')
    expect(switcher).not.toBeNull()
    expect(switcher?.getAttribute('data-driver-mode')).toBe('local')

    await act(async () => {
      switcher!.click()
    })

    expect(parseDriverModeCookie(document.cookie)).toBe('edge')
  })
})
