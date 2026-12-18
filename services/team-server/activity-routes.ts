import type { TeamDirectoryGroup, TeamDirectoryMember, TeamUserSummary } from '@/lib/team/types'

import type { TeamAuthAndConfigStore } from './auth-store'
import type { TeamVectorKnowledgeStore } from './vector-store'

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

function normalizeRelativePaths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = item.trim().replace(/\\/g, '/').replace(/^\.\//, '')
    if (!clean || clean.includes('\0')) continue
    seen.add(clean)
    if (seen.size >= 100) break
  }
  return Array.from(seen)
}

/**
 * REST handler for cross-machine branch activity heartbeats and teammate overlap queries.
 * Mirrors the MCP tools `yggit_report_team_branch_activity` and `yggit_get_team_branch_activity`.
 */
export async function handleTeamBranchActivityRoute(params: {
  method: string
  url: URL
  request: Request
  caller: TeamUserSummary
  vectorStore: TeamVectorKnowledgeStore
}): Promise<Response> {
  const { method, url, request, caller, vectorStore } = params

  if (method === 'GET') {
    const repoIdentity = url.searchParams.get('repoIdentity')?.trim() || ''
    if (!repoIdentity) {
      return jsonRes(400, { ok: false, error: 'repoIdentity query parameter is required' })
    }
    const rawHours = Number(url.searchParams.get('maxAgeHours') || '72')
    const maxAgeHours = Number.isFinite(rawHours) && rawHours > 0 ? Math.min(168, Math.floor(rawHours)) : 72
    const activities = await vectorStore.listRecentBranchActivities(repoIdentity, maxAgeHours)
    return jsonRes(200, {
      ok: true,
      data: {
        repoIdentity,
        activities,
      },
    })
  }

  if (method === 'POST') {
    if (caller.role === 'viewer') {
      return jsonRes(403, { ok: false, error: 'Viewer role cannot publish branch activity heartbeats' })
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const repoIdentity = typeof body?.repoIdentity === 'string' ? body.repoIdentity.trim().slice(0, 320) : ''
    const branch = typeof body?.branch === 'string' ? body.branch.trim().slice(0, 200) : ''
    const machineLabel = typeof body?.machineLabel === 'string' ? body.machineLabel.trim().slice(0, 80) : undefined
    const touchedPaths = normalizeRelativePaths(body?.touchedPaths)

    if (!repoIdentity || !branch) {
      return jsonRes(400, { ok: false, error: 'repoIdentity and branch are required' })
    }

    await vectorStore.reportBranchActivity({
      repoIdentity,
      userId: caller.id,
      username: caller.username,
      branch,
      machineLabel,
      touchedPaths,
    })

    const rawHours = Number(body?.maxAgeHours ?? 72)
    const maxAgeHours = Number.isFinite(rawHours) && rawHours > 0 ? Math.min(168, Math.floor(rawHours)) : 72
    const activities = await vectorStore.listRecentBranchActivities(repoIdentity, maxAgeHours)

    return jsonRes(200, {
      ok: true,
      data: {
        reported: true,
        repoIdentity,
        branch,
        reportedPathCount: touchedPaths.length,
        activities,
      },
    })
  }

  return jsonRes(405, { ok: false, error: 'Method not allowed' })
}

/**
 * Read-only team member & group directory exposed to any authenticated team user
 * for filtering commit graphs, branch inboxes, and peer radar attribution.
 */
export async function handleTeamDirectoryRoute(params: { method: string; authStore: TeamAuthAndConfigStore }): Promise<Response> {
  if (params.method !== 'GET') {
    return jsonRes(405, { ok: false, error: 'Method not allowed' })
  }
  const [users, groups] = await Promise.all([params.authStore.listUsers(), params.authStore.listGroups()])
  const activeMembers: TeamDirectoryMember[] = users
    .filter((u) => !u.disabled)
    .map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName || u.username,
      role: u.role,
      groupIds: u.groupIds ?? [],
    }))
  const directoryGroups: TeamDirectoryGroup[] = groups.map((g) => ({
    id: g.id,
    name: g.name,
    memberIds: g.memberIds ?? [],
  }))
  return jsonRes(200, {
    ok: true,
    data: {
      members: activeMembers,
      groups: directoryGroups,
    },
  })
}
