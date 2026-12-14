export type RollbackStrategyId = 'safe_revert' | 'isolated_revert_mr' | 'cherry_pick_rebuild' | 'file_3way_revert' | 'local_reset'

export type CherryPickRebuildExportMode = 'new_branch' | 'tree_sync_branch'

export interface SubsequentTouchCommit {
  hash: string
  shortHash: string
  subject: string
  author: string
  date: string
  overlappingFiles: string[]
}

export interface RevertedMergeLossWarning {
  /** Revert commit in target branch history that cancelled earlier source branch work. */
  revertCommitHash: string
  revertCommitSubject: string
  affectedSourceCommits: Array<{ hash: string; shortHash: string; subject: string }>
}

export type RollbackDefectCode =
  | 'SEMANTIC_DEPENDENCY_RISK'
  | 'REMERGE_SILENT_DROP_RISK'
  | 'OVERWRITES_SUBSEQUENT_COMMITS'
  | 'CHERRY_PICK_QUEUE_LARGE'
  | 'REQUIRES_TREE_SYNC_NOT_PLAIN_MERGE'
  | 'PARTIAL_FILE_INCONSISTENCY'
  | 'BEHIND_UPSTREAM'
  | 'PREDICTED_CONFLICTS'
  | 'NOT_ON_CURRENT_BRANCH'

export interface RollbackStrategyDefect {
  severity: 'info' | 'warn' | 'danger'
  code: RollbackDefectCode
  summaryKey: string
  params?: Record<string, string | number>
}

export interface RollbackStrategyAssessment {
  strategy: RollbackStrategyId
  available: boolean
  recommended: boolean
  disabledReasonKey?: string
  predictedConflictFiles: string[]
  /** Commits in `target..HEAD` that would be removed from branch history (e.g. `local_reset`). */
  erasedCommits: SubsequentTouchCommit[]
  defects: RollbackStrategyDefect[]
}

export interface CherryPickQueueCandidate {
  hash: string
  shortHash: string
  subject: string
  author: string
  date: string
  isMerge: boolean
  selectedByDefault: boolean
}

export interface RollbackImpactReport {
  repo: string
  branch: string
  headOid: string
  targetCommit: {
    hash: string
    shortHash: string
    subject: string
    author: string
    parents: string[]
    isMerge: boolean
    files: string[]
  }
  pushedToRemote: boolean
  behindRemoteCount: number
  isTargetBranchProtectedHint: boolean
  isOnCurrentBranch?: boolean
  subsequentCommitCount: number
  /** Subsequent commits touching the same files as `targetCommit`. */
  subsequentTouchingCommits: SubsequentTouchCommit[]
  /** Candidate queue for `cherry_pick_rebuild`: `(target..HEAD]` in chronological order. */
  cherryPickQueue: CherryPickQueueCandidate[]
  assessments: Record<RollbackStrategyId, RollbackStrategyAssessment>
  recommendedStrategy: RollbackStrategyId
}

export interface RollbackSessionState {
  id: string
  repo: string
  strategy: RollbackStrategyId
  targetHash: string
  sourceBranch: string
  originalHeadOid: string
  workBranch?: string
  worktreePath?: string
  exportMode?: CherryPickRebuildExportMode
  queue: string[]
  completedHashes: string[]
  currentHash?: string
  status: 'running' | 'paused_conflict' | 'completed' | 'aborted'
  conflictFiles?: string[]
  message?: string
  createdBranch?: string
  updatedAt: number
}

export interface ExecuteRollbackInput {
  repo: string
  hash?: string
  strategy?: RollbackStrategyId
  action?: 'start' | 'continue' | 'abort'
  sessionId?: string
  includeCommits?: string[]
  exportMode?: CherryPickRebuildExportMode
  files?: string[]
  resetMode?: 'soft' | 'mixed'
  baseRef?: string
}

export interface ExecuteRollbackResult {
  ok: boolean
  paused?: boolean
  conflictFiles?: string[]
  session?: RollbackSessionState | null
  createdBranch?: string
  commitHash?: string
  message: string
}
