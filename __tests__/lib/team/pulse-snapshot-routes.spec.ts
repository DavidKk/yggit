import type { TeamUserSummary } from '@/lib/team/types'
import type { TeamDbClient } from '@/services/team-server/db'
import { handleTeamPulseSnapshotsRoute } from '@/services/team-server/pulse-snapshot-routes'

function makeCaller(role: TeamUserSummary['role'] = 'developer'): TeamUserSummary {
  return {
    id: 'u1',
    username: 'alice',
    displayName: 'Alice',
    role,
    permissions: [],
    disabled: false,
    source: 'builtin',
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  }
}

describe('handleTeamPulseSnapshotsRoute', () => {
  it('returns cached snapshots on GET with bounded limit', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [
        {
          repo_key: 'https://git.example.com/team/alpha',
          repo_name: 'alpha',
          remote_url: 'https://git.example.com/team/alpha.git',
          provider: 'gitlab',
          default_branch: 'master',
          head_hash: 'abc123',
          error_count: 1,
          warn_count: 2,
          active_branch_count: 4,
          payload: { topSignals: [], recentMerges: [], topModules: [] },
          scanned_at: new Date(1_700_000_000_000),
        },
      ],
      rowCount: 1,
    })
    const db = { query, close: jest.fn() } as unknown as TeamDbClient

    const res = await handleTeamPulseSnapshotsRoute({
      method: 'GET',
      url: new URL('https://team.example.com/api/team/pulse-snapshots?limit=999'),
      request: new Request('https://team.example.com/api/team/pulse-snapshots?limit=999'),
      caller: makeCaller('viewer'),
      db,
    })
    const json = (await res.json()) as { ok: boolean; data: { snapshots: Array<{ repoKey: string; errorCount: number }> } }
    expect(res.status).toBe(200)
    expect(json.ok).toBe(true)
    expect(query).toHaveBeenCalledWith(expect.any(String), [200])
    expect(json.data.snapshots[0]?.repoKey).toBe('https://git.example.com/team/alpha')
    expect(json.data.snapshots[0]?.errorCount).toBe(1)
  })

  it('rejects POST from viewer role with 403', async () => {
    const db = { query: jest.fn(), close: jest.fn() } as unknown as TeamDbClient
    const res = await handleTeamPulseSnapshotsRoute({
      method: 'POST',
      url: new URL('https://team.example.com/api/team/pulse-snapshots'),
      request: new Request('https://team.example.com/api/team/pulse-snapshots', {
        method: 'POST',
        body: JSON.stringify({ snapshots: [] }),
      }),
      caller: makeCaller('viewer'),
      db,
    })
    expect(res.status).toBe(403)
  })

  it('upserts normalized snapshots on POST and caps payload lists', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [], rowCount: 1 })
    const db = { query, close: jest.fn() } as unknown as TeamDbClient

    const res = await handleTeamPulseSnapshotsRoute({
      method: 'POST',
      url: new URL('https://team.example.com/api/team/pulse-snapshots'),
      request: new Request('https://team.example.com/api/team/pulse-snapshots', {
        method: 'POST',
        body: JSON.stringify({
          snapshots: [
            {
              repoKey: 'https://git.example.com/team/Alpha.git',
              repoName: 'alpha',
              remoteUrl: 'https://git.example.com/team/Alpha.git',
              provider: 'gitlab',
              defaultBranch: 'master',
              headHash: 'abc123',
              scannedAt: 1_700_000_000_000,
              errorCount: 2,
              warnCount: 1,
              activeBranchCount: 3,
              topSignals: [
                { id: '1', severity: 'error', title: 's1' },
                { id: '2', severity: 'warn', title: 's2' },
                { id: '3', severity: 'warn', title: 's3' },
                { id: '4', severity: 'warn', title: 's4' },
              ],
              recentMerges: [],
              topModules: [],
            },
          ],
        }),
      }),
      caller: makeCaller('developer'),
      db,
    })
    const json = (await res.json()) as { ok: boolean; data: { upserted: number } }
    expect(res.status).toBe(200)
    expect(json.data.upserted).toBe(1)
    const callArgs = query.mock.calls[0]?.[1] as unknown[]
    expect(callArgs[0]).toBe('https://git.example.com/team/alpha')
    const savedPayload = JSON.parse(String(callArgs[9])) as { topSignals: unknown[] }
    expect(savedPayload.topSignals).toHaveLength(3)
    expect(callArgs[11]).toBe('alice')
  })
})
