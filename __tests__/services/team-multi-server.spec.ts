import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { TeamBootstrapPayload } from '@/lib/team/types'
import {
  connectTeamServerWithToken,
  deriveTeamProfileId,
  forwardAuthenticatedTeamRequest,
  getClientTeamBindingStatus,
  logoutTeamProfile,
  removeTeamProfile,
  renameTeamProfile,
  switchTeamProfile,
  TeamAuthRequiredError,
} from '@/services/team/client-binding'
import { sealTeamSecret } from '@/services/team-server/crypto-vault'

function makeBootstrapPayload(teamName: string, username: string): TeamBootstrapPayload {
  return {
    user: {
      id: `usr_${username}`,
      username,
      displayName: username,
      role: 'developer',
      permissions: [],
      disabled: false,
      source: 'builtin',
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    },
    llmGateway: { models: [], maxConcurrentRunsPerUser: 3 },
    oauthProviders: [],
    governance: {
      teamName,
      lockPersonalModels: true,
      lockPersonalRules: true,
      mandatorySecretScan: true,
      mandatoryCaseCollisionGuard: true,
      teamSkills: [],
      mrCheckRules: [],
    },
  }
}

describe('Phase 2 Multi-Team Server Binding & Quick Switching', () => {
  let prevDataDir: string | undefined
  let tmpDir: string

  beforeEach(() => {
    prevDataDir = process.env.YGGIT_DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-multi-team-'))
    process.env.YGGIT_DATA_DIR = tmpDir
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    if (prevDataDir === undefined) delete process.env.YGGIT_DATA_DIR
    else process.env.YGGIT_DATA_DIR = prevDataDir
  })

  it('migrates v1 binding files transparently into v2 profiles preserving paused state', () => {
    const origin = 'http://legacy-team.local:9010'
    const sealedToken = sealTeamSecret('yggit_pat_legacy_secret', `yggit:client-team-binding:${origin}`)
    fs.writeFileSync(
      path.join(tmpDir, 'team-client-binding.json'),
      JSON.stringify({
        v: 1,
        serverOrigin: origin,
        paused: true,
        sealedToken,
        snapshot: makeBootstrapPayload('Legacy Team', 'alice'),
        lastSyncedAt: 123456,
      }),
      'utf8'
    )

    const status = getClientTeamBindingStatus(tmpDir)
    expect(status.connected).toBe(false)
    expect(status.paused).toBe(true)
    expect(status.profiles).toHaveLength(1)
    expect(status.profiles?.[0]).toMatchObject({
      id: deriveTeamProfileId(origin),
      label: 'Legacy Team',
      serverOrigin: origin,
      hasToken: true,
    })

    const upgraded = JSON.parse(fs.readFileSync(path.join(tmpDir, 'team-client-binding.json'), 'utf8')) as { v: number; activeProfileId: string | null }
    expect(upgraded.v).toBe(2)
    expect(upgraded.activeProfileId).toBeNull()
  })

  it('supports binding multiple Team Servers, isolated switching, token separation, and partial logout/removal', async () => {
    const seenAuthCalls: Array<{ url: string; auth: string | null }> = []
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      const authHeader = headers.get('Authorization')
      seenAuthCalls.push({ url, auth: authHeader })

      if (url === 'http://team-a.local:9010/api/team/bootstrap') {
        return new Response(JSON.stringify({ ok: true, data: makeBootstrapPayload('Core Alpha', 'alice') }), { status: 200 })
      }
      if (url === 'http://team-b.local:9011/api/team/bootstrap') {
        return new Response(JSON.stringify({ ok: true, data: makeBootstrapPayload('Delivery Beta', 'alice_b') }), { status: 200 })
      }
      if (url.endsWith('/api/team/ping')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      return new Response('Not Found', { status: 404 })
    }

    const statusA = await connectTeamServerWithToken({ serverOrigin: 'http://team-a.local:9010', token: 'yggit_pat_token_alpha', dataDir: tmpDir }, mockFetch)
    expect(statusA.connected).toBe(true)
    expect(statusA.teamName).toBe('Core Alpha')
    expect(statusA.profiles).toHaveLength(1)

    const statusB = await connectTeamServerWithToken({ serverOrigin: 'http://team-b.local:9011', token: 'yggit_pat_token_beta', dataDir: tmpDir }, mockFetch)
    expect(statusB.connected).toBe(true)
    expect(statusB.teamName).toBe('Delivery Beta')
    expect(statusB.profiles).toHaveLength(2)

    const idA = deriveTeamProfileId('http://team-a.local:9010')
    const idB = deriveTeamProfileId('http://team-b.local:9011')

    // Forwarded request uses Team B's exact token and origin
    await forwardAuthenticatedTeamRequest('/api/team/ping', undefined, { dataDir: tmpDir, fetchImpl: mockFetch })
    expect(seenAuthCalls.at(-1)).toEqual({
      url: 'http://team-b.local:9011/api/team/ping',
      auth: 'Bearer yggit_pat_token_beta',
    })

    // Switch to Personal Workspace
    const personalStatus = await switchTeamProfile('personal', tmpDir, mockFetch)
    expect(personalStatus.connected).toBe(false)
    expect(personalStatus.paused).toBe(true)
    expect(personalStatus.activeProfileId).toBeNull()
    expect(personalStatus.profiles).toHaveLength(2)

    // Switch back directly to Team A -> sends ONLY Team A's token
    const switchedToA = await switchTeamProfile(idA, tmpDir, mockFetch)
    expect(switchedToA.connected).toBe(true)
    expect(switchedToA.activeProfileId).toBe(idA)
    await forwardAuthenticatedTeamRequest('/api/team/ping', undefined, { dataDir: tmpDir, fetchImpl: mockFetch })
    expect(seenAuthCalls.at(-1)).toEqual({
      url: 'http://team-a.local:9010/api/team/ping',
      auth: 'Bearer yggit_pat_token_alpha',
    })

    // Rename Team A profile
    const renamed = renameTeamProfile(idA, 'Custom Alpha Alias', tmpDir)
    expect(renamed.activeProfileLabel).toBe('Custom Alpha Alias')

    // Signing out Team B does NOT affect active Team A session, and switching to B requires re-auth
    const afterLogoutB = logoutTeamProfile(idB, tmpDir)
    expect(afterLogoutB.connected).toBe(true)
    expect(afterLogoutB.activeProfileId).toBe(idA)
    expect(afterLogoutB.profiles?.find((p) => p.id === idB)?.hasToken).toBe(false)
    await expect(switchTeamProfile(idB, tmpDir, mockFetch)).rejects.toBeInstanceOf(TeamAuthRequiredError)

    // Remove Team B cleanly leaves Team A intact
    const afterRemoveB = removeTeamProfile(idB, tmpDir)
    expect(afterRemoveB.connected).toBe(true)
    expect(afterRemoveB.profiles).toHaveLength(1)
    expect(afterRemoveB.profiles?.[0]?.id).toBe(idA)

    // If Team A upstream returns 401, forwardAuthenticatedTeamRequest automatically marks Team A as needing re-auth
    const unauthorizedFetch: typeof fetch = async () => new Response(JSON.stringify({ ok: false, error: 'Invalid, expired, or revoked Personal Access Token' }), { status: 401 })
    const proxyRes = await forwardAuthenticatedTeamRequest('/api/team/tokens', undefined, { dataDir: tmpDir, fetchImpl: unauthorizedFetch })
    expect(proxyRes.status).toBe(401)
    const after401 = getClientTeamBindingStatus(tmpDir)
    expect(after401.connected).toBe(false)
    expect(after401.profiles?.[0]?.hasToken).toBe(false)
  })
})
