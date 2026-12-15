import fs from 'node:fs'

import { buildRemoteHealthFinding, type RemoteInvalidKind } from '@/lib/workdesk/detectors/remote-health'
import type { Finding } from '@/lib/workdesk/types'
import { getLocalRepoRemoteMetadata } from '@/services/git/platform-mr'
import { listGitCatalog } from '@/services/git/projects'

export interface RemoteHealthCheckEntry {
  repoId: string
  repoAlias: string
  remoteName: string
  remoteUrl: string
  status: 'valid' | 'invalid' | 'unreachable' | 'auth_required'
  invalidKind?: RemoteInvalidKind
  conclusion?: string
  checkedAt: number
}

export interface RemoteHealthAuditReport {
  checkedAt: number
  checkedCount: number
  unreachableCount: number
  entries: RemoteHealthCheckEntry[]
  findings: Finding[]
}

const HEALTH_CACHE_TTL_MS = 20 * 60 * 1000
const cachedByRepo = new Map<string, RemoteHealthCheckEntry>()

function classifyRemoteMetadataResponse(res: Awaited<ReturnType<typeof getLocalRepoRemoteMetadata>>): {
  status: RemoteHealthCheckEntry['status']
  invalidKind?: RemoteInvalidKind
  conclusion?: string
} {
  const meta = res.metadata
  if (meta?.archived) {
    return { status: 'invalid', invalidKind: 'archived', conclusion: '项目已在远端归档（只读），无法继续同步或推送' }
  }
  if (meta?.disabled || meta?.repositoryAccessLevel === 'disabled') {
    return { status: 'invalid', invalidKind: 'disabled', conclusion: '远端代码仓库访问已禁用，无法拉取代码' }
  }
  if (res.errorCode === 'NOT_FOUND') {
    return { status: 'invalid', invalidKind: 'not_found', conclusion: '远端仓库不存在（404），可能已删除或迁移' }
  }
  if (!res.remoteUrl && res.remotes.length === 0) {
    return { status: 'invalid', invalidKind: 'missing_remote', conclusion: '未配置任何有效远程仓库地址' }
  }
  if (res.errorCode === 'UNAUTHENTICATED' || res.authState === 'unauthenticated') {
    return { status: 'auth_required' }
  }
  if (!res.ok) {
    // Network / VPN / timeout / rate limit errors stay transient (`unreachable`), never marked invalid.
    return { status: 'unreachable' }
  }
  return { status: 'valid' }
}

/**
 * Check remote repository availability/archived state via platform metadata (bounded concurrency & cached 20m TTL).
 * Transient VPN/DNS/network failures are returned as `unreachable` and never treated as invalid.
 */
export async function auditWorkdeskRemoteHealth(options?: { repoIds?: string[]; forceRefresh?: boolean; signal?: AbortSignal }): Promise<RemoteHealthAuditReport> {
  const now = Date.now()
  const filterSet = options?.repoIds?.length ? new Set(options.repoIds.map((r) => r.trim().toLowerCase()).filter(Boolean)) : null
  const catalog = listGitCatalog().projects.filter((proj) => {
    if (!proj.local || !proj.localPath) return false
    if (!fs.existsSync(proj.localPath)) return false
    if (!filterSet) return true
    return filterSet.has(proj.id.toLowerCase()) || filterSet.has(proj.name.toLowerCase()) || filterSet.has(proj.localPath.toLowerCase())
  })

  const entries: RemoteHealthCheckEntry[] = []
  const queue = [...catalog]
  const concurrency = 3

  const runWorker = async () => {
    while (queue.length > 0) {
      if (options?.signal?.aborted) break
      const proj = queue.shift()
      if (!proj?.localPath) continue

      const cached = cachedByRepo.get(proj.id)
      if (!options?.forceRefresh && cached && now - cached.checkedAt < HEALTH_CACHE_TTL_MS) {
        entries.push(cached)
        continue
      }

      try {
        const res = await getLocalRepoRemoteMetadata({
          repo: proj.localPath,
          forceRefresh: Boolean(options?.forceRefresh),
        })
        const classified = classifyRemoteMetadataResponse(res)
        const entry: RemoteHealthCheckEntry = {
          repoId: proj.id,
          repoAlias: proj.label || proj.name,
          remoteName: res.remoteName || 'origin',
          remoteUrl: res.remoteUrl || proj.httpsUrl || '',
          status: classified.status,
          ...(classified.invalidKind ? { invalidKind: classified.invalidKind } : {}),
          ...(classified.conclusion ? { conclusion: classified.conclusion } : {}),
          checkedAt: Date.now(),
        }
        // Only cache definitive `valid` or `invalid` outcomes; transient unreachable retries next pass.
        if (entry.status === 'valid' || entry.status === 'invalid') {
          cachedByRepo.set(proj.id, entry)
        }
        entries.push(entry)
      } catch {
        entries.push({
          repoId: proj.id,
          repoAlias: proj.label || proj.name,
          remoteName: 'origin',
          remoteUrl: proj.httpsUrl || '',
          status: 'unreachable',
          checkedAt: Date.now(),
        })
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, () => runWorker()))

  const findings: Finding[] = entries
    .filter((entry) => entry.status === 'invalid' && entry.invalidKind && entry.conclusion)
    .map((entry) =>
      buildRemoteHealthFinding({
        repoId: entry.repoId,
        repoAlias: entry.repoAlias,
        remoteName: entry.remoteName,
        remoteUrl: entry.remoteUrl,
        invalidKind: entry.invalidKind!,
        conclusion: entry.conclusion!,
        observedAt: entry.checkedAt,
      })
    )

  return {
    checkedAt: now,
    checkedCount: entries.length,
    unreachableCount: entries.filter((e) => e.status === 'unreachable').length,
    entries,
    findings,
  }
}

export function clearRemoteHealthAuditCache(repoId?: string): void {
  if (!repoId) {
    cachedByRepo.clear()
    return
  }
  cachedByRepo.delete(repoId)
}
