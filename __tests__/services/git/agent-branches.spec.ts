import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getGitBranches, getGitMergedBranches, getGitRepoSummary, getGitUnmergedBranches, getTodayMerges } from '@/services/git/agent-impact'
import { readBranchAuditRefs } from '@/services/git/branch-audit'

describe('Agent Git Branches & Repo Summary Tools', () => {
  let repo: string

  function git(...args: string[]): string {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
    }).trim()
  }

  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggdrasil-agent-branches-'))
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Test Agent')
    git('config', 'user.email', 'agent@example.invalid')
    fs.writeFileSync(path.join(repo, 'file.txt'), 'hello world\n')
    git('add', '.')
    git('commit', '-qm', 'initial commit')
    git('branch', 'feature/test-branch')
    git('branch', 'bugfix/patch-1')
  })

  afterAll(() => {
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it('checks both merge targets against exact local and remote-tracking refs', async () => {
    const auditRepo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-branch-audit-'))
    const run = (...args: string[]) => execFileSync('git', ['-C', auditRepo, ...args], { encoding: 'utf8' }).trim()
    try {
      run('init', '-q', '-b', 'master')
      run('-c', 'user.name=zhongjiahao', '-c', 'user.email=author@example.invalid', 'commit', '--allow-empty', '-qm', 'base')
      run('checkout', '-qb', 'test')
      run('-c', 'user.name=zhongjiahao', '-c', 'user.email=author@example.invalid', 'commit', '--allow-empty', '-qm', 'test only')
      run('checkout', '-qb', 'hotfix/shared')
      run('branch', 'hotfix/already-master', 'master')
      run('update-ref', 'refs/remotes/origin/hotfix/shared', 'test')
      run('update-ref', 'refs/remotes/origin/test', 'master')
      run('checkout', '-qb', 'hotfix/unmerged')
      run('-c', 'user.name=zhongjiahao', '-c', 'user.email=author@example.invalid', 'commit', '--allow-empty', '-qm', 'unmerged')

      const result = await readBranchAuditRefs({ repo: auditRepo, kind: 'all', mergedInto: 'test', notMergedInto: 'master' })
      expect(result.branches.map(({ name }) => name)).toEqual(['hotfix/shared', 'test'])
      expect(result.remotes.map(({ name }) => name)).toEqual(['origin/hotfix/shared'])
      expect(result.mergedIntoRef).toBe('refs/heads/test')
      expect(result.notMergedIntoRef).toBe('refs/heads/master')

      const local = await readBranchAuditRefs({ repo: auditRepo, kind: 'local', mergedInto: 'test', notMergedInto: 'master' })
      expect(local.branches.find(({ name }) => name === 'hotfix/shared')?.author).toBe('zhongjiahao')
      expect(local.remotes).toEqual([])

      await expect(readBranchAuditRefs({ repo: auditRepo, kind: 'local', mergedInto: 'test', notMergedInto: 'missing' })).rejects.toThrow('target not found: missing')
    } finally {
      fs.rmSync(auditRepo, { recursive: true, force: true })
    }
  })

  it('lists branches accurately with totalCount and local/remote classification', async () => {
    const result = await getGitBranches({ repo })
    expect(result.currentBranch).toBe('main')
    expect(result.totalCount).toBeGreaterThanOrEqual(3)
    expect(result.localCount).toBeGreaterThanOrEqual(3)
    const branchNames = result.branches.map((b) => b.name)
    expect(branchNames).toContain('main')
    expect(branchNames).toContain('feature/test-branch')
    expect(branchNames).toContain('bugfix/patch-1')
  })

  it('retrieves repository summary accurately', async () => {
    const summary = await getGitRepoSummary({ repo })
    expect(summary.currentBranch).toBe('main')
    expect(summary.totalCommits).toBe(1)
    expect(summary.totalBranches).toBe(3)
    expect(summary.latestCommit?.subject).toBe('initial commit')
    expect(summary.latestCommit?.author).toBe('Test Agent')
  })

  it('accurately identifies unmerged branches into targetBranch, resolving master <-> main gracefully', async () => {
    // Before adding commits to feature branch, everything is merged
    const initial = await getGitUnmergedBranches({ repo, targetBranch: 'main' })
    expect(initial.totalUnmergedCount).toBe(0)
    expect(initial.summary).toContain('所有分支均已合并到 main')

    // Add a commit to feature/test-branch
    git('checkout', 'feature/test-branch')
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'feature code\n')
    git('add', '.')
    git('commit', '-qm', 'feature commit on test-branch')
    git('checkout', 'main')

    // Query unmerged branches against 'main'
    const unmergedResult = await getGitUnmergedBranches({ repo, targetBranch: 'main' })
    expect(unmergedResult.totalUnmergedCount).toBe(1)
    expect(unmergedResult.localUnmergedCount).toBe(1)
    expect(unmergedResult.unmergedBranches[0].name).toBe('feature/test-branch')
    expect(unmergedResult.unmergedBranches[0].unmergedCommitsCount).toBe(1)
    expect(unmergedResult.unmergedBranches[0].latestCommit?.subject).toBe('feature commit on test-branch')
    expect(unmergedResult.spotlightTargets).toHaveLength(1)
    expect(unmergedResult.spotlightTargets[0].role).toBe('candidate')

    // Query unmerged branches asking for 'MASTER' (case-insensitive fallback to main)
    const fallbackMasterResult = await getGitUnmergedBranches({ repo, targetBranch: 'MASTER' })
    expect(fallbackMasterResult.resolvedTargetBranch).toBe('main')
    expect(fallbackMasterResult.totalUnmergedCount).toBe(1)
    expect(fallbackMasterResult.unmergedBranches[0].name).toBe('feature/test-branch')
    expect(fallbackMasterResult.summary).toContain('feature/test-branch')
  })

  it('accurately lists branches already merged into targetBranch without returning unmerged branches', async () => {
    // bugfix/patch-1 shares main's initial commit, while feature/test-branch already has an unmerged commit from the previous test
    const mergedInitial = await getGitMergedBranches({ repo, targetBranch: 'MASTER' })
    expect(mergedInitial.resolvedTargetBranch).toBe('main')
    expect(mergedInitial.mergedBranches.map((b) => b.name)).toContain('bugfix/patch-1')
    expect(mergedInitial.mergedBranches.map((b) => b.name)).not.toContain('feature/test-branch')

    // Create a new branch, add a commit, and merge it into main
    git('checkout', '-b', 'feature/already-merged')
    fs.writeFileSync(path.join(repo, 'merged.txt'), 'merged code\n')
    git('add', '.')
    git('commit', '-qm', 'merged feature commit')
    git('checkout', 'main')
    git('merge', '--no-ff', 'feature/already-merged', '-m', 'merge feature/already-merged')

    const mergedAfter = await getGitMergedBranches({ repo, targetBranch: 'MASTER', includeRemote: false })
    const mergedNames = mergedAfter.mergedBranches.map((b) => b.name)
    expect(mergedNames).toContain('bugfix/patch-1')
    expect(mergedNames).toContain('feature/already-merged')
    expect(mergedNames).not.toContain('feature/test-branch')
    expect(mergedNames).not.toContain('main')
    expect(mergedAfter.localMergedBranches).toEqual(['bugfix/patch-1', 'feature/already-merged'])
    expect(mergedAfter.cleanupEligibleLocalBranches).toEqual(['bugfix/patch-1', 'feature/already-merged'])
    expect(mergedAfter.targetIsRemote).toBe(false)
    expect(mergedAfter.summary).toContain('feature/already-merged')
    expect(mergedAfter.spotlightTargets).toEqual([])

    // Simulate synced remote origin/main ref and verify remote target flags & direct origin/main query
    const mainHash = git('rev-parse', 'main')
    git('update-ref', 'refs/remotes/origin/main', mainHash)
    const syncedCheck = await getGitMergedBranches({ repo, targetBranch: 'main', includeRemote: false })
    expect(syncedCheck.remoteTargetRef).toBe('origin/main')
    expect(syncedCheck.originAheadBy).toBe(0)
    expect(syncedCheck.mergedIntoRemoteTarget).toBe(true)

    const remoteDirect = await getGitMergedBranches({ repo, targetBranch: 'origin/main', includeRemote: false })
    expect(remoteDirect.targetIsRemote).toBe(true)
    expect(remoteDirect.mergedIntoRemoteTarget).toBe(true)
    expect(remoteDirect.localMergedBranches).toContain('feature/already-merged')

    // Simulate a merged remote branch and verify full merged summary includes remote branch names alongside local ones
    git('update-ref', 'refs/remotes/origin/feature/remote-merged', mainHash)
    const withRemoteMerged = await getGitMergedBranches({ repo, targetBranch: 'main', includeRemote: true })
    expect(withRemoteMerged.remoteMergedCount).toBe(1)
    expect(withRemoteMerged.mergedBranches.map((b) => b.name)).toContain('origin/feature/remote-merged')
    expect(withRemoteMerged.summary).toContain('origin/feature/remote-merged')
    expect(withRemoteMerged.summary).toContain('feature/already-merged')
  })

  it('sorts recent merges newest-first, filters by prefix/query/author, and exposes merge commit nodes + spotlightTargets', async () => {
    const tmpRepo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggdrasil-recent-merges-'))
    const run = (...args: string[]) =>
      execFileSync('git', ['-C', tmpRepo, ...args], {
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
      }).trim()
    const commitWithDate = (file: string, content: string, msg: string, author: string, isoDate: string) => {
      fs.writeFileSync(path.join(tmpRepo, file), content)
      run('add', '.')
      execFileSync('git', ['-C', tmpRepo, 'commit', '-qm', msg], {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: os.devNull,
          GIT_AUTHOR_NAME: author,
          GIT_COMMITTER_NAME: author,
          GIT_AUTHOR_EMAIL: `${author}@example.invalid`,
          GIT_COMMITTER_EMAIL: `${author}@example.invalid`,
          GIT_AUTHOR_DATE: isoDate,
          GIT_COMMITTER_DATE: isoDate,
        },
      })
    }
    const mergeWithDate = (branch: string, msg: string, author: string, isoDate: string) => {
      execFileSync('git', ['-C', tmpRepo, 'merge', '--no-ff', branch, '-m', msg], {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: os.devNull,
          GIT_AUTHOR_NAME: author,
          GIT_COMMITTER_NAME: author,
          GIT_AUTHOR_EMAIL: `${author}@example.invalid`,
          GIT_COMMITTER_EMAIL: `${author}@example.invalid`,
          GIT_AUTHOR_DATE: isoDate,
          GIT_COMMITTER_DATE: isoDate,
        },
      })
    }

    try {
      run('init', '-q', '-b', 'test')
      commitWithDate('base.txt', 'v0\n', 'init test', 'admin', '2026-11-01T10:00:00+08:00')

      // Older branch alphabetically first ('feature/a-older') merged earlier
      run('checkout', '-qb', 'feature/a-older')
      commitWithDate('a.txt', 'a\n', 'feat a', 'alice', '2026-11-10T10:00:00+08:00')
      run('checkout', '-q', 'test')
      mergeWithDate('feature/a-older', "Merge branch 'feature/a-older' into test", 'alice', '2026-11-10T12:00:00+08:00')

      // Newer branch ('hotfix/b-newer') merged later
      run('checkout', '-qb', 'hotfix/b-newer')
      commitWithDate('b.txt', 'b\n', 'hotfix b', 'zhongjiahao', '2026-12-02T10:00:00+08:00')
      run('checkout', '-q', 'test')
      mergeWithDate('hotfix/b-newer', "Merge branch 'hotfix/b-newer' into test", 'zhongjiahao', '2026-12-02T15:00:00+08:00')

      const localTestTip = run('rev-parse', 'test')
      // Simulate ahead origin/test commit
      run('checkout', '-qb', 'hotfix/c-remote-ahead')
      commitWithDate('c.txt', 'c\n', 'remote hotfix c', 'zhongjiahao', '2026-12-04T14:00:00+08:00')
      const remoteAheadBranchTip = run('rev-parse', 'HEAD')
      run('checkout', '-q', 'test')
      mergeWithDate('hotfix/c-remote-ahead', "Merge branch 'hotfix/c-remote-ahead' into 'test'", 'sl_git_admin', '2026-12-04T16:00:00+08:00')
      const originTestTip = run('rev-parse', 'HEAD')
      run('update-ref', 'refs/remotes/origin/test', originTestTip)
      run('update-ref', 'refs/remotes/origin/hotfix/c-remote-ahead', remoteAheadBranchTip)
      // Reset local test back to 12-02 merge so origin/test is ahead
      run('reset', '--hard', localTestTip)
      run('branch', '-D', 'hotfix/c-remote-ahead')

      // limit: 1 should pick the most recently merged branch (hotfix/b-newer), NOT feature/a-older, and cap recentMerges/spotlightTargets to 1
      const latestLimited = await getGitMergedBranches({ repo: tmpRepo, targetBranch: 'test', includeRemote: false, limit: 1 })
      expect(latestLimited.sortBy).toBe('recent')
      expect(latestLimited.mergedBranches).toHaveLength(1)
      expect(latestLimited.mergedBranches[0].name).toBe('hotfix/b-newer')
      expect(latestLimited.mergedBranches[0].mergeCommit?.subject).toContain('hotfix/b-newer')
      expect(latestLimited.mergedBranches[0].mergeCommit?.author).toBe('zhongjiahao')
      expect(latestLimited.recentMerges).toHaveLength(1)
      expect(latestLimited.recentMerges?.[0]?.mergedBranch).toBe('hotfix/c-remote-ahead')
      expect(latestLimited.recentMerges?.[0]?.targetRef).toBe('origin/test')
      expect(latestLimited.spotlightTargets).toHaveLength(1)
      expect(latestLimited.spotlightTargets[0].role).toBe('primary')
      expect(latestLimited.spotlightTargets[0].hash).toBe(originTestTip)

      // prefix + author filter
      const filtered = await getGitMergedBranches({ repo: tmpRepo, targetBranch: 'test', includeRemote: false, prefix: 'feature/', author: 'alice' })
      expect(filtered.filtered).toBe(true)
      expect(filtered.localMergedBranches).toEqual(['feature/a-older'])

      // getTodayMerges scoped to targetBranch returns merge nodes without restricting to today only
      const targetMerges = await getTodayMerges({ repo: tmpRepo, targetBranch: 'test' })
      expect(targetMerges.resolvedTargetBranch).toBe('test')
      expect(targetMerges.merges[0]?.mergedBranch).toBe('hotfix/c-remote-ahead')
      expect(targetMerges.merges.some((m) => m.mergedBranch === 'hotfix/b-newer')).toBe(true)
      expect(targetMerges.spotlightTargets.length).toBeGreaterThanOrEqual(2)
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true })
    }
  })
})
