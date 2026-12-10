import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { parseHunks } from '@/components/git/diff/DiffViewHelpers'
import { buildPartialPatch } from '@/lib/git/partial-patch'
import { GIT_WORKTREE_HASH } from '@/lib/git/types'
import { gitApplyPatch } from '@/services/git/operations'
import { readCommitChanges } from '@/services/git/show'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
}

describe('partial worktree patch stage, unstage, and discard', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-partial-patch-spec-'))

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  function initRepo(name: string): string {
    const repo = path.join(root, name)
    fs.mkdirSync(repo, { recursive: true })
    git(repo, ['init', '-b', 'main'])
    git(repo, ['config', 'user.email', 'dev@example.com'])
    git(repo, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repo, 'app.txt'), ['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6'].join('\n') + '\n')
    git(repo, ['add', 'app.txt'])
    git(repo, ['commit', '-m', 'init'])
    return repo
  }

  it('stages a single added line, then unstages that line, leaving other worktree edits intact', async () => {
    const repo = initRepo('single-line-stage-unstage')
    const file = path.join(repo, 'app.txt')
    fs.writeFileSync(file, ['line 1', 'line 2 edited', 'added A', 'line 3', 'line 4', 'line 5', 'added B', 'line 6'].join('\n') + '\n')

    const initialChanges = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'app.txt')
    expect(initialChanges.unstagedPatch).toBeTruthy()
    expect(initialChanges.stagedPatch || '').toBe('')

    const hunks = parseHunks(initialChanges.unstagedPatch!)
    expect(hunks.length).toBeGreaterThanOrEqual(1)

    const addALineIdx = hunks[0].lines.findIndex((l) => l.kind === 'add' && l.text === 'added A')
    expect(addALineIdx).toBeGreaterThanOrEqual(0)

    const stagePatch = buildPartialPatch({
      filePath: 'app.txt',
      hunk: hunks[0],
      direction: 'forward',
      selectedLineIndices: new Set([addALineIdx]),
    })
    expect(stagePatch).toBeTruthy()

    await gitApplyPatch(repo, stagePatch!, { mode: 'stage', scope: 'unstaged', filePath: 'app.txt' })

    const stagedAfterStage = git(repo, ['diff', '--cached', '--', 'app.txt'])
    expect(stagedAfterStage).toContain('+added A')
    expect(stagedAfterStage).not.toContain('+line 2 edited')
    expect(stagedAfterStage).not.toContain('+added B')

    const afterStageChanges = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'app.txt')
    expect(afterStageChanges.stagedPatch).toContain('+added A')
    expect(afterStageChanges.unstagedPatch).toContain('+line 2 edited')
    expect(afterStageChanges.unstagedPatch).toContain('+added B')
    expect(afterStageChanges.stagedContent).toContain('added A')
    expect(afterStageChanges.stagedContent).not.toContain('line 2 edited')
    expect(afterStageChanges.stagedContent).not.toContain('added B')
    expect(afterStageChanges.content).toContain('line 2 edited')
    expect(afterStageChanges.content).toContain('added B')

    // Unstage only `+added A`
    const stagedHunks = parseHunks(afterStageChanges.stagedPatch!)
    const stagedLineIdx = stagedHunks[0].lines.findIndex((l) => l.kind === 'add' && l.text === 'added A')
    const unstagePatch = buildPartialPatch({
      filePath: 'app.txt',
      hunk: stagedHunks[0],
      direction: 'reverse',
      selectedLineIndices: new Set([stagedLineIdx]),
    })
    expect(unstagePatch).toBeTruthy()

    await gitApplyPatch(repo, unstagePatch!, { mode: 'unstage', scope: 'staged', filePath: 'app.txt' })
    expect(git(repo, ['diff', '--cached', '--', 'app.txt'])).toBe('')
    expect(fs.readFileSync(file, 'utf8')).toContain('added A')
    expect(fs.readFileSync(file, 'utf8')).toContain('added B')
  })

  it('discards a single unstaged line and discards an entire unstaged hunk', async () => {
    const repo = initRepo('single-line-and-hunk-discard')
    const file = path.join(repo, 'app.txt')
    fs.writeFileSync(
      file,
      [
        'line 1',
        'line 2',
        'line 3',
        'line 4',
        'line 5',
        'line 6',
        // Separate distant edits if file is larger; let's test paired edits in single hunk
      ].join('\n') + '\n'
    )

    // Create two separated lines inside one larger file so git produces 2 distinct hunks
    fs.writeFileSync(file, Array.from({ length: 20 }, (_, i) => `item ${i + 1}`).join('\n') + '\n')
    git(repo, ['add', 'app.txt'])
    git(repo, ['commit', '-m', 'expand'])

    const updated = Array.from({ length: 20 }, (_, i) => `item ${i + 1}`)
    updated.splice(2, 0, 'temp-a', 'temp-b')
    updated[18] = 'item 17 changed'
    fs.writeFileSync(file, updated.join('\n') + '\n')

    const changes1 = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'app.txt')
    const hunks1 = parseHunks(changes1.unstagedPatch!)
    expect(hunks1).toHaveLength(2)

    // Discard only `temp-a` in hunk 0
    const tempAIdx = hunks1[0].lines.findIndex((l) => l.kind === 'add' && l.text === 'temp-a')
    const discardLinePatch = buildPartialPatch({
      filePath: 'app.txt',
      hunk: hunks1[0],
      direction: 'reverse',
      selectedLineIndices: new Set([tempAIdx]),
    })
    await gitApplyPatch(repo, discardLinePatch!, { mode: 'discard', scope: 'unstaged', filePath: 'app.txt' })

    const diskAfterLineDiscard = fs.readFileSync(file, 'utf8')
    expect(diskAfterLineDiscard).not.toContain('temp-a')
    expect(diskAfterLineDiscard).toContain('temp-b')
    expect(diskAfterLineDiscard).toContain('item 17 changed')

    // Now discard all of hunk 1 (`item 17` -> `item 17 changed`)
    const changes2 = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'app.txt')
    const hunks2 = parseHunks(changes2.unstagedPatch!)
    expect(hunks2).toHaveLength(2)
    const discardHunkPatch = buildPartialPatch({
      filePath: 'app.txt',
      hunk: hunks2[1],
      direction: 'reverse',
      selectedLineIndices: 'all',
    })
    await gitApplyPatch(repo, discardHunkPatch!, { mode: 'discard', scope: 'unstaged', filePath: 'app.txt' })

    const diskAfterHunkDiscard = fs.readFileSync(file, 'utf8')
    expect(diskAfterHunkDiscard).toContain('temp-b')
    expect(diskAfterHunkDiscard).not.toContain('item 17 changed')
    expect(diskAfterHunkDiscard).toContain('item 17\n')
  })

  it('supports single-line stage and whole-hunk discard for untracked new files', async () => {
    const repo = initRepo('untracked-partial')
    const newFile = path.join(repo, 'brand-new.txt')
    fs.writeFileSync(newFile, 'alpha\nbeta\ngamma\n')

    const changes = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'brand-new.txt')
    const hunks = parseHunks(changes.unstagedPatch!)
    expect(hunks).toHaveLength(1)

    const betaIdx = hunks[0].lines.findIndex((l) => l.kind === 'add' && l.text === 'beta')
    const stageOneLine = buildPartialPatch({
      filePath: 'brand-new.txt',
      hunk: hunks[0],
      direction: 'forward',
      selectedLineIndices: new Set([betaIdx]),
    })
    await gitApplyPatch(repo, stageOneLine!, { mode: 'stage', scope: 'unstaged', filePath: 'brand-new.txt' })
    expect(git(repo, ['show', ':brand-new.txt'])).toBe('beta\n')
    expect(fs.readFileSync(newFile, 'utf8')).toBe('alpha\nbeta\ngamma\n')

    // After staging 1 line of a new file (`AM`), readCommitChanges must report both stagedPatch and unstagedPatch
    const partialNewChanges = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'brand-new.txt')
    expect(partialNewChanges.stagedPatch).toContain('+beta')
    expect(partialNewChanges.unstagedPatch).toContain('+alpha')
    expect(partialNewChanges.unstagedPatch).toContain('+gamma')

    // Unstage and then discard another untracked file completely
    const another = path.join(repo, 'to-delete.txt')
    fs.writeFileSync(another, 'hello\n')
    const delChanges = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'to-delete.txt')
    const delHunks = parseHunks(delChanges.unstagedPatch!)
    const discardWholeNew = buildPartialPatch({
      filePath: 'to-delete.txt',
      hunk: delHunks[0],
      direction: 'reverse',
      selectedLineIndices: 'all',
    })
    await gitApplyPatch(repo, discardWholeNew!, { mode: 'discard', scope: 'unstaged', filePath: 'to-delete.txt' })
    expect(fs.existsSync(another)).toBe(false)
  })

  it('aborts staged discard without corrupting index when worktree conflicts', async () => {
    const repo = initRepo('staged-discard-guard')
    const file = path.join(repo, 'app.txt')
    fs.writeFileSync(file, ['line 1', 'line 2 staged', 'line 3', 'line 4', 'line 5', 'line 6'].join('\n') + '\n')
    git(repo, ['add', 'app.txt'])
    // Overwrite same line in worktree so discarding staged edit conflicts with worktree
    fs.writeFileSync(file, ['line 1', 'line 2 worktree conflict', 'line 3', 'line 4', 'line 5', 'line 6'].join('\n') + '\n')

    const changes = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'app.txt')
    const stagedHunks = parseHunks(changes.stagedPatch!)
    const discardPatch = buildPartialPatch({
      filePath: 'app.txt',
      hunk: stagedHunks[0],
      direction: 'reverse',
      selectedLineIndices: 'all',
    })

    await expect(gitApplyPatch(repo, discardPatch!, { mode: 'discard', scope: 'staged', filePath: 'app.txt' })).rejects.toThrow()
    // Index must remain untouched
    expect(git(repo, ['diff', '--cached', '--', 'app.txt'])).toContain('+line 2 staged')
  })
})
