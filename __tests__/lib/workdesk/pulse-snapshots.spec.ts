import type { MobileRepoPulseSnapshot } from '@/lib/mobile-app/types'
import {
  aggregateGlobalBranches,
  aggregateGlobalPulse,
  buildRepoPulseSnapshot,
  formatRepoSourceTooltip,
  formatSnapshotAge,
  isSnapshotFresh,
  normalizeSnapshotKey,
  PULSE_SNAPSHOT_TTL_MS,
  type RepoPulseSummarySnapshot,
  shouldSkipRecomputeForHead,
} from '@/lib/workdesk/pulse-snapshots'

function makePulse(overrides?: Partial<MobileRepoPulseSnapshot>): MobileRepoPulseSnapshot {
  return {
    repoUrl: 'https://git.example.com/team/alpha.git',
    repoKey: 'git.example.com/team/alpha',
    repoName: 'alpha',
    primaryBranch: 'master',
    branchFlows: [],
    signals: [],
    moduleHotspots: [],
    featureBatches: [],
    recentWindowCommits: 10,
    recentWindowMerges: 2,
    activeSignalsCount: 0,
    ...overrides,
  }
}

describe('pulse-snapshots', () => {
  it('normalizes repository keys consistently', () => {
    expect(normalizeSnapshotKey('https://git.example.com/team/Repo.git')).toBe('https://git.example.com/team/repo')
    expect(normalizeSnapshotKey('  GIT.EXAMPLE.COM/A/B.GIT  ')).toBe('git.example.com/a/b')
  })

  it('checks TTL freshness and head-SHA short-circuit correctly', () => {
    const now = 1_000_000_000
    const snap: RepoPulseSummarySnapshot = {
      repoKey: 'r1',
      repoName: 'alpha',
      remoteUrl: 'https://git.example.com/team/alpha.git',
      provider: 'gitlab',
      defaultBranch: 'master',
      headHash: 'abc123',
      scannedAt: now - 5 * 60_000,
      errorCount: 1,
      warnCount: 0,
      activeBranchCount: 2,
      topSignals: [],
      recentMerges: [],
      topModules: [],
    }

    expect(isSnapshotFresh(snap, now)).toBe(true)
    expect(isSnapshotFresh({ ...snap, scannedAt: now - PULSE_SNAPSHOT_TTL_MS - 1 }, now)).toBe(false)
    expect(isSnapshotFresh(null, now)).toBe(false)

    expect(shouldSkipRecomputeForHead(snap, 'abc123')).toBe(true)
    expect(shouldSkipRecomputeForHead(snap, 'def456')).toBe(false)
    expect(shouldSkipRecomputeForHead(snap, '')).toBe(false)
  })

  it('projects and caps full pulse into compact snapshot excluding verified signals', () => {
    const date = new Date(12345).toISOString()
    const pulse = makePulse({
      signals: [
        { id: 's1', signature: 'sig1', kind: 'branch_sanity', severity: 'warn', title: 'Warn 1', reason: '', source: 'program', involvedFiles: [], verified: false },
        { id: 's2', signature: 'sig2', kind: 'env_pollution', severity: 'error', title: 'Error 1', reason: '', source: 'program', involvedFiles: [], verified: false },
        { id: 's3', signature: 'sig3', kind: 'env_pollution', severity: 'error', title: 'Error Verified', reason: '', source: 'program', involvedFiles: [], verified: true },
        { id: 's4', signature: 'sig4', kind: 'merge_collision', severity: 'warn', title: 'Warn 2', reason: '', source: 'radar', involvedFiles: [], verified: false },
        { id: 's5', signature: 'sig5', kind: 'branch_sanity', severity: 'warn', title: 'Warn 3', reason: '', source: 'program', involvedFiles: [], verified: false },
      ],
      featureBatches: [
        { id: 'b1', title: 'M1', targetBranch: 'master', headHash: 'h1', shortHash: 'h1', author: 'a', date, commitCount: 1, touchedFiles: [], isMerge: true },
        { id: 'b2', title: 'M2', targetBranch: 'master', headHash: 'h2', shortHash: 'h2', author: 'a', date, commitCount: 1, touchedFiles: [], isMerge: true },
        { id: 'b3', title: 'M3', targetBranch: 'master', headHash: 'h3', shortHash: 'h3', author: 'a', date, commitCount: 1, touchedFiles: [], isMerge: false },
        { id: 'b4', title: 'M4', targetBranch: 'master', headHash: 'h4', shortHash: 'h4', author: 'a', date, commitCount: 1, touchedFiles: [], isMerge: false },
      ],
      moduleHotspots: [
        { moduleName: 'core', touchCount: 10, percentage: 50, sampleFiles: [] },
        { moduleName: 'api', touchCount: 6, percentage: 30, sampleFiles: [] },
        { moduleName: 'rpc', touchCount: 3, percentage: 15, sampleFiles: [] },
        { moduleName: 'doc', touchCount: 1, percentage: 5, sampleFiles: [] },
      ],
    })

    const snap = buildRepoPulseSnapshot({
      item: {
        repoKey: 'alpha',
        name: 'alpha',
        httpsUrl: 'https://git.example.com/team/alpha.git',
        provider: 'gitlab',
        defaultBranch: 'master',
      },
      pulse,
      headHash: 'head999',
      now: 12345,
    })

    expect(snap.errorCount).toBe(1)
    expect(snap.warnCount).toBe(3)
    expect(snap.topSignals).toHaveLength(3)
    expect(snap.topSignals[0]?.id).toBe('s2')
    expect(snap.recentMerges).toHaveLength(3)
    expect(snap.topModules).toHaveLength(3)
    expect(snap.headHash).toBe('head999')
  })

  it('aggregates global KPIs, error-first risk queue, weighted repo ranking, and merge timeline', () => {
    const olderDate = new Date(Date.now() - 2 * 86_400_000).toISOString()
    const newerDate = new Date(Date.now() - 3_600_000).toISOString()

    const agg = aggregateGlobalPulse([
      {
        repoKey: 'r-warn',
        repoName: 'beta',
        remoteUrl: 'https://git.example.com/beta.git',
        provider: 'gitlab',
        defaultBranch: 'master',
        headHash: '1',
        scannedAt: 100,
        errorCount: 0,
        warnCount: 2,
        activeBranchCount: 2,
        topSignals: [{ id: 'w1', severity: 'warn', title: 'Warn Beta' }],
        recentMerges: [{ id: 'm1', headHash: 'h1', shortHash: 'h1', title: 'Old merge', author: 'a', date: olderDate }],
        topModules: [],
      },
      {
        repoKey: 'r-err',
        repoName: 'alpha',
        remoteUrl: 'https://git.example.com/alpha.git',
        provider: 'github',
        defaultBranch: 'main',
        headHash: '2',
        scannedAt: 200,
        errorCount: 2,
        warnCount: 1,
        activeBranchCount: 3,
        topSignals: [{ id: 'e1', severity: 'error', title: 'Err Alpha' }],
        recentMerges: [{ id: 'm2', headHash: 'h2', shortHash: 'h2', title: 'New merge', author: 'b', date: newerDate }],
        topModules: [],
      },
    ])

    expect(agg.totalErrors).toBe(2)
    expect(agg.totalWarns).toBe(3)
    expect(agg.flaggedReposCount).toBe(2)
    expect(agg.inspectedReposCount).toBe(2)
    expect(agg.oldestScannedAt).toBe(100)
    expect(agg.newestScannedAt).toBe(200)
    expect(agg.topRisks[0]?.repoName).toBe('alpha')
    expect(agg.rankedRepos[0]?.repoName).toBe('alpha')
    expect(agg.recentMerges[0]?.title).toBe('New merge')
  })

  it('formats compact snapshot ages', () => {
    const now = 100_000_000
    expect(formatSnapshotAge(null, now)).toBe('')
    expect(formatSnapshotAge(now - 20_000, now)).toBe('<1m')
    expect(formatSnapshotAge(now - 12 * 60_000, now)).toBe('12m')
    expect(formatSnapshotAge(now - 3 * 3_600_000, now)).toBe('3h')
    expect(formatSnapshotAge(now - 2 * 86_400_000, now)).toBe('2d')
  })

  it('formats platform and host tooltips across known and future providers', () => {
    expect(formatRepoSourceTooltip('gitlab', 'https://git.inshopline.com/team/repo.git')).toBe('GitLab · git.inshopline.com')
    expect(formatRepoSourceTooltip('github', 'https://github.com/org/repo.git')).toBe('GitHub · github.com')
    expect(formatRepoSourceTooltip('gitea', 'https://code.internal.dev/org/repo.git')).toBe('Gitea · code.internal.dev')
    expect(formatRepoSourceTooltip('bitbucket', '')).toBe('Bitbucket')
  })

  it('aggregates abnormal branches and cross-repo ticket groups accurately', () => {
    const agg = aggregateGlobalBranches([
      {
        repoKey: 'r1',
        repoName: 'admin',
        remoteUrl: 'https://git.example.com/admin.git',
        provider: 'gitlab',
        defaultBranch: 'master',
        headHash: 'h1',
        scannedAt: 200,
        errorCount: 1,
        warnCount: 1,
        activeBranchCount: 3,
        topSignals: [],
        recentMerges: [],
        topModules: [],
        topBranches: [
          {
            name: 'feature/JZY-3307/domain-sync',
            baseBranch: 'master',
            targetBranch: 'master',
            health: 'diverged',
            tipHash: 'a1',
            shortHash: 'a1',
            lastAuthor: 'alice',
            lastDate: new Date().toISOString(),
            ageDays: 14,
            behindEstimate: 25,
          },
          {
            name: 'feature/JZY-1001/solo',
            baseBranch: 'master',
            targetBranch: 'master',
            health: 'healthy',
            tipHash: 'a2',
            shortHash: 'a2',
            lastAuthor: 'alice',
            lastDate: new Date().toISOString(),
            ageDays: 2,
            behindEstimate: 0,
          },
        ],
      },
      {
        repoKey: 'r2',
        repoName: 'internal',
        remoteUrl: 'https://git.example.com/internal.git',
        provider: 'gitlab',
        defaultBranch: 'master',
        headHash: 'h2',
        scannedAt: 300,
        errorCount: 1,
        warnCount: 0,
        activeBranchCount: 2,
        topSignals: [],
        recentMerges: [],
        topModules: [],
        topBranches: [
          {
            name: 'feature/JZY-3307/core-api',
            baseBranch: 'stg',
            targetBranch: 'master',
            health: 'polluted',
            tipHash: 'b1',
            shortHash: 'b1',
            lastAuthor: 'bob',
            lastDate: new Date().toISOString(),
            ageDays: 5,
            behindEstimate: 4,
          },
        ],
      },
    ])

    expect(agg.totalActiveBranches).toBe(5)
    expect(agg.abnormalBranchesCount).toBe(2)
    expect(agg.divergedBranchesCount).toBe(1)
    expect(agg.abnormalBranches[0]?.health).toBe('polluted')
    expect(agg.ticketGroupCount).toBe(2)
    expect(agg.ticketGroups[0]?.ticketId).toBe('JZY-3307')
    expect(agg.ticketGroups[0]?.repoCount).toBe(2)
    expect(agg.ticketGroups[0]?.hasAbnormal).toBe(true)
  })
})
