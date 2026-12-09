import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { GitProjectView } from '@/lib/git/types'
import { evaluateAgentTaskAgainstDelta } from '@/lib/workdesk/agent-tasks'
import { createServerAgentTask, runServerAgentWorkdeskTask } from '@/services/git/workdesk-agent-tasks-store'
import { writeStagedDeltaBundle } from '@/services/git/workdesk-delta-store'
import { runAllEnabledServerWorkdeskTasksLive, runServerAgentWorkdeskTaskWithLiveScan } from '@/services/git/workdesk-skill-watch-runner'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
  }).trim()
}

describe('Multi-repo Workdesk Skill Watch live runner', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-watch-runner-'))
  let storeDir: string

  beforeEach(() => {
    storeDir = path.join(root, `store-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    fs.mkdirSync(storeDir, { recursive: true })
  })

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('scans all local projects when repoFilter is empty and detects matching paths/branches across multiple repos', async () => {
    const repoAlpha = path.join(root, 'repo-alpha')
    const repoBeta = path.join(root, 'repo-beta')

    // Repo Alpha: uncommitted payment file + branch release/v2.0
    fs.mkdirSync(path.join(repoAlpha, 'src', 'payment'), { recursive: true })
    git(repoAlpha, ['init', '-b', 'release/v2.0'])
    git(repoAlpha, ['config', 'user.email', 'dev@example.com'])
    git(repoAlpha, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repoAlpha, 'README.md'), 'alpha\n')
    git(repoAlpha, ['add', 'README.md'])
    git(repoAlpha, ['commit', '-m', 'init alpha'])
    fs.writeFileSync(path.join(repoAlpha, 'src', 'payment', 'checkout.ts'), 'export const charge = 1\n')

    // Repo Beta: uncommitted migration + package.json changes
    fs.mkdirSync(path.join(repoBeta, 'migrations'), { recursive: true })
    git(repoBeta, ['init', '-b', 'main'])
    git(repoBeta, ['config', 'user.email', 'dev@example.com'])
    git(repoBeta, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repoBeta, 'README.md'), 'beta\n')
    git(repoBeta, ['add', 'README.md'])
    git(repoBeta, ['commit', '-m', 'init beta'])
    fs.writeFileSync(path.join(repoBeta, 'migrations', '001_init.sql'), 'CREATE TABLE t(id int);\n')
    fs.writeFileSync(path.join(repoBeta, 'package.json'), '{"name":"beta"}\n')

    const projects: GitProjectView[] = [
      { id: 'proj_alpha', name: 'repo-alpha', group: 'work', host: 'local', localPath: repoAlpha, httpsUrl: '', local: true, remote: false, authorized: true },
      { id: 'proj_beta', name: 'repo-beta', group: 'work', host: 'local', localPath: repoBeta, httpsUrl: '', local: true, remote: false, authorized: true },
    ]

    const sensitiveTask = createServerAgentTask(
      {
        title: 'Sensitive Paths Multi-Repo Guard',
        description: 'Watch sensitive paths across all repos',
        instruction: 'Highlight payment and migration edits across all repos.',
        category: 'review',
        repoFilter: [],
        pathFilter: ['src/payment/', 'migrations/'],
        enabled: true,
      },
      storeDir
    )

    const liveRes = await runServerAgentWorkdeskTaskWithLiveScan(sensitiveTask.id, { baseDir: storeDir, projects })
    expect(liveRes.ok).toBe(true)
    if (!liveRes.ok) return
    expect(liveRes.matches.map((m) => m.repoAlias).sort()).toEqual(['repo-alpha', 'repo-beta'])
    expect(liveRes.matches.find((m) => m.repoAlias === 'repo-alpha')?.paths).toContain('src/payment/checkout.ts')
    expect(liveRes.matches.find((m) => m.repoAlias === 'repo-beta')?.paths).toContain('migrations/001_init.sql')

    // Restricted repoFilter limits evaluation strictly to repo-beta
    const filteredTask = createServerAgentTask(
      {
        title: 'Beta Package Guard',
        description: 'Only watch beta',
        instruction: 'Watch package.json on repo-beta',
        category: 'standard',
        repoFilter: ['repo-beta'],
        pathFilter: ['package.json'],
        enabled: true,
      },
      storeDir
    )

    const allRes = await runAllEnabledServerWorkdeskTasksLive({ baseDir: storeDir, projects })
    const filteredUpdated = allRes.tasks.find((t) => t.id === filteredTask.id)
    expect(filteredUpdated?.lastResults?.map((m) => m.repoAlias)).toEqual(['repo-beta'])
  })

  it('aggregates persisted workdesk findings (without items) and staged delta snapshots when snapshotId is omitted', () => {
    const task = createServerAgentTask(
      {
        title: 'Release Watch',
        description: 'Watch release branches and migrations across repos',
        instruction: 'Alert on release/* issues',
        category: 'merge',
        branchFilter: ['release/*'],
        enabled: true,
      },
      storeDir
    )

    // Evaluate against findings-only WorkdeskStoreData (matching workdesk-store.json format)
    const findingMatches = evaluateAgentTaskAgainstDelta(task, null, {
      version: 1,
      lastChecked: Date.now(),
      findings: [
        {
          id: 'f_sync_gamma',
          fingerprint: 'fp_gamma',
          repoId: 'proj_gamma',
          repoAlias: 'gamma-service',
          kind: 'sync',
          source: 'git',
          severity: 'warning',
          lifecycle: 'open',
          freshness: 'fresh',
          target: { name: 'release/2026.1' },
          evidence: { ruleId: 'default-branch-sync', details: { conclusion: '落后远端 3 个提交', behind: 3, stateKind: 'warn' } },
          observedAt: Date.now(),
          baseCommitOid: 'abc',
          engineVersion: '1.0.0',
        },
      ],
    })
    expect(findingMatches.map((m) => m.repoAlias)).toEqual(['gamma-service'])

    // Stage delta bundle for another repo (delta-only, no snapshotId passed to runServerAgentWorkdeskTask)
    writeStagedDeltaBundle(
      {
        version: 1,
        snapshotId: 'snap_multi_delta',
        mode: 'local',
        repoKey: 'proj_delta',
        repoAlias: 'delta-api',
        generatedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        skeleton: {
          snapshotId: 'snap_multi_delta',
          mode: 'local',
          repoKey: 'proj_delta',
          repoAlias: 'delta-api',
          generatedAt: Date.now(),
          isBaselineInit: false,
          totalCommits: 1,
          totalFilesChanged: 1,
          totalGroups: 1,
          anomalies: [],
          groups: [
            {
              groupId: 'g_delta',
              branch: 'release/hotfix',
              ref: 'refs/heads/release/hotfix',
              topModules: ['src/auth/'],
              commitCount: 1,
              fileCount: 1,
              contributorsCount: 1,
              riskFlags: ['sensitive_path'],
              anomalyKinds: [],
              sampleOid: '1111111',
              sampleSubject: 'touch auth filter',
            },
          ],
          remainingGroupsCount: 0,
          remainingCommitsCount: 0,
          workdeskHeadlines: [],
        },
        commits: [],
        fileHotspots: [{ path: 'src/auth/guard.ts', branch: 'release/hotfix', touches: 1, contributorsCount: 1, isHighRisk: true }],
        anomalyEvidence: {},
      },
      storeDir
    )

    const aggregated = runServerAgentWorkdeskTask(task.id, undefined, storeDir)
    expect(aggregated.ok).toBe(true)
    if (!aggregated.ok) return
    expect((aggregated.matches || []).map((m) => m.repoAlias)).toContain('delta-api')
  })
})
