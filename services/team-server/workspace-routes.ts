import crypto from 'node:crypto'

import type { TeamUserSummary, TeamWorkspaceCatalog, TeamWorkspaceRepoEntry } from '@/lib/team/types'

import type { TeamDbClient } from './db'

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

export function normalizeWorkspaceRepoEntry(raw: unknown): TeamWorkspaceRepoEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const remoteUrl = typeof obj.remoteUrl === 'string' ? obj.remoteUrl.trim().slice(0, 300) : ''
  if (!remoteUrl) return null
  const defaultBranch = typeof obj.defaultBranch === 'string' && obj.defaultBranch.trim() ? obj.defaultBranch.trim().slice(0, 120) : 'main'
  const roleTag = typeof obj.roleTag === 'string' && obj.roleTag.trim() ? obj.roleTag.trim().slice(0, 60) : undefined
  const summary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim().slice(0, 240) : undefined
  return {
    remoteUrl,
    defaultBranch,
    ...(roleTag ? { roleTag } : {}),
    ...(summary ? { summary } : {}),
  }
}

export function normalizeTeamWorkspaceCatalog(raw: Record<string, unknown>, existingId?: string): TeamWorkspaceCatalog {
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : existingId || `ws_${crypto.randomBytes(6).toString('hex')}`
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : ''
  if (!name) {
    throw new Error('Workspace catalog `name` is required')
  }
  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : ''
  const groupIds = Array.isArray(raw.groupIds) ? [...new Set(raw.groupIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()))] : []
  const rawRepos = Array.isArray(raw.repos) ? raw.repos : []
  const seenUrls = new Set<string>()
  const repos: TeamWorkspaceRepoEntry[] = []
  for (const item of rawRepos) {
    const normalized = normalizeWorkspaceRepoEntry(item)
    if (!normalized) continue
    const key = normalized.remoteUrl.toLowerCase()
    if (seenUrls.has(key)) continue
    seenUrls.add(key)
    repos.push(normalized)
    if (repos.length >= 64) break
  }

  return {
    id,
    name,
    description,
    groupIds,
    repos,
    updatedAt: new Date().toISOString(),
  }
}

export function filterWorkspaceCatalogsForUser(catalogs: TeamWorkspaceCatalog[], user: TeamUserSummary): TeamWorkspaceCatalog[] {
  if (user.role === 'admin') return catalogs
  const userGroupSet = new Set(Array.isArray(user.groupIds) ? user.groupIds : [])
  return catalogs.filter((catalog) => {
    if (!catalog.groupIds || catalog.groupIds.length === 0) return true
    return catalog.groupIds.some((gid) => userGroupSet.has(gid))
  })
}

function mapRowToCatalog(row: Record<string, unknown>): TeamWorkspaceCatalog {
  const rawRepos = Array.isArray(row.repos)
    ? row.repos
    : typeof row.repos === 'string'
      ? (() => {
          try {
            return JSON.parse(row.repos) as unknown[]
          } catch {
            return []
          }
        })()
      : []

  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description || ''),
    groupIds: Array.isArray(row.group_ids) ? (row.group_ids as string[]) : [],
    repos: rawRepos.map(normalizeWorkspaceRepoEntry).filter((x): x is TeamWorkspaceRepoEntry => x !== null),
    updatedAt: new Date(String(row.updated_at || Date.now())).toISOString(),
  }
}

export async function listTeamWorkspaceCatalogs(db: TeamDbClient): Promise<TeamWorkspaceCatalog[]> {
  const res = await db.query('SELECT id, name, description, group_ids, repos, updated_at FROM team_workspace_catalogs ORDER BY name ASC, updated_at DESC')
  return res.rows.map(mapRowToCatalog)
}

export async function upsertTeamWorkspaceCatalog(db: TeamDbClient, raw: Record<string, unknown>): Promise<TeamWorkspaceCatalog> {
  const normalized = normalizeTeamWorkspaceCatalog(raw)
  const res = await db.query(
    `INSERT INTO team_workspace_catalogs (id, name, description, group_ids, repos, updated_at)
     VALUES ($1, $2, $3, $4::text[], $5::jsonb, NOW())
     ON CONFLICT (id)
     DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, group_ids = EXCLUDED.group_ids, repos = EXCLUDED.repos, updated_at = NOW()
     RETURNING id, name, description, group_ids, repos, updated_at`,
    [normalized.id, normalized.name, normalized.description, normalized.groupIds, JSON.stringify(normalized.repos)]
  )
  return res.rows[0] ? mapRowToCatalog(res.rows[0]) : normalized
}

export async function deleteTeamWorkspaceCatalog(db: TeamDbClient, id: string): Promise<boolean> {
  const cleanId = id.trim()
  if (!cleanId) return false
  const res = await db.query('DELETE FROM team_workspace_catalogs WHERE id = $1', [cleanId])
  return (res.rowCount || 0) > 0
}

export async function handleTeamWorkspaceRoute(params: {
  method: string
  pathname: string
  url: URL
  request: Request
  caller: TeamUserSummary
  db: TeamDbClient
}): Promise<Response> {
  const { method, pathname, url, request, caller, db } = params

  if (pathname === '/api/team/workspaces') {
    if (method !== 'GET') return jsonRes(405, { ok: false, error: 'Method Not Allowed' })
    const all = await listTeamWorkspaceCatalogs(db)
    return jsonRes(200, { ok: true, data: { workspaces: filterWorkspaceCatalogsForUser(all, caller) } })
  }

  if (pathname === '/api/admin/workspaces') {
    if (caller.role !== 'admin') {
      return jsonRes(403, { ok: false, error: 'Administrator role required for /api/admin/workspaces' })
    }
    if (method === 'GET') {
      return jsonRes(200, { ok: true, data: { workspaces: await listTeamWorkspaceCatalogs(db) } })
    }
    if (method === 'POST') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
      if (!body || typeof body !== 'object') return jsonRes(400, { ok: false, error: 'Workspace catalog payload is required' })
      try {
        const workspace = await upsertTeamWorkspaceCatalog(db, body)
        return jsonRes(200, { ok: true, data: { workspace, workspaces: await listTeamWorkspaceCatalogs(db) } })
      } catch (err) {
        return jsonRes(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
    if (method === 'DELETE') {
      const id = url.searchParams.get('id')?.trim() || ''
      if (!id) return jsonRes(400, { ok: false, error: 'Workspace `id` query parameter is required' })
      await deleteTeamWorkspaceCatalog(db, id)
      return jsonRes(200, { ok: true, data: { workspaces: await listTeamWorkspaceCatalogs(db) } })
    }
  }

  return jsonRes(405, { ok: false, error: 'Method Not Allowed' })
}
