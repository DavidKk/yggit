import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import * as agentQuote from '@/lib/agent/agent-quote'
import { extractProjectCandidatesFromBatchReport } from '@/lib/agent/project-batch-card'
import { clearPlatformApiCache } from '@/lib/git/platform-api/rate-limit-guard'
import { dispatchWorkdeskCardQuote } from '@/lib/workdesk/agent-quote'
import { executeLocalServerWorkdeskBatchTool, executeLocalServerWorkdeskTool } from '@/services/agent/server-workdesk-tools'
import { checkLocalRepoOperability } from '@/services/git/repo-operability'
import { classifySyncError } from '@/services/git/workdesk-batch-diagnosis'
import { executeWorkdeskBatchTask } from '@/services/git/workdesk-batch-executor'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function initBaseRepo(rootDir: string, name: string): { bareDir: string; localDir: string } {
  const bareDir = path.join(rootDir, `${name}.bare.git`)
  const localDir = path.join(rootDir, name)
  fs.mkdirSync(bareDir, { recursive: true })
  execFileSync('git', ['init', '--bare', '--initial-branch=main', bareDir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

  execFileSync('git', ['clone', bareDir, localDir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  git(localDir, ['config', 'user.email', 'test@example.com'])
  git(localDir, ['config', 'user.name', 'Test User'])
  git(localDir, ['checkout', '-b', 'main'])
  fs.writeFileSync(path.join(localDir, 'README.md'), `# ${name}\n`, 'utf8')
  git(localDir, ['add', 'README.md'])
  git(localDir, ['commit', '-m', 'init'])
  git(localDir, ['push', '-u', 'origin', 'main'])
  return { bareDir, localDir }
}

function pushRemoteCommit(rootDir: string, bareDir: string, cloneName: string, file: string, content: string, message: string): void {
  const pusherDir = path.join(rootDir, cloneName)
  execFileSync('git', ['clone', bareDir, pusherDir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  git(pusherDir, ['config', 'user.email', 'other@example.com'])
  git(pusherDir, ['config', 'user.name', 'Other Dev'])
  fs.writeFileSync(path.join(pusherDir, file), content, 'utf8')
  git(pusherDir, ['add', file])
  git(pusherDir, ['commit', '-m', message])
  git(pusherDir, ['push', 'origin', 'main'])
}

describe('repo-operability pre-flight guard and workdesk batch executor', () => {
  let tmpRoot = ''

  beforeEach(() => {
    clearPlatformApiCache()
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-workdesk-batch-'))
  })

  afterEach(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('detects active merge conflicts and dirty checkout targets without ever invoking reset or checkout --', async () => {
    const { localDir } = initBaseRepo(tmpRoot, 'conflict-repo')

    // Create two conflicting branches and leave repository in unresolved merge conflict state.
    git(localDir, ['checkout', '-b', 'branch-a'])
    fs.writeFileSync(path.join(localDir, 'README.md'), 'from-a\n', 'utf8')
    git(localDir, ['commit', '-am', 'commit a'])

    git(localDir, ['checkout', 'main'])
    fs.writeFileSync(path.join(localDir, 'README.md'), 'from-main\n', 'utf8')
    git(localDir, ['commit', '-am', 'commit main'])

    try {
      git(localDir, ['merge', 'branch-a'])
    } catch {
      // Expected merge conflict
    }

    const beforeConflictContent = fs.readFileSync(path.join(localDir, 'README.md'), 'utf8')
    expect(fs.existsSync(path.join(localDir, '.git', 'MERGE_HEAD'))).toBe(true)

    const operability = await checkLocalRepoOperability(localDir, {
      targetBranch: 'main',
      requiresCheckout: true,
      requireRemote: true,
    })

    expect(operability.operable).toBe(false)
    expect(operability.hasConflicts).toBe(true)
    expect(operability.reasonCode).toBe('conflict_in_progress')

    // Ensure conflict state and marker file remain completely untouched
    expect(fs.existsSync(path.join(localDir, '.git', 'MERGE_HEAD'))).toBe(true)
    expect(fs.readFileSync(path.join(localDir, 'README.md'), 'utf8')).toBe(beforeConflictContent)
  })

  it('executes sync-default-branches via queue across real repos, safely skipping conflicted, dirty, and diverged repos', async () => {
    // 1. Clean behind repo (currently on another feature branch so fetch fast-forwards main safely)
    const behindRepo = initBaseRepo(tmpRoot, 'clean-behind')
    pushRemoteCommit(tmpRoot, behindRepo.bareDir, 'clean-behind-pusher', 'CHANGELOG.md', 'v1.1\n', 'upstream commit')
    git(behindRepo.localDir, ['checkout', '-b', 'feature/wip'])
    const beforeBehindSha = git(behindRepo.localDir, ['rev-parse', 'main'])

    // 2. Conflict repo (in-progress MERGE_HEAD must be aborted/skipped safely before network)
    const conflictRepo = initBaseRepo(tmpRoot, 'conflict-in-progress')
    git(conflictRepo.localDir, ['checkout', '-b', 'side'])
    fs.writeFileSync(path.join(conflictRepo.localDir, 'README.md'), 'side change\n', 'utf8')
    git(conflictRepo.localDir, ['commit', '-am', 'side'])
    git(conflictRepo.localDir, ['checkout', 'main'])
    fs.writeFileSync(path.join(conflictRepo.localDir, 'README.md'), 'main change\n', 'utf8')
    git(conflictRepo.localDir, ['commit', '-am', 'main'])
    try {
      git(conflictRepo.localDir, ['merge', 'side'])
    } catch {
      // Expected conflict
    }

    // 3. Dirty target branch repo (checked out on main with uncommitted modifications)
    const dirtyRepo = initBaseRepo(tmpRoot, 'dirty-target')
    pushRemoteCommit(tmpRoot, dirtyRepo.bareDir, 'dirty-pusher', 'EXTRA.txt', 'remote\n', 'remote commit')
    fs.writeFileSync(path.join(dirtyRepo.localDir, 'README.md'), 'uncommitted local edit\n', 'utf8')

    // 4. Diverged local main repo (cannot fast-forward)
    const divergedRepo = initBaseRepo(tmpRoot, 'diverged-repo')
    pushRemoteCommit(tmpRoot, divergedRepo.bareDir, 'diverged-pusher', 'UP.txt', 'up\n', 'remote diverge')
    git(divergedRepo.localDir, ['checkout', '-b', 'feature/clean-head'])
    fs.writeFileSync(path.join(divergedRepo.localDir, 'LOCAL.txt'), 'local only\n', 'utf8')
    git(divergedRepo.localDir, ['checkout', 'main'])
    git(divergedRepo.localDir, ['add', 'LOCAL.txt'])
    git(divergedRepo.localDir, ['commit', '-m', 'local diverged'])
    git(divergedRepo.localDir, ['checkout', 'feature/clean-head'])

    // Persist Workdesk store fixture covering all 4 repos
    const storeDir = path.join(tmpRoot, 'workdesk-store')
    fs.mkdirSync(storeDir, { recursive: true })
    fs.writeFileSync(
      path.join(storeDir, 'workdesk-store.json'),
      JSON.stringify({
        lastChecked: Date.now(),
        cards: [
          {
            id: 'sync-default-branches',
            groupKey: 'sync:default-branches',
            title: '同步默认分支',
            summary: 'sync',
            scope: '4 repos',
            projectCount: 4,
            iconName: 'LuRefreshCw',
            categoryId: 'branch',
            categorySource: 'rule',
            state: 'prepared',
            itemIds: ['i1', 'i2', 'i3', 'i4'],
            updatedAt: Date.now(),
          },
        ],
        items: [
          { id: 'i1', cardId: 'sync-default-branches', repoId: behindRepo.localDir, repoAlias: 'clean-behind', name: 'main', summary: 'behind', state: 'safe', findingIds: ['f1'] },
          {
            id: 'i2',
            cardId: 'sync-default-branches',
            repoId: conflictRepo.localDir,
            repoAlias: 'conflict-in-progress',
            name: 'main',
            summary: 'behind',
            state: 'safe',
            findingIds: ['f2'],
          },
          { id: 'i3', cardId: 'sync-default-branches', repoId: dirtyRepo.localDir, repoAlias: 'dirty-target', name: 'main', summary: 'behind', state: 'safe', findingIds: ['f3'] },
          {
            id: 'i4',
            cardId: 'sync-default-branches',
            repoId: divergedRepo.localDir,
            repoAlias: 'diverged-repo',
            name: 'main',
            summary: 'behind',
            state: 'warn',
            findingIds: ['f4'],
          },
        ],
      }),
      'utf8'
    )

    // Verify get_task_results now exposes repoId cleanly
    const resultsTool = executeLocalServerWorkdeskTool('get_task_results', { taskId: 'sync-default-branches' }, storeDir)
    expect(resultsTool.ok).toBe(true)
    const rows = resultsTool.data?.results as Array<{ repoId?: string }>
    expect(rows.map((r) => r.repoId)).toEqual([behindRepo.localDir, conflictRepo.localDir, dirtyRepo.localDir, divergedRepo.localDir])

    // Verify dryRun pre-flight preserves state without fetching
    const dryReport = await executeWorkdeskBatchTask({
      taskId: 'sync-default-branches',
      dryRun: true,
      concurrency: 3,
      staggerMs: 0,
      baseDir: storeDir,
    })
    expect(dryReport.dryRun).toBe(true)
    expect(git(behindRepo.localDir, ['rev-parse', 'main'])).toBe(beforeBehindSha)
    expect(dryReport.unresolvedItems.map((i) => i.reasonCode).sort()).toEqual(['conflict_in_progress', 'dirty_worktree'])

    // Run actual batch execution through server tool wrapper
    const toolRes = await executeLocalServerWorkdeskBatchTool({ taskId: 'sync-default-branches', concurrency: 3, locale: 'zh' }, storeDir)
    expect(toolRes.ok).toBe(true)
    const report = toolRes.data as unknown as Awaited<ReturnType<typeof executeWorkdeskBatchTask>>
    expect(report.total).toBe(4)
    expect(report.succeededCount + report.alreadyUpToDateCount).toBe(1)
    expect(report.succeededItems.map((i) => i.repoAlias)).toEqual(['clean-behind'])
    expect(report.succeededItems[0]?.reasonMessage).toBe('分支 main 已同步')
    expect(report.succeededItems[0]?.reasonMessage).not.toMatch(/fast-forward|files? changed/i)
    expect(git(behindRepo.localDir, ['rev-parse', 'main'])).not.toBe(beforeBehindSha)

    const reasonByRepo = Object.fromEntries(report.unresolvedItems.map((item) => [item.repoAlias, item.reasonCode]))
    expect(reasonByRepo['conflict-in-progress']).toBe('conflict_in_progress')
    expect(reasonByRepo['dirty-target']).toBe('dirty_worktree')
    expect(reasonByRepo['diverged-repo']).toBe('diverged_non_ff')

    // Dirty edits and merge conflict markers remain untouched (no reset / checkout --)
    expect(fs.readFileSync(path.join(dirtyRepo.localDir, 'README.md'), 'utf8')).toBe('uncommitted local edit\n')
    expect(fs.existsSync(path.join(conflictRepo.localDir, '.git', 'MERGE_HEAD'))).toBe(true)

    expect(report.summaryText).toContain('成功 1 个')
    expect(report.summaryText).toContain('conflict-in-progress')
    expect(report.summaryText).toContain('dirty-target')
    expect(report.summaryText).toContain('diverged-repo')
    expect(report.summaryText).toContain('分叉')
    expect(report.summaryText).not.toContain('打开对应仓库')
  }, 20_000)

  it('resolves findings-based workdesk-store snapshots and updates resolved finding lifecycle', async () => {
    const behindRepo = initBaseRepo(tmpRoot, 'findings-admin')
    pushRemoteCommit(tmpRoot, behindRepo.bareDir, 'findings-pusher', 'CHANGELOG.md', 'v1.2\n', 'remote advance')
    git(behindRepo.localDir, ['checkout', '-b', 'feature/wip'])
    const beforeSha = git(behindRepo.localDir, ['rev-parse', 'main'])

    const findingsDir = fs.mkdtempSync(path.join(tmpRoot, 'findings-store-'))
    fs.writeFileSync(
      path.join(findingsDir, 'workdesk-store.json'),
      JSON.stringify({
        version: 1,
        lastChecked: Date.now(),
        findings: [
          {
            id: 'finding_sync_admin_main',
            fingerprint: 'fp1',
            repoId: behindRepo.localDir,
            repoAlias: 'admin',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'main', oid: beforeSha },
            sources: [{ name: 'origin/main', oid: beforeSha }],
            scenarioId: 'default-branch-sync',
            evidence: { ruleId: 'default-branch-sync', details: { upstream: 'origin/main', stateKind: 'safe', conclusion: '远程领先，可安全快进' } },
            observedAt: Date.now(),
            baseCommitOid: beforeSha,
            engineVersion: '1.0.0',
          },
        ],
      }),
      'utf8'
    )

    const resultsTool = executeLocalServerWorkdeskTool('get_task_results', { taskId: 'sync-default-branches' }, findingsDir)
    expect(resultsTool.ok).toBe(true)
    expect((resultsTool.data?.results as unknown[]).length).toBe(1)

    const batchRes = await executeLocalServerWorkdeskBatchTool({ taskId: 'sync-default-branches', repoIds: ['admin'], locale: 'zh' }, findingsDir)
    expect(batchRes.ok).toBe(true)
    const report = batchRes.data as unknown as Awaited<ReturnType<typeof executeWorkdeskBatchTask>>
    expect(report.succeededCount).toBe(1)
    expect(git(behindRepo.localDir, ['rev-parse', 'main'])).not.toBe(beforeSha)

    const updatedStore = JSON.parse(fs.readFileSync(path.join(findingsDir, 'workdesk-store.json'), 'utf8')) as {
      findings: Array<{ lifecycle: string }>
    }
    expect(updatedStore.findings[0]?.lifecycle).toBe('resolved')
  })

  it('enriches 403 download failures with archived OpenAPI diagnosis during batch sync', async () => {
    const archivedRepo = initBaseRepo(tmpRoot, 'browserless-runner-go')
    const storeDir = fs.mkdtempSync(path.join(tmpRoot, 'archived-store-'))
    fs.writeFileSync(
      path.join(storeDir, 'workdesk-store.json'),
      JSON.stringify({
        version: 1,
        lastChecked: Date.now(),
        findings: [
          {
            id: 'finding_sync_archived',
            fingerprint: 'fp_archived',
            repoId: archivedRepo.localDir,
            repoAlias: 'browserless-runner-go',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'main', oid: git(archivedRepo.localDir, ['rev-parse', 'main']) },
            sources: [{ name: 'origin/main', oid: git(archivedRepo.localDir, ['rev-parse', 'main']) }],
            scenarioId: 'default-branch-sync',
            evidence: { ruleId: 'default-branch-sync', details: { upstream: 'origin/main', stateKind: 'safe' } },
            observedAt: Date.now(),
            baseCommitOid: git(archivedRepo.localDir, ['rev-parse', 'main']),
            engineVersion: '1.0.0',
          },
        ],
      }),
      'utf8'
    )

    const opsModule = await import('@/services/git/operations')
    const platformMrModule = await import('@/services/git/platform-mr')
    const syncSpy = jest
      .spyOn(opsModule, 'gitSyncBranch')
      .mockRejectedValueOnce(new Error('remote: You are not allowed to download code from this project.\nfatal: The requested URL returned error: 403'))
    const metaSpy = jest.spyOn(platformMrModule, 'getLocalRepoRemoteMetadata').mockResolvedValueOnce({
      ok: true,
      repo: archivedRepo.localDir,
      remoteName: 'origin',
      remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/browserless-runner-go.git',
      remotes: [],
      authState: 'ready',
      metadata: {
        provider: 'gitlab',
        host: 'git.inshopline.com',
        repoSlug: 'shopline/center-1/website/backend/browserless-runner-go',
        archived: true,
        readOnly: true,
        readOnlyReason: 'archived',
        fetchedAt: Date.now(),
      },
    })

    try {
      const report = await executeWorkdeskBatchTask({
        taskId: 'sync-default-branches',
        repoIds: ['browserless-runner-go'],
        baseDir: storeDir,
        locale: 'zh',
      })
      expect(report.failedCount).toBe(1)
      expect(report.unresolvedItems[0]?.reasonCode).toBe('auth_or_remote_missing')
      expect(report.unresolvedItems[0]?.autoIgnored).toBe(true)
      expect(report.unresolvedItems[0]?.reasonMessage).toContain('项目已归档（只读）')
      expect(report.summaryText).toContain('项目已归档（只读）')

      const updatedStore = JSON.parse(fs.readFileSync(path.join(storeDir, 'workdesk-store.json'), 'utf8')) as {
        findings: Array<{ scenarioId?: string; lifecycle: string; evidence?: { details?: { invalidKind?: string } } }>
        ignoredTargets?: Array<{ taskId: string; repoAlias?: string; markState?: string; markedBy?: string; auto?: boolean }>
      }
      expect(updatedStore.findings[0]?.lifecycle).toBe('dismissed')
      expect(updatedStore.findings.some((f) => f.scenarioId === 'remote-health-audit' && f.lifecycle === 'open' && f.evidence?.details?.invalidKind === 'archived')).toBe(true)
      expect(updatedStore.ignoredTargets).toEqual([
        expect.objectContaining({
          taskId: 'sync-default-branches',
          repoAlias: 'browserless-runner-go',
          markState: 'invalid',
          markedBy: 'program',
          auto: true,
        }),
      ])

      // Subsequent batch run automatically skips the ignored invalid-remote repository
      const secondReport = await executeWorkdeskBatchTask({
        taskId: 'sync-default-branches',
        baseDir: storeDir,
        locale: 'zh',
      })
      expect(secondReport.total).toBe(0)
      expect(syncSpy).toHaveBeenCalledTimes(1)

      // Agent mark tool (`yggit_mark_workdesk_project_state`) can restore back to active or mark ignored on demand
      const restoreRes = executeLocalServerWorkdeskTool(
        'yggit_mark_workdesk_project_state',
        {
          taskId: 'sync-default-branches',
          repoIds: ['browserless-runner-go'],
          state: 'active',
          reason: 'VPN connected, retry sync',
        },
        storeDir
      )
      expect(restoreRes.ok).toBe(true)
      const afterRestoreStore = JSON.parse(fs.readFileSync(path.join(storeDir, 'workdesk-store.json'), 'utf8')) as {
        findings: Array<{ scenarioId?: string; lifecycle: string }>
        ignoredTargets?: Array<unknown>
      }
      expect(afterRestoreStore.ignoredTargets).toEqual([])
      expect(afterRestoreStore.findings[0]?.lifecycle).toBe('open')

      // Transient VPN / DNS / timeout failures never mark remote sources permanently invalid
      const vpnErr = classifySyncError(new Error("fatal: unable to access 'https://git.inshopline.com/org/app.git/': Could not resolve host: git.inshopline.com"), {
        branch: 'main',
        remote: 'origin',
        origin: 'git.inshopline.com',
      })
      expect(vpnErr.permanentInvalidRemote).toBe(false)
      expect(vpnErr.reasonCode).toBe('execution_error')

      const timeoutErr = classifySyncError(new Error('fatal: unable to access https://git.inshopline.com/a/b.git: Operation timed out after 30000 milliseconds'), {
        branch: 'main',
        origin: 'git.inshopline.com',
      })
      expect(timeoutErr.permanentInvalidRemote).toBe(false)
    } finally {
      syncSpy.mockRestore()
      metaSpy.mockRestore()
    }
  })

  it('supports clean-merged-branches batch cleanup safely across multi-branch repos while skipping checked-out or conflict repos', async () => {
    const repoA = initBaseRepo(tmpRoot, 'clean-repo-a')
    git(repoA.localDir, ['checkout', '-b', 'feat/merged-1'])
    fs.writeFileSync(path.join(repoA.localDir, 'f1.txt'), 'm1\n', 'utf8')
    git(repoA.localDir, ['add', 'f1.txt'])
    git(repoA.localDir, ['commit', '-m', 'm1'])
    git(repoA.localDir, ['checkout', 'main'])
    git(repoA.localDir, ['merge', '--no-ff', 'feat/merged-1', '-m', 'merge feat/merged-1'])

    git(repoA.localDir, ['checkout', '-b', 'feat/merged-2'])
    fs.writeFileSync(path.join(repoA.localDir, 'f2.txt'), 'm2\n', 'utf8')
    git(repoA.localDir, ['add', 'f2.txt'])
    git(repoA.localDir, ['commit', '-m', 'm2'])
    git(repoA.localDir, ['checkout', 'main'])
    git(repoA.localDir, ['merge', '--no-ff', 'feat/merged-2', '-m', 'merge feat/merged-2'])

    // Checkout an unrelated active branch so `git branch -d` needs ancestor check against primaryBranch `main`
    git(repoA.localDir, ['checkout', '-b', 'feat/active-wip'])
    fs.writeFileSync(path.join(repoA.localDir, 'wip.txt'), 'wip\n', 'utf8')
    git(repoA.localDir, ['add', 'wip.txt'])
    git(repoA.localDir, ['commit', '-m', 'wip'])

    // Second repo has its merged branch currently checked out -> must be safely skipped
    const repoB = initBaseRepo(tmpRoot, 'clean-repo-b')
    git(repoB.localDir, ['checkout', '-b', 'feat/checked-out'])

    const storeDir = fs.mkdtempSync(path.join(tmpRoot, 'clean-merged-store-'))
    const shaA = git(repoA.localDir, ['rev-parse', 'main'])
    const shaB = git(repoB.localDir, ['rev-parse', 'main'])
    fs.writeFileSync(
      path.join(storeDir, 'workdesk-store.json'),
      JSON.stringify({
        version: 1,
        lastChecked: Date.now(),
        findings: [
          {
            id: 'f_cm_1',
            fingerprint: 'fp_cm_1',
            repoId: repoA.localDir,
            repoAlias: 'clean-repo-a',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'feat/merged-1', oid: shaA },
            scenarioId: 'clean-merged-branch',
            evidence: { ruleId: 'clean-merged-branch', details: { branch: 'feat/merged-1', primaryBranch: 'main' } },
            observedAt: Date.now(),
            baseCommitOid: shaA,
            engineVersion: '1.0.0',
          },
          {
            id: 'f_cm_2',
            fingerprint: 'fp_cm_2',
            repoId: repoA.localDir,
            repoAlias: 'clean-repo-a',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'feat/merged-2', oid: shaA },
            scenarioId: 'clean-merged-branch',
            evidence: { ruleId: 'clean-merged-branch', details: { branch: 'feat/merged-2', primaryBranch: 'main' } },
            observedAt: Date.now(),
            baseCommitOid: shaA,
            engineVersion: '1.0.0',
          },
          {
            id: 'f_cm_3',
            fingerprint: 'fp_cm_3',
            repoId: repoB.localDir,
            repoAlias: 'clean-repo-b',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'feat/checked-out', oid: shaB },
            scenarioId: 'clean-merged-branch',
            evidence: { ruleId: 'clean-merged-branch', details: { branch: 'feat/checked-out', primaryBranch: 'main' } },
            observedAt: Date.now(),
            baseCommitOid: shaB,
            engineVersion: '1.0.0',
          },
        ],
      }),
      'utf8'
    )

    const dryReport = await executeWorkdeskBatchTask({
      taskId: 'clean-merged-branches',
      dryRun: true,
      concurrency: 3,
      staggerMs: 0,
      baseDir: storeDir,
    })
    expect(dryReport.operation).toBe('clean_merged_branch')
    const groupedCandidates = extractProjectCandidatesFromBatchReport(dryReport)
    expect(groupedCandidates).toHaveLength(2)
    expect(groupedCandidates.find((c) => c.name === 'clean-repo-a')?.branch).toBe('feat/merged-1 (+1)')

    const report = await executeWorkdeskBatchTask({
      taskId: 'clean-merged-branches',
      concurrency: 3,
      staggerMs: 0,
      baseDir: storeDir,
      locale: 'zh',
    })
    expect(report.succeededCount).toBe(2)
    expect(report.skippedCount).toBe(1)
    expect(report.unresolvedItems[0]?.repoAlias).toBe('clean-repo-b')

    const remainingBranchesA = git(repoA.localDir, ['branch', '--format=%(refname:short)']).split(/\r?\n/)
    expect(remainingBranchesA).not.toContain('feat/merged-1')
    expect(remainingBranchesA).not.toContain('feat/merged-2')
    expect(remainingBranchesA).toContain('feat/active-wip')

    // Verify workdesk-store findings for deleted branches are marked resolved while skipped checked-out finding remains open
    const updatedStore = JSON.parse(fs.readFileSync(path.join(storeDir, 'workdesk-store.json'), 'utf8')) as {
      findings: Array<{ id: string; lifecycle: string }>
    }
    expect(updatedStore.findings.find((f) => f.id === 'f_cm_1')?.lifecycle).toBe('resolved')
    expect(updatedStore.findings.find((f) => f.id === 'f_cm_2')?.lifecycle).toBe('resolved')
    expect(updatedStore.findings.find((f) => f.id === 'f_cm_3')?.lifecycle).toBe('open')

    // Checked-out branch in repoB must stay untouched
    expect(git(repoB.localDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('feat/checked-out')

    // Verify workdesk-quote builds batch prompt for clean-merged-branches
    const quoteSpy = jest.spyOn(agentQuote, 'quoteWorkdeskTaskToAgent').mockImplementation(() => {})
    try {
      dispatchWorkdeskCardQuote({
        card: {
          id: 'clean-merged-branches',
          groupKey: 'branch:clean-merged',
          title: '清理已合并本地分支',
          summary: '',
          categoryId: 'branch',
          categorySource: 'rule',
          itemIds: [],
          scope: '44 个项目 · 141 分支',
          state: 'waiting',
          iconName: 'LuEraser',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        cardTitle: '清理已合并本地分支',
        locale: 'zh',
      })
      expect(quoteSpy).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'clean-merged-branches', prompt: expect.stringContaining('安全队列批处理') }))
    } finally {
      quoteSpy.mockRestore()
    }
  })

  it('supports pilotLimit, incremental progress snapshots, resume by remainingRepoIds, and abort preservation', async () => {
    const repoA = initBaseRepo(tmpRoot, 'pilot-repo-a')
    const repoB = initBaseRepo(tmpRoot, 'pilot-repo-b')
    const storeDir = fs.mkdtempSync(path.join(tmpRoot, 'yggit-pilot-batch-'))

    const shaA = git(repoA.localDir, ['rev-parse', 'HEAD'])
    const shaB = git(repoB.localDir, ['rev-parse', 'HEAD'])
    git(repoA.localDir, ['branch', 'feat/pilot-merged-a', shaA])
    git(repoB.localDir, ['branch', 'feat/pilot-merged-b', shaB])

    fs.writeFileSync(
      path.join(storeDir, 'workdesk-store.json'),
      JSON.stringify({
        version: 1,
        dismissedFingerprints: [],
        findings: [
          {
            id: 'f_pilot_1',
            fingerprint: 'fp_pilot_1',
            repoId: repoA.localDir,
            repoAlias: 'pilot-repo-a',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'feat/pilot-merged-a', oid: shaA },
            scenarioId: 'clean-merged-branch',
            evidence: { ruleId: 'clean-merged-branch', details: { branch: 'feat/pilot-merged-a', primaryBranch: 'main' } },
            observedAt: Date.now(),
            baseCommitOid: shaA,
            engineVersion: '1.0.0',
          },
          {
            id: 'f_pilot_2',
            fingerprint: 'fp_pilot_2',
            repoId: repoB.localDir,
            repoAlias: 'pilot-repo-b',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'feat/pilot-merged-b', oid: shaB },
            scenarioId: 'clean-merged-branch',
            evidence: { ruleId: 'clean-merged-branch', details: { branch: 'feat/pilot-merged-b', primaryBranch: 'main' } },
            observedAt: Date.now(),
            baseCommitOid: shaB,
            engineVersion: '1.0.0',
          },
        ],
      }),
      'utf8'
    )

    const snapshots: Array<{ completed: number; total: number; succeededCount: number }> = []
    const pilotReport = await executeWorkdeskBatchTask({
      taskId: 'clean-merged-branches',
      pilotLimit: 1,
      concurrency: 2,
      staggerMs: 0,
      baseDir: storeDir,
      onProgress: (p) => {
        snapshots.push({
          completed: p.completed,
          total: p.total,
          succeededCount: p.succeededItems?.length ?? 0,
        })
      },
    })

    expect(pilotReport.pilotApplied).toBe(true)
    expect(pilotReport.succeededCount).toBe(1)
    expect(pilotReport.remainingCount).toBe(1)
    expect(pilotReport.remainingRepoIds).toEqual([repoB.localDir])
    expect(snapshots.length).toBeGreaterThanOrEqual(2)
    expect(snapshots[snapshots.length - 1]?.succeededCount).toBe(1)

    const resumeReport = await executeWorkdeskBatchTask({
      taskId: 'clean-merged-branches',
      repoIds: pilotReport.remainingRepoIds,
      concurrency: 2,
      staggerMs: 0,
      baseDir: storeDir,
    })
    expect(resumeReport.pilotApplied).toBeUndefined()
    expect(resumeReport.succeededCount).toBe(1)
    expect(resumeReport.remainingCount ?? 0).toBe(0)
    expect(git(repoB.localDir, ['branch', '--format=%(refname:short)']).split(/\r?\n/)).not.toContain('feat/pilot-merged-b')

    // Pre-aborted signal must return cleanly with remainingRepoIds preserved
    const repoC = initBaseRepo(tmpRoot, 'abort-repo-c')
    const shaC = git(repoC.localDir, ['rev-parse', 'HEAD'])
    git(repoC.localDir, ['branch', 'feat/abort-c', shaC])
    const abortStore = fs.mkdtempSync(path.join(tmpRoot, 'yggit-abort-batch-'))
    fs.writeFileSync(
      path.join(abortStore, 'workdesk-store.json'),
      JSON.stringify({
        version: 1,
        dismissedFingerprints: [],
        findings: [
          {
            id: 'f_abort_1',
            fingerprint: 'fp_abort_1',
            repoId: repoC.localDir,
            repoAlias: 'abort-repo-c',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'feat/abort-c', oid: shaC },
            scenarioId: 'clean-merged-branch',
            evidence: { ruleId: 'clean-merged-branch', details: { branch: 'feat/abort-c', primaryBranch: 'main' } },
            observedAt: Date.now(),
            baseCommitOid: shaC,
            engineVersion: '1.0.0',
          },
        ],
      }),
      'utf8'
    )
    const ac = new AbortController()
    ac.abort()
    const abortedReport = await executeWorkdeskBatchTask({
      taskId: 'clean-merged-branches',
      baseDir: abortStore,
      signal: ac.signal,
    })
    expect(abortedReport.interruptedByAbort).toBe(true)
    expect(abortedReport.remainingCount).toBe(1)
    expect(abortedReport.remainingRepoIds).toEqual([repoC.localDir])
  })

  it('supports clean-stale-stashes multi-tier severity separation and hash-safe index-shift dropping', async () => {
    const repo = initBaseRepo(tmpRoot, 'stash-multi-tier')
    // Create 3 chronological stashes: oldest (warn Tier 2), middle (safe Tier 1), newest (unflagged active WIP)
    fs.writeFileSync(path.join(repo.localDir, 'old-warn.txt'), 'old\n', 'utf8')
    git(repo.localDir, ['add', 'old-warn.txt'])
    git(repo.localDir, ['stash', 'push', '-m', 'old warn stash'])

    fs.writeFileSync(path.join(repo.localDir, 'merged-safe.txt'), 'safe\n', 'utf8')
    git(repo.localDir, ['add', 'merged-safe.txt'])
    git(repo.localDir, ['stash', 'push', '-m', 'merged safe stash'])

    fs.writeFileSync(path.join(repo.localDir, 'live-wip.txt'), 'wip\n', 'utf8')
    git(repo.localDir, ['add', 'live-wip.txt'])
    git(repo.localDir, ['stash', 'push', '-m', 'keep active wip'])

    const stashLines = git(repo.localDir, ['stash', 'list', '--format=%gd|%H|%s']).split(/\r?\n/).filter(Boolean)
    const parseEntry = (idx: number) => {
      const [ref, hash, subject] = stashLines[idx]!.split('|')
      return { ref: ref!, hash: hash!, subject: subject! }
    }
    const wip0 = parseEntry(0)
    const safe1 = parseEntry(1)
    const warn2 = parseEntry(2)

    const storeDir = fs.mkdtempSync(path.join(tmpRoot, 'stash-tier-store-'))
    fs.writeFileSync(
      path.join(storeDir, 'workdesk-store.json'),
      JSON.stringify({
        version: 1,
        lastChecked: Date.now(),
        findings: [
          {
            id: `f_stash_warn_${warn2.hash.slice(0, 8)}`,
            fingerprint: 'fp_stash_warn',
            repoId: repo.localDir,
            repoAlias: 'stash-multi-tier',
            kind: 'sync',
            source: 'git',
            severity: 'warning',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: warn2.ref, oid: warn2.hash },
            evidence: {
              commits: [warn2.hash],
              ruleId: 'clean-stale-stash',
              details: {
                stashRef: warn2.ref,
                stashIndex: 2,
                stashHash: warn2.hash,
                stashSubject: warn2.subject,
                stateKind: 'warn',
                conclusion: '已超过 120 天且落后 30 个提交，建议确认清理',
              },
            },
            observedAt: Date.now(),
            baseCommitOid: warn2.hash,
            engineVersion: '1.0.0',
          },
          {
            id: `f_stash_safe_${safe1.hash.slice(0, 8)}`,
            fingerprint: 'fp_stash_safe',
            repoId: repo.localDir,
            repoAlias: 'stash-multi-tier',
            kind: 'sync',
            source: 'git',
            severity: 'info',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: safe1.ref, oid: safe1.hash },
            evidence: {
              commits: [safe1.hash],
              ruleId: 'clean-stale-stash',
              details: {
                stashRef: safe1.ref,
                stashIndex: 1,
                stashHash: safe1.hash,
                stashSubject: safe1.subject,
                stateKind: 'safe',
                conclusion: '来源分支已合并到主分支，可安全清理',
              },
            },
            observedAt: Date.now(),
            baseCommitOid: safe1.hash,
            engineVersion: '1.0.0',
          },
        ],
      }),
      'utf8'
    )

    // 1. Dry-run orders Tier 1 before Tier 2 and only defaults Tier 1 to selected
    const dryReport = await executeWorkdeskBatchTask({
      taskId: 'clean-stale-stashes',
      dryRun: true,
      baseDir: storeDir,
    })
    expect(dryReport.operation).toBe('clean_stale_stash')
    expect(dryReport.succeededItems).toHaveLength(2)
    expect(dryReport.succeededItems[0]?.branch).toBe(safe1.ref)
    expect(dryReport.succeededItems[0]?.severityTier).toBe(1)
    expect(dryReport.succeededItems[0]?.defaultSelected).toBe(true)
    expect(dryReport.succeededItems[1]?.branch).toBe(warn2.ref)
    expect(dryReport.succeededItems[1]?.severityTier).toBe(2)
    expect(dryReport.succeededItems[1]?.defaultSelected).toBe(false)

    // 2. Run Tier 1 only via itemId -> drops middle stash@{1} while shifting warn2 down cleanly
    const tier1ItemId = dryReport.succeededItems[0]!.itemId!
    const tier1Run = await executeWorkdeskBatchTask({
      taskId: 'clean-stale-stashes',
      itemIds: [tier1ItemId],
      baseDir: storeDir,
    })
    expect(tier1Run.succeededCount).toBe(1)
    const afterTier1Hashes = git(repo.localDir, ['stash', 'list', '--format=%H']).split(/\r?\n/).filter(Boolean)
    expect(afterTier1Hashes).toEqual([wip0.hash, warn2.hash])

    // 3. Run Tier 2 next -> original warn2 ref was stash@{2}, now shifted to stash@{1}, must drop warn2 by OID hash and preserve wip0!
    const tier2ItemId = dryReport.succeededItems[1]!.itemId!
    const tier2Run = await executeWorkdeskBatchTask({
      taskId: 'clean-stale-stashes',
      itemIds: [tier2ItemId],
      baseDir: storeDir,
    })
    expect(tier2Run.succeededCount).toBe(1)
    const afterTier2Hashes = git(repo.localDir, ['stash', 'list', '--format=%H']).split(/\r?\n/).filter(Boolean)
    expect(afterTier2Hashes).toEqual([wip0.hash])
  })

  it('quarantines diverged (bad) sync findings into Tier 3 at preflight without failing ff-only pulls', async () => {
    const divergedRepo = initBaseRepo(tmpRoot, 'sync-bad-tier')
    const storeDir = fs.mkdtempSync(path.join(tmpRoot, 'sync-tier-store-'))
    const sha = git(divergedRepo.localDir, ['rev-parse', 'HEAD'])
    fs.writeFileSync(
      path.join(storeDir, 'workdesk-store.json'),
      JSON.stringify({
        version: 1,
        lastChecked: Date.now(),
        findings: [
          {
            id: 'f_sync_bad',
            fingerprint: 'fp_sync_bad',
            repoId: divergedRepo.localDir,
            repoAlias: 'sync-bad-tier',
            kind: 'sync',
            source: 'git',
            severity: 'warning',
            lifecycle: 'open',
            freshness: 'fresh',
            target: { name: 'main', oid: sha },
            sources: [{ name: 'origin/main', oid: sha }],
            scenarioId: 'default-branch-sync',
            evidence: {
              ruleId: 'default-branch-sync',
              details: { upstream: 'origin/main', ahead: 2, behind: 4, stateKind: 'bad', conclusion: '本地与远程分叉，需人工介入处理' },
            },
            observedAt: Date.now(),
            baseCommitOid: sha,
            engineVersion: '1.0.0',
          },
        ],
      }),
      'utf8'
    )

    const drySync = await executeWorkdeskBatchTask({ taskId: 'sync-default-branches', dryRun: true, baseDir: storeDir })
    expect(drySync.succeededItems).toHaveLength(0)
    expect(drySync.unresolvedItems).toHaveLength(1)
    expect(drySync.unresolvedItems[0]?.severityTier).toBe(3)
    expect(drySync.unresolvedItems[0]?.reasonCode).toBe('diverged_non_ff')
  })
})
