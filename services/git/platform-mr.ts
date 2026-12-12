import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import {
  clearPlatformApiCache,
  getPlatformMergeRequestDetail,
  listPlatformMergeRequests,
  PlatformApiError,
  probePlatformStatus,
  resolvePlatformRepoTarget,
} from '@/lib/git/platform-api'
import type { MrListScope, PlatformAuthStatus, PlatformMergeRequestDetail, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import { previewVirtualMergeConflicts, resolveFirstValidGitRef } from '@/services/git/merge-perspective'
import { refreshGitLabOAuthCredential } from '@/services/git/platform-oauth'
import { findLocalHostCredential } from '@/services/git/projects'
import { resolveGitRepo } from '@/services/git/read'

const execFileAsync = promisify(execFile)

async function resolvePrimaryRemoteUrl(repo: string): Promise<string> {
  const originUrl = await execFileAsync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { timeout: 5000, encoding: 'utf8' })
    .then((r) => r.stdout.trim())
    .catch(() => '')
  if (originUrl) return originUrl

  const remoteNames = await execFileAsync('git', ['-C', repo, 'remote'], { timeout: 5000, encoding: 'utf8' })
    .then((r) =>
      r.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    )
    .catch(() => [])
  for (const name of remoteNames) {
    const candidate = await execFileAsync('git', ['-C', repo, 'remote', 'get-url', name], { timeout: 5000, encoding: 'utf8' })
      .then((r) => r.stdout.trim())
      .catch(() => '')
    if (candidate) return candidate
  }
  return ''
}

async function resolveRepoContext(
  repoInput?: string
): Promise<{ repo: string; remoteUrl: string; token?: string; refreshToken?: string; expiresAt?: number; provider?: 'github' | 'gitlab'; origin?: string }> {
  const repo = await resolveGitRepo(repoInput)
  const remoteUrl = await resolvePrimaryRemoteUrl(repo)
  const target = resolvePlatformRepoTarget({ remoteUrl })
  if (!target) return { repo, remoteUrl }
  const cred = findLocalHostCredential(target.provider, target.origin)
  return {
    repo,
    remoteUrl,
    token: cred?.token,
    refreshToken: cred?.refreshToken,
    expiresAt: cred?.expiresAt,
    provider: target.provider,
    origin: target.origin,
  }
}

async function resolveReadyContext(repoInput?: string) {
  const ctx = await resolveRepoContext(repoInput)
  let token = ctx.token
  if (ctx.provider === 'gitlab' && ctx.origin && ctx.refreshToken && ctx.expiresAt && Date.now() >= ctx.expiresAt - 60_000) {
    const refreshed = await refreshGitLabOAuthCredential(ctx.origin)
    if (refreshed) token = refreshed
  }
  const onUnauthorized = () => {
    if (ctx.origin) clearPlatformApiCache(`${ctx.origin}::`)
  }
  let status = await probePlatformStatus({ remoteUrl: ctx.remoteUrl, token, onUnauthorized })
  if (status.state === 'unauthenticated' && ctx.provider === 'gitlab' && ctx.origin && ctx.refreshToken) {
    const refreshed = await refreshGitLabOAuthCredential(ctx.origin)
    if (refreshed) {
      token = refreshed
      status = await probePlatformStatus({ remoteUrl: ctx.remoteUrl, token, onUnauthorized })
    }
  }
  return { ...ctx, token, status, onUnauthorized }
}

export async function getLocalMrStatus(repoInput?: string): Promise<PlatformAuthStatus> {
  const { status } = await resolveReadyContext(repoInput)
  return status
}

export async function listLocalMergeRequests(params: {
  repo?: string
  scope?: MrListScope
  state?: 'open' | 'merged' | 'closed' | 'all'
  branch?: string
  query?: string
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; items: PlatformMergeRequestSummary[]; totalCount: number }> {
  const { repo: repoInput, scope = 'open', state = 'open', branch, query, forceRefresh } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repoInput)
  if (status.state !== 'ready') {
    return { status, items: [], totalCount: 0 }
  }

  try {
    const needsTotalQuery = scope !== 'open' || Boolean(query?.trim())
    const [{ items }, allOpen] = await Promise.all([
      listPlatformMergeRequests({
        remoteUrl,
        token,
        scope,
        state,
        branch,
        query,
        username: status.username,
        forceRefresh,
        onUnauthorized,
      }),
      needsTotalQuery
        ? listPlatformMergeRequests({
            remoteUrl,
            token,
            scope: 'open',
            state: 'open',
            forceRefresh,
            onUnauthorized,
          }).catch(() => null)
        : Promise.resolve(null),
    ])
    const totalCount = allOpen ? allOpen.items.length : items.length
    return { status, items, totalCount }
  } catch (error) {
    if (error instanceof PlatformApiError && error.code === 'RATE_LIMITED') {
      return {
        status: {
          state: 'rate_limited',
          provider: status.provider,
          host: status.host,
          retryAfterSec: error.retryAfterSec ?? 60,
          resetAt: error.resetAt ?? Date.now() + 60_000,
        },
        items: [],
        totalCount: 0,
      }
    }
    throw error
  }
}

export async function getLocalMrDetail(params: {
  repo?: string
  number?: number
  commitHash?: string
  branch?: string
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; detail: PlatformMergeRequestDetail | null }> {
  const { repo: repoInput, number, commitHash, branch, forceRefresh } = params
  const { repo, remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repoInput)
  if (status.state !== 'ready') {
    return { status, detail: null }
  }

  const { detail } = await getPlatformMergeRequestDetail({
    remoteUrl,
    token,
    number,
    commitHash,
    branch,
    forceRefresh,
    onUnauthorized,
  })

  if (!detail) return { status, detail: null }

  if (detail.state === 'open') {
    const [targetTip, sourceTip] = await Promise.all([
      resolveFirstValidGitRef(repo, [`origin/${detail.targetBranch}`, detail.targetBranch, detail.baseSha || '']),
      resolveFirstValidGitRef(repo, [detail.headSha, `origin/${detail.sourceBranch}`, detail.sourceBranch]),
    ])
    if (targetTip && sourceTip) {
      const preview = await previewVirtualMergeConflicts(repo, targetTip, sourceTip).catch(() => null)
      if (preview) {
        detail.previewConflictFiles = preview.conflictFiles
        detail.previewConflictFileCounts = preview.conflictFileCounts
        detail.previewMergeBase = preview.mergeBaseHash
        detail.previewTargetTip = targetTip
        detail.previewSourceTip = sourceTip
      }
    }
  }

  return { status, detail }
}
