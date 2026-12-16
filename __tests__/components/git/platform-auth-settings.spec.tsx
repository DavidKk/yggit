/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { PlatformAuthSettingsSection } from '@/components/git/agent/settings/auth/PlatformAuthSettingsSection'
import { SettingsSideNav } from '@/components/git/agent/settings/SettingsSideNav'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import type { ManagedOAuthProviderDefinition, PersonalPlatformCredentialSummary } from '@/lib/git/platform-auth-registry'

jest.mock('next/navigation', () => ({
  usePathname: () => '/local/settings/auth',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}))

describe('PlatformAuthSettingsSection (/settings/auth) UI & three authorization sources', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = global.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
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

  it('registers Authorization in SettingsSideNav and manages builtin OAuth, team presets, and personal PAT addition/revocation', async () => {
    const definitions: ManagedOAuthProviderDefinition[] = [
      {
        id: 'builtin:github.com',
        source: 'builtin',
        provider: 'github',
        origin: 'https://github.com',
        host: 'github.com',
        displayName: 'GitHub',
        clientId: 'Ov23liOfficialYggitId',
        oauthFlow: 'device',
      },
      {
        id: 'builtin:gitlab.com',
        source: 'builtin',
        provider: 'gitlab',
        origin: 'https://gitlab.com',
        host: 'gitlab.com',
        displayName: 'GitLab',
        clientId: 'gl-official-yggit-id',
        oauthFlow: 'device',
      },
      {
        id: 'team:git.team.internal',
        source: 'team',
        provider: 'gitlab',
        origin: 'https://git.team.internal',
        host: 'git.team.internal',
        displayName: 'Team GitLab',
        clientId: 'team-client-id',
        oauthFlow: 'auto',
      },
    ]

    let storedCredentials: PersonalPlatformCredentialSummary[] = [
      {
        provider: 'github',
        origin: 'https://github.com',
        host: 'github.com',
        username: 'DavidKk',
        authMethod: 'oauth',
        source: 'builtin',
      },
    ]

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = init?.method || 'GET'
      const mockJson = (status: number, data: unknown) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => data,
      })
      if (url.startsWith('/api/git/auth/credentials') && method === 'GET') {
        return mockJson(200, { ok: true, definitions, credentials: storedCredentials })
      }
      if (url.startsWith('/api/git/auth/credentials') && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as { provider: 'github' | 'gitlab'; origin: string }
        storedCredentials = [
          ...storedCredentials,
          {
            provider: body.provider,
            origin: body.origin,
            host: new URL(body.origin).host,
            username: 'david.jones',
            authMethod: 'pat',
            source: 'custom',
          },
        ]
        return mockJson(200, {
          ok: true,
          origin: body.origin,
          username: 'david.jones',
          credentials: storedCredentials,
        })
      }
      if (url.startsWith('/api/git/auth/credentials') && method === 'DELETE') {
        const parsedUrl = new URL(url, 'http://localhost')
        const targetOrigin = parsedUrl.searchParams.get('origin')
        storedCredentials = storedCredentials.filter((c) => c.origin !== targetOrigin)
        return mockJson(200, { ok: true, removed: true, credentials: storedCredentials })
      }
      return mockJson(404, { ok: false })
    }) as unknown as typeof fetch

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <div>
                <SettingsSideNav activeSection="auth" />
                <PlatformAuthSettingsSection />
              </div>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    // 1. SettingsSideNav registers "授权管理" link (/local/settings/auth)
    const authNavLink = host.querySelector('a[href="/local/settings/auth"]')
    expect(authNavLink).not.toBeNull()
    expect(authNavLink?.getAttribute('aria-label') || authNavLink?.textContent).toContain('授权管理')

    // 2. Builtin GitHub shows connected (@DavidKk) + Clear Auth; GitLab & Team GitLab show One-Click Authorize
    expect(host.querySelector('[data-testid="managed-auth-row-github.com"]')?.textContent).toContain('@DavidKk')
    expect(host.querySelector('[data-testid="revoke-btn-github.com"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="managed-auth-row-git.team.internal"]')?.textContent).toContain('团队预设')
    expect(host.querySelector('[data-testid="oauth-btn-git.team.internal"]')?.textContent).toContain('一键授权')

    // 3. Only Personal Access Token section exposes "+ 添加个人令牌"
    const addPatBtn = host.querySelector('[data-testid="add-personal-pat-btn"]') as HTMLButtonElement
    expect(addPatBtn).not.toBeNull()
    await act(async () => {
      addPatBtn.click()
    })

    // Switch to GitLab, paste full SSH clone URL, verify origin auto-extraction & pre-scoped deep link
    const gitlabRadio = document.querySelector('[data-testid="pat-provider-gitlab"]') as HTMLButtonElement
    await act(async () => {
      gitlabRadio.click()
    })

    const originInput = document.querySelector('[data-testid="pat-origin-input"]') as HTMLInputElement
    const tokenInput = document.querySelector('[data-testid="pat-token-input"]') as HTMLInputElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(originInput, 'git@git.inshopline.com:shopline/center-1/repo.git')
      originInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      originInput.focus()
      originInput.blur()
      originInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(originInput.value).toBe('https://git.inshopline.com')

    const deepLink = document.querySelector('[data-testid="pat-create-deep-link"]') as HTMLAnchorElement
    expect(deepLink.href).toContain('https://git.inshopline.com/-/user_settings/personal_access_tokens')
    expect(deepLink.href).toContain('scopes=api%2Cwrite_repository')

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(tokenInput, 'glpat-valid-token')
      tokenInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const form = document.querySelector('[data-testid="personal-pat-form"]') as HTMLFormElement
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(host.querySelector('[data-testid="personal-pat-row-git.inshopline.com"]')?.textContent).toContain('@david.jones')
  })
})
