/** @jest-environment node */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { executeRollbackStrategy, getActiveRollbackSession } from '@/services/git/rollback-exec'
import { detectRevertedSourceCommits, probeRollbackImpact } from '@/services/git/rollback-probe'

function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
}

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-rollback-test-'))
  runGit(dir, ['init', '-b', 'main'])
  runGit(dir, ['config', 'user.email', 'test@example.com'])
  runGit(dir, ['config', 'user.name', 'Test User'])
  return dir
}

describe('Multi-strategy rollback engine & re-merge loss detection', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('probes downstream overlapping commits, dry-run conflicts, and erased reset commits accurately', async () => {
    const repo = createTempRepo()
    tempDirs.push(repo)

    fs.writeFileSync(path.join(repo, 'app.ts'), 'export const a = 1\nexport const b = 2\n')
    runGit(repo, ['add', 'app.ts'])
    runGit(repo, ['commit', '-m', 'chore: init'])

    fs.writeFileSync(path.join(repo, 'app.ts'), 'export const a = 100\nexport const b = 2\n')
    runGit(repo, ['commit', '-am', 'feat: bad change to a'])
    const badHash = runGit(repo, ['rev-parse', 'HEAD'])

    fs.writeFileSync(path.join(repo, 'app.ts'), 'export const a = 200\nexport const b = 2\n')
    runGit(repo, ['commit', '-am', 'fix: colleague modified same line'])
    const laterHash = runGit(repo, ['rev-parse', 'HEAD'])

    const report = await probeRollbackImpact({ repo, hash: badHash })

    expect(report.targetCommit.hash).toBe(badHash)
    expect(report.subsequentTouchingCommits.map((c) => c.hash)).toEqual([laterHash])
    expect(report.assessments.safe_revert.predictedConflictFiles).toEqual(['app.ts'])
    expect(report.assessments.local_reset.erasedCommits.map((c) => c.hash)).toEqual([laterHash])
    expect(report.recommendedStrategy).toBe('isolated_revert_mr')
  })

  it('detects historical merge revert causing silent code loss on future re-merge', async () => {
    const repo = createTempRepo()
    tempDirs.push(repo)

    fs.writeFileSync(path.join(repo, 'base.txt'), 'base\n')
    runGit(repo, ['add', 'base.txt'])
    runGit(repo, ['commit', '-m', 'chore: base'])

    runGit(repo, ['checkout', '-b', 'feature/auth'])
    fs.writeFileSync(path.join(repo, 'auth.ts'), 'export function login() { return true }\n')
    runGit(repo, ['add', 'auth.ts'])
    runGit(repo, ['commit', '-m', 'feat: add login'])

    runGit(repo, ['checkout', 'main'])
    runGit(repo, ['merge', '--no-ff', 'feature/auth', '-m', "Merge branch 'feature/auth'"])
    const mergeHash = runGit(repo, ['rev-parse', 'HEAD'])

    runGit(repo, ['revert', '--no-edit', '-m', '1', mergeHash])
    const revertHash = runGit(repo, ['rev-parse', 'HEAD'])
    expect(fs.existsSync(path.join(repo, 'auth.ts'))).toBe(false)

    // Subsequent work on feature/auth and probing merge back into main
    runGit(repo, ['checkout', 'feature/auth'])
    fs.writeFileSync(path.join(repo, 'fix.txt'), 'hotfix\n')
    runGit(repo, ['add', 'fix.txt'])
    runGit(repo, ['commit', '-m', 'fix: follow up'])

    const warnings = await detectRevertedSourceCommits({
      repo,
      targetTip: 'main',
      sourceTip: 'feature/auth',
    })

    expect(warnings.length).toBe(1)
    expect(warnings[0].revertCommitHash).toBe(revertHash)
    expect(warnings[0].affectedSourceCommits[0].hash).toBe(mergeHash)
  })

  it('executes isolated_revert_mr, file_3way_revert, cherry_pick_rebuild tree_sync_branch, and handles conflict abort cleanly', async () => {
    const repo = createTempRepo()
    tempDirs.push(repo)

    fs.writeFileSync(path.join(repo, 'a.txt'), 'line1\nline2\nline3\nline4\nline5\n')
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b-init\n')
    runGit(repo, ['add', '.'])
    runGit(repo, ['commit', '-m', 'init'])

    fs.writeFileSync(path.join(repo, 'a.txt'), 'line1-bad\nline2\nline3\nline4\nline5\n')
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b-bad\n')
    runGit(repo, ['commit', '-am', 'feat: bad commit across two files'])
    const badHash = runGit(repo, ['rev-parse', 'HEAD'])

    fs.writeFileSync(path.join(repo, 'a.txt'), 'line1-bad\nline2\nline3\nline4\nline5-colleague\n')
    fs.writeFileSync(path.join(repo, 'c.txt'), 'good-c\n')
    runGit(repo, ['add', '.'])
    runGit(repo, ['commit', '-m', 'feat: colleague good commit'])
    const goodHash = runGit(repo, ['rev-parse', 'HEAD'])

    // 1. cherry_pick_rebuild with tree_sync_branch preserves goodHash changes & removes badHash changes cleanly
    const rebuildRes = await executeRollbackStrategy({
      repo,
      hash: badHash,
      strategy: 'cherry_pick_rebuild',
      includeCommits: [goodHash],
      exportMode: 'tree_sync_branch',
    })
    expect(rebuildRes.ok).toBe(true)
    expect(rebuildRes.createdBranch).toBeTruthy()
    const rebuiltA = runGit(repo, ['show', `${rebuildRes.createdBranch}:a.txt`])
    const rebuiltB = runGit(repo, ['show', `${rebuildRes.createdBranch}:b.txt`])
    const rebuiltC = runGit(repo, ['show', `${rebuildRes.createdBranch}:c.txt`])
    expect(rebuiltA).toContain('line1\n')
    expect(rebuiltA).toContain('line5-colleague')
    expect(rebuiltB).toBe('b-init')
    expect(rebuiltC).toBe('good-c')

    // 2. isolated_revert_mr creates a branch without moving main HEAD
    const mainHeadBefore = runGit(repo, ['rev-parse', 'HEAD'])
    const isolatedRes = await executeRollbackStrategy({
      repo,
      hash: badHash,
      strategy: 'isolated_revert_mr',
    })
    expect(isolatedRes.ok).toBe(true)
    expect(isolatedRes.createdBranch).toBeTruthy()
    expect(runGit(repo, ['rev-parse', 'HEAD'])).toBe(mainHeadBefore)

    // 3. file_3way_revert removes line1-bad in a.txt while keeping line5-colleague and leaving b.txt untouched
    const fileRes = await executeRollbackStrategy({
      repo,
      hash: badHash,
      strategy: 'file_3way_revert',
      files: ['a.txt'],
    })
    expect(fileRes.ok).toBe(true)
    expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('line1\nline2\nline3\nline4\nline5-colleague\n')
    expect(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8')).toBe('b-bad\n')

    // Reset worktree clean and test conflict pause + abort on safe_revert
    runGit(repo, ['reset', '--hard', 'HEAD'])
    fs.writeFileSync(path.join(repo, 'a.txt'), 'line1-conflicting\nline2\nline3\nline4\nline5-colleague\n')
    runGit(repo, ['commit', '-am', 'feat: overlapping line1 edit'])
    const paused = await executeRollbackStrategy({ repo, hash: badHash, strategy: 'safe_revert' })
    expect(paused.ok).toBe(false)
    expect(paused.paused).toBe(true)
    expect(paused.conflictFiles).toEqual(['a.txt'])
    expect(await getActiveRollbackSession(repo)).not.toBeNull()

    const aborted = await executeRollbackStrategy({ repo, action: 'abort' })
    expect(aborted.ok).toBe(true)
    expect(await getActiveRollbackSession(repo)).toBeNull()
  }, 20_000)

  it('rejects probe & rollback execution when target commit belongs to another unmerged branch', async () => {
    const repo = createTempRepo()
    tempDirs.push(repo)

    fs.writeFileSync(path.join(repo, 'base.txt'), 'init\n')
    runGit(repo, ['add', '.'])
    runGit(repo, ['commit', '-m', 'chore: base'])

    runGit(repo, ['checkout', '-b', 'feature/side'])
    fs.writeFileSync(path.join(repo, 'side.txt'), 'side branch only\n')
    runGit(repo, ['add', '.'])
    runGit(repo, ['commit', '-m', 'feat: side commit'])
    const sideHash = runGit(repo, ['rev-parse', 'HEAD'])

    runGit(repo, ['checkout', 'main'])

    const report = await probeRollbackImpact({ repo, hash: sideHash })
    expect(report.isOnCurrentBranch).toBe(false)
    expect(report.assessments.safe_revert.available).toBe(false)
    expect(report.assessments.local_reset.available).toBe(false)
    expect(report.assessments.safe_revert.defects[0]?.code).toBe('NOT_ON_CURRENT_BRANCH')

    await expect(executeRollbackStrategy({ repo, hash: sideHash, strategy: 'safe_revert' })).rejects.toThrow(/not on the current/i)
    await expect(executeRollbackStrategy({ repo, hash: sideHash, strategy: 'local_reset' })).rejects.toThrow(/not on the current/i)
  })
})
