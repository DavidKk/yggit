import type { TeamUserSummary } from '@/lib/team/types'
import { normalizeSnapshotKey, type RepoPulseSummarySnapshot } from '@/lib/workdesk/pulse-snapshots'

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

interface PulseSnapshotRow {
  repo_key: string
  repo_name: string
  remote_url: string
  provider: string
  default_branch: string
  head_hash: string
  error_count: number
  warn_count: number
  active_branch_count: number
  payload: Partial<RepoPulseSummarySnapshot> | null
  scanned_at: string | Date
}

function rowToSnapshot(row: PulseSnapshotRow): RepoPulseSummarySnapshot {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {}
  const scannedMs = row.scanned_at instanceof Date ? row.scanned_at.getTime() : Date.parse(String(row.scanned_at)) || Date.now()
  return {
    repoKey: row.repo_key,
    repoName: row.repo_name,
    remoteUrl: row.remote_url,
    provider: row.provider === 'github' ? 'github' : 'gitlab',
    defaultBranch: row.default_branch,
    headHash: row.head_hash,
    scannedAt: scannedMs,
    errorCount: Number(row.error_count) || 0,
    warnCount: Number(row.warn_count) || 0,
    activeBranchCount: Number(row.active_branch_count) || 0,
    topSignals: Array.isArray(payload.topSignals) ? payload.topSignals.slice(0, 3) : [],
    recentMerges: Array.isArray(payload.recentMerges) ? payload.recentMerges.slice(0, 3) : [],
    topModules: Array.isArray(payload.topModules) ? payload.topModules.slice(0, 3) : [],
    topBranches: Array.isArray(payload.topBranches) ? payload.topBranches.slice(0, 6) : [],
  }
}

function sanitizeIncomingSnapshot(raw: unknown): RepoPulseSummarySnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const repoKey = typeof r.repoKey === 'string' ? normalizeSnapshotKey(r.repoKey).slice(0, 320) : ''
  const repoName = typeof r.repoName === 'string' ? r.repoName.trim().slice(0, 160) : ''
  if (!repoKey || !repoName) return null

  return {
    repoKey,
    repoName,
    remoteUrl: typeof r.remoteUrl === 'string' ? r.remoteUrl.trim().slice(0, 400) : '',
    provider: r.provider === 'github' ? 'github' : 'gitlab',
    defaultBranch: typeof r.defaultBranch === 'string' && r.defaultBranch.trim() ? r.defaultBranch.trim().slice(0, 160) : 'main',
    headHash: typeof r.headHash === 'string' ? r.headHash.trim().slice(0, 64) : '',
    scannedAt: typeof r.scannedAt === 'number' && Number.isFinite(r.scannedAt) ? r.scannedAt : Date.now(),
    errorCount: Math.max(0, Math.min(9999, Math.floor(Number(r.errorCount) || 0))),
    warnCount: Math.max(0, Math.min(9999, Math.floor(Number(r.warnCount) || 0))),
    activeBranchCount: Math.max(0, Math.min(9999, Math.floor(Number(r.activeBranchCount) || 0))),
    topSignals: Array.isArray(r.topSignals) ? (r.topSignals.slice(0, 3) as RepoPulseSummarySnapshot['topSignals']) : [],
    recentMerges: Array.isArray(r.recentMerges) ? (r.recentMerges.slice(0, 3) as RepoPulseSummarySnapshot['recentMerges']) : [],
    topModules: Array.isArray(r.topModules) ? (r.topModules.slice(0, 3) as RepoPulseSummarySnapshot['topModules']) : [],
    topBranches: Array.isArray(r.topBranches) ? (r.topBranches.slice(0, 6) as RepoPulseSummarySnapshot['topBranches']) : [],
  }
}

/**
 * REST handler for Team-shared Workdesk pulse summary snapshots (Phase 2).
 * - `GET /api/team/pulse-snapshots`: single-query read of cached cross-repo summaries (`<100ms`).
 * - `POST /api/team/pulse-snapshots`: idempotent upsert with head-SHA short-circuit support.
 */
export async function handleTeamPulseSnapshotsRoute(params: { method: string; url: URL; request: Request; caller: TeamUserSummary; db: TeamDbClient }): Promise<Response> {
  const { method, url, request, caller, db } = params

  if (method === 'GET') {
    const rawLimit = Number(url.searchParams.get('limit') || '60')
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 60
    const res = await db.query<PulseSnapshotRow>(
      `SELECT repo_key, repo_name, remote_url, provider, default_branch, head_hash, error_count, warn_count, active_branch_count, payload, scanned_at
       FROM team_pulse_snapshots
       ORDER BY scanned_at DESC
       LIMIT $1`,
      [limit]
    )
    return jsonRes(200, {
      ok: true,
      data: {
        snapshots: res.rows.map(rowToSnapshot),
      },
    })
  }

  if (method === 'POST') {
    if (caller.role === 'viewer') {
      return jsonRes(403, { ok: false, error: 'Viewer role cannot publish pulse snapshots' })
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const rawList = Array.isArray(body?.snapshots) ? body.snapshots : body?.snapshot ? [body.snapshot] : []
    const items = rawList
      .map(sanitizeIncomingSnapshot)
      .filter((x): x is RepoPulseSummarySnapshot => Boolean(x))
      .slice(0, 30)

    if (items.length === 0) {
      return jsonRes(400, { ok: false, error: 'At least one valid snapshot is required' })
    }

    for (const snap of items) {
      await db.query(
        `INSERT INTO team_pulse_snapshots
          (repo_key, repo_name, remote_url, provider, default_branch, head_hash, error_count, warn_count, active_branch_count, payload, scanned_at, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, to_timestamp($11::double precision / 1000.0), $12)
         ON CONFLICT (repo_key) DO UPDATE SET
           repo_name = EXCLUDED.repo_name,
           remote_url = EXCLUDED.remote_url,
           provider = EXCLUDED.provider,
           default_branch = EXCLUDED.default_branch,
           head_hash = EXCLUDED.head_hash,
           error_count = EXCLUDED.error_count,
           warn_count = EXCLUDED.warn_count,
           active_branch_count = EXCLUDED.active_branch_count,
           payload = EXCLUDED.payload,
           scanned_at = EXCLUDED.scanned_at,
           updated_by = EXCLUDED.updated_by`,
        [
          snap.repoKey,
          snap.repoName,
          snap.remoteUrl,
          snap.provider,
          snap.defaultBranch,
          snap.headHash,
          snap.errorCount,
          snap.warnCount,
          snap.activeBranchCount,
          JSON.stringify({
            topSignals: snap.topSignals,
            recentMerges: snap.recentMerges,
            topModules: snap.topModules,
            topBranches: snap.topBranches ?? [],
          }),
          snap.scannedAt,
          caller.username,
        ]
      )
    }

    return jsonRes(200, {
      ok: true,
      data: {
        upserted: items.length,
      },
    })
  }

  return jsonRes(405, { ok: false, error: 'Method not allowed' })
}
