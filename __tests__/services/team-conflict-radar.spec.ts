import { resolveApiAccessScope } from '@/lib/auth/policy'
import { computePeerBranchOverlaps, normalizeRadarPath, normalizeRadarRepoIdentity } from '@/lib/team/conflict-radar'
import type { TeamBranchActivityItem, TeamUserSummary } from '@/lib/team/types'
import { handleTeamBranchActivityRoute } from '@/services/team-server/activity-routes'
import type { TeamVectorKnowledgeStore } from '@/services/team-server/vector-store'

describe('Stage 1 Team Cross-Machine Conflict Radar (domain + server REST)', () => {
  it('normalizes SSH/HTTPS remotes identically and protects path matching across OS separators', () => {
    expect(normalizeRadarRepoIdentity('git@github.com:DavidKk/yggit.git')).toBe('github.com/DavidKk/yggit')
    expect(normalizeRadarRepoIdentity('https://user@github.com/DavidKk/yggit.git/')).toBe('github.com/DavidKk/yggit')
    expect(normalizeRadarRepoIdentity('', 'My Repo')).toBe('local/my-repo')
    expect(normalizeRadarPath('.\\services\\team\\client-binding.ts ')).toBe('services/team/client-binding.ts')
  })

  it('detects teammate overlaps, same-user parallel machine collisions, and real merge-tree conflicts while skipping same-machine active branch', () => {
    const now = Date.UTC(2026, 11, 18, 4, 0, 0)
    const activities: TeamBranchActivityItem[] = [
      // Same user, same machine, same branch -> ignored
      {
        repoIdentity: 'github.com/davidkk/yggit',
        userId: 'usr_me',
        username: 'david',
        branch: 'feat/radar',
        machineLabel: 'MacBook-Pro',
        touchedPaths: ['lib/team/conflict-radar.ts'],
        updatedAt: new Date(now - 60_000).toISOString(),
      },
      // Same user on ANOTHER workstation editing same files -> flagged!
      {
        repoIdentity: 'github.com/davidkk/yggit',
        userId: 'usr_me',
        username: 'david',
        branch: 'feat/other-agent',
        machineLabel: 'Linux-Builder',
        touchedPaths: ['./services/team/client-binding.ts'],
        updatedAt: new Date(now - 120_000).toISOString(),
      },
      // Teammate with real merge-tree conflict + file overlap -> sorted first as error!
      {
        repoIdentity: 'github.com/davidkk/yggit',
        userId: 'usr_bob',
        username: 'bob',
        branch: 'feat/auth-v2',
        machineLabel: 'Bob-Workstation',
        touchedPaths: ['lib/auth/policy.ts', 'components/team/BrandedQrCode.tsx'],
        updatedAt: new Date(now - 300_000).toISOString(),
      },
      // Stale teammate heartbeat (>72h) -> skipped
      {
        repoIdentity: 'github.com/davidkk/yggit',
        userId: 'usr_old',
        username: 'alice',
        branch: 'feat/ancient',
        machineLabel: 'Old-Box',
        touchedPaths: ['services/team/client-binding.ts'],
        updatedAt: new Date(now - 80 * 3600 * 1000).toISOString(),
      },
    ]

    const conflictsByBranch = new Map<string, string[]>([['feat/auth-v2', ['lib/auth/policy.ts']]])
    const warnings = computePeerBranchOverlaps({
      activities,
      currentUserId: 'usr_me',
      currentMachineLabel: 'MacBook-Pro',
      currentBranch: 'feat/radar',
      localTouchedPaths: ['services/team/client-binding.ts', 'lib/auth/policy.ts'],
      conflictsByBranch,
      nowMs: now,
    })

    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toMatchObject({
      username: 'bob',
      branch: 'feat/auth-v2',
      severity: 'error',
      overlappingPaths: ['lib/auth/policy.ts'],
      conflictFiles: ['lib/auth/policy.ts'],
    })
    expect(warnings[1]).toMatchObject({
      username: 'david',
      branch: 'feat/other-agent',
      machineLabel: 'Linux-Builder',
      severity: 'warn',
      isSelfOtherMachine: true,
      overlappingPaths: ['services/team/client-binding.ts'],
      conflictFiles: [],
    })
  })

  it('handles /api/team/branch-activity GET and POST while blocking viewer writes and enforcing local-only radar policy', async () => {
    expect(resolveApiAccessScope('post:/api/team/radar')).toBe('local-only')

    const reportBranchActivity = jest.fn(async () => undefined)
    const listRecentBranchActivities = jest.fn(async (): Promise<TeamBranchActivityItem[]> => [
      {
        repoIdentity: 'github.com/org/repo',
        userId: 'u2',
        username: 'carol',
        branch: 'feat/nav',
        machineLabel: 'mac-mini',
        touchedPaths: ['app/page.tsx'],
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
    ])
    const vectorStore = { reportBranchActivity, listRecentBranchActivities } as unknown as TeamVectorKnowledgeStore

    const viewer: TeamUserSummary = {
      id: 'u1',
      username: 'viewer1',
      displayName: 'Viewer',
      role: 'viewer',
      permissions: [],
      disabled: false,
      source: 'builtin',
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    }
    const dev: TeamUserSummary = { ...viewer, id: 'u3', username: 'dev1', role: 'developer' }

    const viewerPostRes = await handleTeamBranchActivityRoute({
      method: 'POST',
      url: new URL('http://team.local/api/team/branch-activity'),
      request: new Request('http://team.local/api/team/branch-activity', {
        method: 'POST',
        body: JSON.stringify({ repoIdentity: 'github.com/org/repo', branch: 'feat/me', touchedPaths: ['./app/page.tsx'] }),
      }),
      caller: viewer,
      vectorStore,
    })
    expect(viewerPostRes.status).toBe(403)
    expect(reportBranchActivity).not.toHaveBeenCalled()

    const devPostRes = await handleTeamBranchActivityRoute({
      method: 'POST',
      url: new URL('http://team.local/api/team/branch-activity'),
      request: new Request('http://team.local/api/team/branch-activity', {
        method: 'POST',
        body: JSON.stringify({ repoIdentity: 'github.com/org/repo', branch: 'feat/me', machineLabel: 'dev-mbp', touchedPaths: ['.\\app\\page.tsx'] }),
      }),
      caller: dev,
      vectorStore,
    })
    expect(devPostRes.status).toBe(200)
    expect(reportBranchActivity).toHaveBeenCalledWith({
      repoIdentity: 'github.com/org/repo',
      userId: 'u3',
      username: 'dev1',
      branch: 'feat/me',
      machineLabel: 'dev-mbp',
      touchedPaths: ['app/page.tsx'],
    })

    const getRes = await handleTeamBranchActivityRoute({
      method: 'GET',
      url: new URL('http://team.local/api/team/branch-activity?repoIdentity=github.com/org/repo'),
      request: new Request('http://team.local/api/team/branch-activity?repoIdentity=github.com/org/repo'),
      caller: viewer,
      vectorStore,
    })
    const getBody = (await getRes.json()) as { ok: boolean; data: { activities: TeamBranchActivityItem[] } }
    expect(getRes.status).toBe(200)
    expect(getBody.ok).toBe(true)
    expect(getBody.data.activities).toHaveLength(1)
  })
})
