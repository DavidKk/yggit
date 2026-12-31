import type { GitCaseIssue, GitCaseIssueKind } from './case-sensitivity'
import type { MergeComparisonPerspective } from './platform-mr-types'

export type BranchMark = {
  direction: string
  destination: string
}

export interface GitAbandonmentMetrics {
  /** True when `git cherry` shows all unmerged commits are patch-equivalent on primary. */
  cherryEquivalent?: boolean
  /** Number of commits on primary touching the same files since base. */
  scopedCommitsBehind?: number
  /** Number of modified files that no longer exist on primary. */
  deletedTouchedFiles?: number
  /** Total modified files evaluated against primary. */
  totalTouchedFiles?: number
  /** Estimated conflict count from `git merge-tree --write-tree`. */
  mergeConflicts?: number
}

export type GitBranch = {
  name: string
  upstream: string
  current: boolean
  tip: string
  ahead?: number
  behind?: number
  gone?: boolean
  mergedIntoPrimary?: boolean
  aheadPrimary?: number
  behindPrimary?: number
  abandonment?: GitAbandonmentMetrics
  author?: string
  authorEmail?: string
  date?: string
}

export interface GitCommitAttribution {
  kind: 'human' | 'agent'
  agentName?: string
  taskRef?: string
  coAuthors?: string[]
}

export type GitCommit = {
  hash: string
  short: string
  parents: string[]
  author: string
  authorEmail?: string
  authorAvatarUrl?: string
  committer?: string
  committerEmail?: string
  committerAvatarUrl?: string
  mrRef?: string
  attribution?: GitCommitAttribution
  date: string
  refs: string[]
  subject: string
}

/** Synthetic selection id for the dirty working tree row (`// 工作区`). */
export const GIT_WORKTREE_HASH = 'WORKTREE'

export const GIT_WORKTREE_COMMIT: GitCommit = {
  hash: GIT_WORKTREE_HASH,
  short: 'WT',
  parents: [],
  author: '',
  date: '',
  refs: [],
  subject: '工作区',
}

export type GitWorktree = {
  files: number
  insertions: number
  deletions: number
  addedFiles?: number
  deletedFiles?: number
  modifiedFiles?: number
}

export type GitRemoteBranch = {
  name: string
  remote: string
  branch: string
  tip: string
  author?: string
  date?: string
}

/** Lightweight remote probe (`git ls-remote`) vs local tracking refs — no fetch. */
export type GitRemoteProbe = {
  remote: string
  branch: string
  name: string
  localTip: string
  remoteTip: string
  status: 'ahead' | 'new'
}

export type GitRemoteCheck = {
  checkedAt: string
  remotes: string[]
  updates: GitRemoteProbe[]
  errors: Array<{ remote: string; message: string }>
}

export type GitTag = {
  name: string
  tip: string
}

export type GitStash = {
  name: string
  hash: string
  /** First parent — HEAD at stash time (empty if unknown). */
  base: string
  date: string
  subject: string
  /** True when the stash source branch has already been merged into the primary branch. */
  sourceBranchMerged?: boolean
  /** Number of commits on the primary branch (or HEAD) ahead of `stash.base`. */
  commitsBehind?: number
  /** Deeper abandonment signals for >90d stashes. */
  abandonment?: GitAbandonmentMetrics
}

/** Synthetic commit so stash selection reuses the commit panel. */
export function gitStashAsCommit(stash: GitStash): GitCommit {
  return {
    hash: stash.hash,
    short: stash.hash.slice(0, 7),
    parents: stash.base ? [stash.base] : [],
    author: '',
    date: stash.date,
    refs: [stash.name],
    subject: stash.subject || stash.name,
  }
}

export type GitWorktreeEntry = {
  path: string
  head: string
  branch: string
  current: boolean
  detached?: boolean
  bare?: boolean
  locked?: boolean
  prunable?: boolean
  prunableReason?: string
  /** True when the worktree directory contains uncommitted or untracked changes. */
  dirty?: boolean
  /** Number of dirty/untracked entries reported by `git status --porcelain`. */
  dirtyCount?: number
}

export type GitSubmodule = {
  path: string
  repo: string
  hash: string
  describe: string
}

export type GitSelection =
  | { kind: 'all' }
  | { kind: 'local'; name: string }
  | { kind: 'remote'; name: string }
  | { kind: 'tag'; name: string }
  | { kind: 'stash'; name: string }
  | { kind: 'worktree'; path: string }

export type RepoSensitiveFinding = {
  scope: 'dirty' | 'unpushed' | 'unpushed_message'
  branch: string
  filePath: string
  commitHash?: string
  reason: string
  severity: 'blocking' | 'warning'
}

export type GitLogView = {
  repo: string
  displayPath: string
  remoteUrl?: string
  remoteKey?: string
  head: string
  headOid?: string
  branch: string
  primaryBranch?: string
  branches: GitBranch[]
  remotes: GitRemoteBranch[]
  remoteSources?: GitRemoteSource[]
  tags: GitTag[]
  stashes: GitStash[]
  worktrees: GitWorktreeEntry[]
  submodules: GitSubmodule[]
  commits: GitCommit[]
  hasMore: boolean
  hasPrev?: boolean
  startIndex?: number
  locatedIndex?: number
  marks: Record<string, BranchMark>
  worktree: GitWorktree | null
  gitUser?: { name?: string; email?: string }
  /** True when returned from a fast-first-paint query before background worktree/hygiene enrichment completes. */
  dehydrated?: boolean
  /** True when viewing a remote repository directly via allowlisted REST API (no local checkout attached). */
  readOnlyRemote?: boolean
  /** Optional concise repository description extracted from platform metadata, manifest, or README. */
  repoDescription?: string
  sensitiveFindings?: RepoSensitiveFinding[]
  caseIssues?: GitCaseIssue[]
}

export type GitFileChange = {
  status: string
  path: string
  oldPath: string
  staged?: boolean
  unstaged?: boolean
  conflict?: boolean
  caseIssue?: GitCaseIssueKind
}

export type GitCommitChanges = {
  hash: string
  files: GitFileChange[]
  patch: string
  unstagedPatch?: string
  stagedPatch?: string
  stagedContent?: string
  stagedContentMissing?: boolean
  truncated: boolean
  content?: string
  contentMissing?: boolean
  contentBinary?: boolean
  contentTruncated?: boolean
  firstParentEmpty?: boolean
  caseIssues?: GitCaseIssue[]
  /** Active merge comparison perspective when inspecting a merge commit or MR preview. */
  perspective?: MergeComparisonPerspective
  /** Common ancestor SHA computed via merge-base for 2-parent merges / MR previews. */
  mergeBaseHash?: string
  /** Files modified on BOTH sides relative to mergeBase (cross-branch semantic risk). */
  bothTouchedFiles?: string[]
  /** Commits reachable from target/head but not from base (`mergeBase..head`). */
  aheadCount?: number
  /** Commits reachable from base but not from target/head (`mergeBase..base`). */
  behindCount?: number
}

/** Custom folder name in the project switcher (filesystem-style groups). */
export type GitProjectGroup = string

export type GitProjectHost = 'gitlab' | 'github' | 'local'

export type GitRemoteSource = {
  name: string
  url: string
  isPrivate?: boolean
}

export type GitProjectView = {
  id: string
  name: string
  label?: string
  description?: string
  group: GitProjectGroup
  host: GitProjectHost
  localPath: string
  canonicalLocalPath?: string
  httpsUrl: string
  local: boolean
  remote: boolean
  authorized: boolean
  remotes?: GitRemoteSource[]
}

export type GitProjectCatalog = {
  projects: GitProjectView[]
  folders: string[]
}
