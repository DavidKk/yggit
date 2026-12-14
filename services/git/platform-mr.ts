import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import {
  approvePlatformMergeRequest,
  clearPlatformApiCache,
  createPlatformMrComment,
  deletePlatformMrComment,
  getPlatformBranchGovernance,
  getPlatformMergeRequestDetail,
  getPlatformRemoteRepoMetadata,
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
  PlatformApprovalResult,
  PlatformAuthStatus,
  PlatformBranchGovernance,
  PlatformMergeRequestDetail,
  PlatformMergeRequestSummary,
  PlatformRemoteRepoMetadata,
  PlatformReviewCommentCollection,
  PlatformReviewNote,
  PlatformReviewThread,
} from '@/lib/git/platform-mr-types'
import { previewVirtualMergeConflicts, resolveFirstValidGitRef } from '@/services/git/merge-perspective'
import { refreshGitLabOAuthCredential } from '@/services/git/platform-oauth'
import { findLocalHostCredential } from '@/services/git/projects'
import { resolveGitRepo } from '@/services/git/read'

const execFileAsync = promisify(execFile)

async function readRepoRemotes(repo: string): Promise<Array<{ name: string; url: string }>> {
  const remoteNames = await execFileAsync('git', ['-C', repo, 'remote'], { timeout: 5000, encoding: 'utf8' })
    .then((r) =>
      r.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    )
    .catch((): string[] => [])
  const ordered = remoteNames.includes('origin') ? ['origin', ...remoteNames.filter((n) => n !== 'origin')] : remoteNames
  const entries = await Promise.all(
    ordered.map(async (name) => {
      const url = await execFileAsync('git', ['-C', repo, 'remote', 'get-url', name], { timeout: 5000, encoding: 'utf8' })
        .then((r) => r.stdout.trim())
        .catch(() => '')
      return url ? { name, url } : null
    })
  )
  return entries.filter((item): item is { name: string; url: string } => Boolean(item))
}

function remoteIdentitySignature(remoteUrl: string): string {
  const target = resolvePlatformRepoTarget({ remoteUrl })
  if (target) return `${target.provider}::${target.origin.toLowerCase()}::${target.repoSlug.toLowerCase()}`
  return remoteUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase()
}

async function resolveTargetRemote(repo: string, remoteUrlOverride?: string, remoteNameOverride?: string): Promise<{ remoteUrl: string; remoteName?: string }> {
  const remotes = await readRepoRemotes(repo)
  const requested = remoteUrlOverride?.trim()
  if (requested) {
    const requestedSig = remoteIdentitySignature(requested)
    const matched = remotes.find((r) => r.url === requested || remoteIdentitySignature(r.url) === requestedSig)
    if (!matched) {
      throw new Error('Requested remoteUrl does not match any configured remote in this repository')
    }
    return { remoteUrl: matched.url, remoteName: matched.name }
  }
  const requestedName = remoteNameOverride?.trim()
  if (requestedName) {
    const matchedByName = remotes.find((r) => r.name === requestedName)
    if (matchedByName) return { remoteUrl: matchedByName.url, remoteName: matchedByName.name }
  }
  const primary = remotes[0]
  return primary ? { remoteUrl: primary.url, remoteName: primary.name } : { remoteUrl: '' }
}

async function resolveRepoContext(
  repoInput?: string,
  remoteUrlOverride?: string,
  remoteNameOverride?: string
): Promise<{
  repo: string
  remoteUrl: string
  remoteName?: string
  remotes?: Array<{ name: string; url: string }>
  token?: string
  refreshToken?: string
  expiresAt?: number
  provider?: 'github' | 'gitlab'
  origin?: string
}> {
  const repo = await resolveGitRepo(repoInput)
  const remotes = await readRepoRemotes(repo)
  const { remoteUrl, remoteName } = await resolveTargetRemote(repo, remoteUrlOverride, remoteNameOverride)
  const target = resolvePlatformRepoTarget({ remoteUrl })
  if (!target) return { repo, remoteUrl, remoteName, remotes }
  const cred = findLocalHostCredential(target.provider, target.origin)
  return {
    repo,
    remoteUrl,
    remoteName,
    remotes,
    token: cred?.token,
    refreshToken: cred?.refreshToken,
    expiresAt: cred?.expiresAt,
    provider: target.provider,
    origin: target.origin,
  }
}

async function resolveReadyContext(repoInput?: string, remoteUrlOverride?: string) {
  const ctx = await resolveRepoContext(repoInput, remoteUrlOverride)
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

export async function getLocalMrStatus(repoInput?: string, remoteUrlOverride?: string): Promise<PlatformAuthStatus> {
  const { status } = await resolveReadyContext(repoInput, remoteUrlOverride)
  return status
}

export async function listLocalMergeRequests(params: {
  repo?: string
  remoteUrl?: string
  scope?: MrListScope
  state?: 'open' | 'merged' | 'closed' | 'all'
  branch?: string
  query?: string
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; items: PlatformMergeRequestSummary[]; totalCount: number; errorMessage?: string }> {
  const { repo: repoInput, remoteUrl: remoteUrlOverride, scope = 'open', state = 'open', branch, query, forceRefresh } = params
  const { remoteUrl, remoteName, token, status, onUnauthorized } = await resolveReadyContext(repoInput, remoteUrlOverride)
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
    const taggedItems = items.map((item) => ({
      ...item,
      remoteUrl,
      ...(remoteName ? { remoteName } : {}),
    }))
    const totalCount = allOpen ? allOpen.items.length : taggedItems.length
    return { status, items: taggedItems, totalCount }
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
    if (error instanceof PlatformApiError && error.code === 'UNAUTHENTICATED') {
      return {
        status: {
          ...status,
          state: 'unauthenticated',
        },
        items: [],
        totalCount: 0,
      }
    }
    return {
      status,
      items: [],
      totalCount: 0,
      errorMessage: error instanceof Error ? error.message : 'Failed to list merge requests',
    }
  }
}

export async function getLocalMrDetail(params: {
  repo?: string
  remoteUrl?: string
  number?: number
  commitHash?: string
  branch?: string
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; detail: PlatformMergeRequestDetail | null }> {
  const { repo: repoInput, remoteUrl: remoteUrlOverride, number, commitHash, branch, forceRefresh } = params
  const { repo, remoteUrl, remoteName, token, status, onUnauthorized } = await resolveReadyContext(repoInput, remoteUrlOverride)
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

  const enrichedDetail: PlatformMergeRequestDetail = {
    ...detail,
    remoteUrl,
    ...(remoteName ? { remoteName } : {}),
  }

  if (enrichedDetail.state === 'open') {
    const remotePrefix = remoteName || 'origin'
    const [targetTip, sourceTip] = await Promise.all([
      resolveFirstValidGitRef(repo, [
        `${remotePrefix}/${enrichedDetail.targetBranch}`,
        `origin/${enrichedDetail.targetBranch}`,
        enrichedDetail.targetBranch,
        enrichedDetail.baseSha || '',
      ]),
      resolveFirstValidGitRef(repo, [
        enrichedDetail.headSha,
        `${remotePrefix}/${enrichedDetail.sourceBranch}`,
        `origin/${enrichedDetail.sourceBranch}`,
        enrichedDetail.sourceBranch,
      ]),
    ])
    if (targetTip && sourceTip) {
      const preview = await previewVirtualMergeConflicts(repo, targetTip, sourceTip).catch(() => null)
      if (preview) {
        enrichedDetail.previewConflictFiles = preview.conflictFiles
        enrichedDetail.previewConflictFileCounts = preview.conflictFileCounts
        enrichedDetail.previewMergeBase = preview.mergeBaseHash
        enrichedDetail.previewTargetTip = targetTip
        enrichedDetail.previewSourceTip = sourceTip
      }
    }
  }

  return { status, detail: enrichedDetail }
}

export async function listLocalMrComments(params: {
  repo?: string
  remoteUrl?: string
  number: number
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; collection: PlatformReviewCommentCollection }> {
  const { repo, remoteUrl: remoteUrlOverride, number, forceRefresh } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo, remoteUrlOverride)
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
  remoteUrl?: string
  number: number
  input: CreateMrCommentInput
}): Promise<{ status: PlatformAuthStatus; thread?: PlatformReviewThread; note?: PlatformReviewNote }> {
  const { repo: repoInput, remoteUrl: remoteUrlOverride, number, input } = params
  const { repo, remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repoInput, remoteUrlOverride)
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
  remoteUrl?: string
  number: number
  threadId: string
  resolved: boolean
}): Promise<{ status: PlatformAuthStatus; resolved: boolean }> {
  const { repo, remoteUrl: remoteUrlOverride, number, threadId, resolved } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo, remoteUrlOverride)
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
  remoteUrl?: string
  number: number
  noteId: string
  body: string
}): Promise<{ status: PlatformAuthStatus; note?: PlatformReviewNote }> {
  const { repo, remoteUrl: remoteUrlOverride, number, noteId, body } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo, remoteUrlOverride)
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

export async function approveLocalMergeRequest(params: {
  repo?: string
  remoteUrl?: string
  number: number
  sha?: string
  body?: string
  unapprove?: boolean
}): Promise<{ status: PlatformAuthStatus } & PlatformApprovalResult> {
  const { repo, remoteUrl: remoteUrlOverride, number, sha, body, unapprove = false } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo, remoteUrlOverride)
  if (status.state !== 'ready') {
    throw new PlatformApiError('Platform authorization is required before approving merge requests', {
      code: 'UNAUTHENTICATED',
      status: 401,
    })
  }
  const result = await approvePlatformMergeRequest({
    remoteUrl,
    token,
    number,
    sha,
    body,
    unapprove,
    onUnauthorized,
  })
  return { status, approved: result.approved, approvals: result.approvals }
}

export async function deleteLocalMrComment(params: { repo?: string; remoteUrl?: string; number: number; noteId: string }): Promise<{ status: PlatformAuthStatus }> {
  const { repo, remoteUrl: remoteUrlOverride, number, noteId } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo, remoteUrlOverride)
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
  remoteUrl?: string
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; branches: Record<string, BranchCiStatusSummary>; commits: Record<string, BranchCiStatusSummary> }> {
  const { repo, remoteUrl: remoteUrlOverride, forceRefresh } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo, remoteUrlOverride)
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

export async function getLocalBranchGovernance(params: {
  repo?: string
  remoteUrl?: string
  forceRefresh?: boolean
}): Promise<{ status: PlatformAuthStatus; governance: PlatformBranchGovernance | null }> {
  const { repo, remoteUrl: remoteUrlOverride, forceRefresh } = params
  const { remoteUrl, token, status, onUnauthorized } = await resolveReadyContext(repo, remoteUrlOverride)
  if (status.state !== 'ready') {
    return { status, governance: null }
  }
  try {
    const { governance } = await getPlatformBranchGovernance({
      remoteUrl,
      token,
      forceRefresh,
      onUnauthorized,
    })
    return { status, governance }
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
        governance: null,
      }
    }
    return { status, governance: null }
  }
}

export async function getLocalRepoRemoteMetadata(params: { repo?: string; remoteName?: string; remoteUrl?: string; forceRefresh?: boolean }): Promise<{
  ok: boolean
  repo: string
  remoteName?: string
  remoteUrl: string
  remotes: Array<{ name: string; url: string }>
  authState: PlatformAuthStatus['state']
  metadata: PlatformRemoteRepoMetadata | null
  errorCode?: string
  errorMessage?: string
}> {
  const ctx = await resolveRepoContext(params.repo, params.remoteUrl, params.remoteName)
  const target = resolvePlatformRepoTarget({ remoteUrl: ctx.remoteUrl })
  if (!target) {
    return {
      ok: false,
      repo: ctx.repo,
      remoteName: ctx.remoteName,
      remoteUrl: ctx.remoteUrl,
      remotes: ctx.remotes || [],
      authState: 'unsupported',
      metadata: null,
      errorCode: 'UNSUPPORTED_REMOTE',
      errorMessage: ctx.remoteUrl ? 'Remote host is not recognized as GitHub or GitLab.' : 'Repository has no configured remote.',
    }
  }

  let token = ctx.token
  if (ctx.provider === 'gitlab' && ctx.origin && ctx.refreshToken && ctx.expiresAt && Date.now() >= ctx.expiresAt - 60_000) {
    const refreshed = await refreshGitLabOAuthCredential(ctx.origin)
    if (refreshed) token = refreshed
  }

  const onUnauthorized = () => {
    if (ctx.origin) clearPlatformApiCache(`${ctx.origin}::`)
  }

  const attemptFetch = async (activeToken?: string) =>
    getPlatformRemoteRepoMetadata({
      remoteUrl: ctx.remoteUrl,
      token: activeToken,
      forceRefresh: params.forceRefresh,
      onUnauthorized,
    })

  try {
    const { metadata } = await attemptFetch(token)
    return {
      ok: Boolean(metadata),
      repo: ctx.repo,
      remoteName: ctx.remoteName,
      remoteUrl: ctx.remoteUrl,
      remotes: ctx.remotes || [],
      authState: token ? 'ready' : 'unauthenticated',
      metadata,
    }
  } catch (error) {
    if (error instanceof PlatformApiError && error.code === 'UNAUTHENTICATED' && ctx.provider === 'gitlab' && ctx.origin && ctx.refreshToken) {
      const refreshed = await refreshGitLabOAuthCredential(ctx.origin)
      if (refreshed) {
        try {
          const { metadata } = await attemptFetch(refreshed)
          return {
            ok: Boolean(metadata),
            repo: ctx.repo,
            remoteName: ctx.remoteName,
            remoteUrl: ctx.remoteUrl,
            remotes: ctx.remotes || [],
            authState: 'ready',
            metadata,
          }
        } catch (retryError) {
          error = retryError
        }
      }
    }

    if (error instanceof PlatformApiError) {
      return {
        ok: false,
        repo: ctx.repo,
        remoteName: ctx.remoteName,
        remoteUrl: ctx.remoteUrl,
        remotes: ctx.remotes || [],
        authState: error.code === 'RATE_LIMITED' ? 'rate_limited' : error.code === 'UNAUTHENTICATED' ? 'unauthenticated' : token ? 'ready' : 'unauthenticated',
        metadata: null,
        errorCode: error.code,
        errorMessage: error.message,
      }
    }

    return {
      ok: false,
      repo: ctx.repo,
      remoteName: ctx.remoteName,
      remoteUrl: ctx.remoteUrl,
      remotes: ctx.remotes || [],
      authState: token ? 'ready' : 'unauthenticated',
      metadata: null,
      errorCode: 'HTTP_ERROR',
      errorMessage: error instanceof Error ? error.message : String(error),
    }
  }
}
