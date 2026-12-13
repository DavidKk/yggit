import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import {
  clearPlatformApiCache,
  createPlatformMrComment,
  deletePlatformMrComment,
  getPlatformMergeRequestDetail,
  listPlatformBranchCiStatuses,
  listPlatformMergeRequests,
  listPlatformMrComments,
  PlatformApiError,
  probePlatformStatus,
  resolvePlatformMrThread,
  resolvePlatformRepoTarget,
  updatePlatformMrComment,
} from '@/lib/git/platform-api'
import { resolveMrDiffLinePair } from '@/lib/git/platform-api/diff-line-mapper'
import type {
  BranchCiStatusSummary,
  CreateMrCommentInput,
  MrListScope,
  PlatformAuthStatus,
  PlatformMergeRequestDetail,
  PlatformMergeRequestSummary,
  PlatformReviewCommentCollection,
  PlatformReviewNote,
  PlatformReviewThread,
} from '@/lib/git/platform-mr-types'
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

export async function listLocalMrComments(params: {
  repo?: string
  number: number
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; collection: PlatformReviewCommentCollection }> {
  const { repo, number, forceRefresh } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo)
  if (status.state !== 'ready') {
    return { status, collection: { threads: [] } }
  }
  const { collection } = await listPlatformMrComments({
    remoteUrl,
    token,
    number,
    forceRefresh,
    onUnauthorized,
  })
  return { status, collection }
}

export async function createLocalMrComment(params: {
  repo?: string
  number: number
  input: CreateMrCommentInput
}): Promise<{ status: PlatformAuthStatus; thread?: PlatformReviewThread; note?: PlatformReviewNote }> {
  const { repo: repoInput, number, input } = params
  const { repo, remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repoInput)
  if (status.state !== 'ready') {
    throw new PlatformApiError('Platform authorization is required before posting comments', {
      code: 'UNAUTHENTICATED',
      status: 401,
    })
  }

  let resolvedInput = input
  if (input.position && input.position.oldLine === undefined && input.position.newLine === undefined) {
    let diffRefs = input.position.diffRefs
    if (!diffRefs?.baseSha || !diffRefs?.headSha) {
      const detailRes = await getPlatformMergeRequestDetail({
        remoteUrl,
        token,
        number,
        onUnauthorized,
      }).catch(() => null)
      diffRefs = detailRes?.detail?.diffRefs
    }
    if (diffRefs?.baseSha && diffRefs?.headSha) {
      const cleanPath = input.position.filePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
      const rawDiff = await execFileAsync('git', ['-C', repo, 'diff', '--unified=0', diffRefs.baseSha, diffRefs.headSha, '--', cleanPath], {
        timeout: 5000,
        encoding: 'utf8',
      })
        .then((r) => r.stdout)
        .catch(() => '')
      const pair = resolveMrDiffLinePair(rawDiff, input.position.line, input.position.side)
      resolvedInput = {
        ...input,
        position: {
          ...input.position,
          diffRefs,
          ...pair,
        },
      }
    }
  }

  const result = await createPlatformMrComment({
    remoteUrl,
    token,
    number,
    input: resolvedInput,
    onUnauthorized,
  })
  return { status, thread: result.thread, note: result.note }
}

export async function resolveLocalMrThread(params: {
  repo?: string
  number: number
  threadId: string
  resolved: boolean
}): Promise<{ status: PlatformAuthStatus; resolved: boolean }> {
  const { repo, number, threadId, resolved } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo)
  if (status.state !== 'ready') {
    throw new PlatformApiError('Platform authorization is required before updating threads', {
      code: 'UNAUTHENTICATED',
      status: 401,
    })
  }
  const result = await resolvePlatformMrThread({
    remoteUrl,
    token,
    number,
    threadId,
    resolved,
    onUnauthorized,
  })
  return { status, resolved: result.resolved }
}

export async function updateLocalMrComment(params: {
  repo?: string
  number: number
  noteId: string
  body: string
}): Promise<{ status: PlatformAuthStatus; note?: PlatformReviewNote }> {
  const { repo, number, noteId, body } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo)
  if (status.state !== 'ready') {
    throw new PlatformApiError('Platform authorization is required before editing comments', {
      code: 'UNAUTHENTICATED',
      status: 401,
    })
  }
  const result = await updatePlatformMrComment({
    remoteUrl,
    token,
    number,
    noteId,
    body,
    onUnauthorized,
  })
  return { status, note: result.note }
}

export async function deleteLocalMrComment(params: { repo?: string; number: number; noteId: string }): Promise<{ status: PlatformAuthStatus }> {
  const { repo, number, noteId } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo)
  if (status.state !== 'ready') {
    throw new PlatformApiError('Platform authorization is required before deleting comments', {
      code: 'UNAUTHENTICATED',
      status: 401,
    })
  }
  await deletePlatformMrComment({
    remoteUrl,
    token,
    number,
    noteId,
    onUnauthorized,
  })
  return { status }
}

export async function listLocalBranchCiStatuses(params: {
  repo?: string
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; branches: Record<string, BranchCiStatusSummary>; commits: Record<string, BranchCiStatusSummary> }> {
  const { repo, forceRefresh } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo)
  if (status.state !== 'ready') {
    return { status, branches: {}, commits: {} }
  }
  try {
    const { branches, commits } = await listPlatformBranchCiStatuses({
      remoteUrl,
      token,
      forceRefresh,
      onUnauthorized,
    })
    return { status, branches, commits }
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
        branches: {},
        commits: {},
      }
    }
    return { status, branches: {}, commits: {} }
  }
}
