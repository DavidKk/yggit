import type { InspectDeltaSnapshotArgs, InspectDeltaSnapshotResult, StagedDeltaBundle } from '@/lib/workdesk/delta-types'

const MAX_QUERY_LIMIT = 30
const DEFAULT_QUERY_LIMIT = 15
const MAX_CLIENT_SNAPSHOTS = 6

const edgeMemorySnapshotStore = new Map<string, StagedDeltaBundle>()

export function storeClientDeltaSnapshot(bundle: StagedDeltaBundle): void {
  edgeMemorySnapshotStore.delete(bundle.snapshotId)
  edgeMemorySnapshotStore.set(bundle.snapshotId, bundle)
  while (edgeMemorySnapshotStore.size > MAX_CLIENT_SNAPSHOTS) {
    const oldestKey = edgeMemorySnapshotStore.keys().next().value
    if (!oldestKey) break
    edgeMemorySnapshotStore.delete(oldestKey)
  }
}

export function readClientDeltaSnapshot(snapshotId: string): StagedDeltaBundle | null {
  const cached = edgeMemorySnapshotStore.get(snapshotId.trim())
  if (!cached || cached.expiresAt <= Date.now()) return null
  return cached
}

function clampPagination(offset?: number, limit?: number): { offset: number; limit: number } {
  const safeOffset = typeof offset === 'number' && Number.isFinite(offset) && offset >= 0 ? Math.floor(offset) : 0
  const rawLimit = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : DEFAULT_QUERY_LIMIT
  return {
    offset: safeOffset,
    limit: Math.min(MAX_QUERY_LIMIT, Math.max(1, rawLimit)),
  }
}

/**
 * Pure query evaluator shared across LOCAL filesystem snapshots and EDGE in-memory snapshots.
 */
export function queryStagedDeltaBundle(bundle: StagedDeltaBundle, args: InspectDeltaSnapshotArgs): InspectDeltaSnapshotResult {
  const { offset, limit } = clampPagination(args.offset, args.limit)
  const branchFilter = args.branch?.trim().toLowerCase()
  const groupFilter = args.groupId?.trim().toLowerCase()
  const prefixFilter = args.pathPrefix?.trim().toLowerCase()

  if (bundle.mode === 'edge' && (args.view === 'commits' || args.view === 'authors') && bundle.commits.length === 0) {
    return {
      ok: true,
      snapshotId: bundle.snapshotId,
      mode: 'edge',
      view: args.view,
      unsupportedInEdge: true,
      availableSummary: `Edge lightweight snapshot tracks visible branch state and ${bundle.skeleton.workdeskHeadlines.length} Workdesk headlines; deep commit/author history is omitted in browser mode.`,
      total: 0,
      offset,
      limit,
      items: [],
    }
  }

  if (args.view === 'commits') {
    const filtered = bundle.commits.filter((c) => {
      if (branchFilter && c.branch.toLowerCase() !== branchFilter) return false
      if (groupFilter && c.groupId.toLowerCase() !== groupFilter) return false
      if (args.anomalyOnly && !c.riskFlags.includes('rewrite') && !c.riskFlags.includes('vanished')) return false
      if (prefixFilter && !c.files.some((f) => f.toLowerCase().startsWith(prefixFilter))) return false
      return true
    })
    const page = filtered.slice(offset, offset + limit).map((c) => ({
      oid: c.oid,
      shortOid: c.shortOid,
      branch: c.branch,
      groupId: c.groupId,
      author: c.author,
      committedAt: c.committedAt,
      subject: c.subject,
      files: c.files.slice(0, 15),
      fileCount: c.files.length,
      riskFlags: c.riskFlags,
    }))
    return { ok: true, snapshotId: bundle.snapshotId, mode: bundle.mode, view: 'commits', total: filtered.length, offset, limit, items: page }
  }

  if (args.view === 'files') {
    const filtered = bundle.fileHotspots.filter((f) => {
      if (branchFilter && f.branch.toLowerCase() !== branchFilter) return false
      if (prefixFilter && !f.path.toLowerCase().startsWith(prefixFilter)) return false
      return true
    })
    const page = filtered.slice(offset, offset + limit).map((f) => ({ ...f }))
    return { ok: true, snapshotId: bundle.snapshotId, mode: bundle.mode, view: 'files', total: filtered.length, offset, limit, items: page }
  }

  if (args.view === 'authors') {
    const authorMap = new Map<string, { author: string; commitCount: number; branches: Set<string>; touchedFiles: Set<string>; latestCommitAt: string }>()
    for (const c of bundle.commits) {
      if (branchFilter && c.branch.toLowerCase() !== branchFilter) continue
      if (groupFilter && c.groupId.toLowerCase() !== groupFilter) continue
      if (prefixFilter && !c.files.some((f) => f.toLowerCase().startsWith(prefixFilter))) continue
      const entry = authorMap.get(c.author) || {
        author: c.author,
        commitCount: 0,
        branches: new Set<string>(),
        touchedFiles: new Set<string>(),
        latestCommitAt: c.committedAt,
      }
      entry.commitCount += 1
      entry.branches.add(c.branch)
      for (const file of c.files) entry.touchedFiles.add(file)
      if (c.committedAt > entry.latestCommitAt) entry.latestCommitAt = c.committedAt
      authorMap.set(c.author, entry)
    }
    const ranked = Array.from(authorMap.values())
      .sort((a, b) => b.commitCount - a.commitCount)
      .map((entry) => ({
        author: entry.author,
        commitCount: entry.commitCount,
        branches: Array.from(entry.branches),
        fileCount: entry.touchedFiles.size,
        latestCommitAt: entry.latestCommitAt,
      }))
    return {
      ok: true,
      snapshotId: bundle.snapshotId,
      mode: bundle.mode,
      view: 'authors',
      total: ranked.length,
      offset,
      limit,
      items: ranked.slice(offset, offset + limit),
    }
  }

  const key = args.refOrFindingId?.trim()
  const entries = Object.entries(bundle.anomalyEvidence)
    .filter(([id, payload]) => {
      if (key && id !== key && payload.ref !== key && payload.branch !== key) return false
      if (branchFilter && String(payload.branch || '').toLowerCase() !== branchFilter) return false
      return true
    })
    .map(([id, payload]) => ({ id, ...payload }))
  return {
    ok: true,
    snapshotId: bundle.snapshotId,
    mode: bundle.mode,
    view: 'evidence',
    total: entries.length,
    offset,
    limit,
    items: entries.slice(offset, offset + limit),
  }
}

export function inspectClientDeltaSnapshot(args: InspectDeltaSnapshotArgs): InspectDeltaSnapshotResult {
  const bundle = readClientDeltaSnapshot(args.snapshotId)
  if (!bundle) {
    return {
      ok: false,
      snapshotId: args.snapshotId,
      mode: 'edge',
      view: args.view,
      unsupportedInEdge: true,
      availableSummary: 'Client lightweight delta snapshot not found or expired.',
      total: 0,
      offset: 0,
      limit: DEFAULT_QUERY_LIMIT,
      items: [],
    }
  }
  return queryStagedDeltaBundle(bundle, args)
}
