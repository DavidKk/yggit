import type { RepoInboxTask } from '@/lib/git/branch-inbox'
import type { WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { matchesWorkdeskRepo, mergeWorkdeskIntoRepoInbox } from '@/lib/workdesk/repo-inbox'
import type { WorkdeskIgnoredTarget, WorkdeskStoreData } from '@/lib/workdesk/types'

describe('mergeWorkdeskIntoRepoInbox', () => {
  it('matches repos across local paths, mode-prefixed agent keys, and aliases', () => {
    expect(matchesWorkdeskRepo({ repoId: '/Users/dev/app-alpha', repoAlias: 'app-alpha' }, '/Users/dev/app-alpha')).toBe(true)
    expect(matchesWorkdeskRepo({ repoKey: 'local:/Users/dev/app-alpha', repoAlias: 'app-alpha' }, '/Users/dev/app-alpha')).toBe(true)
    expect(matchesWorkdeskRepo({ repoId: 'other-id', repoAlias: 'app-alpha' }, 'edge_123', '/Users/dev/app-alpha')).toBe(true)
    expect(matchesWorkdeskRepo({ repoId: '/Users/dev/app-beta', repoAlias: 'app-beta' }, '/Users/dev/app-alpha')).toBe(false)
  })

  it('deduplicates overlapping Workdesk rule cards and surfaces unique rule + Agent Watch tasks', () => {
    const realtimeTasks: RepoInboxTask[] = [
      {
        id: 'inbox:sensitive',
        kind: 'sensitive',
        severity: 'fail',
        priorityScore: 3010,
        title: '.env.local',
        detail: 'Secret token detected',
        countLabel: '1',
      },
    ]

    const store: WorkdeskStoreData = {
      version: 1,
      lastChecked: 2,
      findings: [],
      cards: [
        {
          id: 'review-sensitive-secrets',
          groupKey: 'review:sensitive-secrets',
          title: '敏感信息与凭据防泄露检测',
          summary: 'dup',
          scope: '1',
          iconName: 'LuShieldAlert',
          categoryId: 'review',
          categorySource: 'rule',
          state: 'prepared',
          itemIds: ['item_sec'],
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: 'clean-merged-branches',
          groupKey: 'branch:clean-merged',
          title: '清理已合并本地分支',
          summary: 'Clean merged local branches',
          scope: '1',
          iconName: 'LuEraser',
          categoryId: 'branch',
          categorySource: 'rule',
          state: 'prepared',
          itemIds: ['item_clean_1', 'item_clean_2'],
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: 'clean-stale-stashes',
          groupKey: 'branch:clean-stashes',
          title: 'Archived card',
          summary: 'Should not appear',
          scope: '1',
          iconName: 'LuArchive',
          categoryId: 'branch',
          categorySource: 'rule',
          state: 'archived',
          itemIds: ['item_stash_1'],
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      items: [
        {
          id: 'item_sec',
          cardId: 'review-sensitive-secrets',
          repoId: '/repo/demo',
          repoAlias: 'demo',
          name: '.env.local',
          summary: 'secret',
          state: 'bad',
          findingIds: ['f1'],
        },
        {
          id: 'item_clean_1',
          cardId: 'clean-merged-branches',
          repoId: '/repo/demo',
          repoAlias: 'demo',
          name: 'feat/old',
          summary: 'Merged into main',
          state: 'warn',
          findingIds: ['f2'],
        },
        {
          id: 'item_clean_2',
          cardId: 'clean-merged-branches',
          repoId: '/repo/other',
          repoAlias: 'other',
          name: 'feat/other',
          summary: 'Other repo',
          state: 'bad',
          findingIds: ['f3'],
        },
        {
          id: 'item_stash_1',
          cardId: 'clean-stale-stashes',
          repoId: '/repo/demo',
          repoAlias: 'demo',
          name: 'stash@{0}',
          summary: 'old stash',
          state: 'warn',
          findingIds: ['f4'],
        },
      ],
    }

    const agentTasks: WorkdeskAgentTask[] = [
      {
        id: 'agent_trunk_watch',
        source: 'agent',
        title: 'Trunk Semantic Conflict Watch',
        description: 'Checks deleted upstream exports',
        instruction: 'Check',
        category: 'merge',
        enabled: true,
        createdAt: 1,
        updatedAt: 2,
        lastResults: [
          {
            matchedAt: 2,
            repoKey: 'local:/repo/demo',
            repoAlias: 'demo',
            branch: 'feat/new',
            severity: 'blocking',
            summary: 'Deleted helper still imported in src/index.ts',
            paths: ['src/index.ts'],
          },
          {
            matchedAt: 2,
            repoKey: 'local:/repo/other',
            repoAlias: 'other',
            severity: 'warning',
            summary: 'Unrelated repo match',
          },
        ],
      },
      {
        id: 'agent_disabled',
        source: 'agent',
        title: 'Disabled Watch',
        description: 'off',
        instruction: 'Check',
        category: 'review',
        enabled: false,
        createdAt: 1,
        updatedAt: 2,
        lastResults: [{ matchedAt: 2, repoKey: 'local:/repo/demo', repoAlias: 'demo', severity: 'warning', summary: 'Should be ignored' }],
      },
    ]

    const result = mergeWorkdeskIntoRepoInbox({
      realtimeTasks,
      store,
      agentTasks,
      repo: '/repo/demo',
    })

    // Sensitive card deduplicated; real-time item keeps canonical workdeskTaskId
    expect(result.filter((t) => t.workdeskTaskId === 'review-sensitive-secrets')).toHaveLength(1)
    expect(result.find((t) => t.id === 'inbox:sensitive')?.workdeskTaskId).toBe('review-sensitive-secrets')

    // Clean merged branches projected with only current-repo items
    const ruleTask = result.find((t) => t.id === 'inbox:workdesk:rule:clean-merged-branches')
    expect(ruleTask).toBeDefined()
    expect(ruleTask?.meta?.workdeskItemCount).toBe(1)
    expect(ruleTask?.severity).toBe('warn')

    // Agent Watch task projected for current repo only
    const agentTask = result.find((t) => t.id === 'inbox:workdesk:agent:agent_trunk_watch')
    expect(agentTask).toBeDefined()
    expect(agentTask?.severity).toBe('fail')
    expect(agentTask?.branchName).toBe('feat/new')
    expect(result.find((t) => t.id === 'inbox:workdesk:agent:agent_disabled')).toBeUndefined()
    expect(result.find((t) => t.id === 'inbox:workdesk:rule:clean-stale-stashes')).toBeUndefined()
  })

  it('respects shared Workdesk ignoredTargets across real-time and Workdesk items', () => {
    const ignoredTargets: WorkdeskIgnoredTarget[] = [
      { taskId: 'review-sensitive-secrets', repoId: '/repo/demo', repoAlias: 'demo', markState: 'ignored', markedBy: 'user', ignoredAt: 1 },
      { taskId: 'agent_trunk_watch', repoId: '/repo/demo', repoAlias: 'demo', markState: 'ignored', markedBy: 'user', ignoredAt: 1 },
    ]

    const result = mergeWorkdeskIntoRepoInbox({
      realtimeTasks: [{ id: 'inbox:sensitive', kind: 'sensitive', severity: 'fail', priorityScore: 3000, title: '.env', detail: 'secret' }],
      agentTasks: [
        {
          id: 'agent_trunk_watch',
          source: 'agent',
          title: 'Trunk Watch',
          description: '',
          instruction: '',
          category: 'merge',
          enabled: true,
          createdAt: 1,
          updatedAt: 2,
          lastResults: [{ matchedAt: 2, repoKey: '/repo/demo', repoAlias: 'demo', severity: 'warning', summary: 'overlap' }],
        },
      ],
      ignoredTargets,
      repo: '/repo/demo',
    })

    expect(result).toHaveLength(0)
  })
})
