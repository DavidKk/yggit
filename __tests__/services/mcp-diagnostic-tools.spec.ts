import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getPeerActivity, getRecentMerges, getRepoDiagnostics, predictConflicts } from '@/services/mcp/diagnostic-tools'

function runGit(repo: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', repo, ...args], { encoding: 'utf8' }).trim()
}

describe('MCP read-only diagnostic tools across multi-worktree repositories', () => {
  let rootDir = ''
  let mainRepo = ''
  let worktreeA = ''
  let worktreeB = ''

  beforeAll(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-mcp-diag-'))
    mainRepo = path.join(rootDir, 'main-repo')
    worktreeA = path.join(rootDir, 'wt-agent-a')
    worktreeB = path.join(rootDir, 'wt-agent-b')
    fs.mkdirSync(mainRepo, { recursive: true })

    runGit(mainRepo, ['init', '-b', 'main'])
    runGit(mainRepo, ['config', 'user.email', 'coord@example.com'])
    runGit(mainRepo, ['config', 'user.name', 'Coordinator'])

    // Baseline files on main
    fs.mkdirSync(path.join(mainRepo, 'shared'), { recursive: true })
    fs.writeFileSync(
      path.join(mainRepo, 'shared/auth.ts'),
      ['export function legacyVerifyToken(token: string) {', '  return Boolean(token)', '}', 'export const AUTH_VERSION = 1', ''].join('\n'),
      'utf8'
    )
    fs.writeFileSync(path.join(mainRepo, 'shared/config.ts'), 'export const TIMEOUT_MS = 3000\n', 'utf8')
    runGit(mainRepo, ['add', '.'])
    runGit(mainRepo, ['commit', '-m', 'chore: initial baseline'])

    // Spawn two sibling worktrees for parallel coding Agents
    runGit(mainRepo, ['worktree', 'add', '-b', 'feat/agent-a', worktreeA, 'main'])
    runGit(mainRepo, ['worktree', 'add', '-b', 'feat/agent-b', worktreeB, 'main'])

    // Agent A commits conflicting change on shared/config.ts + calls legacyVerifyToken + leaves dirty edit on shared/overlap.ts
    fs.writeFileSync(path.join(worktreeA, 'shared/config.ts'), 'export const TIMEOUT_MS = 9000\n', 'utf8')
    fs.writeFileSync(path.join(worktreeA, 'consumer.ts'), 'import { legacyVerifyToken } from "./shared/auth"\nexport const check = () => legacyVerifyToken("x")\n', 'utf8')
    runGit(worktreeA, ['add', '.'])
    runGit(worktreeA, ['commit', '-m', 'feat(a): tune timeout and call legacyVerifyToken'])
    fs.writeFileSync(path.join(worktreeA, 'shared/overlap.ts'), 'export const fromA = true\n', 'utf8')

    // Agent B commits a different conflicting value on shared/config.ts AND edits shared/overlap.ts uncommitted
    fs.writeFileSync(path.join(worktreeB, 'shared/config.ts'), 'export const TIMEOUT_MS = 1500\n', 'utf8')
    runGit(worktreeB, ['add', 'shared/config.ts'])
    runGit(worktreeB, ['commit', '-m', 'feat(b): aggressive timeout'])
    fs.writeFileSync(path.join(worktreeB, 'shared/overlap.ts'), 'export const fromB = true\n', 'utf8')

    // Meanwhile main merges a branch that deletes legacyVerifyToken, modifies shared/config.ts, and logs a Revert commit
    runGit(mainRepo, ['checkout', '-b', 'feat/trunk-cleanup'])
    fs.writeFileSync(
      path.join(mainRepo, 'shared/auth.ts'),
      ['export function verifyAccessTokenV2(token: string) {', '  return token.length > 3', '}', 'export const AUTH_VERSION = 2', ''].join('\n'),
      'utf8'
    )
    fs.writeFileSync(path.join(mainRepo, 'shared/config.ts'), 'export const TIMEOUT_MS = 5000\n', 'utf8')
    runGit(mainRepo, ['add', '.'])
    runGit(mainRepo, ['commit', '-m', 'refactor(auth): drop legacyVerifyToken and bump timeout'])

    runGit(mainRepo, ['checkout', 'main'])
    runGit(mainRepo, ['merge', '--no-ff', 'feat/trunk-cleanup', '-m', "Merge branch 'feat/trunk-cleanup' into main"])

    fs.writeFileSync(path.join(mainRepo, 'experimental.ts'), 'export const broken = 1\n', 'utf8')
    runGit(mainRepo, ['add', 'experimental.ts'])
    runGit(mainRepo, ['commit', '-m', 'feat: broken experimental flag'])
    runGit(mainRepo, ['revert', '--no-edit', 'HEAD'])
  })

  afterAll(() => {
    if (rootDir) {
      fs.rmSync(rootDir, { recursive: true, force: true })
    }
  })

  it('discovers sibling worktree overlaps, predicts trunk & peer conflicts + removed symbols, and mutates zero Git state', async () => {
    const statusBeforeMain = runGit(mainRepo, ['status', '--porcelain', '-uall'])
    const statusBeforeA = runGit(worktreeA, ['status', '--porcelain', '-uall'])
    const statusBeforeB = runGit(worktreeB, ['status', '--porcelain', '-uall'])
    const headBeforeA = runGit(worktreeA, ['rev-parse', 'HEAD'])

    // 1. Peer activity called from child worktreeA resolves mainRepo and sibling worktreeB
    const peerRes = (await getPeerActivity({ repoPath: worktreeA })) as {
      defaultBranch: string
      overlappingWorktreeCount: number
      siblingWorktrees: Array<{ branch: string; overlappingFiles: string[]; dirtyFiles: string[] }>
    }
    expect(peerRes.defaultBranch).toBe('main')
    expect(peerRes.overlappingWorktreeCount).toBeGreaterThanOrEqual(1)
    const peerB = peerRes.siblingWorktrees.find((w) => w.branch === 'feat/agent-b')
    expect(peerB).toBeDefined()
    expect(peerB?.dirtyFiles).toContain('shared/overlap.ts')
    expect(peerB?.overlappingFiles).toEqual(expect.arrayContaining(['shared/config.ts', 'shared/overlap.ts']))

    // 2. Conflict & broken-export prediction against both main and sibling worktreeB
    const conflictRes = (await predictConflicts({ repoPath: worktreeA })) as {
      hasAnyConflictRisk: boolean
      trunk: {
        behindCount: number
        hasPredictedConflicts: boolean
        predictedConflictFiles: string[]
        upstreamRemovedSymbols: string[]
      }
      peers: Array<{
        branch: string
        hasPredictedConflicts: boolean
        predictedConflictFiles: string[]
      }>
    }
    expect(conflictRes.hasAnyConflictRisk).toBe(true)
    expect(conflictRes.trunk.behindCount).toBeGreaterThan(0)
    expect(conflictRes.trunk.hasPredictedConflicts).toBe(true)
    expect(conflictRes.trunk.predictedConflictFiles).toContain('shared/config.ts')
    expect(conflictRes.trunk.upstreamRemovedSymbols.some((line) => line.includes('legacyVerifyToken'))).toBe(true)

    const peerConflictB = conflictRes.peers.find((p) => p.branch === 'feat/agent-b')
    expect(peerConflictB).toBeDefined()
    expect(peerConflictB?.hasPredictedConflicts).toBe(true)
    expect(peerConflictB?.predictedConflictFiles).toContain('shared/config.ts')

    // 3. Recent trunk merges & revert detection
    const mergesRes = (await getRecentMerges({ repoPath: worktreeA, days: 7 })) as {
      mergeCount: number
      revertCount: number
      recentReverts: Array<{ subject: string }>
    }
    expect(mergesRes.mergeCount).toBeGreaterThanOrEqual(1)
    expect(mergesRes.revertCount).toBe(1)
    expect(mergesRes.recentReverts[0]?.subject).toContain('Revert "feat: broken experimental flag"')

    // 4. Repo hygiene diagnostics with secret redaction
    const fakeSecretValue = ['ghp', '1234567890abcdefghijklmnopqrstuvwxyzABCD'].join('_')
    const envFilePath = path.join(worktreeA, '.env.local')
    fs.writeFileSync(envFilePath, `GITHUB_TOKEN=${fakeSecretValue}\n`, 'utf8')
    try {
      const diagRes = await getRepoDiagnostics({ repoPath: worktreeA })
      const serialized = JSON.stringify(diagRes)
      expect((diagRes.sensitiveScan as { count: number }).count).toBeGreaterThan(0)
      expect(serialized).not.toContain(fakeSecretValue)
    } finally {
      fs.rmSync(envFilePath, { force: true })
    }

    // 5. Verify 100% zero working-tree or index mutation across all worktrees
    expect(runGit(mainRepo, ['status', '--porcelain', '-uall'])).toBe(statusBeforeMain)
    expect(runGit(worktreeA, ['status', '--porcelain', '-uall'])).toBe(statusBeforeA)
    expect(runGit(worktreeB, ['status', '--porcelain', '-uall'])).toBe(statusBeforeB)
    expect(runGit(worktreeA, ['rev-parse', 'HEAD'])).toBe(headBeforeA)
  })
})
