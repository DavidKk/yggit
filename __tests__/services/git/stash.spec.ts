import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { gitStash } from '@/services/git/operations'
import { readGitLog } from '@/services/git/read'

jest.mock('@/services/git/projects', () => ({
  originUrl: jest.fn(async () => ''),
  rememberLocalProject: jest.fn(async () => undefined),
  getProjectRemotes: jest.fn(async () => []),
}))
jest.mock('@/services/git/marks', () => ({ readBranchMarks: jest.fn(() => ({})) }))

let repo: string
let file: string

function git(...args: string[]): string {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, encoding: 'utf8' }).trim()
}

async function save(message: string) {
  fs.writeFileSync(file, `${message}\n`)
  await gitStash(repo, { action: 'save', message })
  return git('rev-parse', 'refs/stash')
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-stash-write-'))
  file = path.join(repo, 'tracked.txt')
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test Author')
  git('config', 'user.email', 'test@example.invalid')
  fs.writeFileSync(file, 'base\n')
  git('add', '.')
  git('commit', '-qm', 'base')
})

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true })
})

it('applies the bound stash, keeps it in the reflog, and removes it on pop', async () => {
  const expectedHash = await save('tracked changes')
  const target = { index: 0, expectedHash }
  await gitStash(repo, { action: 'apply', ...target })
  expect(fs.readFileSync(file, 'utf8')).toBe('tracked changes\n')
  expect(git('stash', 'list', '--format=%H')).toBe(expectedHash)
  git('restore', 'tracked.txt')
  await gitStash(repo, { action: 'pop', ...target })
  expect(fs.readFileSync(file, 'utf8')).toBe('tracked changes\n')
  expect(git('stash', 'list', '--format=%H')).toBe('')
})

it('keeps the stash entry when pop produces a merge conflict', async () => {
  const expectedHash = await save('stashed change')
  fs.writeFileSync(file, 'committed change\n')
  git('commit', '-qam', 'conflicting change')
  await expect(gitStash(repo, { action: 'pop', index: 0, expectedHash })).rejects.toThrow()
  expect(git('stash', 'list', '--format=%H')).toBe(expectedHash)
  expect(git('diff', '--name-only', '--diff-filter=U')).toBe('tracked.txt')
})

it('rejects an index that now points to a different object and reports the new reflog message after edit', async () => {
  const older = await save('older entry')
  const newer = await save('newer entry')
  const staleTarget = { index: 0, expectedHash: older }
  await expect(gitStash(repo, { action: 'drop', ...staleTarget })).rejects.toThrow('has changed')
  await expect(gitStash(repo, { action: 'edit', ...staleTarget, message: 'Wrong target' })).rejects.toThrow('has changed')
  expect(git('stash', 'list', '--format=%H')).toBe(`${newer}\n${older}`)

  await gitStash(repo, { action: 'edit', index: 1, expectedHash: older, message: 'Renamed entry' })
  const { stashes } = await readGitLog({ repo })
  expect(stashes).toMatchObject([
    { name: 'stash@{0}', hash: older, subject: 'Renamed entry' },
    { name: 'stash@{1}', hash: newer, subject: 'On main: newer entry' },
  ])
  expect(git('stash', 'list', '--format=%s')).toBe('On main: older entry\nOn main: newer entry')
})

it.each([false, true])('edits the top stash without changing the listed objects (has older stash: %s)', async (hasOlderStash) => {
  const older = hasOlderStash ? await save('older entry') : undefined
  const expectedHash = await save('top entry')
  await gitStash(repo, { action: 'edit', index: 0, expectedHash, message: 'Renamed top' })

  const entries = [`${expectedHash} Renamed top`, ...(older ? [`${older} On main: older entry`] : [])]
  expect(git('stash', 'list', '--format=%H %gs')).toBe(entries.join('\n'))
  expect(git('for-each-ref', 'refs/yggit/stash-edit')).toBe('')
})

it('serializes concurrent drops and retains the next stash when the same target is requested twice', async () => {
  const older = await save('older entry')
  const expectedHash = await save('newer entry')
  const target = { action: 'drop', index: 0, expectedHash } as const
  const results = await Promise.allSettled([gitStash(repo, target), gitStash(repo, target)])
  expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(git('stash', 'list', '--format=%H')).toBe(older)
})
