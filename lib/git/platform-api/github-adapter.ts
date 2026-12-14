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

interface RawGitHubPr {
  number: number
  title: string
  body?: string | null
  state: 'open' | 'closed'
  draft?: boolean
  merged_at?: string | null
  merge_commit_sha?: string | null
  mergeable?: boolean | null
  mergeable_state?: string | null
  head?: { ref?: string; sha?: string }
  base?: { ref?: string; sha?: string }
  user?: { login?: string; name?: string; avatar_url?: string } | null
  merged_by?: { login?: string; name?: string } | null
  html_url: string
  updated_at: string
}

interface RawGitHubReview {
  state?: string
  user?: { login?: string } | null
}

interface RawGitHubCheckRuns {
  check_runs?: Array<{
    name: string
    status: string
    conclusion?: string | null
    html_url?: string | null
  }>
}

interface RawGitHubWorkflowRuns {
  workflow_runs?: Array<{
    id: number
    workflow_id?: number
    name?: string | null
    head_branch?: string | null
    head_sha?: string | null
    event?: string | null
    status?: string | null
    conclusion?: string | null
    html_url?: string | null
    run_attempt?: number | null
    updated_at?: string | null
    created_at?: string | null
  }>
}

export function githubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  }
  if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`
  return headers
}

function mapGitHubMergeable(raw: RawGitHubPr): PlatformMergeRequestSummary['mergeableStatus'] {
  if (raw.merged_at || raw.state !== 'open') return 'unknown'
  if (raw.mergeable === true) return 'mergeable'
  if (raw.mergeable === false || raw.mergeable_state === 'dirty') return 'conflicting'
  if (raw.mergeable_state === 'blocked') return 'blocked'
  if (raw.mergeable === null || raw.mergeable_state === 'unknown') return 'checking'
  return 'unknown'
}

function mapGitHubPr(raw: RawGitHubPr): PlatformMergeRequestSummary {
  const isMerged = Boolean(raw.merged_at)
  const state: PlatformMergeRequestSummary['state'] = isMerged ? 'merged' : raw.state === 'open' ? 'open' : 'closed'
  return {
    number: raw.number,
    provider: 'github',
    title: raw.title || `#${raw.number}`,
    state,
    isDraft: Boolean(raw.draft),
    sourceBranch: raw.head?.ref || '',
    targetBranch: raw.base?.ref || '',
    headSha: raw.head?.sha || '',
    baseSha: raw.base?.sha || undefined,
    mergeCommitSha: raw.merge_commit_sha || undefined,
    mergeableStatus: mapGitHubMergeable(raw),
    author: {
      username: raw.user?.login || 'unknown',
      name: raw.user?.name || undefined,
      avatarUrl: raw.user?.avatar_url || undefined,
    },
    mergedBy: raw.merged_by?.login || undefined,
    webUrl: raw.html_url,
    updatedAt: raw.updated_at || '',
    descriptionSnippet: raw.body ? raw.body.trim().slice(0, 240) : undefined,
  }
}

export async function probeGitHubUser(params: { target: PlatformRepoTarget; token?: string; onUnauthorized?: () => void }): Promise<string | undefined> {
  const { target, token, onUnauthorized } = params
  if (!token?.trim()) return undefined
  const user = await guardedPlatformGet<{ login?: string }>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/user`,
    cacheKey: `${target.origin}::gh-user`,
    headers: githubHeaders(token),
    ttlMs: 10 * 60_000,
    secretsToScrub: [token],
    onUnauthorized,
  })
  return user.login || undefined
}

export async function listGitHubPullRequests(params: {
  target: PlatformRepoTarget
  token?: string
  scope?: MrListScope
  state?: 'open' | 'merged' | 'closed' | 'all'
  branch?: string
  query?: string
  username?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformMergeRequestSummary[]> {
  const { target, token, scope = 'open', state = 'open', branch, query, username, forceRefresh, onUnauthorized } = params
  const owner = target.owner || ''
  const repo = target.repo || ''
  if (!owner || !repo) return []

  const apiState = state === 'merged' ? 'closed' : state
  const search = new URLSearchParams({
    state: apiState,
    sort: 'updated',
    direction: 'desc',
    per_page: '30',
  })
  if (scope === 'current' && branch) {
    search.set('head', branch.includes(':') ? branch : `${owner}:${branch}`)
  }

  const rawList = await guardedPlatformGet<RawGitHubPr[]>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?${search.toString()}`,
    cacheKey: `${target.origin}::gh-pulls::${target.repoSlug}::${apiState}::${search.get('head') || 'all'}`,
    headers: githubHeaders(token),
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  })

  let items = (Array.isArray(rawList) ? rawList : []).map(mapGitHubPr)
  if (state === 'merged') {
    items = items.filter((item) => item.state === 'merged')
  }
  if (scope === 'mine' && username) {
    const lower = username.toLowerCase()
    items = items.filter((item) => item.author.username.toLowerCase() === lower)
  }
  if (query?.trim()) {
    const needle = query.trim().toLowerCase()
    items = items.filter(
      (item) => item.title.toLowerCase().includes(needle) || String(item.number) === needle.replace(/^#/, '') || item.sourceBranch.toLowerCase().includes(needle)
    )
  }
  return items
}

export async function getGitHubPullRequestDetail(params: {
  target: PlatformRepoTarget
  token?: string
  number?: number
  commitHash?: string
  branch?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformMergeRequestDetail | null> {
  const { target, token, number, commitHash, branch, forceRefresh, onUnauthorized } = params
  const owner = target.owner || ''
  const repo = target.repo || ''
  if (!owner || !repo) return null

  let resolvedNumber = number
  if (!resolvedNumber && commitHash) {
    const linked = await guardedPlatformGet<RawGitHubPr[]>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(commitHash)}/pulls`,
      cacheKey: `${target.origin}::gh-commit-pulls::${target.repoSlug}::${commitHash}`,
      headers: githubHeaders(token),
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }).catch(() => [])
    if (Array.isArray(linked) && linked.length > 0) {
      resolvedNumber = linked[0].number
    }
  }

  if (!resolvedNumber && branch) {
    const byBranch = await listGitHubPullRequests({
      target,
      token,
      scope: 'current',
      state: 'all',
      branch,
      forceRefresh,
      onUnauthorized,
    })
    if (byBranch.length > 0) {
      resolvedNumber = byBranch[0].number
    }
  }

  if (!resolvedNumber) return null

  const raw = await guardedPlatformGet<RawGitHubPr>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${resolvedNumber}`,
    cacheKey: `${target.origin}::gh-pr::${target.repoSlug}::${resolvedNumber}`,
    headers: githubHeaders(token),
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  })

  const baseSummary = mapGitHubPr(raw)
  const [reviews, checkRuns] = await Promise.all([
    guardedPlatformGet<RawGitHubReview[]>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${resolvedNumber}/reviews?per_page=50`,
      cacheKey: `${target.origin}::gh-pr-reviews::${target.repoSlug}::${resolvedNumber}`,
      headers: githubHeaders(token),
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }).catch(() => []),
    baseSummary.headSha
      ? guardedPlatformGet<RawGitHubCheckRuns>({
          origin: target.origin,
          url: `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(baseSummary.headSha)}/check-runs?per_page=30`,
          cacheKey: `${target.origin}::gh-check-runs::${target.repoSlug}::${baseSummary.headSha}`,
          headers: githubHeaders(token),
          forceRefresh,
          secretsToScrub: [token],
          onUnauthorized,
        }).catch(() => null)
      : Promise.resolve(null),
  ])

  const latestByReviewer = new Map<string, string>()
  for (const r of Array.isArray(reviews) ? reviews : []) {
    const reviewer = r.user?.login
    if (reviewer && r.state && r.state !== 'COMMENTED') {
      latestByReviewer.set(reviewer, r.state)
    }
  }
  const approvedBy = [...latestByReviewer.entries()].filter(([, state]) => state === 'APPROVED').map(([reviewer]) => reviewer)
  const approvedCount = approvedBy.length

  const runs = Array.isArray(checkRuns?.check_runs) ? checkRuns.check_runs : []
  const failedJobs = runs.filter((r) => r.conclusion === 'failure' || r.conclusion === 'timed_out').map((r) => r.name)
  const hasRunning = runs.some((r) => r.status !== 'completed')
  const pipelineStatus: PlatformMergeRequestSummary['pipelineStatus'] = runs.length === 0 ? undefined : failedJobs.length > 0 ? 'failed' : hasRunning ? 'running' : 'success'
  const pipelineWebUrl = runs.find((r) => r.html_url)?.html_url || undefined

  return {
    ...baseSummary,
    approvals: { approved: approvedCount, approvedBy },
    pipelineStatus,
    pipelineWebUrl,
    failedJobs: failedJobs.length > 0 ? failedJobs.slice(0, 6) : undefined,
    description: raw.body?.trim() || undefined,
    diffRefs:
      baseSummary.baseSha && baseSummary.headSha
        ? {
            baseSha: baseSummary.baseSha,
            headSha: baseSummary.headSha,
          }
        : undefined,
  }
}

export async function approveGitHubPullRequest(params: {
  target: PlatformRepoTarget
  number: number
  token?: string
  body?: string
  sha?: string
  onUnauthorized?: () => void
}): Promise<PlatformApprovalResult> {
  const { target, number, token, body, sha, onUnauthorized } = params
  const [slugOwner = '', slugRepo = ''] = (target.repoSlug || '').split('/')
  const owner = target.owner || slugOwner
  const repo = target.repo || slugRepo
  if (!owner || !repo) throw new Error('Invalid GitHub repository target')
  try {
    await guardedPlatformMutate({
      origin: target.origin,
      url: `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/reviews`,
      method: 'POST',
      headers: githubHeaders(token),
      body: {
        event: 'APPROVE',
        ...(body?.trim() ? { body: body.trim() } : {}),
        ...(sha?.trim() ? { commit_id: sha.trim() } : {}),
      },
      secretsToScrub: [token],
      onUnauthorized,
    })
    return { approved: true }
  } finally {
    clearPlatformApiCache(`${target.origin}::gh-pr-reviews::${target.repoSlug}::${number}`)
    clearPlatformApiCache(`${target.origin}::gh-pr::${target.repoSlug}::${number}`)
    clearPlatformApiCache(`${target.origin}::gh-prs::${target.repoSlug}`)
  }
}

const CI_STATUS_PRIORITY: Record<PlatformPipelineStatus, number> = {
  failed: 5,
  running: 4,
  pending: 3,
  canceled: 2,
  success: 1,
}

function mapGitHubWorkflowStatus(status?: string | null, conclusion?: string | null): PlatformPipelineStatus | undefined {
  const cleanStatus = (status || '').toLowerCase()
  const cleanConclusion = (conclusion || '').toLowerCase()
  if (cleanStatus === 'in_progress') return 'running'
  if (cleanStatus === 'queued' || cleanStatus === 'waiting' || cleanStatus === 'requested' || cleanStatus === 'pending') return 'pending'
  if (cleanStatus === 'completed') {
    if (cleanConclusion === 'failure' || cleanConclusion === 'timed_out' || cleanConclusion === 'action_required' || cleanConclusion === 'startup_failure') {
      return 'failed'
    }
    if (cleanConclusion === 'cancelled' || cleanConclusion === 'canceled') return 'canceled'
    if (cleanConclusion === 'success' || cleanConclusion === 'neutral' || cleanConclusion === 'skipped') return 'success'
  }
  return undefined
}

function isActiveWorkflowStatus(status: PlatformPipelineStatus): boolean {
  return status === 'running' || status === 'pending'
}

function shouldReplaceGitHubCi(existing: BranchCiStatusSummary | undefined, next: BranchCiStatusSummary): boolean {
  if (!existing) return true
  // Prefer an active run over an older completed failure when a newer run/re-run is already executing.
  if (isActiveWorkflowStatus(next.status) && !isActiveWorkflowStatus(existing.status) && next.updatedAt >= existing.updatedAt) {
    return true
  }
  if (isActiveWorkflowStatus(existing.status) && !isActiveWorkflowStatus(next.status) && existing.updatedAt >= next.updatedAt) {
    return false
  }
  return CI_STATUS_PRIORITY[next.status] > CI_STATUS_PRIORITY[existing.status]
}

/**
 * Fetches recent repository workflow runs in a single call and aggregates status per branch.
 * For branches with multiple concurrent workflows on the latest head_sha, keeps active runs over older failures and otherwise picks highest severity.
 */
export async function listGitHubBranchCiStatuses(params: {
  target: PlatformRepoTarget
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<{ branches: Record<string, BranchCiStatusSummary>; commits: Record<string, BranchCiStatusSummary> }> {
  const { target, token, forceRefresh, onUnauthorized } = params
  const owner = target.owner || ''
  const repo = target.repo || ''
  if (!owner || !repo) return { branches: {}, commits: {} }

  const raw = await guardedPlatformGet<RawGitHubWorkflowRuns>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?per_page=50`,
    cacheKey: `${target.origin}::gh-branch-ci::${target.repoSlug}`,
    headers: githubHeaders(token),
    ttlMs: 2 * 60_000,
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  })

  const latestShaByBranch = new Map<string, string>()
  const seenWorkflowByBranch = new Map<string, Set<string>>()
  const seenWorkflowByCommit = new Map<string, Set<string>>()
  const byBranch: Record<string, BranchCiStatusSummary> = {}
  const byCommit: Record<string, BranchCiStatusSummary> = {}

  for (const run of Array.isArray(raw?.workflow_runs) ? raw.workflow_runs : []) {
    if (run.event === 'pull_request_target') continue
    const branch = run.head_branch?.trim()
    if (!branch) continue

    const mappedStatus = mapGitHubWorkflowStatus(run.status, run.conclusion)
    if (!mappedStatus) continue

    const sha = run.head_sha?.trim() || ''
    const wfKey = run.workflow_id ? `id:${run.workflow_id}` : `name:${run.name || run.id}`
    const summary: BranchCiStatusSummary = {
      branch,
      provider: 'github',
      status: mappedStatus,
      sha: sha || undefined,
      webUrl: run.html_url || undefined,
      workflowName: run.name || undefined,
      updatedAt: run.updated_at || run.created_at || '',
    }

    const shaKey = sha.toLowerCase()
    if (shaKey) {
      let seenCommitWf = seenWorkflowByCommit.get(shaKey)
      if (!seenCommitWf) {
        seenCommitWf = new Set<string>()
        seenWorkflowByCommit.set(shaKey, seenCommitWf)
      }
      if (!seenCommitWf.has(wfKey)) {
        seenCommitWf.add(wfKey)
        const existingCommit = byCommit[shaKey]
        if (shouldReplaceGitHubCi(existingCommit, summary)) {
          byCommit[shaKey] = summary
        }
      }
    }

    const firstSha = latestShaByBranch.get(branch)
    if (firstSha === undefined) {
      latestShaByBranch.set(branch, sha)
    } else if (sha && firstSha && sha !== firstSha) {
      // Ignore older commits once the latest head commit on this branch is already established
      continue
    }

    let seenWf = seenWorkflowByBranch.get(branch)
    if (!seenWf) {
      seenWf = new Set<string>()
      seenWorkflowByBranch.set(branch, seenWf)
    }
    if (seenWf.has(wfKey)) continue
    seenWf.add(wfKey)

    const existing = byBranch[branch]
    if (shouldReplaceGitHubCi(existing, summary)) {
      byBranch[branch] = summary
    }
  }

  return { branches: byBranch, commits: byCommit }
}
