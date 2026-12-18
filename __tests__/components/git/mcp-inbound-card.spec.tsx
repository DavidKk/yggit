/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { McpInboundDiagnosticsCard } from '@/components/git/agent/settings/McpInboundDiagnosticsCard'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'

let mockDriverMode: 'local' | 'edge' = 'local'

jest.mock('@/lib/git/driver', () => ({
  useGitDriver: () => ({ mode: mockDriverMode }),
}))

describe('McpInboundDiagnosticsCard settings UI', () => {
  let host: HTMLDivElement
  let root: Root
  const writeTextMock = jest.fn().mockResolvedValue(undefined)
  const originalFetch = global.fetch

  beforeEach(() => {
    mockDriverMode = 'local'
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    global.fetch = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase()
      const installed = method === 'POST'
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          data: {
            distributed: installed ? ['universal-agents', 'claude-code'] : undefined,
            warnings: [],
            targets: [
              {
                id: 'claude-code',
                label: 'Claude Code',
                detected: true,
                skillPath: '~/.claude/skills/yggit-diagnostics/SKILL.md',
                skillInstalled: installed,
                skillUpToDate: installed,
                mcpConfigPath: '~/.claude.json',
                mcpConfigured: installed,
                mcpEndpointMatches: installed,
              },
            ],
          },
        }),
      } as unknown as Response
    }) as typeof fetch
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    })
    writeTextMock.mockClear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    global.fetch = originalFetch
  })

  it('renders loopback endpoint, 4 read-only diagnostic tools, config/SKILL preview, and copy actions in Local mode', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <McpInboundDiagnosticsCard />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('/api/mcp')
    expect(host.textContent).toContain('yggit_get_peer_activity')
    expect(host.textContent).toContain('yggit_predict_conflicts')
    expect(host.textContent).toContain('yggit_get_repo_diagnostics')
    expect(host.textContent).toContain('yggit_get_recent_merges')

    const buttons = Array.from(host.querySelectorAll('button'))
    const copyConfigBtn = host.querySelector('[data-testid="mcp-copy-config-btn"]') as HTMLButtonElement
    expect(copyConfigBtn).not.toBeNull()
    expect(copyConfigBtn.textContent).toContain('复制配置')

    await act(async () => {
      copyConfigBtn.click()
    })
    expect(writeTextMock).toHaveBeenCalledTimes(1)
    expect(writeTextMock.mock.calls[0][0]).toContain('"yggit-diagnostics"')

    const previewSkillBtn = buttons.find((b) => b.textContent?.includes('预览 Skill'))
    await act(async () => {
      previewSkillBtn?.click()
    })
    expect(host.querySelector('pre')?.textContent).toContain('name: yggit-diagnostics')

    // Verify detected external Agent list and compact Install All distribution action
    expect(host.textContent).toContain('Claude Code')
    const distributeAllBtn = host.querySelector('[data-testid="mcp-distribute-all-btn"]') as HTMLButtonElement
    expect(distributeAllBtn).not.toBeNull()
    expect(distributeAllBtn.textContent).toContain('全部下发')
    await act(async () => {
      distributeAllBtn.click()
    })
    expect(host.textContent).toContain('已同步')
  })

  it('shows disabled notice when rendered in Edge mode', async () => {
    mockDriverMode = 'edge'
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <McpInboundDiagnosticsCard />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('纯浏览器模式不可用')
    expect(host.querySelector('[data-testid="mcp-inbound-endpoint"]')).toBeNull()
  })
})
