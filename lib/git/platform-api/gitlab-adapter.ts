import { clearPlatformApiCache, guardedPlatformGet, guardedPlatformMutate } from '@/lib/git/platform-api/rate-limit-guard'
import type {
  BranchCiStatusSummary,
  MrListScope,
  PlatformApprovalResult,
  PlatformMergeRequestDetail,
  PlatformMergeRequestSummary,
  PlatformPipelineStatus,
  PlatformRepoTarget,
} from '@/lib/git/platform-mr-types'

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

interface RawGitLabPipeline {
  id: number
  ref?: string | null
  sha?: string | null
  status?: string | null
  web_url?: string | null
  tag?: boolean
  updated_at?: string | null
  created_at?: string | null
}

function mapGitLabPipelineStatus(status?: string | null): PlatformPipelineStatus | undefined {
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
          approvedBy: Array.isArray(approvals.approved_by) ? approvals.approved_by.map((entry) => entry.user?.username).filter((name): name is string => Boolean(name)) : [],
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

export async function approveGitLabMergeRequest(params: {
  target: PlatformRepoTarget
  number: number
  token?: string
  sha?: string
  unapprove?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformApprovalResult> {
  const { target, number, token, sha, unapprove = false, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  const action = unapprove ? 'unapprove' : 'approve'
  try {
    const res = await guardedPlatformMutate<RawGitLabApprovals>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/${action}`,
      method: 'POST',
      headers: gitlabHeaders(token),
      body: !unapprove && sha?.trim() ? { sha: sha.trim() } : undefined,
      secretsToScrub: [token],
      onUnauthorized,
    })
    const approvedBy = Array.isArray(res?.approved_by) ? res.approved_by.map((entry) => entry.user?.username).filter((name): name is string => Boolean(name)) : undefined
    return {
      approved: !unapprove,
      approvals:
        res && (approvedBy !== undefined || res.approvals_required !== undefined)
          ? {
              approved: approvedBy ? approvedBy.length : 0,
              required: res.approvals_required,
              approvedBy,
            }
          : undefined,
    }
  } finally {
    clearPlatformApiCache(`${target.origin}::gl-mr-approvals::${target.repoSlug}::${number}`)
    clearPlatformApiCache(`${target.origin}::gl-mr::${target.repoSlug}::${number}`)
    clearPlatformApiCache(`${target.origin}::gl-mrs::${target.repoSlug}`)
  }
}

const GITLAB_CI_PRIORITY: Record<PlatformPipelineStatus, number> = {
  failed: 5,
  running: 4,
  pending: 3,
  canceled: 2,
  success: 1,
}

interface RawGitLabOpenMrForCi {
  iid?: number
  source_branch?: string | null
  sha?: string | null
  diff_refs?: { head_sha?: string | null } | null
  head_pipeline?: RawGitLabPipeline | null
}

function shouldReplaceGitLabCi(existing: { entry: BranchCiStatusSummary; pipelineId: number } | undefined, nextEntry: BranchCiStatusSummary, nextPipelineId: number): boolean {
  if (!existing) return true
  if (nextPipelineId !== existing.pipelineId) {
    // Any newer pipeline supersedes older runs; in particular, a newly running/pending pipeline clears stale red errors.
    return nextPipelineId > existing.pipelineId
  }
  if (nextEntry.updatedAt && existing.entry.updatedAt && nextEntry.updatedAt !== existing.entry.updatedAt) {
    return nextEntry.updatedAt > existing.entry.updatedAt
  }
  return GITLAB_CI_PRIORITY[nextEntry.status] > GITLAB_CI_PRIORITY[existing.entry.status]
}

export async function listGitLabBranchCiStatuses(params: {
  target: PlatformRepoTarget
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<{ branches: Record<string, BranchCiStatusSummary>; commits: Record<string, BranchCiStatusSummary> }> {
  const { target, token, forceRefresh, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  const search = new URLSearchParams({
    per_page: '50',
    order_by: 'id',
    sort: 'desc',
  })

  const pipelinesPromise = guardedPlatformGet<RawGitLabPipeline[]>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/projects/${projectId}/pipelines?${search.toString()}`,
    cacheKey: `${target.origin}::gl-branch-ci::${target.repoSlug}`,
    headers: gitlabHeaders(token),
    ttlMs: 2 * 60_000,
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  })

  // Open MRs map synthetic Merge Request pipeline refs (`refs/merge-requests/<iid>/(head|merge)`) back to source branches.
  const openMrsPromise = guardedPlatformGet<RawGitLabOpenMrForCi[]>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests?state=opened&per_page=30`,
    cacheKey: `${target.origin}::gl-branch-ci-mrs::${target.repoSlug}`,
    headers: gitlabHeaders(token),
    ttlMs: 2 * 60_000,
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  }).catch(() => [] as RawGitLabOpenMrForCi[])

  const [rawPipelines, openMrs] = await Promise.all([pipelinesPromise, openMrsPromise])

  const mrBranchByRef = new Map<string, string>()
  const mrBranchBySha = new Map<string, string>()
  const syntheticCandidates: Array<{ raw: RawGitLabPipeline; branch: string }> = []

  for (const mr of Array.isArray(openMrs) ? openMrs : []) {
    const sourceBranch = mr.source_branch?.trim()
    if (!sourceBranch) continue
    if (typeof mr.iid === 'number' && mr.iid > 0) {
      mrBranchByRef.set(`refs/merge-requests/${mr.iid}/head`, sourceBranch)
      mrBranchByRef.set(`refs/merge-requests/${mr.iid}/merge`, sourceBranch)
    }
    const mrSha = (mr.diff_refs?.head_sha || mr.sha || '').trim().toLowerCase()
    if (mrSha && !mrBranchBySha.has(mrSha)) {
      mrBranchBySha.set(mrSha, sourceBranch)
    }
    if (mr.head_pipeline) {
      syntheticCandidates.push({ raw: mr.head_pipeline, branch: sourceBranch })
    }
  }

  const branchBest = new Map<string, { entry: BranchCiStatusSummary; pipelineId: number }>()
  const commitBest = new Map<string, { entry: BranchCiStatusSummary; pipelineId: number }>()

  const recordPipeline = (raw: RawGitLabPipeline, explicitBranch?: string) => {
    if (raw.tag) return
    const rawRef = raw.ref?.trim() || ''
    const shaKey = raw.sha?.trim().toLowerCase() || ''
    let branch = explicitBranch || rawRef
    if (!explicitBranch && rawRef.startsWith('refs/merge-requests/')) {
      branch = mrBranchByRef.get(rawRef) || (shaKey ? mrBranchBySha.get(shaKey) : undefined) || ''
    }
    if (!branch) return

    const mappedStatus = mapGitLabPipelineStatus(raw.status)
    if (!mappedStatus) return

    const pipelineId = typeof raw.id === 'number' && Number.isFinite(raw.id) ? raw.id : 0
    const entry: BranchCiStatusSummary = {
      branch,
      provider: 'gitlab',
      status: mappedStatus,
      sha: raw.sha || undefined,
      webUrl: raw.web_url || undefined,
      updatedAt: raw.updated_at || raw.created_at || '',
    }

    const existingBranch = branchBest.get(branch)
    if (shouldReplaceGitLabCi(existingBranch, entry, pipelineId)) {
      branchBest.set(branch, { entry, pipelineId })
    }

    if (shaKey) {
      const existingCommit = commitBest.get(shaKey)
      if (shouldReplaceGitLabCi(existingCommit, entry, pipelineId)) {
        commitBest.set(shaKey, { entry, pipelineId })
      }
    }
  }

  for (const raw of Array.isArray(rawPipelines) ? rawPipelines : []) {
    recordPipeline(raw)
  }
  for (const item of syntheticCandidates) {
    recordPipeline(item.raw, item.branch)
  }

  const byBranch: Record<string, BranchCiStatusSummary> = {}
  for (const [branch, item] of branchBest.entries()) {
    byBranch[branch] = item.entry
  }
  const byCommit: Record<string, BranchCiStatusSummary> = {}
  for (const [shaKey, item] of commitBest.entries()) {
    byCommit[shaKey] = item.entry
  }

  return { branches: byBranch, commits: byCommit }
}
