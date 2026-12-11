import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { evaluateCleanableWorktrees } from '@/lib/git/branch-hygiene'
import { buildWorktreeEntries, enrichWorktreeDirtyState } from '@/services/git/read'

function runGit(cwd: string, args: string[]) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
}

describe('linked worktree dirty state detection', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('marks dirty linked worktrees and excludes them from merged-branch cleanup even with 0 commits ahead', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-wt-dirty-'))
    const mainRepo = path.join(root, 'repo')
    const dirtyWt = path.join(root, 'repo-dirty-wt')
    const cleanWt = path.join(root, 'repo-clean-wt')
    tempDirs.push(root)

    fs.mkdirSync(mainRepo, { recursive: true })
    runGit(mainRepo, ['init', '-b', 'master'])
    runGit(mainRepo, ['config', 'user.name', 'Tester'])
    runGit(mainRepo, ['config', 'user.email', 'tester@example.com'])
    fs.writeFileSync(path.join(mainRepo, 'README.md'), 'init\n')
    runGit(mainRepo, ['add', '.'])
    runGit(mainRepo, ['commit', '-m', 'init'])

    runGit(mainRepo, ['worktree', 'add', '-b', 'feat/dirty-wip', dirtyWt, 'master'])
    runGit(mainRepo, ['worktree', 'add', '-b', 'feat/clean-merged', cleanWt, 'master'])
    fs.writeFileSync(path.join(dirtyWt, 'wip.txt'), 'uncommitted draft\n')

    const porcelain = runGit(mainRepo, ['worktree', 'list', '--porcelain'])
    const entries = await enrichWorktreeDirtyState(buildWorktreeEntries(porcelain, mainRepo), mainRepo, null)

    const dirtyEntry = entries.find((e) => e.branch === 'feat/dirty-wip')
    const cleanEntry = entries.find((e) => e.branch === 'feat/clean-merged')
    expect(dirtyEntry).toMatchObject({ dirty: true, dirtyCount: 1 })
    expect(cleanEntry?.dirty).toBeUndefined()

    const cleanable = evaluateCleanableWorktrees({
      worktrees: entries,
      branches: [
        { name: 'master', current: true, tip: '1', upstream: '' },
        { name: 'feat/dirty-wip', current: false, tip: '1', upstream: '', mergedIntoPrimary: true },
        { name: 'feat/clean-merged', current: false, tip: '1', upstream: '', mergedIntoPrimary: true },
      ],
      primaryBranch: 'master',
    })

    expect(cleanable.map((item) => item.worktree.branch)).toEqual(['feat/clean-merged'])
  })
})
