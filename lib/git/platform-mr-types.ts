export type PlatformProvider = 'github' | 'gitlab'

export type MrListScope = 'current' | 'mine' | 'open'

export type MergeComparisonPerspective = 'merge-result' | 'source-intent' | 'target-concurrent' | 'remerge-3way'

export interface PlatformRepoTarget {
  provider: PlatformProvider
  host: string
  origin: string
  apiBaseUrl: string
  repoSlug: string
  /** GitHub owner/repo split when provider === 'github'. */
  owner?: string
  repo?: string
}

export type PlatformAuthStatus =
  | {
      state: 'ready'
      provider: PlatformProvider
      host: string
      apiBaseUrl: string
      repoSlug: string
      username?: string
    }
  | {
      state: 'unauthenticated'
      provider: PlatformProvider
      host: string
      apiBaseUrl: string
      repoSlug: string
    }
  | {
      state: 'rate_limited'
      provider: PlatformProvider
      host: string
      retryAfterSec: number
      resetAt: number
    }
  | {
      state: 'unsupported'
      reason: 'local_only' | 'unknown_remote'
    }

export interface PlatformMergeRequestSummary {
  /** GitHub PR number or GitLab MR iid */
  number: number
  provider: PlatformProvider
  title: string
  state: 'open' | 'merged' | 'closed'
  isDraft: boolean
  sourceBranch: string
  targetBranch: string
  /** Head commit SHA on the platform source branch (used for tip consistency guard). */
  headSha: string
  baseSha?: string
  mergeCommitSha?: string
  squashCommitSha?: string
  mergeMethod?: 'merge' | 'squash' | 'rebase'
  mergeableStatus: 'mergeable' | 'conflicting' | 'checking' | 'blocked' | 'unknown'
  pipelineStatus?: 'success' | 'failed' | 'running' | 'pending' | 'canceled'
  pipelineWebUrl?: string
  failedJobs?: string[]
  approvals?: { approved: number; required?: number }
  author: { username: string; name?: string; avatarUrl?: string }
  mergedBy?: string
  webUrl: string
  updatedAt: string
  descriptionSnippet?: string
}

export interface PlatformMergeRequestDetail extends PlatformMergeRequestSummary {
  description?: string
  /** Local read-only virtual merge conflict preview files when local refs resolve. */
  previewConflictFiles?: string[]
  previewConflictFileCounts?: Record<string, number | null>
  previewMergeBase?: string
  previewSourceTip?: string
  previewTargetTip?: string
}
