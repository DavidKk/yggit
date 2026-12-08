import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { evaluateAndFilterBranches, parseBranchFilterCriteria } from '@/lib/agent/branch-audit-helper'
import { readBranchAuditReport } from '@/lib/agent/branch-audit-report'
import { readEdgeBranchAuditRefs } from '@/lib/git/driver/edge-branch-audit'
import { type MessageKey, type MessageParams, MESSAGES, translate } from '@/lib/i18n'
import { executeLocalServerGitTool } from '@/services/agent/server-tools'
import {
  checkBranchContainment,
  CommitNotFoundError,
  findGitCommits,
  getGitCommitDetails,
  getGitMergedBranches,
  getGitUnmergedBranches,
  TargetBranchNotFoundError,
} from '@/services/git/agent-impact'
import { resolveTargetBranch } from '@/services/git/agent-merge-queries'
import { readBranchAuditRefs } from '@/services/git/branch-audit'

describe('Branch containment resolution and containsBranch audit filtering', () => {
  let repo: string

  function git(...args: string[]): string {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
    }).trim()
  }

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-containment-audit-'))
    git('init', '-q', '-b', 'master')
    git('config', 'user.name', 'Test User')
    git('config', 'user.email', 'test@example.invalid')
    git('commit', '--allow-empty', '-qm', 'base on master')
    const masterHash = git('rev-parse', 'master')

    git('update-ref', 'refs/remotes/origin/release/v26.12.08', masterHash)
    git('update-ref', 'refs/remotes/origin/release/v26.12.09', masterHash)

    git('checkout', '-qb', 'feature/JZY-3479/batch-bind-product-template-uid')
    git('commit', '--allow-empty', '-qm', 'feat: batch bind template uid')

    git('checkout', '-qb', 'test', 'master')
    git('merge', '--no-ff', 'feature/JZY-3479/batch-bind-product-template-uid', '-m', "Merge branch 'feature/JZY-3479/batch-bind-product-template-uid' into 'test'")
    git('checkout', '-q', 'master')
  })

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it('fails explicit unknown target names with matching ref hints instead of falling back to master', async () => {
    await expect(resolveTargetBranch(repo, 'release')).rejects.toThrow(/Target branch "release" does not exist/)
    await expect(resolveTargetBranch(repo, 'release')).rejects.toThrow(/origin\/release\/v26\.12\.08/)
    await expect(resolveTargetBranch(repo, 'release')).rejects.toThrow(/yggit_audit_branches/)

    await expect(getGitMergedBranches({ repo, targetBranch: 'release' })).rejects.toThrow(/Target branch "release" does not exist/)
    await expect(
      checkBranchContainment({
        repo,
        sourceBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
        targetBranch: 'release',
      })
    ).rejects.toThrow(/Target branch "release" does not exist/)

    const masterCheck = await checkBranchContainment({
      repo,
      sourceBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
      targetBranch: 'master',
    })
    expect(masterCheck.contained).toBe(false)

    const testCheck = await checkBranchContainment({
      repo,
      sourceBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
      targetBranch: 'test',
    })
    expect(testCheck.contained).toBe(true)
  })

  it('filters local and remote refs via containsBranch in readBranchAuditRefs', async () => {
    const refs = await readBranchAuditRefs({
      repo,
      kind: 'all',
      containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
    })
    expect(refs.containsBranchRef).toBe('refs/heads/feature/JZY-3479/batch-bind-product-template-uid')
    expect(refs.branches.map((b) => b.name).sort()).toEqual(['feature/JZY-3479/batch-bind-product-template-uid', 'test'])
    expect(refs.remotes).toEqual([])

    const criteria = parseBranchFilterCriteria({
      kind: 'remote',
      patterns: ['*release*'],
      containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
    })
    const releaseMatches = evaluateAndFilterBranches({
      view: {
        repo,
        currentBranch: 'master',
        detached: false,
        branches: refs.branches,
        remotes: refs.remotes,
        commits: [],
        stashes: [],
        changes: [],
        worktrees: [],
        graph: { commits: [], edges: [] },
        tags: [],
      } as never,
      criteria,
    })
    expect(releaseMatches).toEqual([])
  })

  it('supports containsBranch ancestry filtering in readEdgeBranchAuditRefs', async () => {
    const masterHash = 'aaa0001'
    const featureHash = 'bbb0002'
    const testHash = 'ccc0003'
    const releaseHash = 'ddd0004'

    const view = {
      repo: 'edge_repo_1',
      commits: [],
      branches: [
        { name: 'master', tip: masterHash, isCurrent: true, ahead: 0, behind: 0 },
        { name: 'feature/x', tip: featureHash, isCurrent: false, ahead: 1, behind: 0 },
        { name: 'test', tip: testHash, isCurrent: false, ahead: 1, behind: 0 },
      ],
      remotes: [
        { name: 'origin/release/v1', remote: 'origin', branch: 'release/v1', tip: releaseHash },
        { name: 'origin/test', remote: 'origin', branch: 'test', tip: testHash },
      ],
    }

    const reader = {
      findMergeBases: jest.fn(async (a: string, b: string) => {
        // git merge-base is symmetric; featureHash is an ancestor of testHash.
        const pair = new Set([a, b])
        if (pair.has(featureHash) && pair.has(testHash)) {
          return [featureHash]
        }
        return [masterHash]
      }),
    }

    const criteria = parseBranchFilterCriteria({
      kind: 'all',
      containsBranch: 'feature/x',
    })
    const result = await readEdgeBranchAuditRefs(reader as never, view as never, criteria)
    expect(result.containsBranchRef).toBe('refs/heads/feature/x')
    expect(result.branches.map((b) => b.name)).toEqual(['feature/x', 'test'])
    expect(result.remotes.map((r) => r.name)).toEqual(['origin/test'])
  })

  it('validates and formats containsBranch in readBranchAuditReport', () => {
    const t = (key: string, params?: MessageParams) => translate(MESSAGES.zh, key as MessageKey, params)
    const args = {
      kind: 'remote',
      patterns: ['*release*'],
      containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
    }
    const parsed = readBranchAuditReport(
      {
        ok: true,
        kind: 'remote',
        matching: 0,
        matchingLocal: 0,
        matchingRemote: 0,
        returned: 0,
        filters: {
          patterns: ['*release*'],
          containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
        },
        containsBranchRef: 'refs/heads/feature/JZY-3479/batch-bind-product-template-uid',
        items: [],
      },
      t,
      args
    )
    expect(parsed).not.toBeNull()
    expect(parsed?.content).toContain('refs/heads/feature/JZY-3479/batch-bind-product-template-uid')

    // Missing containsBranchRef should fail verification when containsBranch filter was requested.
    const unverified = readBranchAuditReport(
      {
        ok: true,
        kind: 'remote',
        matching: 0,
        matchingLocal: 0,
        matchingRemote: 0,
        returned: 0,
        filters: {
          containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
        },
        items: [],
      },
      t,
      { kind: 'remote', containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid' }
    )
    expect(unverified).toBeNull()
  })

  it('rejects omitted branch defaults and discovers candidate refs/commits on missing-ref errors', async () => {
    await expect(resolveTargetBranch(repo, '')).rejects.toBeInstanceOf(TargetBranchNotFoundError)
    await expect(getGitMergedBranches({ repo })).rejects.toThrow(/Target branch is required/)
    await expect(getGitUnmergedBranches({ repo })).rejects.toThrow(/Target branch is required/)

    await expect(
      checkBranchContainment({
        repo,
        sourceBranch: 'missing-feature',
        targetBranch: 'master',
      })
    ).rejects.toMatchObject({
      code: 'source_branch_not_found',
      requestedTarget: 'missing-feature',
    })

    // Feature commit lives on feature/JZY-3479/... (not HEAD=master): findGitCommits scans --all on HEAD miss,
    // and getGitCommitDetails surfaces matching candidateCommits instead of crashing blindly.
    const foundAll = await findGitCommits({ repo, query: 'batch bind' })
    expect(foundAll.commits.map((c) => c.subject)).toContain('feat: batch bind template uid')

    await expect(getGitCommitDetails({ repo, commitHash: 'batch bind' })).rejects.toBeInstanceOf(CommitNotFoundError)
    const serverCommitErr = await executeLocalServerGitTool('get_commit_details', { commitHash: 'batch bind' }, repo)
    expect(serverCommitErr.ok).toBe(false)
    expect(serverCommitErr.data).toMatchObject({
      code: 'commit_not_found',
      requestedCommit: 'batch bind',
    })
    expect((serverCommitErr.data?.candidateCommits as Array<{ subject: string }>)?.[0]?.subject).toBe('feat: batch bind template uid')

    const syncNoBranch = await executeLocalServerGitTool('sync_branch', {}, repo)
    expect(syncNoBranch).toMatchObject({ ok: false, error: 'branch is required for sync_branch' })

    const releaseMiss = await executeLocalServerGitTool(
      'check_branch_containment',
      { sourceBranch: 'feature/JZY-3479/batch-bind-product-template-uid', targetBranch: 'release' },
      repo
    )
    expect(releaseMiss.ok).toBe(false)
    expect(releaseMiss.data).toMatchObject({
      code: 'target_branch_not_found',
      requestedTarget: 'release',
      matchingBranches: ['origin/release/v26.12.08', 'origin/release/v26.12.09'],
    })

    // Server-side yggit_audit_branches works directly when webmcp sidebar tools are unavailable.
    const serverAudit = await executeLocalServerGitTool(
      'yggit_audit_branches',
      {
        kind: 'all',
        patterns: ['*release*'],
        containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
      },
      repo
    )
    expect(serverAudit.ok).toBe(true)
    expect(serverAudit.data).toMatchObject({
      matching: 0,
      containsBranchRef: 'refs/heads/feature/JZY-3479/batch-bind-product-template-uid',
    })
    expect((serverAudit.data?.suggestedPrefixes as Array<{ prefix: string }>)?.map((p) => p.prefix)).toContain('release/')

    // Wildcard target queries still surface matching origin/release/* candidates in TargetBranchNotFoundError.
    await expect(resolveTargetBranch(repo, 'release/*')).rejects.toMatchObject({
      code: 'target_branch_not_found',
      matchingBranches: ['origin/release/v26.12.08', 'origin/release/v26.12.09'],
    })

    // Missing mergedInto on yggit_audit_branches returns structured target_branch_not_found discovery.
    const auditMissingTarget = await executeLocalServerGitTool('yggit_audit_branches', { kind: 'all', mergedInto: 'release' }, repo)
    expect(auditMissingTarget.ok).toBe(false)
    expect(auditMissingTarget.data).toMatchObject({
      code: 'target_branch_not_found',
      matchingBranches: ['origin/release/v26.12.08', 'origin/release/v26.12.09'],
    })

    // Local-only audit matching 0 local branches detects remote name matches and suggests kind="all".
    const localReleaseAudit = await executeLocalServerGitTool(
      'yggit_audit_branches',
      {
        kind: 'local',
        patterns: ['*release*'],
        containsBranch: 'feature/JZY-3479/batch-bind-product-template-uid',
      },
      repo
    )
    expect(localReleaseAudit.ok).toBe(true)
    expect(String(localReleaseAudit.data?.hint || '')).toContain('kind="all"')

    // Case-variant ref on yggit_audit_branches resolves to full refs/... so audit report validation passes.
    const caseAudit = await executeLocalServerGitTool(
      'yggit_audit_branches',
      {
        kind: 'all',
        patterns: ['*release*'],
        containsBranch: 'FEATURE/JZY-3479/BATCH-BIND-PRODUCT-TEMPLATE-UID',
      },
      repo
    )
    expect(caseAudit.ok).toBe(true)
    expect(String(caseAudit.data?.containsBranchRef || '')).toMatch(/^refs\//)
  })
})
