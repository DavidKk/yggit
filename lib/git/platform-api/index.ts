import { resolvePlatformRepoTarget } from '@/lib/git/platform-api/endpoint-resolver'
import { getGitHubPullRequestDetail, listGitHubPullRequests, probeGitHubUser } from '@/lib/git/platform-api/github-adapter'
import { getGitLabMergeRequestDetail, listGitLabMergeRequests, probeGitLabUser } from '@/lib/git/platform-api/gitlab-adapter'
import { getOriginCooldownRemainingSec, PlatformApiError } from '@/lib/git/platform-api/rate-limit-guard'
import type { MrListScope, PlatformAuthStatus, PlatformMergeRequestDetail, PlatformMergeRequestSummary, PlatformProvider, PlatformRepoTarget } from '@/lib/git/platform-mr-types'

export { resolvePlatformRepoTarget } from '@/lib/git/platform-api/endpoint-resolver'
export { clearPlatformApiCache, getOriginCooldownRemainingSec, PlatformApiError, scrubPlatformSecrets } from '@/lib/git/platform-api/rate-limit-guard'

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

  const items =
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
