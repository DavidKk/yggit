import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import type { WorkdeskAgentTask, WorkdeskAgentTaskMatch } from '@/lib/workdesk/agent-tasks'

export interface CachedTaskEvalEntry {
  taskId: string
  signature: string
  matches: WorkdeskAgentTaskMatch[]
  evaluatedAt: number
}

export interface TrunkConflictContextSnapshot {
  repoKey: string
  repoAlias: string
  repoPath: string
  branch: string
  targetRef: string
  behindCount: number
  recentCommitsSummary: string[]
  upstreamRemovedSymbols: string[]
  removedDependencies: string[]
  predictedConflictFiles: string[]
  aiSummary?: string
  updatedAt: number
}

interface WatchEvalCacheFile {
  version: 1
  evaluations: Record<string, CachedTaskEvalEntry>
  trunkContexts: Record<string, TrunkConflictContextSnapshot>
}

function getCacheFilePath(baseDir?: string): string {
  const dir = baseDir || path.join(DATA_DIR, 'git-workdesk')
  return path.join(dir, 'watch-eval-cache.json')
}

function readCacheFile(baseDir?: string): WatchEvalCacheFile {
  const filePath = getCacheFilePath(baseDir)
  try {
    if (!fs.existsSync(filePath)) {
      return { version: 1, evaluations: {}, trunkContexts: {} }
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as WatchEvalCacheFile
    return {
      version: 1,
      evaluations: parsed?.evaluations && typeof parsed.evaluations === 'object' ? parsed.evaluations : {},
      trunkContexts: parsed?.trunkContexts && typeof parsed.trunkContexts === 'object' ? parsed.trunkContexts : {},
    }
  } catch {
    return { version: 1, evaluations: {}, trunkContexts: {} }
  }
}

function writeCacheFile(data: WatchEvalCacheFile, baseDir?: string): void {
  const filePath = getCacheFilePath(baseDir)
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  const tmpPath = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

export function buildTaskEvalSignature(
  task: Pick<WorkdeskAgentTask, 'id' | 'instruction' | 'branchFilter' | 'pathFilter' | 'repoFilter' | 'contextCapabilities'>,
  repoFingerprints: Array<{ repoKey: string; branch: string; digest: string }>
): string {
  const raw = JSON.stringify({
    id: task.id,
    instruction: task.instruction,
    branchFilter: task.branchFilter || [],
    pathFilter: task.pathFilter || [],
    repoFilter: task.repoFilter || [],
    contextCapabilities: task.contextCapabilities || [],
    repos: repoFingerprints.slice().sort((a, b) => a.repoKey.localeCompare(b.repoKey)),
  })
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16)
}

export function readCachedTaskEvaluation(taskId: string, signature: string, baseDir?: string): WorkdeskAgentTaskMatch[] | null {
  const store = readCacheFile(baseDir)
  const entry = store.evaluations[taskId]
  if (!entry || entry.signature !== signature) return null
  return Array.isArray(entry.matches) ? entry.matches : []
}

export function writeCachedTaskEvaluation(taskId: string, signature: string, matches: WorkdeskAgentTaskMatch[], baseDir?: string): void {
  const store = readCacheFile(baseDir)
  store.evaluations[taskId] = {
    taskId,
    signature,
    matches,
    evaluatedAt: Date.now(),
  }
  const keys = Object.keys(store.evaluations)
  if (keys.length > 60) {
    keys.sort((a, b) => (store.evaluations[b]?.evaluatedAt || 0) - (store.evaluations[a]?.evaluatedAt || 0))
    for (const staleKey of keys.slice(60)) {
      delete store.evaluations[staleKey]
    }
  }
  writeCacheFile(store, baseDir)
}

export function saveTrunkConflictContext(snapshot: TrunkConflictContextSnapshot, baseDir?: string): void {
  const store = readCacheFile(baseDir)
  const key = snapshot.repoPath || snapshot.repoKey
  store.trunkContexts[key] = snapshot
  const keys = Object.keys(store.trunkContexts)
  if (keys.length > 40) {
    keys.sort((a, b) => (store.trunkContexts[b]?.updatedAt || 0) - (store.trunkContexts[a]?.updatedAt || 0))
    for (const staleKey of keys.slice(40)) {
      delete store.trunkContexts[staleKey]
    }
  }
  writeCacheFile(store, baseDir)
}

export function getTrunkConflictContextForRepo(repoQuery: string, baseDir?: string): TrunkConflictContextSnapshot | null {
  const clean = repoQuery.trim()
  if (!clean) return null
  const store = readCacheFile(baseDir)
  if (store.trunkContexts[clean]) return store.trunkContexts[clean]
  const resolved = path.resolve(clean)
  for (const item of Object.values(store.trunkContexts)) {
    if (item.repoKey === clean || item.repoAlias === clean || item.repoPath === clean || (item.repoPath && path.resolve(item.repoPath) === resolved)) {
      return item
    }
  }
  return null
}
