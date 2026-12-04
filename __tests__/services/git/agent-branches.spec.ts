import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getGitBranches, getGitMergedBranches, getGitRepoSummary, getGitUnmergedBranches } from '@/services/git/agent-impact'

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
})
