import { guardedPlatformGet } from '@/lib/git/platform-api/rate-limit-guard'
import type { MrListScope, PlatformMergeRequestDetail, PlatformMergeRequestSummary, PlatformRepoTarget } from '@/lib/git/platform-mr-types'

interface RawGitLabMr {
  iid: number
  title: string
  description?: string | null
  state: 'opened' | 'merged' | 'closed' | 'locked'
  draft?: boolean
  work_in_progress?: boolean
  source_branch: string
  target_branch: string
  sha?: string | null
  merge_commit_sha?: string | null
  squash_commit_sha?: string | null
  squash?: boolean
  has_conflicts?: boolean
  detailed_merge_status?: string | null
  merge_status?: string | null
  diff_refs?: { head_sha?: string; base_sha?: string; start_sha?: string } | null
  head_pipeline?: { status?: string; web_url?: string } | null
  author?: { username?: string; name?: string; avatar_url?: string } | null
  merged_by?: { username?: string; name?: string } | null
  web_url: string
  updated_at: string
}

interface RawGitLabApprovals {
  approvals_required?: number
  approved_by?: Array<{ user?: { username?: string } }>
}

export function gitlabHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {}
  const clean = token
    ?.trim()
    .replace(/^Bearer\s+/i, '')
    .trim()
  if (clean) headers.Authorization = `Bearer ${clean}`
  return headers
}

function mapGitLabMergeable(raw: RawGitLabMr): PlatformMergeRequestSummary['mergeableStatus'] {
  if (raw.state !== 'opened') return 'unknown'
  if (raw.has_conflicts || raw.detailed_merge_status === 'conflict') return 'conflicting'
  if (raw.detailed_merge_status === 'checking' || raw.merge_status === 'checking') return 'checking'
  if (raw.detailed_merge_status === 'mergeable' || raw.merge_status === 'can_be_merged') return 'mergeable'
  if (raw.detailed_merge_status && raw.detailed_merge_status !== 'mergeable') return 'blocked'
  return 'unknown'
}

function mapGitLabPipelineStatus(status?: string): PlatformMergeRequestSummary['pipelineStatus'] {
  switch ((status || '').toLowerCase()) {
    case 'success':
      return 'success'
    case 'failed':
      return 'failed'
    case 'running':
      return 'running'
    case 'pending':
    case 'created':
    case 'waiting_for_resource':
    case 'preparing':
      return 'pending'
    case 'canceled':
    case 'skipped':
      return 'canceled'
    default:
      return undefined
  }
}

function mapGitLabMr(raw: RawGitLabMr): PlatformMergeRequestSummary {
  const state: PlatformMergeRequestSummary['state'] = raw.state === 'merged' ? 'merged' : raw.state === 'opened' ? 'open' : 'closed'
  const headSha = raw.diff_refs?.head_sha || raw.sha || ''
  return {
    number: raw.iid,
    provider: 'gitlab',
    title: raw.title || `!${raw.iid}`,
    state,
    isDraft: Boolean(raw.draft || raw.work_in_progress || /^draft:/i.test(raw.title || '')),
    sourceBranch: raw.source_branch || '',
    targetBranch: raw.target_branch || '',
    headSha,
    baseSha: raw.diff_refs?.base_sha || undefined,
    mergeCommitSha: raw.merge_commit_sha || undefined,
    squashCommitSha: raw.squash_commit_sha || undefined,
    mergeMethod: raw.squash_commit_sha || raw.squash ? 'squash' : raw.merge_commit_sha ? 'merge' : undefined,
    mergeableStatus: mapGitLabMergeable(raw),
    pipelineStatus: mapGitLabPipelineStatus(raw.head_pipeline?.status),
    pipelineWebUrl: raw.head_pipeline?.web_url || undefined,
    author: {
      username: raw.author?.username || 'unknown',
      name: raw.author?.name || undefined,
      avatarUrl: raw.author?.avatar_url || undefined,
    },
    mergedBy: raw.merged_by?.username || undefined,
    webUrl: raw.web_url,
    updatedAt: raw.updated_at || '',
    descriptionSnippet: raw.description ? raw.description.trim().slice(0, 240) : undefined,
  }
}

export async function probeGitLabUser(params: { target: PlatformRepoTarget; token?: string; onUnauthorized?: () => void }): Promise<string | undefined> {
  const { target, token, onUnauthorized } = params
  if (!token?.trim()) return undefined
  const user = await guardedPlatformGet<{ username?: string }>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/user`,
    cacheKey: `${target.origin}::gl-user`,
    headers: gitlabHeaders(token),
    ttlMs: 10 * 60_000,
    secretsToScrub: [token],
    onUnauthorized,
  })
  return user.username || undefined
}

export async function listGitLabMergeRequests(params: {
  target: PlatformRepoTarget
  token?: string
  scope?: MrListScope
  state?: 'open' | 'merged' | 'closed' | 'all'
  branch?: string
  query?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformMergeRequestSummary[]> {
  const { target, token, scope = 'open', state = 'open', branch, query, forceRefresh, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  const apiState = state === 'open' ? 'opened' : state

  const search = new URLSearchParams({
    state: apiState,
    order_by: 'updated_at',
    sort: 'desc',
    per_page: '30',
  })
  if (scope === 'current' && branch) {
    search.set('source_branch', branch)
  }
  if (scope === 'mine') {
    search.set('scope', 'created_by_me')
  }
  if (query?.trim()) {
    search.set('search', query.trim())
  }

  const rawList = await guardedPlatformGet<RawGitLabMr[]>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests?${search.toString()}`,
    cacheKey: `${target.origin}::gl-mrs::${target.repoSlug}::${search.toString()}`,
    headers: gitlabHeaders(token),
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  })

  return (Array.isArray(rawList) ? rawList : []).map(mapGitLabMr)
}

export async function getGitLabMergeRequestDetail(params: {
  target: PlatformRepoTarget
  token?: string
  number?: number
  commitHash?: string
  branch?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformMergeRequestDetail | null> {
  const { target, token, number, commitHash, branch, forceRefresh, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  let resolvedIid = number

  if (!resolvedIid && commitHash) {
    const linked = await guardedPlatformGet<RawGitLabMr[]>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/repository/commits/${encodeURIComponent(commitHash)}/merge_requests`,
      cacheKey: `${target.origin}::gl-commit-mrs::${target.repoSlug}::${commitHash}`,
      headers: gitlabHeaders(token),
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }).catch(() => [])
    if (Array.isArray(linked) && linked.length > 0) {
      resolvedIid = linked[0].iid
    }
  }

  if (!resolvedIid && branch) {
    const byBranch = await listGitLabMergeRequests({
      target,
      token,
      scope: 'current',
      state: 'all',
      branch,
      forceRefresh,
      onUnauthorized,
    })
    if (byBranch.length > 0) {
      resolvedIid = byBranch[0].number
    }
  }

  if (!resolvedIid) return null

  const [raw, approvals] = await Promise.all([
    guardedPlatformGet<RawGitLabMr>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${resolvedIid}`,
      cacheKey: `${target.origin}::gl-mr::${target.repoSlug}::${resolvedIid}`,
      headers: gitlabHeaders(token),
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }),
    guardedPlatformGet<RawGitLabApprovals>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${resolvedIid}/approvals`,
      cacheKey: `${target.origin}::gl-mr-approvals::${target.repoSlug}::${resolvedIid}`,
      headers: gitlabHeaders(token),
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }).catch(() => null),
  ])

  const summary = mapGitLabMr(raw)
  return {
    ...summary,
    approvals: approvals
      ? {
          approved: Array.isArray(approvals.approved_by) ? approvals.approved_by.length : 0,
          required: approvals.approvals_required,
        }
      : undefined,
    description: raw.description?.trim() || undefined,
    diffRefs:
      raw.diff_refs?.base_sha && raw.diff_refs?.head_sha
        ? {
            baseSha: raw.diff_refs.base_sha,
            headSha: raw.diff_refs.head_sha,
            startSha: raw.diff_refs.start_sha || undefined,
          }
        : undefined,
  }
}
