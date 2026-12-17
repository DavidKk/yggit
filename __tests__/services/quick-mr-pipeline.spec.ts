import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { MrCustomCheckRule } from '@/lib/git/mr-check-events'
import { inspectBranchChangesOverview, readBranchFileDiff } from '@/services/git/mr-branch-inspector'
import {
  buildConflictMergeBranchBaseName,
  finalizeConflictMergeWorktree,
  preflightQuickMrPipeline,
  prepareConflictMergeWorktree,
  readConflictWorktreeFile,
  writeConflictWorktreeFile,
} from '@/services/git/mr-conflict-worktree'

function runGit(repo: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', repo, ...args], { encoding: 'utf8' }).trim()
}

describe('Quick MR progressive L0/L1 branch inspection, custom check hooks, and isolated conflict worktree pipeline', () => {
  let rootDir = ''
  let bareOrigin = ''
  let devRepo = ''

  beforeAll(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-quick-mr-'))
    bareOrigin = path.join(rootDir, 'origin.git')
    devRepo = path.join(rootDir, 'dev-repo')

    fs.mkdirSync(bareOrigin, { recursive: true })
    runGit(bareOrigin, ['init', '--bare', '-b', 'main'])

    fs.mkdirSync(devRepo, { recursive: true })
    runGit(devRepo, ['init', '-b', 'main'])
    runGit(devRepo, ['config', 'user.email', 'dev@example.com'])
    runGit(devRepo, ['config', 'user.name', 'Developer'])
    runGit(devRepo, ['remote', 'add', 'origin', bareOrigin])

    // Initial baseline on main
    fs.writeFileSync(path.join(devRepo, 'service.ts'), ['export function calcPrice(amount: number) {', '  const rate = 1.0', '  return amount * rate', '}', ''].join('\n'), 'utf8')
    fs.writeFileSync(path.join(devRepo, 'app.config.yaml'), 'timeoutMs: 3000\n', 'utf8')
    runGit(devRepo, ['add', '.'])
    runGit(devRepo, ['commit', '-m', 'chore: initial baseline'])
    runGit(devRepo, ['push', '-u', 'origin', 'main'])

    // Feature branch with temporary canceled file + config change + lockfile + conflicting edit
    runGit(devRepo, ['checkout', '-b', 'feature/JZY-3420/vip-discount'])
    fs.writeFileSync(path.join(devRepo, 'scratch.tmp'), 'temporary file\n', 'utf8')
    runGit(devRepo, ['add', 'scratch.tmp'])
    runGit(devRepo, ['commit', '-m', 'chore: add scratch'])

    runGit(devRepo, ['rm', 'scratch.tmp'])
    fs.writeFileSync(
      path.join(devRepo, 'service.ts'),
      ['export function calcPrice(amount: number) {', '  const rate = 0.85', '  return Math.round(amount * rate)', '}', ''].join('\n'),
      'utf8'
    )
    fs.writeFileSync(path.join(devRepo, 'app.config.yaml'), 'timeoutMs: 5000\nvipDiscount: true\n', 'utf8')
    fs.writeFileSync(path.join(devRepo, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8')
    runGit(devRepo, ['add', '.'])
    runGit(devRepo, ['commit', '-m', 'feat(JZY-3420): apply vip discount and update config'])

    // Advance main concurrently with a variable rename on service.ts (`amount` -> `baseAmount`) to create a realistic conflict
    runGit(devRepo, ['checkout', 'main'])
    fs.writeFileSync(
      path.join(devRepo, 'service.ts'),
      ['export function calcPrice(baseAmount: number) {', '  const taxFactor = 1.05', '  return baseAmount * taxFactor', '}', ''].join('\n'),
      'utf8'
    )
    runGit(devRepo, ['add', 'service.ts'])
    runGit(devRepo, ['commit', '-m', 'refactor(main): rename amount to baseAmount and add taxFactor'])
    runGit(devRepo, ['push', 'origin', 'main'])

    // Leave user checked out on feature/JZY-3420/vip-discount with an unrelated untracked note to verify zero disturbance
    runGit(devRepo, ['checkout', 'feature/JZY-3420/vip-discount'])
    fs.writeFileSync(path.join(devRepo, 'local-wip-note.txt'), 'keep my active workspace untouched\n', 'utf8')
  })

  afterAll(() => {
    if (rootDir) {
      fs.rmSync(rootDir, { recursive: true, force: true })
    }
  })

  it('inspects L0 net branch overview (canceling temporary files & flagging configs) and paginates L1 diffs cleanly', async () => {
    const overview = await inspectBranchChangesOverview({
      repo: devRepo,
      sourceBranch: 'feature/JZY-3420/vip-discount',
      targetBranch: 'main',
    })

    expect(overview.totalCommits).toBe(2)
    const filePaths = overview.files.map((f) => f.path)
    expect(filePaths).not.toContain('scratch.tmp')
    expect(filePaths).toEqual(expect.arrayContaining(['service.ts', 'app.config.yaml', 'pnpm-lock.yaml']))

    const configEntry = overview.files.find((f) => f.path === 'app.config.yaml')
    const lockEntry = overview.files.find((f) => f.path === 'pnpm-lock.yaml')
    expect(configEntry?.isConfig).toBe(true)
    expect(lockEntry?.isGeneratedOrLock).toBe(true)
    expect(lockEntry?.isConfig).toBe(false)

    const diffRes = await readBranchFileDiff({
      repo: devRepo,
      sourceBranch: 'feature/JZY-3420/vip-discount',
      targetBranch: 'main',
      paths: ['app.config.yaml'],
      maxLinesPerFile: 3,
    })
    expect(diffRes.slices).toHaveLength(1)
    expect(diffRes.slices[0].truncated).toBe(true)
    expect(diffRes.slices[0].nextOffsetLine).toBe(3)
  })

  it('enforces custom check hooks, pushes source, resolves conflicts in an isolated merge/* worktree, and leaves active worktree untouched', async () => {
    expect(buildConflictMergeBranchBaseName('feature/JZY-3420/vip-discount', 'main')).toBe('merge/JZY-3420/vip-discount-into-main')

    // 1. Custom git-ancestry-guard rule blocks when source does not include latest origin/main
    const strictAncestryRule: MrCustomCheckRule = {
      id: 'require-latest-main',
      name: 'Require Latest Main Ancestor',
      enabled: true,
      stage: 'before_sync',
      severity: 'blocking',
      executor: { kind: 'git-ancestry-guard', config: { mustIncludeRef: 'origin/main' } },
    }
    const blockedPreflight = await preflightQuickMrPipeline({
      repo: devRepo,
      sourceBranch: 'feature/JZY-3420/vip-discount',
      targetBranch: 'main',
      pushSource: false,
      extraRules: [strictAncestryRule],
    })
    expect(blockedPreflight.ok).toBe(false)
    expect(blockedPreflight.blockedStage).toBe('before_sync')

    // 2. Normal preflight pushes sourceBranch to origin and detects conflict on service.ts
    const preflight = await preflightQuickMrPipeline({
      repo: devRepo,
      sourceBranch: 'feature/JZY-3420/vip-discount',
      targetBranch: 'main',
      pushSource: true,
    })
    expect(preflight.ok).toBe(true)
    expect(preflight.pushedSource).toBe(true)
    expect(preflight.hasConflicts).toBe(true)
    expect(preflight.conflictFiles).toEqual(['service.ts'])

    // 3. Prepare isolated temporary worktree on merge/JZY-3420/vip-discount-into-main
    const prep = (await prepareConflictMergeWorktree({
      repo: devRepo,
      sourceBranch: 'feature/JZY-3420/vip-discount',
      targetBranch: 'main',
    })) as {
      hasConflicts: boolean
      sessionId: string
      mergeBranch: string
      conflictFiles: string[]
    }
    expect(prep.hasConflicts).toBe(true)
    expect(prep.mergeBranch).toBe('merge/JZY-3420/vip-discount-into-main')
    expect(prep.conflictFiles).toEqual(['service.ts'])

    // Reading conflicted file shows diff3 conflict markers
    const conflictedRead = (await readConflictWorktreeFile({
      sessionId: prep.sessionId,
      filePath: 'service.ts',
    })) as { content: string }
    expect(conflictedRead.content).toContain('<<<<<<<')

    // Attempting to finalize while conflict markers remain is blocked by after_conflict_resolve gate
    const prematureFinalize = await finalizeConflictMergeWorktree({
      sessionId: prep.sessionId,
      commitMessage: 'chore: premature',
    })
    expect(prematureFinalize.ok).toBe(false)
    expect(prematureFinalize.blockedStage).toBe('after_conflict_resolve')

    // Write semantically resolved file adapting source 0.85 discount onto target's `baseAmount` & `taxFactor` structure
    const writeRes = await writeConflictWorktreeFile({
      sessionId: prep.sessionId,
      filePath: 'service.ts',
      content: [
        'export function calcPrice(baseAmount: number) {',
        '  const discountRate = 0.85',
        '  const taxFactor = 1.05',
        '  return Math.round(baseAmount * discountRate * taxFactor)',
        '}',
        '',
      ].join('\n'),
    })
    expect(writeRes.remainingConflictCount).toBe(0)

    // Finalize commits, pushes merge/* to bare origin, and cleans up temporary worktree
    const finalized = await finalizeConflictMergeWorktree({
      sessionId: prep.sessionId,
      commitMessage: 'fix(merge): adapt JZY-3420 vip discount to main baseAmount and taxFactor',
    })
    expect(finalized.ok).toBe(true)
    expect(finalized.pushed).toBe(true)

    // Verify bare origin now has both feature/JZY-3420/vip-discount AND merge/JZY-3420/vip-discount-into-main
    const remoteHeads = runGit(bareOrigin, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
    expect(remoteHeads).toContain('feature/JZY-3420/vip-discount')
    expect(remoteHeads).toContain('merge/JZY-3420/vip-discount-into-main')

    // Verify user's active working tree remained on feature/JZY-3420/vip-discount with untouched local WIP note and zero extra linked worktrees
    expect(runGit(devRepo, ['branch', '--show-current'])).toBe('feature/JZY-3420/vip-discount')
    expect(fs.readFileSync(path.join(devRepo, 'local-wip-note.txt'), 'utf8')).toBe('keep my active workspace untouched\n')
    const worktreeList = runGit(devRepo, ['worktree', 'list'])
    expect(worktreeList.split('\n').filter(Boolean)).toHaveLength(1)
  })
})
