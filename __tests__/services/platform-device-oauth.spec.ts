import { listLocalPlatformCredentials, pollPlatformDeviceFlow, startPlatformDeviceFlow } from '@/services/git/platform-device-oauth'

jest.mock('@/lib/security/ssrf', () => ({
  assertSafeOutboundUrl: jest.fn(async (raw: string) => new URL(raw)),
}))

jest.mock('@/services/git/projects', () => ({
  authorizeGitHostCredentialOnly: jest.fn(async (input: { host: 'github' | 'gitlab'; baseUrl: string }) => ({
    ok: true,
    host: input.host,
    baseUrl: input.baseUrl,
    label: 'davidkk',
  })),
  listStoredCredentialMetadata: jest.fn(() => [
    {
      host: 'github',
      baseUrl: 'https://github.com',
      username: 'davidkk',
      authMethod: 'oauth',
      updatedAt: 1700000000000,
      hasRefreshToken: false,
    },
  ]),
  revokeGitHostCredential: jest.fn(() => ({ ok: true, removed: true })),
}))

describe('platform-device-oauth: RFC 8628 polling, GitLab <17.2 PKCE fallback, and non-secret Local listing', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it('never exposes raw tokens in listLocalPlatformCredentials output', () => {
    const creds = listLocalPlatformCredentials()
    expect(creds).toHaveLength(1)
    expect(creds[0]).toEqual({
      provider: 'github',
      origin: 'https://github.com',
      host: 'github.com',
      username: 'davidkk',
      authMethod: 'oauth',
      source: 'builtin',
      updatedAt: 1700000000000,
      expiresAt: undefined,
      hasRefreshToken: false,
    })
    expect('token' in (creds[0] as unknown as Record<string, unknown>)).toBe(false)
    expect('refreshToken' in (creds[0] as unknown as Record<string, unknown>)).toBe(false)
  })

  it('falls back to secretless PKCE when a self-hosted GitLab <17.2 returns 404 on /oauth/authorize_device', async () => {
    global.fetch = jest.fn(async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch

    const res = await startPlatformDeviceFlow({
      provider: 'gitlab',
      origin: 'https://git.corp.example.com',
      mode: 'local',
      clientId: 'corp-gitlab-client-id',
    })

    expect(res).toEqual({
      kind: 'fallback_pkce',
      clientId: 'corp-gitlab-client-id',
    })
  })

  it('completes Device Flow polling with slow_down backoff and omits accessToken in Local mode response', async () => {
    let callIdx = 0
    global.fetch = jest.fn(async () => {
      callIdx += 1
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            device_code: 'dev_secret_123',
            user_code: 'ABCD-1234',
            verification_uri: 'https://github.com/login/device',
            expires_in: 900,
            interval: 3,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (callIdx === 2) {
        return new Response(JSON.stringify({ error: 'slow_down' }), { status: 200 })
      }
      return new Response(JSON.stringify({ access_token: 'gho_secret_oauth_token' }), { status: 200 })
    }) as unknown as typeof fetch

    const nowSpy = jest.spyOn(Date, 'now')
    let fakeNow = 1_000_000
    nowSpy.mockImplementation(() => fakeNow)

    try {
      const started = await startPlatformDeviceFlow({
        provider: 'github',
        origin: 'https://github.com',
        mode: 'local',
        clientId: 'Ov23liTestClientId',
      })
      expect(started.kind).toBe('device')
      if (started.kind !== 'device') return
      expect(started.userCode).toBe('ABCD-1234')

      // Advance past initial 3s interval -> hits `slow_down`, increasing interval from 3s to 8s
      fakeNow += 4_000
      const poll1 = await pollPlatformDeviceFlow(started.sessionId)
      expect(poll1).toEqual({ status: 'pending', interval: 8 })

      // Advance past 8s backoff -> completes token exchange
      fakeNow += 9_000
      const poll2 = await pollPlatformDeviceFlow(started.sessionId)
      expect(poll2).toEqual({
        status: 'authorized',
        mode: 'local',
        provider: 'github',
        origin: 'https://github.com',
        host: 'github.com',
        username: 'davidkk',
      })
      expect('accessToken' in poll2).toBe(false)
    } finally {
      nowSpy.mockRestore()
    }
  })
})
