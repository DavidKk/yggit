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

  beforeEach(() => {
    mockDriverMode = 'local'
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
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
    const copyConfigBtn = buttons.find((b) => b.textContent?.includes('JSON'))
    expect(copyConfigBtn).toBeDefined()

    await act(async () => {
      copyConfigBtn?.click()
    })
    expect(writeTextMock).toHaveBeenCalledTimes(1)
    expect(writeTextMock.mock.calls[0][0]).toContain('"yggit-diagnostics"')

    const previewSkillBtn = buttons.find((b) => b.textContent?.includes('预览 SKILL.md'))
    await act(async () => {
      previewSkillBtn?.click()
    })
    expect(host.querySelector('pre')?.textContent).toContain('name: yggit-diagnostics')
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
