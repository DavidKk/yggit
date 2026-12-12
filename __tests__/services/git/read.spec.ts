import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { GIT_LOG_PAGE_SIZE } from '@/lib/git/identity'
import { decodeHistoryTips, encodeHistoryTips } from '@/lib/git/scope'
import { readFileHistory, readGitHistory, readGitLog, searchGitCommits } from '@/services/git/read'

jest.mock('@/services/git/projects', () => ({
  originUrl: jest.fn(async () => ''),
  rememberLocalProject: jest.fn(async () => undefined),
  writeLastOpenedRepo: jest.fn(),
  getProjectRemotes: jest.fn(async () => []),
}))
jest.mock('@/services/git/marks', () => ({
  readBranchMarks: jest.fn(() => ({})),
}))

describe('git stash history', () => {
  let repo: string
  let base: string
  let head: string
  let expected: string[]
  let branchHistory: string[]
  let sideTip: string
  let stashHashes: string[]
  let internalHashes: string[]

  function git(...args: string[]): string {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
    }).trim()
  }

  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggdrasil-git-stash-'))
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Test Author')
    git('config', 'user.email', 'test@example.invalid')
    fs.writeFileSync(path.join(repo, 'tracked.txt'), 'base\n')
    git('add', '.')
    git('commit', '-qm', 'base')
    for (let index = 0; index < GIT_LOG_PAGE_SIZE + 2; index++) {
      git('commit', '--allow-empty', '-qm', `history ${index}`)
    }
    base = git('rev-parse', 'HEAD')
    expected = git('log', '--format=%H', 'HEAD').split('\n')
    fs.writeFileSync(path.join(repo, 'tracked.txt'), 'first stash\n')
    git('stash', 'push', '-qm', 'tracked changes')
    fs.writeFileSync(path.join(repo, 'tracked.txt'), 'second stash\n')
    fs.writeFileSync(path.join(repo, 'untracked.txt'), 'untracked changes\n')
    git('stash', 'push', '-uqm', 'with untracked files')
    stashHashes = git('stash', 'list', '--format=%H').split('\n')
    internalHashes = stashHashes.flatMap((hash) => git('rev-parse', `${hash}^2`).split('\n'))
    internalHashes.push(git('rev-parse', 'stash@{0}^3'))
    git('commit', '--allow-empty', '-qm', 'after stashing')
    head = git('rev-parse', 'HEAD')
    git('checkout', '-qb', 'side', `${base}^`)
    git('commit', '--allow-empty', '-qm', 'another branch')
    sideTip = git('rev-parse', 'HEAD')
    git('checkout', '-q', 'main')
    branchHistory = git('log', '--branches', '--tags', '--remotes', 'HEAD', '--date-order', '--format=%H').split('\n')
  })

  afterAll(() => {
    if (repo) fs.rmSync(repo, { recursive: true, force: true })
  })

  it.each(['stash@{0}', 'stash@{1}', 'refs/stash', 'stash'])('preserves branch tips without stash internals when selecting %s', async (ref) => {
    const page = await readGitHistory({ repo, ref })
    expect(page.commits.map((commit) => commit.hash)).toEqual(branchHistory.slice(0, GIT_LOG_PAGE_SIZE))
    expect(page.hasMore).toBe(true)
    expect(page.commits.map((commit) => commit.hash)).toEqual(expect.arrayContaining([head, sideTip, base]))
  })

  it('keeps stash internals out of subsequent pages', async () => {
    const first = await readGitHistory({ repo, ref: 'stash@{0}' })
    const second = await readGitHistory({ repo, ref: 'stash@{0}', skip: first.commits.length })
    expect([...first.commits, ...second.commits].map((commit) => commit.hash)).toEqual(branchHistory)
    expect(second.hasMore).toBe(false)
  })

  it('keeps the selected stash available separately from ordinary commits', async () => {
    const view = await readGitLog({ repo, ref: 'stash@{0}' })
    expect(view.stashes.map((stash) => stash.hash)).toEqual(stashHashes)
    expect(view.stashes[0].base).toBe(base)
    const commits = new Set(view.commits.map((commit) => commit.hash))
    expect(commits.has(head)).toBe(true)
    for (const hash of [...stashHashes, ...internalHashes]) expect(commits.has(hash)).toBe(false)
  })

  it.each(['*', 'main'])('preserves ordinary branch history for %s', async (ref) => {
    const page = await readGitHistory({ repo, ref })
    expect(page.commits.map((commit) => commit.hash)).toEqual((ref === '*' ? branchHistory : [head, ...expected]).slice(0, GIT_LOG_PAGE_SIZE))
    expect(page.hasMore).toBe(true)
  })

  it('loads all branches by default so sidebar navigation does not replace history', async () => {
    const view = await readGitLog({ repo })
    expect(view.commits.map((commit) => commit.hash)).toEqual(branchHistory.slice(0, GIT_LOG_PAGE_SIZE))
    expect(view.commits.some((commit) => commit.hash === sideTip)).toBe(true)
  })

  it('isolates a branch and rejects locating or searching an unrelated commit while filtered', async () => {
    const view = await readGitLog({ repo, ref: sideTip })
    expect(view.branch).toBe('main')
    expect(view.commits[0].hash).toBe(sideTip)
    expect(view.commits.map((commit) => commit.hash)).not.toContain(head)
    expect(view.commits.map((commit) => commit.hash)).not.toContain(base)
    const locate = await readGitHistory({ repo, ref: sideTip, locate: head })
    expect(locate.locatedIndex).toBeUndefined()
    const search = await searchGitCommits({ repo, ref: sideTip, query: head })
    expect(search.commits).toEqual([])
    expect(git('symbolic-ref', '--short', 'HEAD')).toBe('main')
  })

  it('combines selected histories with each shared ancestor appearing once across pages', async () => {
    const ref = encodeHistoryTips([head, sideTip])!
    const first = await readGitHistory({ repo, ref, take: 10 })
    const second = await readGitHistory({ repo, ref, skip: first.commits.length, take: 100 })
    const hashes = [...first.commits, ...second.commits].map((commit) => commit.hash)
    expect(hashes).toEqual(git('log', ...decodeHistoryTips(ref)!, '--date-order', '--format=%H').split('\n'))
    expect(new Set(hashes).size).toBe(hashes.length)
    expect(first.hasMore).toBe(true)
    expect(second.hasMore).toBe(false)
    const located = await readGitHistory({ repo, ref, locate: sideTip, take: 10 })
    expect(located.commits.map((commit) => commit.hash)).toContain(sideTip)
  })

  it('locates commit and returns a windowed slice centered around it', async () => {
    // Pick an older commit deep in history
    const targetHash = branchHistory[25]
    expect(targetHash).toBeDefined()

    const windowResult = await readGitHistory({
      repo,
      locate: targetHash,
      take: 20,
    })

    expect(windowResult.locatedIndex).toBe(25)
    expect(windowResult.startIndex).toBe(15) // 25 - 10
    expect(windowResult.commits.length).toBe(20)
    expect(windowResult.commits.some((c) => c.hash === targetHash)).toBe(true)
    expect(windowResult.hasPrev).toBe(true)
    expect(windowResult.hasMore).toBe(true)
  })

  it('reads file commit history across revisions', async () => {
    const history = await readFileHistory({
      repo,
      path: 'tracked.txt',
    })
    expect(history.commits.length).toBeGreaterThanOrEqual(1)
    expect(history.commits[0].author).toBe('Test Author')
  })

  it('searches git commits by message and by commit hash', async () => {
    const searchMsg = await searchGitCommits({
      repo,
      query: 'history 25',
    })
    expect(searchMsg.commits.length).toBeGreaterThanOrEqual(1)
    expect(searchMsg.commits[0].subject).toContain('history 25')

    const targetHash = branchHistory[25]
    const searchHash = await searchGitCommits({
      repo,
      query: targetHash.slice(0, 8),
    })
    expect(searchHash.commits.some((c) => c.hash === targetHash)).toBe(true)

    const searchAuthor = await searchGitCommits({
      repo,
      query: 'test author',
    })
    expect(searchAuthor.commits.length).toBeGreaterThanOrEqual(1)
    expect(searchAuthor.commits.every((c) => c.author === 'Test Author')).toBe(true)
  })

  it('marks non-protected local branches merged into primaryBranch inside readGitLog', async () => {
    git('branch', 'feature/cleanable-merged', 'main')
    git('checkout', '-qb', 'feature/unmerged-work', 'main')
    fs.writeFileSync(path.join(repo, 'unmerged.txt'), 'wip\n')
    git('add', '.')
    git('commit', '-qm', 'unmerged commit')
    git('checkout', '-q', 'main')

    const logView = await readGitLog({ repo })
    expect(logView.primaryBranch).toBe('main')
    expect(logView.branches.find((b) => b.name === 'feature/cleanable-merged')?.mergedIntoPrimary).toBe(true)
    expect(logView.branches.find((b) => b.name === 'feature/unmerged-work')?.mergedIntoPrimary).toBeUndefined()
    expect(logView.branches.find((b) => b.name === 'main')?.mergedIntoPrimary).toBeUndefined()
  })
})
