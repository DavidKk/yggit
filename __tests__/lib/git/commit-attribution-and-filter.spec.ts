import { appendCommitAttributionTrailers, parseCommitAttribution } from '@/lib/git/commit-attribution'
import { collectAvailableAgentNames, computeFilteredCommitHashSet, INITIAL_COMMIT_ATTRIBUTION_FILTER } from '@/lib/git/commit-filter'
import { parseGitLog } from '@/lib/git/parse'
import type { GitCommit } from '@/lib/git/types'
import type { TeamDirectoryPayload } from '@/lib/team/types'
import { handleTeamDirectoryRoute } from '@/services/team-server/activity-routes'
import type { TeamAuthAndConfigStore } from '@/services/team-server/auth-store'

describe('Stage 2 Human/Agent Commit Trailers, Group Filtering & Team Directory', () => {
  it('parses Generated-By, Agent-Task, Co-authored-by and respects explicit human override', () => {
    const yggiAttr = parseCommitAttribution('- Add team conflict radar\n\nGenerated-By: yggi\nAgent-Task: task-42')
    expect(yggiAttr).toEqual({
      kind: 'agent',
      agentName: 'yggi',
      taskRef: 'task-42',
    })

    const claudeAttr = parseCommitAttribution('Refactor graph row\n\nCo-authored-by: Claude <noreply@anthropic.com>')
    expect(claudeAttr).toEqual({
      kind: 'agent',
      agentName: 'claude',
      coAuthors: ['Claude <noreply@anthropic.com>'],
    })

    const explicitHuman = parseCommitAttribution('Human tweak after review\n\nCo-authored-by: Claude <noreply@anthropic.com>\nGenerated-By: human')
    expect(explicitHuman).toEqual({
      kind: 'human',
      coAuthors: ['Claude <noreply@anthropic.com>'],
    })

    const plainBody = parseCommitAttribution('- Just a normal commit\nSee https://example.com/pr/1 for details')
    expect(plainBody).toBeUndefined()
  })

  it('appends standardized AI trailers idempotently', () => {
    const once = appendCommitAttributionTrailers('- Update settings page', { agentName: 'yggi', taskRef: 'wt_9' })
    expect(once).toBe('- Update settings page\n\nGenerated-By: yggi\nAgent-Task: wt_9')
    const twice = appendCommitAttributionTrailers(once, { agentName: 'yggi', taskRef: 'wt_9' })
    expect(twice).toBe(once)
  })

  it('parses commit attribution directly inside parseGitLog without extra git commands', () => {
    const raw =
      [
        'aaa1111111111111111111111111111111111111',
        'aaa1111',
        '',
        'Alice',
        '2026-12-18T10:00:00Z',
        'HEAD -> main',
        'feat(team): automated conflict merge',
        'alice@corp.dev',
        'Alice',
        'alice@corp.dev',
        'Resolve merge conflicts\n\nGenerated-By: yggi-specialist\nAgent-Task: sess_01',
      ].join('\x1f') +
      '\x1e' +
      [
        'bbb2222222222222222222222222222222222222',
        'bbb2222',
        'aaa1111111111111111111111111111111111111',
        'Bob',
        '2026-12-18T09:00:00Z',
        '',
        'fix: manual tweak',
        'bob@corp.dev',
        'Bob',
        'bob@corp.dev',
        '',
      ].join('\x1f') +
      '\x1e'

    const parsed = parseGitLog(raw)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]?.attribution).toEqual({
      kind: 'agent',
      agentName: 'yggi-specialist',
      taskRef: 'sess_01',
    })
    expect(parsed[1]?.attribution).toBeUndefined()
  })

  it('filters commits by Human, Agent, specific agentName, Team Group, and Team Member', () => {
    const commits: GitCommit[] = [
      {
        hash: 'h1',
        short: 'h1',
        parents: [],
        author: 'Alice Chen',
        authorEmail: 'alice@corp.dev',
        date: '2026-12-18T10:00:00Z',
        refs: [],
        subject: 'feat: ai commit',
        attribution: { kind: 'agent', agentName: 'yggi' },
      },
      {
        hash: 'h2',
        short: 'h2',
        parents: ['h1'],
        author: 'Alice Chen',
        authorEmail: 'alice@corp.dev',
        date: '2026-12-18T09:00:00Z',
        refs: [],
        subject: 'fix: manual fix',
      },
      {
        hash: 'h3',
        short: 'h3',
        parents: ['h2'],
        author: 'bob',
        authorEmail: 'bob@corp.dev',
        date: '2026-12-18T08:00:00Z',
        refs: [],
        subject: 'chore: claude cleanup',
        attribution: { kind: 'agent', agentName: 'claude-code' },
      },
    ]

    const directory: TeamDirectoryPayload = {
      members: [
        { id: 'u1', username: 'alice', displayName: 'Alice Chen', role: 'developer', groupIds: ['grp_fe'] },
        { id: 'u2', username: 'bob', displayName: 'Bob Li', role: 'developer', groupIds: ['grp_infra'] },
      ],
      groups: [
        { id: 'grp_fe', name: 'Frontend', memberIds: ['u1'] },
        { id: 'grp_infra', name: 'Infra', memberIds: ['u2'] },
      ],
    }

    expect(collectAvailableAgentNames(commits)).toEqual(['claude-code', 'yggi'])
    expect(computeFilteredCommitHashSet(commits, INITIAL_COMMIT_ATTRIBUTION_FILTER, directory)).toBeNull()
    expect(Array.from(computeFilteredCommitHashSet(commits, { ...INITIAL_COMMIT_ATTRIBUTION_FILTER, source: 'agent' }, directory) || [])).toEqual(['h1', 'h3'])
    expect(Array.from(computeFilteredCommitHashSet(commits, { ...INITIAL_COMMIT_ATTRIBUTION_FILTER, source: 'human' }, directory) || [])).toEqual(['h2'])
    expect(Array.from(computeFilteredCommitHashSet(commits, { ...INITIAL_COMMIT_ATTRIBUTION_FILTER, groupId: 'grp_fe' }, directory) || [])).toEqual(['h1', 'h2'])
    expect(Array.from(computeFilteredCommitHashSet(commits, { ...INITIAL_COMMIT_ATTRIBUTION_FILTER, source: 'agent', groupId: 'grp_infra' }, directory) || [])).toEqual(['h3'])
  })

  it('serves active directory members and groups on GET /api/team/directory while blocking POST', async () => {
    const authStore = {
      listUsers: async () => [
        {
          id: 'u1',
          username: 'alice',
          displayName: 'Alice',
          role: 'developer',
          permissions: [],
          disabled: false,
          source: 'builtin',
          createdAt: '',
          updatedAt: '',
          groupIds: ['g1'],
        },
        { id: 'u2', username: 'old', displayName: 'Old', role: 'developer', permissions: [], disabled: true, source: 'builtin', createdAt: '', updatedAt: '', groupIds: [] },
      ],
      listGroups: async () => [{ id: 'g1', name: 'Frontend', description: '', memberIds: ['u1'], memberCount: 1, createdAt: '', updatedAt: '' }],
    } as unknown as TeamAuthAndConfigStore

    const postRes = await handleTeamDirectoryRoute({ method: 'POST', authStore })
    expect(postRes.status).toBe(405)

    const getRes = await handleTeamDirectoryRoute({ method: 'GET', authStore })
    expect(getRes.status).toBe(200)
    const body = (await getRes.json()) as { ok: boolean; data: TeamDirectoryPayload }
    expect(body.ok).toBe(true)
    expect(body.data.members).toHaveLength(1)
    expect(body.data.members[0]?.username).toBe('alice')
    expect(body.data.groups).toHaveLength(1)
    expect(body.data.groups[0]?.name).toBe('Frontend')
  })
})
