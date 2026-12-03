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
import {
  type AgentPermissionMode,
  type AgentPermissionStore,
  buildRuntimePermissionConfig,
  defaultAgentPermissionStore,
  detectPermissionModeFromRules,
} from '@/lib/agent/permissions'

let mockPathname = '/local/settings/permissions'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}))

function buildAgentCtx(overrides: Partial<AgentContextValue> = {}): AgentContextValue {
  const defaultStore = defaultAgentPermissionStore()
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
    permissionConfig: defaultStore.local,
    permissionStore: defaultStore,
    setPermissionRule: jest.fn(),
    setPermissionScopeQuickAction: jest.fn(),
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

describe('Agent permissions settings page, Local/Remote fine-grained rules, popover, and approval banner', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    mockPathname = '/local/settings/permissions'
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    window.history.replaceState(null, '', '/local/settings/permissions')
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

  it('separates LOCAL/EDGE runtimes and allows fine-grained Local vs Remote rule configuration', async () => {
    let store: AgentPermissionStore = defaultAgentPermissionStore()
    const setPermissionMode = jest.fn((next: AgentPermissionMode, scope: 'local' | 'edge' = 'local') => {
      if (next !== 'custom') {
        store = { ...store, [scope]: buildRuntimePermissionConfig(next) }
      }
    })
    const setPermissionRule = jest.fn((category, action, scope: 'local' | 'edge' = 'local') => {
      const nextRules = { ...store[scope].rules, [category]: action }
      store = { ...store, [scope]: { mode: detectPermissionModeFromRules(nextRules), rules: nextRules } }
    })

    const renderPage = async () => {
      await act(async () => {
        root.render(
          <LocaleProvider key="zh" initialLocale="zh">
            <NotificationProvider>
              <AgentContext.Provider
                value={buildAgentCtx({
                  permissionMode: store.local.mode,
                  permissionConfig: store.local,
                  permissionStore: store,
                  setPermissionMode,
                  setPermissionRule,
                })}
              >
                <PermissionsSettingsSection />
              </AgentContext.Provider>
            </NotificationProvider>
          </LocaleProvider>
        )
      })
    }

    await renderPage()
    expect(host.textContent).toContain('Agent 操作权限控制')
    expect(host.textContent).toContain('工作区与分支')
    expect(host.textContent).toContain('暂存栈管理')
    expect(host.textContent).toContain('标签管理')
    expect(host.textContent).toContain('工作树管理')
    expect(host.textContent).toContain('子模块管理')
    expect(host.textContent).toContain('远程仓库与网络同步')

    const remoteDestructiveGroup = host.querySelector('[role="group"][aria-label="远程强推与删除远端引用"]')
    expect(remoteDestructiveGroup).not.toBeNull()
    const denyBtn = Array.from(remoteDestructiveGroup!.querySelectorAll('button')).find((b) => b.textContent?.includes('禁止执行'))
    expect(denyBtn).toBeDefined()
    await act(async () => {
      denyBtn!.click()
    })
    expect(setPermissionRule).toHaveBeenCalledWith('remote_force_delete', 'deny', 'local')

    await renderPage()
    expect(host.textContent).toContain('自定义策略')
    expect(host.textContent).not.toContain('EDGE 模式下服务端 CLI 兜底与远程 Git 推送在底层始终禁用')
    expect(host.querySelector('[role="tablist"][aria-label="Runtime permission scope"]')).toBeNull()

    mockPathname = '/settings/permissions'
    await renderPage()
    expect(host.textContent).toContain('EDGE 模式下服务端 CLI 兜底与远程 Git 推送在底层始终禁用')
  })

  it('keeps AgentQuickModelPopover focused on Model & Platform without inline permission controls', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider key="en" initialLocale="en">
          <AgentContext.Provider value={buildAgentCtx()}>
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
    expect(popup?.textContent).not.toContain('Operation Permission')
    expect(popup?.textContent).not.toContain('Local Writes')
    expect(popup?.textContent).not.toContain('Remote Actions')
    expect(popup?.querySelector('a[href="/local/settings/models"]')).not.toBeNull()
  })

  it('renders batch transaction steps and scope/risk badges in AgentApprovalBanner and invokes Allow once', async () => {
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
                args: { args: ['push', '--force', 'origin', 'feat'] },
                commandPreview: '1. git add .\n2. git push --force origin feat',
                risk: 'destructive',
                scope: 'remote',
                category: 'remote_force_delete',
                summary: 'Transaction batch (2 steps, 1 requiring approval)',
                steps: [
                  {
                    tool: 'yggit_stage_git_files',
                    commandPreview: 'yggit_stage_git_files({"files":["a.ts"]})',
                    risk: 'write',
                    scope: 'local',
                    category: 'stage_unstage',
                    decision: 'allow',
                    summary: 'Stage files',
                  },
                  {
                    tool: 'run_git_command',
                    commandPreview: 'git push --force origin feat',
                    risk: 'destructive',
                    scope: 'remote',
                    category: 'remote_force_delete',
                    decision: 'ask',
                    summary: 'Force push',
                  },
                ],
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

    expect(host.textContent).toContain('git push --force origin feat')
    expect(host.textContent).toContain('原子事务批量确认')
    expect(host.textContent).toContain('自动')
    expect(host.textContent).toContain('需确认')
    expect(host.textContent).toContain('远程')
    expect(host.textContent).toContain('高危操作')
    const approveBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('允许本次'))
    expect(approveBtn).toBeDefined()

    await act(async () => {
      approveBtn!.click()
    })
    expect(resolvePendingApproval).toHaveBeenCalledWith(true)
  })
})
