import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import type { GitBlobSegment } from '@/lib/git/content-segments'
import type { MergeComparisonPerspective } from '@/lib/git/platform-mr-types'
import type { ExecuteRollbackInput, ExecuteRollbackResult, RollbackImpactReport } from '@/lib/git/rollback-types'
import type { GitCommit, GitCommitChanges, GitLogView, GitProjectCatalog, GitProjectView, GitRemoteSource, GitWorktree } from '@/lib/git/types'

export type GitDriverMode = 'edge' | 'local'

export interface ReadLogOptions {
  repo: string
  branch?: string
  ref?: string
  skip?: number
  take?: number
  locate?: string
  /** Include lightweight `hash + parents` topology prefix when locating a detached commit window. */
  includeTopology?: boolean
  /** Return commit graph & refs immediately while deferring heavy worktree/branch-hygiene scans to background hydration. */
  fast?: boolean
  signal?: AbortSignal
  onProgress?: (stage: string) => void
}

export interface SearchLogOptions {
  repo: string
  branch?: string
  ref?: string
  query: string
  limit?: number
}

export interface ReadCommitDiffOptions {
  repo: string
  hash: string
  tree?: boolean
  file?: string
  all?: boolean
  perspective?: MergeComparisonPerspective
  previewBase?: string
  previewHead?: string
}

export interface ReadBlobOptions {
  repo: string
  hash: string
  path: string
  scope?: 'unstaged' | 'staged'
  signal?: AbortSignal
}

export interface ReadBlobBytesResult {
  bytes: Uint8Array
  mimeType: string
}

export interface ReadBlobSegmentOptions extends ReadBlobOptions {
  startLine: number
  maxLines?: number
}

export interface AddProjectPayload {
  pathOrUrl: string
  name?: string
  group?: string
  handle?: FileSystemDirectoryHandle
}

export interface GitDeleteFolderResult {
  catalog: GitProjectCatalog
  removedCount: number
}

export interface AddRemoteProjectOptions {
  importGroup?: boolean
  provider?: 'github' | 'gitlab'
  url: string
  token?: string
  syncAccount?: boolean
  group?: string
  name?: string
}

export interface GitCheckoutOptions {
  create?: boolean
  startPoint?: string
  track?: boolean
}

export interface GitCommitOptions {
  stageAll?: boolean
  amend?: boolean
  noVerify?: boolean
  pushAfter?: boolean
  fixCaseIssues?: boolean
  allowSensitiveCommit?: boolean
  ephemeralCredentialId?: string
}

export interface GitPushOptions {
  remote?: string
  branch?: string
  setUpstream?: boolean
  force?: boolean
  ephemeralCredentialId?: string
}

export interface GitPullOptions {
  remote?: string
  branch?: string
  rebase?: boolean
  ffOnly?: boolean
  ephemeralCredentialId?: string
}

export interface GitFetchOptions {
  remote?: string
  all?: boolean
  prune?: boolean
  ephemeralCredentialId?: string
}

export interface GitStashOptions {
  action: 'save' | 'pop' | 'apply' | 'drop' | 'edit'
  message?: string
  index?: number
  expectedHash?: string
  paths?: string[]
}

export type ProjectGitAction = 'checkout' | 'branch' | 'stage' | 'unstage' | 'commit'

export type GitWriteTarget = {
  action: ProjectGitAction
  paths: string[]
  branch?: string
  oid?: string
}

export type GitWriteSnapshot = {
  head: string
  available: boolean
  staged: string[]
  fingerprint: string
}

export interface IGitDriver {
  readonly mode: GitDriverMode

  /**
   * Invalidate cached repository data or memory handles.
   */
  clearCache?(repo?: string): void

  /**
   * Lightly invalidate mutable log/ref caches before a UI refresh without tearing down pack caches or observers.
   */
  prepareRefresh?(repo?: string): void | Promise<void>

  /**
   * Check if this driver is supported and operational in the current environment
   */
  isAvailable(): Promise<boolean>

  /**
   * Read branches, tags, stashes, and commit DAG history
   */
  readLog(options: ReadLogOptions): Promise<GitLogView>

  /**
   * Search commit history via git log message grep or commit hash
   */
  searchLog?(options: SearchLogOptions): Promise<{ commits: GitCommit[] }>

  /**
   * Read commit file diffs / patch / status
   */
  readCommitDiff(options: ReadCommitDiffOptions): Promise<GitCommitChanges>
  readWriteSnapshot?(repo: string, target: GitWriteTarget): Promise<GitWriteSnapshot>

  /**
   * Read single file blob content at a specific commit hash
   */
  readBlob(options: ReadBlobOptions): Promise<{ content: string; binary: boolean }>
  readBlobBytes?(options: ReadBlobOptions): Promise<ReadBlobBytesResult>
  readBlobSegment?(options: ReadBlobSegmentOptions): Promise<GitBlobSegment>

  /**
   * Switch or checkout branch
   */
  checkoutBranch(repo: string, branch: string, options?: GitCheckoutOptions): Promise<{ ok: boolean; message: string }>

  /**
   * Create new branch
   */
  createBranch(repo: string, branch: string, startPoint?: string, checkout?: boolean): Promise<{ ok: boolean; message: string }>

  /**
   * Delete local or remote branch
   */
  deleteBranch(repo: string, branch: string, force?: boolean, options?: { isRemote?: boolean; remote?: string }): Promise<{ ok: boolean; message: string }>

  /**
   * Rename branch
   */
  renameBranch(repo: string, oldName: string, newName: string): Promise<{ ok: boolean; message: string }>

  /**
   * Merge branch into current branch
   */
  mergeBranch(repo: string, branch: string): Promise<{ ok: boolean; message: string; conflict?: boolean }>
  abortConflict?(repo: string): Promise<{ ok: boolean; message: string; operation?: 'merge' | 'rebase' | 'cherry-pick' | 'revert' }>

  /**
   * Rebase current branch onto target branch
   */
  rebaseBranch(repo: string, branch: string, options?: { abort?: boolean; continue?: boolean }): Promise<{ ok: boolean; message: string; conflict?: boolean }>

  /**
   * Cherry-pick commit into current branch
   */
  cherryPick(repo: string, hash: string, options?: { abort?: boolean; continue?: boolean }): Promise<{ ok: boolean; message: string; conflict?: boolean }>

  /**
   * Commit staged or all changes
   */
  commit(repo: string, message: string, options?: boolean | GitCommitOptions): Promise<{ ok: boolean; message: string; hash?: string }>

  /**
   * Undo last commit (git reset --soft HEAD~1)
   */
  undo(repo: string, soft?: boolean): Promise<{ ok: boolean; message: string; undoneHash?: string }>

  /**
   * Redo previously undone commit
   */
  redo(repo: string, soft?: boolean): Promise<{ ok: boolean; message: string }>

  /**
   * Get previous commit summary and description for amend
   */
  getLastCommit(repo: string): Promise<{ summary: string; description: string }>

  /**
   * Create git diff patch
   */
  createPatch(repo: string, options?: { path?: string; staged?: boolean }): Promise<{ patch: string }>

  /**
   * Add entry to .gitignore
   */
  ignorePattern(repo: string, pattern: string): Promise<{ ok: boolean; message: string }>

  /**
   * Create empty file
   */
  createFile(repo: string, relativePath: string): Promise<{ ok: boolean; message: string }>

  /**
   * Delete file
   */
  deleteFile(repo: string, relativePath: string): Promise<{ ok: boolean; message: string }>

  /**
   * Stage files
   */
  stage(repo: string, files?: string[], all?: boolean): Promise<{ ok: boolean; message: string }>

  /**
   * Normalize / stage case-only filename renames and clear case collisions in the index
   */
  fixCaseIssues?(repo: string, files?: string[]): Promise<{ ok: boolean; message: string; fixedCount?: number }>

  /**
   * Unstage files
   */
  unstage(repo: string, files?: string[], all?: boolean): Promise<{ ok: boolean; message: string }>

  /**
   * Discard file changes in working directory
   */
  discard(repo: string, files?: string[], all?: boolean): Promise<{ ok: boolean; message: string }>

  /**
   * Stage, unstage, or discard a partial unified diff patch (single hunk or line subset)
   */
  applyPatch?(
    repo: string,
    options: { patch: string; mode: 'stage' | 'unstage' | 'discard'; scope?: 'unstaged' | 'staged'; filePath?: string }
  ): Promise<{ ok: boolean; message: string }>

  /**
   * Push commits to remote
   */
  push(repo: string, options?: GitPushOptions): Promise<{ ok: boolean; message: string }>

  /**
   * Pull commits from remote
   */
  pull(repo: string, options?: GitPullOptions): Promise<{ ok: boolean; message: string }>

  /**
   * Fetch from remote
   */
  fetch(repo: string, options?: GitFetchOptions): Promise<{ ok: boolean; message: string }>

  /**
   * Probe rollback impact for a target commit (pure-browser in Edge Batch 1).
   */
  probeRollback?(repo: string, hash: string, files?: string[]): Promise<RollbackImpactReport>

  /**
   * Execute a rollback strategy (Batch 1 Edge supports local_reset and conflict-free safe_revert / isolated_revert_mr).
   */
  executeRollback?(input: ExecuteRollbackInput): Promise<ExecuteRollbackResult>

  /**
   * Get remotes configured for a repository
   */
  getRemotes(repo: string): Promise<GitRemoteSource[]>

  /**
   * Get specific remote URL
   */
  getRemoteUrl(repo: string, remote: string): Promise<string>

  /**
   * Update remote URL
   */
  setRemoteUrl(repo: string, remote: string, url: string): Promise<{ ok: boolean; message: string }>

  /**
   * Rename a remote
   */
  renameRemote(repo: string, oldName: string, newName: string): Promise<{ ok: boolean; message: string }>

  /**
   * Add a remote
   */
  addRemote(repo: string, name: string, url: string, pushUrl?: string): Promise<{ ok: boolean; message: string }>

  /**
   * Remove a remote
   */
  removeRemote(repo: string, remote: string): Promise<{ ok: boolean; message: string }>

  /**
   * Stash operations
   */
  stash(repo: string, options: GitStashOptions): Promise<{ ok: boolean; message: string }>

  /**
   * Get list of registered projects
   */
  getProjects(): Promise<GitProjectCatalog>

  /**
   * Register or associate a local handle or remote project
   */
  addProject(payload: AddProjectPayload): Promise<GitProjectView>

  /**
   * Create a new folder in project switcher
   */
  createFolder(name: string): Promise<GitProjectCatalog>

  /**
   * Rename an existing folder in project switcher
   */
  renameFolder(oldName: string, newName: string): Promise<GitProjectCatalog>

  /**
   * Clear all projects out of a folder (moves to ungrouped)
   */
  clearFolder(name: string): Promise<GitProjectCatalog>

  /**
   * Set custom alias/label for a project
   */
  setProjectLabel(id: string, label: string): Promise<GitProjectCatalog>

  /**
   * Delete a folder and remove all projects under it
   */
  deleteFolder(name: string): Promise<GitDeleteFolderResult>

  /**
   * Move project to another folder / reorder
   */
  moveProject(id: string, group: string, beforeId?: string): Promise<GitProjectCatalog>

  /**
   * Remove a single project from catalog
   */
  removeProject(id: string): Promise<GitProjectCatalog>

  /**
   * Add a remote repository by URL
   */
  addRemoteProject(input: AddRemoteProjectOptions): Promise<GitProjectCatalog>

  /**
   * Add a new worktree
   */
  addWorktree?(repo: string, path: string, branch?: string): Promise<{ ok: boolean; message: string }>

  /**
   * Re-link a moved/renamed linked worktree to a new folder path
   */
  repairWorktree?(repo: string, oldPath: string, newPath: string): Promise<{ ok: boolean; message: string; path?: string }>

  /**
   * Remove a single missing (`prunable`) worktree entry
   */
  removeWorktree?(repo: string, worktreePath: string, options?: { allowActive?: boolean; force?: boolean }): Promise<{ ok: boolean; message: string }>

  /**
   * Prune missing (`prunable`) worktree entries (all when `paths` is omitted, or only selected paths)
   */
  pruneWorktrees?(repo: string, paths?: string[]): Promise<{ ok: boolean; message: string; count?: number }>

  /**
   * Create a git tag
   */
  createTag?(repo: string, tag: string, options?: { target?: string; message?: string }): Promise<{ ok: boolean; message: string }>

  /**
   * Delete a local or remote git tag
   */
  deleteTag?(repo: string, tag: string, options?: { remote?: string }): Promise<{ ok: boolean; message: string }>

  /**
   * Restore a file from a specific commit
   */
  restoreFile?(repo: string, commitHash: string, filePath: string): Promise<{ ok: boolean; message: string }>

  /**
   * Reset current branch to a commit target
   */
  reset?(repo: string, target: string, mode?: 'soft' | 'mixed' | 'hard'): Promise<{ ok: boolean; message: string }>

  /**
   * Revert a specific commit
   */
  revert?(repo: string, commit: string): Promise<{ ok: boolean; message: string }>

  /**
   * Read blame information per line for a file
   */
  readBlame(options: { repo: string; path: string; hash?: string }): Promise<Record<number, GitBlameLine>>

  /**
   * Read commit history for a specific file across renames
   */
  readFileHistory?(options: { repo: string; path: string; ref?: string; limit?: number }): Promise<{ commits: GitCommit[] }>

  /**
   * Detect historical or unresolved merge conflicts across a batch of merge commits
   */
  detectConflictsBatch?(repo: string, commits: Array<{ hash: string; parents: string[] }>, signal?: AbortSignal): Promise<Record<string, MergeConflictRecord>>

  /**
   * Build or read the remerge diff with conflict resolution markers for a merge commit
   */
  readRemergeDiff?(repo: string, hash: string, path?: string): Promise<{ diff: string; files: string[]; record: MergeConflictRecord | null }>

  /**
   * Subscribe to external repository or working-tree file changes when supported by the driver
   */
  subscribeRepoChanges?(repo: string, onChange: (event: GitRepoChangeEvent) => void, onObserverStatus?: (active: boolean) => void): () => void
}

export interface GitRepoChangeEvent {
  paths: string[]
  metadataChanged: boolean
  worktree?: GitWorktree | null
}

export interface GitBlameLine {
  line: number
  hash: string
  author: string
  authorMail: string
  date: string
  summary: string
}

/** Notify worktree subscribers (commit panel and open diff viewer) after staging, unstaging, or discarding changes. */
export function dispatchWorktreeChanged(repo: string, paths?: string[]): void {
  if (typeof window === 'undefined' || !repo) return
  window.dispatchEvent(
    new CustomEvent('yggit:worktree_changed', {
      detail: { repo, paths: paths ?? [], metadataChanged: true },
    })
  )
}
