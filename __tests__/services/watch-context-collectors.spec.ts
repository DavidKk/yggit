import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  analyzeUpstreamDiffSignals,
  collectStashDigestContext,
  collectUpstreamSyncContext,
  extractContractDiffSignals,
  type ReadOnlyGitRunner,
} from '@/services/git/watch-context-collectors'

function git(repo: string, args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
}

const runGit: ReadOnlyGitRunner = async (repoRoot, args) => git(repoRoot, args)

describe('watch-context-collectors (P0-P2 read-only fact collectors)', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-watch-collectors-'))

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('ignores Go/JS dependency version progressions while catching true deleted dependencies and symbols', () => {
    const sampleDiff = [
      'diff --git a/go.mod b/go.mod',
      'index 111..222 100644',
      '--- a/go.mod',
      '+++ b/go.mod',
      '@@ -4,3 +4,2 @@ require (',
      '- github.com/acme/shared v1.0.0',
      '+ github.com/acme/shared v1.2.0',
      '- github.com/acme/legacy-auth v0.9.1',
      'diff --git a/src/utils/legacy.ts b/src/utils/legacy.ts',
      '--- a/src/utils/legacy.ts',
      '+++ b/src/utils/legacy.ts',
      '@@ -1,2 +1,1 @@',
      '-export function formatLegacyOrder(id: string) { return id }',
    ].join('\n')

    const parsed = analyzeUpstreamDiffSignals(sampleDiff)
    expect(parsed.ignoredDependencyUpgrades).toEqual(['go.mod: github.com/acme/shared'])
    expect(parsed.removedDependencies).toEqual([
      {
        manifest: 'go.mod',
        packageName: 'github.com/acme/legacy-auth',
        removedLine: 'github.com/acme/legacy-auth v0.9.1',
      },
    ])
    expect(parsed.removedSymbols.some((line) => line.includes('formatLegacyOrder'))).toBe(true)
  })

  it('extracts high-signal API/Schema contract changes cleanly', () => {
    const diff = [
      'diff --git a/src/styles/button.css b/src/styles/button.css',
      '+ .btn { padding: 4px; }',
      'diff --git a/src/api/orders.ts b/src/api/orders.ts',
      '+export interface OrderPayload { orderStatus: "paid" | "void" }',
    ].join('\n')

    const signals = extractContractDiffSignals(diff)
    expect(signals).toContain('src/api/orders.ts')
    expect(signals).toContain('OrderPayload')
    expect(signals).not.toContain('button.css')
  })

  it('collects upstream commits, merge-tree conflict preview, removed deps/imports, and stashes on real repos', async () => {
    const repoDir = path.join(root, 'trunk-sync-repo')
    fs.mkdirSync(path.join(repoDir, 'pkg'), { recursive: true })
    git(repoDir, ['init', '-b', 'main'])
    git(repoDir, ['config', 'user.email', 'dev@example.com'])
    git(repoDir, ['config', 'user.name', 'Dev'])

    fs.writeFileSync(path.join(repoDir, 'go.mod'), 'module demo\n\nrequire (\n\tgithub.com/acme/shared v1.0.0\n\tgithub.com/acme/oldpkg v0.4.0\n)\n')
    fs.writeFileSync(path.join(repoDir, 'pkg/service.go'), 'package pkg\n\nfunc LegacyHelper() string { return "ok" }\n')
    fs.writeFileSync(path.join(repoDir, 'pkg/handler.go'), 'package pkg\n\nfunc Handle() string { return "base" }\n')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'chore: initial base'])

    // Feature branch diverges
    git(repoDir, ['checkout', '-b', 'feat/checkout-v2'])
    fs.writeFileSync(path.join(repoDir, 'pkg/handler.go'), 'package pkg\n\nfunc Handle() string { return "feat-change" }\n')
    const dirtyDiff = 'diff --git a/pkg/new_caller.go b/pkg/new_caller.go\n+import "github.com/acme/oldpkg"\n'
    fs.writeFileSync(path.join(repoDir, 'pkg/new_caller.go'), 'package pkg\nimport "github.com/acme/oldpkg"\nfunc Run() string { return LegacyHelper() }\n')
    git(repoDir, ['add', 'pkg/handler.go'])
    git(repoDir, ['commit', '-m', 'feat: update checkout handler'])

    // Create a stash as well for stash digest testing
    git(repoDir, ['stash', 'push', '-u', '-m', 'WIP payment retry helper'])
    fs.writeFileSync(path.join(repoDir, 'pkg/new_caller.go'), 'package pkg\nimport "github.com/acme/oldpkg"\nfunc Run() string { return LegacyHelper() }\n')

    // Meanwhile main moves forward: bumps shared dep v1.0 -> v1.2, removes oldpkg, removes LegacyHelper, modifies handler.go
    git(repoDir, ['checkout', 'main'])
    fs.writeFileSync(path.join(repoDir, 'go.mod'), 'module demo\n\nrequire (\n\tgithub.com/acme/shared v1.2.0\n)\n')
    fs.writeFileSync(path.join(repoDir, 'pkg/service.go'), 'package pkg\n\n// cleaned unused helper\n')
    fs.writeFileSync(path.join(repoDir, 'pkg/handler.go'), 'package pkg\n\nfunc Handle() string { return "main-change" }\n')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'refactor: bump shared v1.2 and drop oldpkg'])

    git(repoDir, ['checkout', 'feat/checkout-v2'])
    const syncCtx = await collectUpstreamSyncContext(repoDir, 'feat/checkout-v2', 'main', ['pkg/new_caller.go'], dirtyDiff, runGit)
    expect(syncCtx).toBeDefined()
    expect(syncCtx?.behindCount).toBe(1)
    expect(syncCtx?.aheadCount).toBe(1)
    expect(syncCtx?.recentCommits[0]?.subject).toContain('bump shared v1.2')
    expect(syncCtx?.ignoredDependencyUpgrades).toEqual(['go.mod: github.com/acme/shared'])
    expect(syncCtx?.removedDependencies.map((d) => d.packageName)).toEqual(['github.com/acme/oldpkg'])
    expect(syncCtx?.upstreamRemovedSymbols.some((s) => s.includes('LegacyHelper'))).toBe(true)
    expect(syncCtx?.localAddedImportsOrDeps.some((s) => s.includes('oldpkg'))).toBe(true)
    expect(syncCtx?.predictedConflictFiles).toContain('pkg/handler.go')

    const stashes = await collectStashDigestContext(repoDir, runGit)
    expect(stashes.length).toBeGreaterThanOrEqual(1)
    expect(stashes[0]?.subject).toContain('WIP payment retry helper')
    expect(stashes[0]?.stat).toContain('new_caller.go')
    expect(stashes[0]?.diffSnippet).toContain('LegacyHelper')
  })
})
