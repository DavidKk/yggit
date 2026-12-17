/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { AppUpdateSettingsCard } from '@/components/git/agent/settings/AppUpdateSettingsCard'
import { NotificationSettingsCard } from '@/components/git/agent/settings/NotificationSettingsCard'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { DesktopUpdateReadyBadge } from '@/components/layout/DesktopUpdateReadyBadge'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import type { YggitDesktopBridge } from '@/lib/desktop-bridge'
import {
  detectNotificationEnvironment,
  dispatchSystemNotification,
  getSystemNotificationSnapshot,
  resetSystemNotificationsForTest,
  updateSystemNotificationPrefs,
} from '@/lib/notifications/system-notifications'
import { resetDesktopUpdaterForTest } from '@/lib/updates/desktop-updater'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/local/settings/general',
}))

let root: Root
let host: HTMLDivElement

function installDesktopBridge(bridge: Partial<YggitDesktopBridge> | null) {
  const win = window as Window & { yggitDesktop?: YggitDesktopBridge }
  if (!bridge) {
    delete win.yggitDesktop
    return
  }
  win.yggitDesktop = {
    runtime: 'tauri',
    serviceMode: 'app',
    ...bridge,
  }
}

function renderWithProviders(ui: React.ReactNode) {
  return act(async () => {
    root.render(
      <LocaleProvider initialPreference="zh">
        <NotificationProvider>
          <ConfirmProvider>{ui}</ConfirmProvider>
        </NotificationProvider>
      </LocaleProvider>
    )
  })
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  installDesktopBridge(null)
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  jest.spyOn(document, 'hasFocus').mockReturnValue(true)
  resetSystemNotificationsForTest()
  resetDesktopUpdaterForTest()
})

afterEach(async () => {
  jest.restoreAllMocks()
  installDesktopBridge(null)
  await act(async () => root.unmount())
  host.remove()
})

describe('Cross-platform notifications (Desktop App + Web Local + Web Edge) & Secure Auto-Updater', () => {
  it('defaults strictly to OFF and suppresses duplicate Web banners in foreground while delivering when minimized/backgrounded', async () => {
    const showNotification = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: Object.assign(jest.fn(), {
        permission: 'granted',
        requestPermission: jest.fn().mockResolvedValue('granted'),
      }),
    })
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: jest.fn().mockResolvedValue({ showNotification }),
        register: jest.fn().mockResolvedValue({ showNotification }),
      },
    })

    expect(getSystemNotificationSnapshot().prefs).toMatchObject({
      enabled: false,
      trayEnabled: false,
      backgroundOnly: true,
    })

    // Opted-out by default -> nothing recorded or dispatched
    expect(
      dispatchSystemNotification({
        key: 'run:1',
        category: 'agent',
        title: 'Agent finished',
      })
    ).toBe(false)
    expect(showNotification).not.toHaveBeenCalled()

    // User opts in with backgroundOnly = true (default)
    updateSystemNotificationPrefs({ enabled: true, backgroundOnly: true })

    // 1. Foreground focused tab -> recorded in feed, but NO duplicate OS/browser banner
    expect(
      dispatchSystemNotification({
        key: 'run:fg',
        category: 'agent',
        title: 'Foreground completion',
      })
    ).toBe(true)
    await act(async () => {
      await Promise.resolve()
    })
    expect(getSystemNotificationSnapshot().unreadCount).toBe(1)
    expect(showNotification).not.toHaveBeenCalled()

    // 2. Minimized / background tab (visibilityState === 'hidden') -> delivers OS/browser banner via Service Worker
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    expect(
      dispatchSystemNotification({
        key: 'run:bg',
        category: 'agent',
        title: 'Background completion',
        body: 'Synced 3 repositories',
        href: '/local/workdesk',
      })
    ).toBe(true)
    await act(async () => {
      await Promise.resolve()
    })
    expect(showNotification).toHaveBeenCalledTimes(1)
    expect(showNotification).toHaveBeenCalledWith(
      'Background completion',
      expect.objectContaining({
        body: 'Synced 3 repositories',
        tag: 'run:bg',
      })
    )

    // 3. Test alert (force: true) delivers even when tab is back in foreground
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    dispatchSystemNotification({
      key: 'test:1',
      category: 'agent',
      title: 'Test alert',
      force: true,
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(showNotification).toHaveBeenCalledTimes(2)
  })

  it('renders insecure-context guidance on plaintext LAN HTTP and denied recovery guidance when browser blocks notifications', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false })
    expect(detectNotificationEnvironment()).toBe('web_insecure_context')

    await renderWithProviders(<NotificationSettingsCard key="lan-http" />)
    expect(host.querySelector('[data-testid="notification-insecure-guide"]')).not.toBeNull()

    // Switch to HTTPS / localhost with denied browser permission
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: Object.assign(jest.fn(), {
        permission: 'denied',
        requestPermission: jest.fn().mockResolvedValue('denied'),
      }),
    })

    await renderWithProviders(<NotificationSettingsCard key="https-denied" />)
    expect(host.querySelector('[data-testid="notification-denied-guide"]')).not.toBeNull()
  })

  it('hides Desktop Auto-Updater UI in Web/Edge mode and displays cryptographic SHA-256 + Ed25519 badges & tamper alerts in Desktop App mode', async () => {
    // 1. Web / Edge mode: renders nothing
    await renderWithProviders(
      <div key="web-mode">
        <DesktopUpdateReadyBadge />
        <AppUpdateSettingsCard />
      </div>
    )
    expect(host.textContent).toBe('')

    // 2. Desktop App mode with verified update ready
    const installUpdateAndRestart = jest.fn().mockResolvedValue({ ok: true })
    const sendNotification = jest.fn().mockResolvedValue({ ok: true })
    installDesktopBridge({
      installUpdateAndRestart,
      sendNotification,
      getUpdateState: jest.fn().mockResolvedValue({
        ok: true,
        state: {
          currentVersion: '0.0.2',
          phase: 'ready',
          availableVersion: '0.0.3',
          notes: '- Tamper-proof auto-updater',
          totalBytes: 98_000_000,
          downloadedBytes: 98_000_000,
          verifiedSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          signatureVerified: true,
          writable: true,
        },
      }),
    })
    await act(async () => {
      resetDesktopUpdaterForTest({
        currentVersion: '0.0.2',
        phase: 'ready',
        availableVersion: '0.0.3',
        notes: '- Tamper-proof auto-updater',
        verifiedSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        signatureVerified: true,
        writable: true,
      })
      updateSystemNotificationPrefs({ enabled: true, backgroundOnly: true })
      dispatchSystemNotification({
        key: 'desk:1',
        category: 'agent',
        title: 'Minimized alert',
      })
    })
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'Minimized alert', onlyWhenUnfocused: true }))

    await renderWithProviders(
      <div key="desktop-mode">
        <DesktopUpdateReadyBadge />
        <AppUpdateSettingsCard />
      </div>
    )

    expect(host.querySelector('[data-testid="topbar-update-ready-btn"]')?.textContent).toContain('0.0.3')
    expect(host.querySelector('[data-testid="app-update-verified-panel"]')?.textContent).toContain('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')

    // 3. Tampered package rejected by Rust six-gate verifier -> renders red security alert & blocks install button
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('yggit:update-state', {
          detail: {
            currentVersion: '0.0.2',
            phase: 'security_rejected',
            securityCode: 'artifact_signature_invalid',
            errorMessage: 'Cryptographic Ed25519 signature verification failed',
            signatureVerified: false,
            writable: true,
          },
        })
      )
    })

    expect(host.querySelector('[data-testid="topbar-update-ready-btn"]')).toBeNull()
    expect(host.querySelector('[data-testid="app-update-install-btn"]')).toBeNull()
    expect(host.querySelector('[data-testid="app-update-security-alert"]')?.textContent).toContain('artifact_signature_invalid')

    // 4. Read-only /Volumes DMG mount warning
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('yggit:update-state', {
          detail: {
            currentVersion: '0.0.2',
            phase: 'ready',
            availableVersion: '0.0.3',
            signatureVerified: true,
            writable: false,
            readOnlyReason: 'read_only_volume',
          },
        })
      )
    })
    expect(host.querySelector('[data-testid="app-update-readonly-warn"]')?.textContent).toContain('/Applications')
    expect((host.querySelector('[data-testid="app-update-install-btn"]') as HTMLButtonElement).disabled).toBe(true)
  })
})
