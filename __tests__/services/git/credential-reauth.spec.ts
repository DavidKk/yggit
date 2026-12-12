import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const mockRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-credential-reauth-test-'))

jest.mock('@/constants/paths', () => ({
  ROOT_PATH: mockRoot,
  DATA_DIR_NAME: 'data',
  DATA_DIR: path.join(mockRoot, 'data'),
}))

jest.mock('@/lib/security/ssrf', () => ({
  assertSafeOutboundUrl: async (raw: string) => new URL(raw),
  assertSafeGitRemoteUrl: async (raw: string) => raw,
}))

import { findLocalOAuthAppConfig } from '@/services/git/oauth-app-store'
import { completePlatformOAuthCallback, getPlatformOAuthConfigInfo, refreshGitLabOAuthCredential, startPlatformOAuth } from '@/services/git/platform-oauth'
import { authorizeGitHostCredentialOnly, findLocalHostCredential, revokeGitHostCredential } from '@/services/git/projects'

describe('host credential persistence across re-authorization', () => {
  const originalFetch = global.fetch

  afterAll(() => {
    global.fetch = originalFetch
    fs.rmSync(mockRoot, { recursive: true, force: true })
  })

  it('overwrites an existing host token and refreshToken instead of writing back stale entries', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ username: 'zhongjiahao' }),
      text: async () => JSON.stringify({ username: 'zhongjiahao' }),
    })) as unknown as typeof fetch

    await authorizeGitHostCredentialOnly({
      host: 'gitlab',
      baseUrl: 'https://git.example.com',
      token: 'old-expired-token',
      refreshToken: 'refresh-1',
      expiresAt: 1000,
    })
    expect(findLocalHostCredential('gitlab', 'https://git.example.com')).toMatchObject({
      token: 'old-expired-token',
      refreshToken: 'refresh-1',
      expiresAt: 1000,
    })

    // Re-authorize the same origin (exact regression: saveCredential previously mutated a separate readCredentials() copy).
    await authorizeGitHostCredentialOnly({
      host: 'gitlab',
      baseUrl: 'https://git.example.com',
      token: 'fresh-token-after-reauth',
      refreshToken: 'refresh-2',
      expiresAt: 999999,
    })
    expect(findLocalHostCredential('gitlab', 'https://git.example.com')).toMatchObject({
      token: 'fresh-token-after-reauth',
      refreshToken: 'refresh-2',
      expiresAt: 999999,
    })

    // Replacing with a personal access token (no refreshToken) clears obsolete OAuth refresh fields.
    await authorizeGitHostCredentialOnly({
      host: 'gitlab',
      baseUrl: 'https://git.example.com',
      token: 'manual-pat-token',
    })
    const updated = findLocalHostCredential('gitlab', 'https://git.example.com')
    expect(updated?.token).toBe('manual-pat-token')
    expect(updated?.refreshToken).toBeUndefined()
    expect(updated?.expiresAt).toBeUndefined()

    expect(revokeGitHostCredential({ host: 'gitlab', baseUrl: 'https://git.example.com' })).toEqual({ ok: true, removed: true })
    expect(findLocalHostCredential('gitlab', 'https://git.example.com')).toBeNull()
  })

  it('remembers OAuth clientId and clientSecret for local re-authorization and background GitLab token refresh', async () => {
    const start1 = startPlatformOAuth({
      provider: 'gitlab',
      origin: 'https://gitlab.company.com',
      host: 'gitlab.company.com',
      mode: 'local',
      requestOrigin: 'http://localhost:9009',
      clientId: 'app-id-123',
      clientSecret: 'app-secret-xyz',
    })
    expect(start1.authorizeUrl).toContain('client_id=app-id-123')
    expect(findLocalOAuthAppConfig('gitlab', 'https://gitlab.company.com')).toEqual({
      clientId: 'app-id-123',
      clientSecret: 'app-secret-xyz',
    })

    const info = getPlatformOAuthConfigInfo({
      provider: 'gitlab',
      origin: 'https://gitlab.company.com',
      mode: 'local',
      requestOrigin: 'http://localhost:9009',
    })
    expect(info).toMatchObject({
      provider: 'gitlab',
      clientIdConfigured: true,
      defaultClientId: 'app-id-123',
      hasSavedClientSecret: true,
    })
    expect(JSON.stringify(info)).not.toContain('app-secret-xyz')

    // Re-authorizing without re-typing clientSecret reuses the saved secret in token exchange.
    const start2 = startPlatformOAuth({
      provider: 'gitlab',
      origin: 'https://gitlab.company.com',
      host: 'gitlab.company.com',
      mode: 'local',
      requestOrigin: 'http://localhost:9009',
      clientId: 'app-id-123',
    })
    const bodies: string[] = []
    global.fetch = jest.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body === 'string') bodies.push(init.body)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'oauth-access-1',
          refresh_token: 'oauth-refresh-1',
          expires_in: 7200,
          username: 'alice',
        }),
        text: async () => '{}',
      }
    }) as unknown as typeof fetch

    const cb = await completePlatformOAuthCallback({ code: 'auth-code', state: start2.state })
    expect(cb.ok).toBe(true)
    expect(bodies[0]).toContain('client_secret=app-secret-xyz')

    // Background token refresh works using the saved UI clientId + clientSecret without .env vars.
    const refreshed = await refreshGitLabOAuthCredential('https://gitlab.company.com')
    expect(refreshed).toBe('oauth-access-1')
    expect(bodies[bodies.length - 1]).toContain('grant_type=refresh_token')
    expect(bodies[bodies.length - 1]).toContain('client_id=app-id-123')
    expect(bodies[bodies.length - 1]).toContain('client_secret=app-secret-xyz')

    // Explicit clearSavedSecret removes the remembered secret.
    startPlatformOAuth({
      provider: 'gitlab',
      origin: 'https://gitlab.company.com',
      host: 'gitlab.company.com',
      mode: 'local',
      requestOrigin: 'http://localhost:9009',
      clientId: 'app-id-123',
      clearSavedSecret: true,
    })
    expect(findLocalOAuthAppConfig('gitlab', 'https://gitlab.company.com')).toEqual({
      clientId: 'app-id-123',
      clientSecret: undefined,
    })
  })
})
