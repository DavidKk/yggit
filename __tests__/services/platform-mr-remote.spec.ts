/** @jest-environment node */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/services/git/projects', () => ({
  findLocalHostCredential: jest.fn(() => null),
}))

import { getLocalMrStatus, listLocalMergeRequests } from '@/services/git/platform-mr'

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
})
