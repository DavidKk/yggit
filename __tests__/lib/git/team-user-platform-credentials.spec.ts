import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getAuthSessionStatus } from '@/lib/auth/service'
import {
  deleteRequestUserPlatformCredential,
  hasRequestUserPlatformCredential,
  listRequestUserPlatformCredentials,
  resolveRequestUserPlatformCredential,
  upsertRequestUserPlatformCredential,
} from '@/services/auth/user-platform-credentials'

jest.mock('@/lib/auth/service', () => ({
  getAuthSessionStatus: jest.fn(),
}))

jest.mock('@/services/team/client-binding', () => ({
  getClientTeamBindingStatus: () => ({ connected: false, paused: false }),
  forwardAuthenticatedTeamRequest: jest.fn(),
}))

const mockGetAuthSessionStatus = getAuthSessionStatus as jest.MockedFunction<typeof getAuthSessionStatus>

describe('Team per-user encrypted platform credentials isolation', () => {
  const originalEnv = process.env
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-team-cred-test-'))
    process.env = {
      ...originalEnv,
      YGGIT_AUTH_DB_PATH: path.join(tmpDir, 'auth.db'),
      YGGIT_AUTH_SECRET: 'unit-test-team-session-secret-32chars!!',
    }
    mockGetAuthSessionStatus.mockReset()
  })

  afterEach(() => {
    process.env = originalEnv
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function mockTeamSession(userId: string | null) {
    mockGetAuthSessionStatus.mockResolvedValue({
      authEnabled: Boolean(userId),
      envLocked: true,
      authMode: 'builtin',
      signetEnabled: false,
      needsSetup: false,
      storageAvailable: true,
      passwordLoginAvailable: true,
      envAdminConfigured: false,
      user: userId
        ? {
            id: userId,
            username: userId,
            displayName: userId,
            role: 'developer',
            permissions: ['git:read'],
            disabled: false,
            source: 'builtin',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
        : null,
    } as never)
  }

  it('seals credentials per Team user_id, isolates across users, blocks anonymous callers, and never exposes raw tokens in list', async () => {
    const req = new Request('http://localhost:9009/api/git/remote-read')
    const origin = 'https://git.inshopline.com'

    // 1. Anonymous / Personal unauthenticated session never persists or resolves server credentials
    mockTeamSession(null)
    expect(
      await upsertRequestUserPlatformCredential(req, {
        origin,
        provider: 'gitlab',
        username: 'anon',
        authMethod: 'pat',
        token: 'glpat-should-not-save',
      })
    ).toBe(false)
    expect(await hasRequestUserPlatformCredential(req, origin)).toBe(false)

    // 2. Authenticated Team User A saves their personal GitLab token
    mockTeamSession('user_alice')
    expect(
      await upsertRequestUserPlatformCredential(req, {
        origin,
        provider: 'gitlab',
        username: 'alice',
        authMethod: 'oauth',
        token: 'gl-oauth-alice-secret',
      })
    ).toBe(true)

    expect(await hasRequestUserPlatformCredential(req, 'git.inshopline.com')).toBe(true)
    const aliceCred = await resolveRequestUserPlatformCredential(req, 'https://git.inshopline.com/shopline/admin.git')
    expect(aliceCred?.token).toBe('gl-oauth-alice-secret')
    expect(aliceCred?.authMethod).toBe('oauth')

    const aliceList = await listRequestUserPlatformCredentials(req)
    expect(aliceList).toHaveLength(1)
    expect(aliceList[0].username).toBe('alice')
    expect('token' in aliceList[0]).toBe(false)

    // 3. Authenticated Team User B CANNOT see or decrypt User A's GitLab token
    mockTeamSession('user_bob')
    expect(await hasRequestUserPlatformCredential(req, origin)).toBe(false)
    expect(await resolveRequestUserPlatformCredential(req, origin)).toBeNull()
    expect(await listRequestUserPlatformCredentials(req)).toEqual([])

    // 4. User B stores their own distinct token; revoking User A's token leaves User B intact
    await upsertRequestUserPlatformCredential(req, {
      origin,
      provider: 'gitlab',
      username: 'bob',
      authMethod: 'pat',
      token: 'glpat-bob-secret',
    })

    mockTeamSession('user_alice')
    expect(await deleteRequestUserPlatformCredential(req, origin)).toBe(true)
    expect(await resolveRequestUserPlatformCredential(req, origin)).toBeNull()

    mockTeamSession('user_bob')
    expect((await resolveRequestUserPlatformCredential(req, origin))?.token).toBe('glpat-bob-secret')
  })
})
