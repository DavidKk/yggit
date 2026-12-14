/** @jest-environment node */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/services/git/projects', () => {
  const actual = jest.requireActual('@/services/git/projects') as Record<string, unknown>
  return {
    ...actual,
    findLocalHostCredential: jest.fn(() => null),
    findLocalCredentialSummary: jest.fn(() => ({ hasSavedToken: false })),
  }
})

import { clearPlatformApiCache } from '@/lib/git/platform-api'
import { getLocalMrStatus, listLocalMergeRequests } from '@/services/git/platform-mr'
import { findLocalHostCredential } from '@/services/git/projects'
import { gitSetRemoteUrl } from '@/services/git/remotes'

describe('services/git/platform-mr remoteUrl target validation', () => {
  let tmpRepo = ''

  beforeAll(() => {
    tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-mr-remote-'))
    execFileSync('git', ['init', tmpRepo])
    execFileSync('git', ['-C', tmpRepo, 'remote', 'add', 'origin', 'https://git.example.com/team/app.git'])
    execFileSync('git', ['-C', tmpRepo, 'remote', 'add', 'upstream', 'https://github.com/org/app.git'])
  })

  afterAll(() => {
    if (tmpRepo) {
      fs.rmSync(tmpRepo, { recursive: true, force: true })
    }
  })

  it('defaults to origin when remoteUrlOverride is omitted', async () => {
    const status = await getLocalMrStatus(tmpRepo)
    expect(status).toMatchObject({
      state: 'unauthenticated',
      provider: 'gitlab',
      host: 'git.example.com',
      repoSlug: 'team/app',
    })
  })

  it('resolves a secondary configured remote (even via SSH alias) cleanly', async () => {
    const status = await getLocalMrStatus(tmpRepo, 'git@github.com:org/app.git')
    expect(status).toMatchObject({
      state: 'unauthenticated',
      provider: 'github',
      host: 'github.com',
      repoSlug: 'org/app',
    })
  })

  it('rejects unconfigured remoteUrl overrides to prevent SSRF / arbitrary probing', async () => {
    await expect(
      listLocalMergeRequests({
        repo: tmpRepo,
        remoteUrl: 'https://evil.internal/attacker/repo.git',
      })
    ).rejects.toThrow('Requested remoteUrl does not match any configured remote in this repository')
  })

  it('preserves ready auth status when MR project lookup returns 404 (e.g. moved subgroup repo)', async () => {
    const originalFetch = global.fetch
    clearPlatformApiCache()
    ;(findLocalHostCredential as jest.Mock).mockReturnValue({ id: 'c1', token: 'glpat_valid', label: 'git.example.com', username: 'alice' })
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/v4/user')) {
        return new Response(JSON.stringify({ username: 'alice' }), { status: 200 })
      }
      if (url.includes('/merge_requests')) {
        return new Response('not found', { status: 404 })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch

    try {
      const res = await listLocalMergeRequests({
        repo: tmpRepo,
        remoteUrl: 'https://git.example.com/team/app.git',
        scope: 'open',
      })
      expect(res.status).toMatchObject({ state: 'ready', username: 'alice' })
      expect(res.items).toEqual([])
      expect(res.errorMessage).toContain('404')
    } finally {
      global.fetch = originalFetch
      ;(findLocalHostCredential as jest.Mock).mockReturnValue(null)
    }
  })

  it('allows updating remote URL for an already-configured LAN host while still blocking unconfigured private/loopback targets', async () => {
    const lanRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-lan-remote-'))
    try {
      execFileSync('git', ['init', lanRepo])
      execFileSync('git', ['-C', lanRepo, 'remote', 'add', 'origin', 'https://10.89.71.7/shopline/ai/ticket-janitor.git'])

      await expect(gitSetRemoteUrl(lanRepo, 'origin', 'https://10.89.71.7/shopline/ai/systems/ticket-janitor.git')).resolves.toMatchObject({ ok: true })
      const updated = execFileSync('git', ['-C', lanRepo, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()
      expect(updated).toBe('https://10.89.71.7/shopline/ai/systems/ticket-janitor.git')

      await expect(gitSetRemoteUrl(lanRepo, 'origin', 'https://10.89.71.99/shopline/other.git')).rejects.toThrow(/private or reserved/)
      await expect(gitSetRemoteUrl(lanRepo, 'origin', 'http://127.0.0.1:6379/repo.git')).rejects.toThrow(/private or reserved/)
    } finally {
      fs.rmSync(lanRepo, { recursive: true, force: true })
    }
  })
})
