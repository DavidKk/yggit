import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { previewVirtualMergeConflicts, previewVirtualMergeFileDetail, readMergePerspectiveChanges, sanitizeRevisionArg } from '@/services/git/merge-perspective'

function runGit(repo: string, args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
}

describe('merge-perspective pure local git decomposition', () => {
  let tmpRoot = ''
  let mergeCommitHash = ''

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-merge-perspective-'))
    runGit(tmpRoot, ['init', '-b', 'main'])
    runGit(tmpRoot, ['config', 'user.email', 'test@example.com'])
    runGit(tmpRoot, ['config', 'user.name', 'Test User'])

    fs.writeFileSync(path.join(tmpRoot, 'shared.txt'), 'line1\nline2\n', 'utf8')
    fs.writeFileSync(path.join(tmpRoot, 'base-only.txt'), 'init\n', 'utf8')
    runGit(tmpRoot, ['add', '.'])
    runGit(tmpRoot, ['commit', '-m', 'chore: base'])

    // Feature branch touches shared.txt and feat-only.txt
    runGit(tmpRoot, ['checkout', '-b', 'feat/work'])
    fs.writeFileSync(path.join(tmpRoot, 'shared.txt'), 'line1-feat\nline2\n', 'utf8')
    fs.writeFileSync(path.join(tmpRoot, 'feat-only.txt'), 'feature code\n', 'utf8')
    runGit(tmpRoot, ['add', '.'])
    runGit(tmpRoot, ['commit', '-m', 'feat: branch changes'])

    // Main branch concurrently modifies shared.txt and main-only.txt (conflicting!)
    runGit(tmpRoot, ['checkout', 'main'])
    fs.writeFileSync(path.join(tmpRoot, 'shared.txt'), 'line1-main\nline2\n', 'utf8')
    fs.writeFileSync(path.join(tmpRoot, 'main-only.txt'), 'main concurrent\n', 'utf8')
    runGit(tmpRoot, ['add', '.'])
    runGit(tmpRoot, ['commit', '-m', 'fix: main concurrent edit'])

    // Branch without conflict from main for clean virtual preview check
    runGit(tmpRoot, ['checkout', '-b', 'feat/clean'])
    fs.writeFileSync(path.join(tmpRoot, 'clean-new.txt'), 'clean addition\n', 'utf8')
    runGit(tmpRoot, ['add', '.'])
    runGit(tmpRoot, ['commit', '-m', 'feat: clean non-conflicting'])

    // Merge feat/work into main and resolve conflict in shared.txt
    runGit(tmpRoot, ['checkout', 'main'])
    try {
      runGit(tmpRoot, ['merge', '--no-ff', 'feat/work'])
    } catch {
      fs.writeFileSync(path.join(tmpRoot, 'shared.txt'), 'line1-main+feat\nline2\n', 'utf8')
      runGit(tmpRoot, ['add', 'shared.txt'])
      runGit(tmpRoot, ['commit', '-m', 'Merge branch feat/work into main'])
    }
    mergeCommitHash = runGit(tmpRoot, ['rev-parse', 'HEAD'])
  })

  afterAll(() => {
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('rejects unsafe git revisions with leading dash or double dots', () => {
    expect(() => sanitizeRevisionArg('--upload-pack=evil')).toThrow()
    expect(() => sanitizeRevisionArg('main..feat')).toThrow()
    expect(sanitizeRevisionArg('origin/feat/work-1')).toBe('origin/feat/work-1')
  })

  it('computes source-intent, target-concurrent, and bothTouchedFiles without any external API', async () => {
    const sourceView = await readMergePerspectiveChanges({
      repo: tmpRoot,
      revision: mergeCommitHash,
      perspective: 'source-intent',
      filesOnly: false,
      pickedFile: '',
    })
    expect(sourceView).not.toBeNull()
    expect(sourceView?.files.map((f) => f.path)).toEqual(expect.arrayContaining(['feat-only.txt', 'shared.txt']))
    expect(sourceView?.files.map((f) => f.path)).not.toContain('main-only.txt')
    expect(sourceView?.bothTouchedFiles).toEqual(['shared.txt'])

    const targetView = await readMergePerspectiveChanges({
      repo: tmpRoot,
      revision: mergeCommitHash,
      perspective: 'target-concurrent',
      filesOnly: false,
      pickedFile: '',
    })
    expect(targetView?.files.map((f) => f.path)).toEqual(expect.arrayContaining(['main-only.txt', 'shared.txt']))
    expect(targetView?.files.map((f) => f.path)).not.toContain('feat-only.txt')
    expect(targetView?.bothTouchedFiles).toEqual(['shared.txt'])
  })

  it('runs read-only virtual merge-tree conflict preview without touching working directory', async () => {
    const clean = await previewVirtualMergeConflicts(tmpRoot, 'main', 'feat/clean')
    expect(clean.conflictFiles).toEqual([])

    const preMergeMain = runGit(tmpRoot, ['rev-parse', `${mergeCommitHash}^1`])
    const conflicted = await previewVirtualMergeFileDetail({
      repo: tmpRoot,
      targetRef: preMergeMain,
      sourceRef: 'feat/work',
      file: 'shared.txt',
    })
    expect(conflicted.conflictFiles).toEqual(['shared.txt'])
    expect(conflicted.conflictFileCounts['shared.txt']).toBe(1)
    expect(conflicted.fileContent).toContain('<<<<<<<')
    expect(conflicted.fileContent).toContain('>>>>>>>')
  })
})
