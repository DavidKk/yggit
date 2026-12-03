/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AuthSessionProvider } from '@/components/auth/AuthSessionProvider'
import { AgentApprovalBanner } from '@/components/git/agent/AgentApprovalBanner'
import { AgentQuickModelPopover } from '@/components/git/agent/AgentQuickModelPopover'
import { PermissionsSettingsSection } from '@/components/git/agent/settings/PermissionsSettingsSection'
import { SettingsSideNav } from '@/components/git/agent/settings/SettingsSideNav'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import type { AgentPermissionMode } from '@/lib/agent/permissions'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/local/settings/permissions',
  useSearchParams: () => new URLSearchParams(),
}))

function buildAgentCtx(overrides: Partial<AgentContextValue> = {}): AgentContextValue {
  return {
    config: DEFAULT_MODEL_PROFILE.config,
    profiles: [DEFAULT_MODEL_PROFILE],
    activeProfileId: DEFAULT_MODEL_PROFILE.id,
    saveProfile: jest.fn(),
    deleteProfile: jest.fn(),
    selectProfile: jest.fn(),
    toggleProfileEnabled: jest.fn(),
    redactionOptions: DEFAULT_REDACTION_OPTIONS,
    setRedactionOptions: jest.fn(),
    permissionMode: 'ask_dangerous',
    setPermissionMode: jest.fn(),
    pendingApproval: null,
    resolvePendingApproval: jest.fn(async () => {}),
    dockMode: 'collapsed',
    setDockMode: jest.fn(),
    messages: [],
    isProcessing: false,
    sendMessage: jest.fn(),
    retryMessage: jest.fn(),
    clearMessages: jest.fn(),
    activeResultSummary: null,
    activeRepo: '',
    setActiveRepo: jest.fn(),
    modelFilter: DEFAULT_MODEL_FILTER,
    setModelFilter: jest.fn(),
    ...overrides,
  }
}

describe('Agent permissions settings page, popover option, and approval banner', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    window.localStorage.clear()
    globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 401 })) as unknown as typeof fetch
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    globalThis.fetch = originalFetch
  })

  it('includes /local/settings/permissions in SettingsSideNav', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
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
            <SettingsSideNav activeSection="permissions" />
          </AuthSessionProvider>
        </LocaleProvider>
      )
    })

    const link = host.querySelector('a[href="/local/settings/permissions"]')
    expect(link).not.toBeNull()
    expect(link?.getAttribute('aria-current')).toBe('page')
  })

  it('switches global permission modes and shows high-risk notice for skip_all', async () => {
    let currentMode: AgentPermissionMode = 'ask_dangerous'
    const setPermissionMode = jest.fn((next: AgentPermissionMode) => {
      currentMode = next
    })

    const renderPage = async () => {
      await act(async () => {
        root.render(
          <LocaleProvider key="zh" initialLocale="zh">
            <NotificationProvider>
              <AgentContext.Provider value={buildAgentCtx({ permissionMode: currentMode, setPermissionMode })}>
                <PermissionsSettingsSection />
              </AgentContext.Provider>
            </NotificationProvider>
          </LocaleProvider>
        )
      })
    }

    await renderPage()
    expect(host.textContent).toContain('Agent 操作权限控制')
    expect(host.textContent).toContain('仅危险操作询问')

    const skipBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('全部跳过确认'))
    expect(skipBtn).toBeDefined()
    await act(async () => {
      skipBtn!.click()
    })
    expect(setPermissionMode).toHaveBeenCalledWith('skip_all')

    await renderPage()
    expect(host.textContent).toContain('已开启“全部跳过确认”')
  })

  it('exposes the shared permission mode selector inside AgentQuickModelPopover', async () => {
    const setPermissionMode = jest.fn()
    await act(async () => {
      root.render(
        <LocaleProvider key="en" initialLocale="en">
          <AgentContext.Provider value={buildAgentCtx({ permissionMode: 'ask_dangerous', setPermissionMode })}>
            <AgentQuickModelPopover />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    const trigger = host.querySelector('button[aria-label="Model & Platform"]') as HTMLButtonElement | null
    expect(trigger).not.toBeNull()
    await act(async () => {
      trigger!.click()
    })

    const popup = document.body.querySelector('[data-agent-popover="true"]')
    expect(popup).not.toBeNull()
    expect(popup?.textContent).toContain('Operation Permission')
    expect(popup?.querySelector('a[href="/local/settings/permissions"]')).not.toBeNull()
  })

  it('renders AgentApprovalBanner and invokes Allow once / Deny', async () => {
    const resolvePendingApproval = jest.fn(async () => {})
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <AgentContext.Provider
            value={buildAgentCtx({
              pendingApproval: {
                id: 'app-1',
                source: 'server',
                runId: 'run-1',
                tool: 'run_git_command',
                args: { args: ['stash', 'drop', 'stash@{0}'] },
                commandPreview: 'git stash drop stash@{0}',
                risk: 'destructive',
                summary: 'Execute fallback command: git stash drop stash@{0}',
                createdAt: Date.now(),
              },
              resolvePendingApproval,
            })}
          >
            <AgentApprovalBanner />
          </AgentContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('git stash drop stash@{0}')
    const approveBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('允许本次'))
    const denyBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('拒绝'))
    expect(approveBtn).toBeDefined()
    expect(denyBtn).toBeDefined()

    await act(async () => {
      approveBtn!.click()
    })
    expect(resolvePendingApproval).toHaveBeenCalledWith(true)
  })
})
