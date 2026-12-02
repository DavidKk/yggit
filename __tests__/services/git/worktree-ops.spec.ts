import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { parseGitWorktrees } from '@/lib/git/parse'
import { gitPruneWorktrees, gitRemoveWorktree, gitRepairWorktree } from '@/services/git/worktree'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
}

describe('missing worktree recovery and cleanup services', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-wt-ops-spec-'))

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('repairs moved worktrees and rejects unrelated directories or mismatched worktrees', async () => {
    const repo = path.join(root, 'repair-main')
    const wtOld = path.join(root, 'repair-wt-old')
    const wtMoved = path.join(root, 'repair-wt-moved')
    const wtSibling = path.join(root, 'repair-wt-sibling')
    const unrelatedRepo = path.join(root, 'unrelated-repo')

    fs.mkdirSync(repo, { recursive: true })
    fs.mkdirSync(unrelatedRepo, { recursive: true })
    git(repo, ['init', '-b', 'main'])
    git(repo, ['config', 'user.email', 'dev@example.com'])
    git(repo, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repo, 'a.txt'), '1\n')
    git(repo, ['add', 'a.txt'])
    git(repo, ['commit', '-m', 'init'])

    git(repo, ['worktree', 'add', '-b', 'feat/move', wtOld])
    git(repo, ['worktree', 'add', '-b', 'feat/sibling', wtSibling])
    git(unrelatedRepo, ['init', '-b', 'main'])

    fs.renameSync(wtOld, wtMoved)

    // Unrelated repo must be rejected cleanly
    await expect(gitRepairWorktree(repo, wtOld, unrelatedRepo)).rejects.toThrow(/not a linked/i)
    // Sibling worktree belonging to a different worktree entry must be rejected cleanly
    await expect(gitRepairWorktree(repo, wtOld, wtSibling)).rejects.toThrow(/different worktree/i)

    // Valid moved folder repairs cleanly
    const res = await gitRepairWorktree(repo, wtOld, wtMoved)
    expect(res).toMatchObject({ ok: true, path: wtMoved })

    const entries = parseGitWorktrees(git(repo, ['worktree', 'list', '--porcelain']))
    const repaired = entries.find((e) => e.path === wtMoved)
    expect(repaired).toBeDefined()
    expect(repaired?.prunable).toBeFalsy()
  })

  it('removes a single missing worktree without affecting others and prunes all remaining missing entries', async () => {
    const repo = path.join(root, 'prune-main')
    const wtActive = path.join(root, 'prune-active')
    const wtMissing1 = path.join(root, 'prune-missing-1')
    const wtMissing2 = path.join(root, 'prune-missing-2')
    const wtMissing3 = path.join(root, 'prune-missing-3')

    fs.mkdirSync(repo, { recursive: true })
    git(repo, ['init', '-b', 'main'])
    git(repo, ['config', 'user.email', 'dev@example.com'])
    git(repo, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repo, 'a.txt'), '1\n')
    git(repo, ['add', 'a.txt'])
    git(repo, ['commit', '-m', 'init'])

    git(repo, ['worktree', 'add', '-b', 'b-active', wtActive])
    git(repo, ['worktree', 'add', '-b', 'b-miss-1', wtMissing1])
    git(repo, ['worktree', 'add', '-b', 'b-miss-2', wtMissing2])
    git(repo, ['worktree', 'add', '-b', 'b-miss-3', wtMissing3])

    fs.rmSync(wtMissing1, { recursive: true, force: true })
    fs.rmSync(wtMissing2, { recursive: true, force: true })
    fs.rmSync(wtMissing3, { recursive: true, force: true })

    // Refuse removing an active worktree via missing-worktree cleanup
    await expect(gitRemoveWorktree(repo, wtActive)).rejects.toThrow(/active worktree/i)

    // Remove only wtMissing1 cleanly while preserving wtMissing2 and wtMissing3
    const rmRes = await gitRemoveWorktree(repo, wtMissing1)
    expect(rmRes.ok).toBe(true)

    let entries = parseGitWorktrees(git(repo, ['worktree', 'list', '--porcelain']))
    expect(entries.some((e) => e.path === wtMissing1)).toBe(false)
    expect(entries.filter((e) => e.prunable)).toHaveLength(2)

    // Selective prune of wtMissing2 only removes wtMissing2 and leaves wtMissing3 intact
    const partialPrune = await gitPruneWorktrees(repo, [wtMissing2])
    expect(partialPrune).toMatchObject({ ok: true, count: 1 })
    entries = parseGitWorktrees(git(repo, ['worktree', 'list', '--porcelain']))
    expect(entries.some((e) => e.path === wtMissing2)).toBe(false)
    expect(entries.some((e) => e.path === wtMissing3)).toBe(true)

    // Prune remaining missing worktree
    const pruneRes = await gitPruneWorktrees(repo)
    expect(pruneRes).toMatchObject({ ok: true, count: 1 })

    entries = parseGitWorktrees(git(repo, ['worktree', 'list', '--porcelain']))
    expect(entries.filter((e) => e.prunable)).toHaveLength(0)
    expect(entries.some((e) => e.path === wtActive)).toBe(true)
  })
})
