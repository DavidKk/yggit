import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { queryStagedDeltaBundle } from '@/lib/workdesk/delta-query'
import type { InspectDeltaSnapshotArgs, InspectDeltaSnapshotResult, LocalRepoBaselineSnapshot, StagedDeltaBundle } from '@/lib/workdesk/delta-types'

const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000
const MAX_SNAPSHOTS_PER_REPO = 3
const MAX_MEMORY_SNAPSHOTS = 12
const DEFAULT_QUERY_LIMIT = 15

const memorySnapshotCache = new Map<string, StagedDeltaBundle>()

export function getWorkdeskDeltaRootDir(baseDir?: string): string {
  return baseDir || path.join(DATA_DIR, 'git-workdesk')
}

export function buildRepoSnapshotKey(repoPath: string): string {
  return crypto.createHash('sha256').update(repoPath.trim()).digest('hex').slice(0, 16)
}

function getBaselineFilePath(repoKey: string, baseDir?: string): string {
  return path.join(getWorkdeskDeltaRootDir(baseDir), 'ref-snapshots', `${repoKey}.json`)
}

function getDeltaDir(baseDir?: string): string {
  return path.join(getWorkdeskDeltaRootDir(baseDir), 'delta-snapshots')
}

function getDeltaFilePath(snapshotId: string, baseDir?: string): string | null {
  const safeId = snapshotId.trim()
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(safeId)) return null
  return path.join(getDeltaDir(baseDir), `${safeId}.json`)
}

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true })
  }
}

export function readLocalRepoBaseline(repoKey: string, baseDir?: string): LocalRepoBaselineSnapshot | null {
  const filePath = getBaselineFilePath(repoKey, baseDir)
  try {
    if (!fs.existsSync(filePath)) return null
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as LocalRepoBaselineSnapshot
    if (parsed?.version !== 1 || !parsed.refs || typeof parsed.refs !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

export function writeLocalRepoBaseline(snapshot: LocalRepoBaselineSnapshot, baseDir?: string): void {
  const filePath = getBaselineFilePath(snapshot.repoKey, baseDir)
  ensureDir(path.dirname(filePath))
  const tmpPath = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

function rememberSnapshotInMemory(bundle: StagedDeltaBundle): void {
  memorySnapshotCache.delete(bundle.snapshotId)
  memorySnapshotCache.set(bundle.snapshotId, bundle)
  while (memorySnapshotCache.size > MAX_MEMORY_SNAPSHOTS) {
    const oldestKey = memorySnapshotCache.keys().next().value
    if (!oldestKey) break
    memorySnapshotCache.delete(oldestKey)
  }
}

export function pruneStagedSnapshots(baseDir?: string, now: number = Date.now()): void {
  const dir = getDeltaDir(baseDir)
  if (!fs.existsSync(dir)) return

  const byRepo = new Map<string, Array<{ file: string; generatedAt: number }>>()
  let files: string[] = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {
    return
  }

  for (const file of files) {
    const fullPath = path.join(dir, file)
    try {
      const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Partial<StagedDeltaBundle>
      const expiresAt = typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0
      const generatedAt = typeof parsed.generatedAt === 'number' ? parsed.generatedAt : 0
      if (!parsed.snapshotId || (expiresAt > 0 && now > expiresAt) || (generatedAt > 0 && now - generatedAt > SNAPSHOT_TTL_MS)) {
        fs.unlinkSync(fullPath)
        if (parsed.snapshotId) memorySnapshotCache.delete(parsed.snapshotId)
        continue
      }
      const repoKey = parsed.repoKey || 'unknown'
      const list = byRepo.get(repoKey) || []
      list.push({ file: fullPath, generatedAt })
      byRepo.set(repoKey, list)
    } catch {
      try {
        fs.unlinkSync(fullPath)
      } catch {
        // Ignore cleanup failures
      }
    }
  }

  for (const entries of byRepo.values()) {
    if (entries.length <= MAX_SNAPSHOTS_PER_REPO) continue
    entries.sort((a, b) => b.generatedAt - a.generatedAt)
    for (const stale of entries.slice(MAX_SNAPSHOTS_PER_REPO)) {
      try {
        fs.unlinkSync(stale.file)
      } catch {
        // Ignore cleanup failures
      }
    }
  }
}

export function writeStagedDeltaBundle(bundle: StagedDeltaBundle, baseDir?: string): void {
  const filePath = getDeltaFilePath(bundle.snapshotId, baseDir)
  if (!filePath) {
    throw new Error(`Invalid snapshotId: ${bundle.snapshotId}`)
  }
  ensureDir(path.dirname(filePath))
  const tmpPath = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, JSON.stringify(bundle), 'utf8')
  fs.renameSync(tmpPath, filePath)
  rememberSnapshotInMemory(bundle)
  pruneStagedSnapshots(baseDir)
}

export function readStagedDeltaBundle(snapshotId: string, baseDir?: string): StagedDeltaBundle | null {
  const safeId = snapshotId.trim()
  // Only trust memory cache when reading from the default store root so isolated tests stay deterministic
  if (!baseDir) {
    const cached = memorySnapshotCache.get(safeId)
    if (cached && cached.expiresAt > Date.now()) {
      return cached
    }
  }
  const filePath = getDeltaFilePath(safeId, baseDir)
  if (!filePath || !fs.existsSync(filePath)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StagedDeltaBundle
    if (!parsed || parsed.version !== 1 || parsed.expiresAt <= Date.now()) {
      return null
    }
    if (!baseDir) rememberSnapshotInMemory(parsed)
    return parsed
  } catch {
    return null
  }
}

export function inspectLocalDeltaSnapshot(args: InspectDeltaSnapshotArgs, baseDir?: string): InspectDeltaSnapshotResult {
  const bundle = readStagedDeltaBundle(args.snapshotId, baseDir)
  if (!bundle) {
    return {
      ok: false,
      snapshotId: args.snapshotId,
      mode: 'local',
      view: args.view,
      availableSummary: 'Snapshot not found or expired.',
      total: 0,
      offset: 0,
      limit: DEFAULT_QUERY_LIMIT,
      items: [],
    }
  }
  return queryStagedDeltaBundle(bundle, args)
}

/**
 * Returns the latest non-expired staged delta bundle per repository from `delta-snapshots/`.
 */
export function listLatestStagedDeltaBundles(baseDir?: string, now: number = Date.now()): StagedDeltaBundle[] {
  const dir = getDeltaDir(baseDir)
  if (!fs.existsSync(dir)) return []

  const latestByRepo = new Map<string, StagedDeltaBundle>()
  let files: string[] = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }

  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as StagedDeltaBundle
      if (!parsed || parsed.version !== 1 || !parsed.repoKey || (parsed.expiresAt > 0 && parsed.expiresAt <= now)) {
        continue
      }
      const prev = latestByRepo.get(parsed.repoKey)
      if (!prev || parsed.generatedAt > prev.generatedAt) {
        latestByRepo.set(parsed.repoKey, parsed)
      }
    } catch {
      // Ignore malformed snapshots
    }
  }

  return [...latestByRepo.values()]
}
