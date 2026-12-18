/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { GeneralSettingsSection } from '@/components/git/agent/settings/GeneralSettingsSection'
import { StorageSettingsSection } from '@/components/git/agent/settings/StorageSettingsSection'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'local',
  useGitDriver: () => ({ mode: 'local', isEdge: false, isLocal: true, setMode: jest.fn() }),
  getGitDriver: () => ({ getProjects: async () => ({ projects: [] }), clearCache: jest.fn() }),
}))

describe('GeneralSettingsSection i18n', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/storage') {
        return {
          ok: true,
          json: async () => ({
            isLocal: true,
            dataPath: '/tmp/yggit-data',
            totalBytes: 1024,
            items: [{ name: 'agent-chats', label: 'Git AI 对话记录', desc: 'desc', path: '/tmp/yggit-data/agent-chats', bytes: 1024, clearable: true }],
          }),
        } as Response
      }
      return { ok: true, json: async () => ({}) } as Response
    }) as typeof fetch
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    globalThis.fetch = originalFetch
  })

  it('renders localized Chinese and English labels on /local/settings/general', async () => {
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh" initialPreference="zh">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <NotificationProvider>
              <ConfirmProvider>
                <>
                  <GeneralSettingsSection />
                  <StorageSettingsSection />
                </>
              </ConfirmProvider>
            </NotificationProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('外观与语言偏好')
    expect(host.textContent).toContain('界面主题')
    expect(host.textContent).toContain('显示语言')
    expect(host.textContent).toContain('本地数据存储')
    expect(host.textContent).toContain('Git AI 对话记录')
    expect(host.textContent).not.toContain('Appearance & Preferences')

    await act(async () => {
      root.render(
        <LocaleProvider key="en" initialLocale="en" initialPreference="en">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <NotificationProvider>
              <ConfirmProvider>
                <>
                  <GeneralSettingsSection />
                  <StorageSettingsSection />
                </>
              </ConfirmProvider>
            </NotificationProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('Appearance & Preferences')
    expect(host.textContent).toContain('Display Language')
    expect(host.textContent).toContain('Local Data Storage')
    expect(host.textContent).toContain('Git AI Chat Threads')

    await act(async () => {
      root.render(
        <LocaleProvider key="ko" initialLocale="ko" initialPreference="ko">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <NotificationProvider>
              <ConfirmProvider>
                <>
                  <GeneralSettingsSection />
                  <StorageSettingsSection />
                </>
              </ConfirmProvider>
            </NotificationProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('외관 및 언어 설정')
    expect(host.textContent).toContain('표시 언어')
    expect(host.textContent).toContain('로컬 데이터 저장소')
    expect(host.textContent).not.toContain('Appearance & Preferences')
  })
})
