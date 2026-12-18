import { buildBranchDecisionSummary, buildRepoInboxTasks, classifyBranchInbox } from '@/lib/git/branch-inbox'
import type { GitBranch, GitCommit, GitFileChange } from '@/lib/git/types'
import type { TeamConflictRadarWarning } from '@/lib/team/types'

describe('Stage 3 Branch Inbox Classification & 30s Decision Summary', () => {
  it('prioritizes conflict/radar branches over agent-ready and ahead-review branches while skipping merged/trunk', () => {
    const branches: GitBranch[] = [
      { name: 'main', upstream: 'origin/main', current: false, tip: 'c_main' },
      { name: 'feat/done', upstream: '', current: false, tip: 'c_done', mergedIntoPrimary: true, aheadPrimary: 0 },
      { name: 'feat/manual-wip', upstream: '', current: false, tip: 'c_manual', aheadPrimary: 2 },
      { name: 'feat/agent-done', upstream: '', current: false, tip: 'c_agent', aheadPrimary: 3 },
      { name: 'feat/collide', upstream: '', current: true, tip: 'c_collide', aheadPrimary: 1 },
    ]

    const commits: GitCommit[] = [
      { hash: 'c_main', short: 'c_main', parents: [], author: 'Dev', date: '2026-12-18T00:00:00Z', refs: ['main'], subject: 'chore: trunk' },
      { hash: 'c_done', short: 'c_done', parents: ['c_main'], author: 'Dev', date: '2026-12-18T01:00:00Z', refs: ['feat/done'], subject: 'merged branch' },
      { hash: 'c_manual', short: 'c_manual', parents: ['c_main'], author: 'Dev', date: '2026-12-18T02:00:00Z', refs: ['feat/manual-wip'], subject: 'manual work' },
      {
        hash: 'c_agent',
        short: 'c_agent',
        parents: ['c_main'],
        author: 'Yggi',
        date: '2026-12-18T03:00:00Z',
        refs: ['feat/agent-done'],
        subject: 'feat: agent PR',
        attribution: { kind: 'agent', agentName: 'yggi' },
      },
      { hash: 'c_collide', short: 'c_collide', parents: ['c_main'], author: 'Dev', date: '2026-12-18T04:00:00Z', refs: ['feat/collide'], subject: 'wip collide' },
    ]

    const radarByBranch = new Map<string, TeamConflictRadarWarning[]>([
      [
        'feat/collide',
        [
          {
            userId: 'u2',
            username: 'bob',
            branch: 'feat/collide',
            machineLabel: 'Bob-Mac',
            severity: 'error',
            overlappingPaths: ['lib/auth/policy.ts'],
            conflictFiles: ['lib/auth/policy.ts'],
            updatedAt: '2026-12-18T04:00:00Z',
            signature: 'sig_1',
          },
        ],
      ],
    ])

    const inbox = classifyBranchInbox({
      branches,
      primaryBranch: 'main',
      commits,
      radarByBranch,
    })

    expect(inbox.map((item) => [item.branch.name, item.bucket])).toEqual([
      ['feat/collide', 'conflict'],
      ['feat/agent-done', 'agent_ready'],
      ['feat/manual-wip', 'ahead_review'],
    ])
    expect(inbox[1]?.agentNames).toEqual(['yggi'])
    expect(inbox[1]?.agentCommitCount).toBe(1)
  })

  it('computes net diff commit attribution, config/API risk surface, and additions/deletions accurately', () => {
    const commits: GitCommit[] = [
      {
        hash: 'h1',
        short: 'h1',
        parents: [],
        author: 'Alice',
        date: '2026-12-18T03:00:00Z',
        refs: [],
        subject: 'feat: agent step',
        attribution: { kind: 'agent', agentName: 'claude-code' },
      },
      {
        hash: 'h2',
        short: 'h2',
        parents: ['h1'],
        author: 'Alice',
        date: '2026-12-18T04:00:00Z',
        refs: [],
        subject: 'fix: review tweak',
      },
    ]

    const files: GitFileChange[] = [
      { path: 'package.json', oldPath: 'package.json', status: 'M' },
      { path: 'app/api/team/radar/route.ts', oldPath: '', status: 'A' },
      { path: 'components/Button.tsx', oldPath: 'components/Button.tsx', status: 'D' },
    ]

    const summary = buildBranchDecisionSummary({
      commits,
      uniqueHashes: ['h1', 'h2'],
      files,
    })

    expect(summary.totalCommits).toBe(2)
    expect(summary.agentCommits).toBe(1)
    expect(summary.humanCommits).toBe(1)
    expect(summary.agentNames).toEqual(['claude-code'])
    expect(summary.totalFiles).toBe(3)
    expect(summary.addedFiles).toBe(1)
    expect(summary.modifiedFiles).toBe(1)
    expect(summary.deletedFiles).toBe(1)
    expect(summary.configFiles).toEqual(['package.json'])
    expect(summary.sensitiveSurfaceFiles).toEqual(['app/api/team/radar/route.ts'])
  })

  it('unifies sensitive alerts, dirty worktree, open MRs, agent branches, remote updates, and deduplicates MR branches in buildRepoInboxTasks', () => {
    const tasks = buildRepoInboxTasks({
      primaryBranch: 'main',
      currentBranch: 'feat/agent-done',
      branches: [
        { name: 'main', upstream: 'origin/main', current: false, tip: 'c_main' },
        { name: 'feat/agent-done', upstream: 'origin/feat/agent-done', current: true, tip: 'c_agent', aheadPrimary: 1 },
        { name: 'feat/open-mr', upstream: 'origin/feat/open-mr', current: false, tip: 'c_mr', aheadPrimary: 2 },
        { name: 'feat/pending', upstream: '', current: false, tip: 'c_pending', aheadPrimary: 1 },
      ],
      commits: [
        { hash: 'c_main', short: 'c_main', parents: [], author: 'Dev', date: '2026-12-18T00:00:00Z', refs: ['main'], subject: 'init' },
        {
          hash: 'c_agent',
          short: 'c_agent',
          parents: ['c_main'],
          author: 'Yggi',
          date: '2026-12-18T02:00:00Z',
          refs: ['feat/agent-done'],
          subject: 'feat: ai work',
          attribution: { kind: 'agent', agentName: 'yggi' },
        },
        { hash: 'c_mr', short: 'c_mr', parents: ['c_main'], author: 'Dev', date: '2026-12-18T01:00:00Z', refs: ['feat/open-mr'], subject: 'mr work' },
        { hash: 'c_pending', short: 'c_pending', parents: ['c_main'], author: 'Dev', date: '2026-12-18T01:30:00Z', refs: ['feat/pending'], subject: 'local branch' },
      ],
      worktree: { files: 3, insertions: 12, deletions: 4 },
      sensitiveFindings: [{ scope: 'dirty', branch: 'feat/agent-done', filePath: '.env.local', reason: 'API Key', severity: 'blocking' }],
      openMrs: [
        {
          provider: 'github',
          number: 42,
          title: 'Fix auth check',
          state: 'open',
          isDraft: false,
          sourceBranch: 'feat/open-mr',
          targetBranch: 'main',
          headSha: 'c_mr',
          mergeableStatus: 'mergeable',
          author: { username: 'alice' },
          updatedAt: '2026-12-18T03:00:00Z',
          webUrl: 'https://github.com/org/repo/pull/42',
          pipelineStatus: 'failed',
        },
        {
          provider: 'github',
          number: 43,
          title: 'Healthy open PR stays only in MR panel',
          state: 'open',
          isDraft: false,
          sourceBranch: 'feat/healthy-mr',
          targetBranch: 'main',
          headSha: 'c_mr_ok',
          mergeableStatus: 'mergeable',
          author: { username: 'bob' },
          updatedAt: '2026-12-18T03:30:00Z',
          webUrl: 'https://github.com/org/repo/pull/43',
          pipelineStatus: 'success',
        },
      ],
      remoteUpdates: [{ remote: 'origin', branch: 'main', name: 'origin/main', localTip: 'c1', remoteTip: 'c2', status: 'ahead' }],
      teamDirectory: {
        members: [
          { id: 'u_dev', username: 'dev_zhang', displayName: 'Dev', role: 'developer', groupIds: ['g_fe'] },
          { id: 'u_alice', username: 'alice', displayName: 'Alice', role: 'developer', groupIds: ['g_fe'] },
        ],
        groups: [{ id: 'g_fe', name: 'Frontend', memberIds: ['u_dev', 'u_alice'] }],
      },
      currentTeamUsername: 'alice',
    })

    expect(tasks.map((item) => item.kind)).toEqual(['sensitive', 'mr', 'worktree', 'branch_agent_ready', 'remote_update', 'branch_ahead'])
    expect(tasks.some((item) => item.mr?.number === 43)).toBe(false)
    expect(tasks.find((item) => item.branchName === 'feat/open-mr')).toBeUndefined()
    expect(tasks.find((item) => item.kind === 'branch_ahead')?.branchName).toBe('feat/pending')
    expect(tasks.find((item) => item.kind === 'branch_ahead')?.meta?.ownerUsername).toBe('dev_zhang')
    expect(tasks.find((item) => item.kind === 'branch_ahead')?.meta?.ownerGroupNames).toEqual(['Frontend'])
    expect(tasks.find((item) => item.kind === 'worktree')?.meta?.ownerUsername).toBe('alice')
    expect(tasks.find((item) => item.kind === 'branch_agent_ready')?.meta?.agentNames).toEqual(['yggi'])
  })
})
