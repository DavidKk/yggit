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

export type PlatformPipelineStatus = 'success' | 'failed' | 'running' | 'pending' | 'canceled'

export interface BranchCiStatusSummary {
  branch: string
  provider: PlatformProvider
  status: PlatformPipelineStatus
  sha?: string
  webUrl?: string
  workflowName?: string
  updatedAt: string
}

export interface PlatformMergeRequestSummary {
  /** GitHub PR number or GitLab MR iid */
  number: number
  provider: PlatformProvider
  /** Optional local git remote alias & URL this item originated from (multi-remote repos). */
  remoteName?: string
  remoteUrl?: string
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
  pipelineStatus?: PlatformPipelineStatus
  pipelineWebUrl?: string
  failedJobs?: string[]
  approvals?: { approved: number; required?: number; approvedBy?: string[] }
  author: { username: string; name?: string; avatarUrl?: string }
  mergedBy?: string
  webUrl: string
  updatedAt: string
  descriptionSnippet?: string
}

export interface PlatformDiffRefs {
  baseSha: string
  headSha: string
  startSha?: string
}

export type ReviewCommentSide = 'source' | 'target'

export interface PlatformReviewPosition {
  filePath: string
  oldPath?: string
  newLine?: number
  oldLine?: number
  side: ReviewCommentSide
  outdated: boolean
}

export interface PlatformReviewNote {
  id: string
  author: { username: string; name?: string; avatarUrl?: string }
  body: string
  createdAt: string
  updatedAt?: string
  system?: boolean
  webUrl?: string
}

export interface PlatformReviewThread {
  id: string
  provider: PlatformProvider
  kind: 'inline' | 'general' | 'review'
  reviewState?: string
  resolved?: boolean
  resolvable?: boolean
  canReply: boolean
  position?: PlatformReviewPosition
  notes: PlatformReviewNote[]
}

export interface PlatformReviewCommentCollection {
  diffRefs?: PlatformDiffRefs
  threads: PlatformReviewThread[]
}

export interface PlatformApprovalResult {
  approved: boolean
  approvals?: { approved: number; required?: number; approvedBy?: string[] }
}

export interface CreateMrCommentInput {
  body: string
  replyToThreadId?: string
  position?: {
    filePath: string
    oldPath?: string
    line: number
    oldLine?: number
    newLine?: number
    side: ReviewCommentSide
    diffRefs?: PlatformDiffRefs
  }
}

export interface PlatformMergeRequestDetail extends PlatformMergeRequestSummary {
  description?: string
  diffRefs?: PlatformDiffRefs
  /** Local read-only virtual merge conflict preview files when local refs resolve. */
  previewConflictFiles?: string[]
  previewConflictFileCounts?: Record<string, number | null>
  previewMergeBase?: string
  previewSourceTip?: string
  previewTargetTip?: string
}

export interface PlatformProtectedBranchRule {
  /** Exact branch name or wildcard pattern (e.g. `main`, `release/*`). */
  pattern: string
  allowForcePush?: boolean
  pushAccessSummary?: string
  mergeAccessSummary?: string
}

export interface PlatformBranchGovernance {
  provider: PlatformProvider
  defaultBranch?: string
  /** Exact protected branch names returned by hosting APIs (GitHub/GitLab). */
  protectedBranches: string[]
  /** Protected branch rules (including GitLab wildcard patterns like `release/*`). */
  protectedRules: PlatformProtectedBranchRule[]
  fetchedAt: number
}
