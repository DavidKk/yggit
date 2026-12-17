import { getGitHubBranchGovernance, getGitHubRepoMetadata, getGitLabBranchGovernance, getGitLabRepoMetadata } from '@/lib/git/platform-api/branch-governance'
import { resolvePlatformRepoTarget } from '@/lib/git/platform-api/endpoint-resolver'
import { approveGitHubPullRequest, getGitHubPullRequestDetail, listGitHubBranchCiStatuses, listGitHubPullRequests, probeGitHubUser } from '@/lib/git/platform-api/github-adapter'
import { createGitHubPrComment, deleteGitHubPrComment, listGitHubPrComments, updateGitHubPrComment } from '@/lib/git/platform-api/github-comments'
import { approveGitLabMergeRequest, getGitLabMergeRequestDetail, listGitLabBranchCiStatuses, listGitLabMergeRequests, probeGitLabUser } from '@/lib/git/platform-api/gitlab-adapter'
import { createGitLabMrComment, deleteGitLabMrComment, listGitLabMrDiscussions, resolveGitLabMrDiscussion, updateGitLabMrComment } from '@/lib/git/platform-api/gitlab-comments'
import { getOriginCooldownRemainingSec, PlatformApiError } from '@/lib/git/platform-api/rate-limit-guard'
import type {
  BranchCiStatusSummary,
  CreateMrCommentInput,
  MrListScope,
  PlatformApprovalResult,
  PlatformAuthStatus,
  PlatformBranchGovernance,
  PlatformMergeRequestDetail,
  PlatformMergeRequestSummary,
  PlatformProvider,
  PlatformRemoteRepoMetadata,
  PlatformRepoTarget,
  PlatformReviewCommentCollection,
  PlatformReviewNote,
  PlatformReviewThread,
} from '@/lib/git/platform-mr-types'
import { scoreSearchFields, sortRankedMatches } from '@/lib/git/search-rank'

export { resolvePlatformRepoTarget } from '@/lib/git/platform-api/endpoint-resolver'
export {
  buildMrUpdateMarker,
  composeIncrementalMrDescription,
  type ExistingOpenMrRecord,
  extractLastMrUpdateMarkerSha,
  findOpenPlatformMergeRequestByBranches,
  type UpsertMergeRequestInput,
  type UpsertMergeRequestResult,
  upsertPlatformMergeRequest,
  YGGIT_MR_UPDATE_MARKER_PREFIX,
} from '@/lib/git/platform-api/mr-write'
export { clearPlatformApiCache, getOriginCooldownRemainingSec, PlatformApiError, scrubPlatformSecrets } from '@/lib/git/platform-api/rate-limit-guard'
export { buildPlatformTargetSignature, resolveDistinctPlatformRemotes, type ResolvedRemotePlatformSource } from '@/lib/git/platform-api/remote-sources'

export interface PlatformClientRequestOptions {
  remoteUrl?: string
  providerHint?: PlatformProvider | 'local'
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}

export async function probePlatformStatus(options: PlatformClientRequestOptions): Promise<PlatformAuthStatus> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) {
    return {
      state: 'unsupported',
      reason: options.remoteUrl?.startsWith('/') || options.remoteUrl?.startsWith('file://') ? 'local_only' : 'unknown_remote',
    }
  }

  const remaining = getOriginCooldownRemainingSec(target.origin)
  if (remaining > 0) {
    return {
      state: 'rate_limited',
      provider: target.provider,
      host: target.host,
      retryAfterSec: remaining,
      resetAt: Date.now() + remaining * 1000,
    }
  }

  if (!options.token?.trim()) {
    return {
      state: 'unauthenticated',
      provider: target.provider,
      host: target.host,
      apiBaseUrl: target.apiBaseUrl,
      repoSlug: target.repoSlug,
    }
  }

  try {
    const username =
      target.provider === 'github'
        ? await probeGitHubUser({ target, token: options.token, onUnauthorized: options.onUnauthorized })
        : await probeGitLabUser({ target, token: options.token, onUnauthorized: options.onUnauthorized })
    return {
      state: 'ready',
      provider: target.provider,
      host: target.host,
      apiBaseUrl: target.apiBaseUrl,
      repoSlug: target.repoSlug,
      username,
    }
  } catch (error) {
    if (error instanceof PlatformApiError && error.code === 'RATE_LIMITED') {
      return {
        state: 'rate_limited',
        provider: target.provider,
        host: target.host,
        retryAfterSec: error.retryAfterSec ?? 60,
        resetAt: error.resetAt ?? Date.now() + 60_000,
      }
    }
    return {
      state: 'unauthenticated',
      provider: target.provider,
      host: target.host,
      apiBaseUrl: target.apiBaseUrl,
      repoSlug: target.repoSlug,
    }
  }
}

export async function listPlatformMergeRequests(
  options: PlatformClientRequestOptions & {
    scope?: MrListScope
    state?: 'open' | 'merged' | 'closed' | 'all'
    branch?: string
    query?: string
    username?: string
  }
): Promise<{ target: PlatformRepoTarget | null; items: PlatformMergeRequestSummary[] }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null, items: [] }

  const rawItems =
    target.provider === 'github'
      ? await listGitHubPullRequests({
          target,
          token: options.token,
          scope: options.scope,
          state: options.state,
          branch: options.branch,
          query: options.query,
          username: options.username,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })
      : await listGitLabMergeRequests({
          target,
          token: options.token,
          scope: options.scope,
          state: options.state,
          branch: options.branch,
          query: options.query,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })

  const items = options.query?.trim()
    ? sortRankedMatches(rawItems, options.query, (item, q) =>
        scoreSearchFields(q, [String(item.number), `#${item.number}`, `!${item.number}`, item.sourceBranch, item.title], [item.author.username, item.targetBranch])
      )
    : rawItems

  return { target, items }
}

export async function getPlatformMergeRequestDetail(
  options: PlatformClientRequestOptions & {
    number?: number
    commitHash?: string
    branch?: string
  }
): Promise<{ target: PlatformRepoTarget | null; detail: PlatformMergeRequestDetail | null }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null, detail: null }

  const detail =
    target.provider === 'github'
      ? await getGitHubPullRequestDetail({
          target,
          token: options.token,
          number: options.number,
          commitHash: options.commitHash,
          branch: options.branch,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })
      : await getGitLabMergeRequestDetail({
          target,
          token: options.token,
          number: options.number,
          commitHash: options.commitHash,
          branch: options.branch,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })

  return { target, detail }
}

export async function listPlatformMrComments(
  options: PlatformClientRequestOptions & {
    number: number
  }
): Promise<{ target: PlatformRepoTarget | null; collection: PlatformReviewCommentCollection }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null, collection: { threads: [] } }

  const collection =
    target.provider === 'github'
      ? await listGitHubPrComments({
          target,
          number: options.number,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })
      : await listGitLabMrDiscussions({
          target,
          number: options.number,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })

  return { target, collection }
}

export async function createPlatformMrComment(
  options: PlatformClientRequestOptions & {
    number: number
    input: CreateMrCommentInput
  }
): Promise<{ target: PlatformRepoTarget | null; thread?: PlatformReviewThread; note?: PlatformReviewNote }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null }

  const result =
    target.provider === 'github'
      ? await createGitHubPrComment({
          target,
          number: options.number,
          token: options.token,
          input: options.input,
          onUnauthorized: options.onUnauthorized,
        })
      : await createGitLabMrComment({
          target,
          number: options.number,
          token: options.token,
          input: options.input,
          onUnauthorized: options.onUnauthorized,
        })

  return { target, ...result }
}

export async function resolvePlatformMrThread(
  options: PlatformClientRequestOptions & {
    number: number
    threadId: string
    resolved: boolean
  }
): Promise<{ target: PlatformRepoTarget | null; resolved: boolean }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null, resolved: options.resolved }
  if (target.provider !== 'gitlab') {
    throw new PlatformApiError('Resolving individual review threads is only supported on GitLab', { code: 'HTTP_ERROR', status: 400 })
  }
  const result = await resolveGitLabMrDiscussion({
    target,
    number: options.number,
    threadId: options.threadId,
    resolved: options.resolved,
    token: options.token,
    onUnauthorized: options.onUnauthorized,
  })
  return { target, resolved: result.resolved }
}

export async function updatePlatformMrComment(
  options: PlatformClientRequestOptions & {
    number: number
    noteId: string
    body: string
  }
): Promise<{ target: PlatformRepoTarget | null; note?: PlatformReviewNote }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null }

  const result =
    target.provider === 'github'
      ? await updateGitHubPrComment({
          target,
          number: options.number,
          noteId: options.noteId,
          body: options.body,
          token: options.token,
          onUnauthorized: options.onUnauthorized,
        })
      : await updateGitLabMrComment({
          target,
          number: options.number,
          noteId: options.noteId,
          body: options.body,
          token: options.token,
          onUnauthorized: options.onUnauthorized,
        })

  return { target, note: result.note }
}

export async function deletePlatformMrComment(
  options: PlatformClientRequestOptions & {
    number: number
    noteId: string
  }
): Promise<{ target: PlatformRepoTarget | null }> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null }

  if (target.provider === 'github') {
    await deleteGitHubPrComment({
      target,
      number: options.number,
      noteId: options.noteId,
      token: options.token,
      onUnauthorized: options.onUnauthorized,
    })
  } else {
    await deleteGitLabMrComment({
      target,
      number: options.number,
      noteId: options.noteId,
      token: options.token,
      onUnauthorized: options.onUnauthorized,
    })
  }

  return { target }
}

export async function approvePlatformMergeRequest(
  options: PlatformClientRequestOptions & {
    number: number
    sha?: string
    body?: string
    unapprove?: boolean
  }
): Promise<{ target: PlatformRepoTarget | null } & PlatformApprovalResult> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null, approved: false }
  if (target.provider === 'github') {
    if (options.unapprove) {
      throw new PlatformApiError('Revoking a submitted approval directly is only supported on GitLab', { code: 'HTTP_ERROR', status: 400 })
    }
    const res = await approveGitHubPullRequest({
      target,
      number: options.number,
      token: options.token,
      body: options.body,
      sha: options.sha,
      onUnauthorized: options.onUnauthorized,
    })
    return { target, ...res }
  }
  const res = await approveGitLabMergeRequest({
    target,
    number: options.number,
    token: options.token,
    sha: options.sha,
    unapprove: options.unapprove,
    onUnauthorized: options.onUnauthorized,
  })
  return { target, ...res }
}

export async function listPlatformBranchCiStatuses(options: PlatformClientRequestOptions): Promise<{
  target: PlatformRepoTarget | null
  branches: Record<string, BranchCiStatusSummary>
  commits: Record<string, BranchCiStatusSummary>
}> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null, branches: {}, commits: {} }

  const res =
    target.provider === 'github'
      ? await listGitHubBranchCiStatuses({
          target,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })
      : await listGitLabBranchCiStatuses({
          target,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })

  return { target, branches: res.branches, commits: res.commits }
}

export async function getPlatformBranchGovernance(options: PlatformClientRequestOptions): Promise<{
  target: PlatformRepoTarget | null
  governance: PlatformBranchGovernance | null
}> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target || !options.token?.trim()) return { target, governance: null }

  const governance =
    target.provider === 'github'
      ? await getGitHubBranchGovernance({
          target,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })
      : await getGitLabBranchGovernance({
          target,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })

  return { target, governance }
}

export async function getPlatformRemoteRepoMetadata(options: PlatformClientRequestOptions): Promise<{
  target: PlatformRepoTarget | null
  metadata: PlatformRemoteRepoMetadata | null
}> {
  const target = resolvePlatformRepoTarget({ remoteUrl: options.remoteUrl, providerHint: options.providerHint })
  if (!target) return { target: null, metadata: null }

  const rawMetadata =
    target.provider === 'github'
      ? await getGitHubRepoMetadata({
          target,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })
      : await getGitLabRepoMetadata({
          target,
          token: options.token,
          forceRefresh: options.forceRefresh,
          onUnauthorized: options.onUnauthorized,
        })

  return {
    target,
    metadata: {
      ...rawMetadata,
      ...(options.remoteUrl?.trim() ? { remoteUrl: options.remoteUrl.trim() } : {}),
    },
  }
}
