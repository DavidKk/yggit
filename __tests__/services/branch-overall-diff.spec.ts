import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { GIT_WORKTREE_HASH } from '@/lib/git/types'
import { readCommitChanges } from '@/services/git/show'

function runGit(repo: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', repo, ...args], { encoding: 'utf8' }).trim()
}

describe('branch overall diff (three-dot merge-base net comparison + worktree overlay)', () => {
  let repoDir = ''
  let forkBaseSha = ''
  let mainTipSha = ''
  let featTipSha = ''

  beforeAll(() => {
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-branch-overall-'))
    runGit(repoDir, ['init', '-b', 'main'])
    runGit(repoDir, ['config', 'user.email', 'dev@example.com'])
    runGit(repoDir, ['config', 'user.name', 'Developer'])

    // Initial fork commit on main
    fs.writeFileSync(path.join(repoDir, 'app.ts'), 'export const version = 1\n', 'utf8')
    fs.writeFileSync(path.join(repoDir, 'recreated.ts'), 'export const keep = true\n', 'utf8')
    runGit(repoDir, ['add', '.'])
    runGit(repoDir, ['commit', '-m', 'chore: initial'])
    forkBaseSha = runGit(repoDir, ['rev-parse', 'HEAD'])

    // Branch off feat/overall
    runGit(repoDir, ['checkout', '-b', 'feat/overall'])

    // Commit 1 on feat: add temp.ts + modify app.ts + delete recreated.ts
    fs.writeFileSync(path.join(repoDir, 'temp.ts'), 'temporary debug file\n', 'utf8')
    fs.writeFileSync(path.join(repoDir, 'app.ts'), 'export const version = 2\n', 'utf8')
    runGit(repoDir, ['rm', 'recreated.ts'])
    runGit(repoDir, ['add', '.'])
    runGit(repoDir, ['commit', '-m', 'feat: step 1 with temporary file'])

    // Commit 2 on feat: delete temp.ts (cancels out!), add feature.ts, update app.ts again
    runGit(repoDir, ['rm', 'temp.ts'])
    fs.writeFileSync(path.join(repoDir, 'feature.ts'), 'export function pay() { return 42 }\n', 'utf8')
    fs.writeFileSync(path.join(repoDir, 'app.ts'), 'export const version = 3\n', 'utf8')
    runGit(repoDir, ['add', '.'])
    runGit(repoDir, ['commit', '-m', 'feat: finalize feature and remove temp'])
    featTipSha = runGit(repoDir, ['rev-parse', 'HEAD'])

    // Concurrent commit on main AFTER fork (must NOT pollute feat/overall's net diff!)
    runGit(repoDir, ['checkout', 'main'])
    fs.writeFileSync(path.join(repoDir, 'colleague-only.ts'), 'export const other = true\n', 'utf8')
    runGit(repoDir, ['add', '.'])
    runGit(repoDir, ['commit', '-m', 'feat: colleague concurrent push on main'])
    mainTipSha = runGit(repoDir, ['rev-parse', 'HEAD'])

    // Return to feat/overall and make dirty uncommitted worktree edits
    runGit(repoDir, ['checkout', 'feat/overall'])
    fs.writeFileSync(path.join(repoDir, 'untracked-new.ts'), 'export const wip = 1\n', 'utf8')
    fs.writeFileSync(path.join(repoDir, 'app.ts'), 'export const version = 4\n', 'utf8')
    // Recreate `recreated.ts` identically on disk without `git add` -> net change vs forkBaseSha should cancel to 0!
    fs.writeFileSync(path.join(repoDir, 'recreated.ts'), 'export const keep = true\n', 'utf8')
  })

  afterAll(() => {
    if (repoDir) fs.rmSync(repoDir, { recursive: true, force: true })
  })

  it('consolidates committed branch changes, cancels add-then-remove files, and excludes concurrent trunk commits', async () => {
    const netTree = await readCommitChanges(repoDir, featTipSha, true, '', false, {
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: featTipSha,
    })

    expect(netTree.mergeBaseHash).toBe(forkBaseSha)
    expect(netTree.aheadCount).toBe(2)
    expect(netTree.behindCount).toBe(1)
    expect(netTree.files).toEqual([
      { status: 'M', path: 'app.ts', oldPath: '' },
      { status: 'A', path: 'feature.ts', oldPath: '' },
      { status: 'D', path: 'recreated.ts', oldPath: '' },
    ])
    // `temp.ts` cancelled out; `colleague-only.ts` on main is excluded!
    expect(netTree.files.some((f) => f.path === 'temp.ts')).toBe(false)
    expect(netTree.files.some((f) => f.path === 'colleague-only.ts')).toBe(false)

    const appFileDiff = await readCommitChanges(repoDir, featTipSha, false, 'app.ts', false, {
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: featTipSha,
    })
    expect(appFileDiff.content).toBe('export const version = 3\n')
    expect(appFileDiff.patch).toContain('-export const version = 1')
    expect(appFileDiff.patch).toContain('+export const version = 3')
  })

  it('overlays live working tree + untracked files onto merge-base when previewHead is GIT_WORKTREE_HASH', async () => {
    const worktreeTree = await readCommitChanges(repoDir, featTipSha, true, '', false, {
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: GIT_WORKTREE_HASH,
    })

    expect(worktreeTree.mergeBaseHash).toBe(forkBaseSha)
    expect(worktreeTree.aheadCount).toBe(2)
    // `recreated.ts` was deleted in commit 1 and restored identically as untracked on disk -> net cancelled!
    expect(worktreeTree.files).toEqual([
      { status: 'M', path: 'app.ts', oldPath: '' },
      { status: 'A', path: 'feature.ts', oldPath: '' },
      { status: 'A', path: 'untracked-new.ts', oldPath: '' },
    ])

    const untrackedDiff = await readCommitChanges(repoDir, featTipSha, false, 'untracked-new.ts', false, {
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: GIT_WORKTREE_HASH,
    })
    expect(untrackedDiff.content).toBe('export const wip = 1\n')
    expect(untrackedDiff.patch).toContain('+++ b/untracked-new.ts')
    expect(untrackedDiff.patch).toContain('+export const wip = 1')

    const liveAppDiff = await readCommitChanges(repoDir, featTipSha, false, 'app.ts', false, {
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: GIT_WORKTREE_HASH,
    })
    expect(liveAppDiff.content).toBe('export const version = 4\n')
    expect(liveAppDiff.patch).toContain('-export const version = 1')
    expect(liveAppDiff.patch).toContain('+export const version = 4')
  })
})
