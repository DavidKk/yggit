import type { IGitDriver } from './driver/types'
import { getStashIgnoreKey, type RepoHygieneIgnore } from './hygiene-ignore'
import type { GitAbandonmentMetrics, GitBranch, GitRemoteBranch, GitStash, GitWorktreeEntry } from './types'

export const STALE_STASH_AGE_DAYS = 90
export const STALE_STASH_MIN_COMMITS_BEHIND = 15
export const STALE_BRANCH_AGE_DAYS = 90
export const STALE_BRANCH_DIVERGED_MIN_AGE_DAYS = 60
export const STALE_BRANCH_GONE_MIN_AGE_DAYS = 14
export const STALE_BRANCH_MIN_COMMIT_DIFF = 15
export const STALE_BRANCH_2M_MIN_COMMIT_DIFF = 25

const DAY_MS = 86_400_000
const PROTECTED_PRIMARY_BRANCHES = new Set(['master', 'main', 'develop'])

export type CleanableCategory = 'merged' | 'abandoned'
export type CleanableStashReason = 'merged_branch' | 'stale_age'
export type AbandonmentReason = 'cherry_equivalent' | 'remote_gone' | 'stale_diverged' | 'scoped_behind' | 'touched_files_deleted' | 'merge_conflicts'

export interface CleanableStashItem {
  stash: GitStash
  index: number
  label: string
  category: CleanableCategory
  sourceBranch: string | null
  ageDays: number | null
  commitsBehind: number | null
  sourceBranchMerged: boolean
  isStaleAge: boolean
  reasons: CleanableStashReason[]
  abandonmentReasons: AbandonmentReason[]
  abandonment?: GitAbandonmentMetrics
}

export interface StaleDivergedBranchItem {
  branch: GitBranch
  ageDays: number
  aheadPrimary: number
  behindPrimary: number
  totalCommitDiff: number
  abandonmentReasons: AbandonmentReason[]
}

export interface CleanableWorktreeItem {
  worktree: GitWorktreeEntry
  category: CleanableCategory
  prunable: boolean
  branch?: GitBranch
  ageDays: number | null
  aheadPrimary: number
  behindPrimary: number
  abandonmentReasons: AbandonmentReason[]
}

export function isProtectedPrimaryBranchName(branchName: string, primaryBranch?: string): boolean {
  const normalized = branchName.trim().toLowerCase()
  if (!normalized) return false
  if (PROTECTED_PRIMARY_BRANCHES.has(normalized)) return true
  if (primaryBranch) {
    const cleanPrimary = primaryBranch
      .replace(/^origin\//, '')
      .trim()
      .toLowerCase()
    if (cleanPrimary && normalized === cleanPrimary) return true
  }
  return false
}

export function resolvePrimaryBranchName(branches: GitBranch[], remotes: GitRemoteBranch[] = []): string | undefined {
  return (
    branches.find((b) => b.name === 'main')?.name ||
    branches.find((b) => b.name === 'master')?.name ||
    remotes.find((r) => r.name === 'origin/main')?.name ||
    remotes.find((r) => r.name === 'origin/master')?.name
  )
}

export function extractStashSourceBranch(subject?: string): string | null {
  const match = /^(?:WIP on|On|auto-stash(?:ed)? on)\s+([^:\s]+):/i.exec((subject || '').trim())
  return match?.[1] || null
}

export function condenseStashSubject(subject: string | undefined, sourceBranch?: string | null, fallbackId = ''): string {
  const raw = (subject || '').trim()
  if (!raw) return sourceBranch || fallbackId
  let text = raw
  for (let i = 0; i < 2; i += 1) {
    const stripped = text.replace(/^(?:WIP on|On|auto-stash(?:ed)? on)\s+[^:\s]+:\s*/i, '').trim()
    if (!stripped || stripped === text) break
    text = stripped
  }
  const wipOnly = /^(?:WIP on|On)\s+(.+)$/i.exec(text)
  const concise = wipOnly ? wipOnly[1].trim() : text
  const finalLabel = concise || sourceBranch || raw || fallbackId
  return finalLabel.length <= 64 ? finalLabel : `${finalLabel.slice(0, 64)}...`
}

export function computeAgeDays(dateValue?: string, nowMs = Date.now()): number | null {
  if (!dateValue) return null
  const parsed = Date.parse(dateValue)
  if (!Number.isFinite(parsed)) return null
  return Math.max(0, Math.floor((nowMs - parsed) / DAY_MS))
}

function collectAbandonmentReasons(metrics?: GitAbandonmentMetrics): AbandonmentReason[] {
  const reasons: AbandonmentReason[] = []
  if (!metrics) return reasons
  if (metrics.cherryEquivalent) reasons.push('cherry_equivalent')
  if (typeof metrics.scopedCommitsBehind === 'number' && metrics.scopedCommitsBehind >= STALE_STASH_MIN_COMMITS_BEHIND) {
    reasons.push('scoped_behind')
  }
  if (typeof metrics.deletedTouchedFiles === 'number' && metrics.deletedTouchedFiles > 0) {
    reasons.push('touched_files_deleted')
  }
  if (typeof metrics.mergeConflicts === 'number' && metrics.mergeConflicts > 0) {
    reasons.push('merge_conflicts')
  }
  return reasons
}

/**
 * Identifies local branches already merged into the primary branch, excluding
 * protected primary branches, current HEAD, active non-prunable worktrees, and ignored exceptions.
 */
export function selectCleanableMergedBranches(params: { branches: GitBranch[]; worktrees?: GitWorktreeEntry[]; ignored?: RepoHygieneIgnore }): GitBranch[] {
  const activeWtBranches = new Set((params.worktrees || []).filter((entry) => !entry.bare && !entry.prunable && entry.branch).map((entry) => entry.branch))
  const ignoredSet = new Set(params.ignored?.branches || [])
  return params.branches.filter((branch) => Boolean(branch.mergedIntoPrimary) && !branch.current && !activeWtBranches.has(branch.name) && !ignoredSet.has(branch.name))
}

/**
 * Evaluates stashes eligible for cleanup: either created on a branch already merged
 * into the repository primary branch, OR older than 3 months (90 days) while the repo
 * has also advanced by at least `STALE_STASH_MIN_COMMITS_BEHIND` commits.
 */
export function evaluateCleanableStashes(params: {
  stashes: GitStash[]
  branches?: GitBranch[]
  primaryBranch?: string
  ignored?: RepoHygieneIgnore
  nowMs?: number
}): CleanableStashItem[] {
  const { stashes, branches = [], primaryBranch, ignored, nowMs = Date.now() } = params
  const mergedLocalBranches = new Set(branches.filter((b) => Boolean(b.mergedIntoPrimary)).map((b) => b.name))
  const ignoredSet = new Set(ignored?.stashes || [])
  const items: CleanableStashItem[] = []

  for (const stash of stashes) {
    if (ignoredSet.has(getStashIgnoreKey(stash)) || ignoredSet.has(stash.name)) continue
    const idMatch = /^stash@\{(\d+)\}$/.exec(stash.name)
    if (!idMatch) continue
    const index = Number(idMatch[1])
    const ageDays = computeAgeDays(stash.date, nowMs)
    const commitsBehind = typeof stash.commitsBehind === 'number' && Number.isFinite(stash.commitsBehind) ? Math.max(0, stash.commitsBehind) : null
    const sourceBranch = extractStashSourceBranch(stash.subject)
    const nonProtectedSource = Boolean(sourceBranch && !isProtectedPrimaryBranchName(sourceBranch, primaryBranch))
    const sourceBranchMerged = Boolean(stash.sourceBranchMerged) || Boolean(nonProtectedSource && sourceBranch && mergedLocalBranches.has(sourceBranch))
    const isStaleAge = typeof ageDays === 'number' && ageDays >= STALE_STASH_AGE_DAYS && commitsBehind !== null && commitsBehind >= STALE_STASH_MIN_COMMITS_BEHIND

    if (!sourceBranchMerged && !isStaleAge) continue
    const reasons: CleanableStashReason[] = []
    if (sourceBranchMerged) reasons.push('merged_branch')
    if (isStaleAge) reasons.push('stale_age')

    const abandonmentReasons = collectAbandonmentReasons(stash.abandonment)
    if (isStaleAge && !abandonmentReasons.includes('stale_diverged')) {
      abandonmentReasons.unshift('stale_diverged')
    }

    items.push({
      stash,
      index,
      label: condenseStashSubject(stash.subject, sourceBranch, stash.name),
      category: sourceBranchMerged ? 'merged' : 'abandoned',
      sourceBranch,
      ageDays,
      commitsBehind,
      sourceBranchMerged,
      isStaleAge,
      reasons,
      abandonmentReasons,
      ...(stash.abandonment ? { abandonment: stash.abandonment } : {}),
    })
  }

  return items
}

/**
 * Evaluates unmerged local branches judged abandoned via:
 * - patch-equivalence with primary (`git cherry` all `-`), OR
 * - deleted remote upstream (`gone`) with no unique commits or aged >= 14d, OR
 * - long inactivity (>= 2-3 months) AND large primary divergence (>= 15-25 commits).
 */
export function evaluateStaleDivergedBranches(params: {
  branches: GitBranch[]
  worktrees?: GitWorktreeEntry[]
  primaryBranch?: string
  excludeCurrent?: boolean
  excludeActiveWorktrees?: boolean
  ignored?: RepoHygieneIgnore
  nowMs?: number
}): StaleDivergedBranchItem[] {
  const { branches, worktrees = [], primaryBranch, excludeCurrent = true, excludeActiveWorktrees = true, ignored, nowMs = Date.now() } = params
  const activeWtBranches = new Set(worktrees.filter((entry) => !entry.bare && !entry.prunable && entry.branch).map((entry) => entry.branch))
  const ignoredSet = new Set(ignored?.branches || [])
  const candidates: StaleDivergedBranchItem[] = []

  for (const branch of branches) {
    if (branch.name.startsWith('origin/')) continue
    if (branch.mergedIntoPrimary) continue
    if (ignoredSet.has(branch.name)) continue
    if (excludeCurrent && branch.current) continue
    if (!excludeCurrent && branch.current && isProtectedPrimaryBranchName(branch.name, primaryBranch)) continue
    if (excludeActiveWorktrees && activeWtBranches.has(branch.name)) continue
    if (isProtectedPrimaryBranchName(branch.name, primaryBranch)) continue

    const ageDays = computeAgeDays(branch.date, nowMs)
    const hasPrimaryDistance = typeof branch.aheadPrimary === 'number' || typeof branch.behindPrimary === 'number'
    const aheadPrimary = Math.max(0, branch.aheadPrimary ?? 0)
    const behindPrimary = Math.max(0, branch.behindPrimary ?? 0)
    const totalCommitDiff = aheadPrimary + behindPrimary

    const reasons = collectAbandonmentReasons(branch.abandonment)
    const isCherryMerged = Boolean(branch.abandonment?.cherryEquivalent)
    const isRemoteGoneAbandoned = Boolean(branch.gone) && ((ageDays !== null && ageDays >= STALE_BRANCH_GONE_MIN_AGE_DAYS) || (hasPrimaryDistance && aheadPrimary === 0))
    if (isRemoteGoneAbandoned) {
      reasons.unshift('remote_gone')
    }

    const meetsStaleDivergence =
      ageDays !== null &&
      ageDays >= STALE_BRANCH_DIVERGED_MIN_AGE_DAYS &&
      hasPrimaryDistance &&
      totalCommitDiff >= (ageDays >= STALE_BRANCH_AGE_DAYS ? STALE_BRANCH_MIN_COMMIT_DIFF : STALE_BRANCH_2M_MIN_COMMIT_DIFF)

    if (meetsStaleDivergence) {
      reasons.push('stale_diverged')
    }

    if (!isCherryMerged && !isRemoteGoneAbandoned && !meetsStaleDivergence) continue

    candidates.push({
      branch,
      ageDays: ageDays ?? 0,
      aheadPrimary,
      behindPrimary,
      totalCommitDiff,
      abandonmentReasons: reasons,
    })
  }

  return candidates.sort((a, b) => b.totalCommitDiff - a.totalCommitDiff || b.ageDays - a.ageDays)
}

/**
 * Returns non-current, non-bare worktrees currently checked out on `branchName`.
 */
export function findLinkedWorktreesForBranch(worktrees: GitWorktreeEntry[] | undefined, branchName: string): GitWorktreeEntry[] {
  if (!worktrees || !branchName) return []
  return worktrees.filter((entry) => !entry.current && !entry.bare && entry.branch === branchName)
}

/**
 * Cleans up linked worktrees (pruning missing ones and force-removing active linked ones)
 * prior to deleting their local branch so Git does not reject the branch deletion.
 */
export async function cleanLinkedWorktreesForBranch(params: {
  driver: {
    pruneWorktrees?: (repo: string, paths?: string[]) => Promise<{ ok: boolean; message: string; count?: number }>
    removeWorktree?: (repo: string, worktreePath: string, options?: { allowActive?: boolean; force?: boolean }) => Promise<{ ok: boolean; message: string }>
  }
  repo: string
  worktrees: GitWorktreeEntry[]
  force?: boolean
}): Promise<void> {
  const { driver, repo, worktrees, force = true } = params
  const prunablePaths = worktrees.filter((wt) => Boolean(wt.prunable)).map((wt) => wt.path)
  if (prunablePaths.length > 0 && driver.pruneWorktrees) {
    const res = await driver.pruneWorktrees(repo, prunablePaths)
    if (res && res.ok === false) throw new Error(res.message || 'Failed to prune worktree')
  }
  for (const wt of worktrees.filter((entry) => !entry.prunable)) {
    if (!driver.removeWorktree) continue
    const res = await driver.removeWorktree(repo, wt.path, { allowActive: true, force })
    if (res && res.ok === false) throw new Error(res.message || `Failed to remove worktree ${wt.path}`)
  }
}

/**
 * Cleans up the single local branch checked out by a worktree if present, unprotected, and non-current.
 */
export function findLinkedLocalBranchForWorktree(params: { branches: GitBranch[] | undefined; branchName?: string; primaryBranch?: string }): GitBranch | undefined {
  const { branches, branchName, primaryBranch } = params
  if (!branches || !branchName || isProtectedPrimaryBranchName(branchName, primaryBranch)) return undefined
  const found = branches.find((b) => b.name === branchName)
  if (!found || found.current) return undefined
  return found
}

/**
 * Evaluates cleanable non-current, non-bare worktrees in two categories:
 * - `'merged'`: bound branch is already merged into the primary branch
 * - `'abandoned'`: worktree directory is missing on disk (`prunable`) OR bound branch is judged abandoned.
 */
export function evaluateCleanableWorktrees(params: {
  worktrees: GitWorktreeEntry[]
  branches: GitBranch[]
  primaryBranch?: string
  ignored?: RepoHygieneIgnore
  nowMs?: number
}): CleanableWorktreeItem[] {
  const { worktrees, branches, primaryBranch, ignored, nowMs = Date.now() } = params
  const ignoredSet = new Set(ignored?.worktrees || [])
  const branchMap = new Map(branches.map((b) => [b.name, b]))
  const abandonedBranches = new Map(
    evaluateStaleDivergedBranches({
      branches,
      worktrees,
      primaryBranch,
      excludeCurrent: true,
      excludeActiveWorktrees: false,
      nowMs,
    }).map((item) => [item.branch.name, item])
  )

  const items: CleanableWorktreeItem[] = []
  for (const wt of worktrees) {
    if (wt.current || wt.bare) continue
    if (ignoredSet.has(wt.path)) continue
    const linkedBranch = wt.branch ? branchMap.get(wt.branch) : undefined

    if (wt.prunable) {
      items.push({
        worktree: wt,
        category: 'abandoned',
        prunable: true,
        branch: linkedBranch,
        ageDays: linkedBranch ? computeAgeDays(linkedBranch.date, nowMs) : null,
        aheadPrimary: linkedBranch?.aheadPrimary ?? 0,
        behindPrimary: linkedBranch?.behindPrimary ?? 0,
        abandonmentReasons: [],
      })
      continue
    }

    // Active worktrees with uncommitted or untracked files are still in progress, even if HEAD is an ancestor of primary.
    if (wt.dirty) continue

    if (linkedBranch?.mergedIntoPrimary && !isProtectedPrimaryBranchName(linkedBranch.name, primaryBranch)) {
      items.push({
        worktree: wt,
        category: 'merged',
        prunable: false,
        branch: linkedBranch,
        ageDays: computeAgeDays(linkedBranch.date, nowMs),
        aheadPrimary: linkedBranch.aheadPrimary ?? 0,
        behindPrimary: linkedBranch.behindPrimary ?? 0,
        abandonmentReasons: [],
      })
      continue
    }

    const abandoned = wt.branch ? abandonedBranches.get(wt.branch) : undefined
    if (abandoned) {
      items.push({
        worktree: wt,
        category: 'abandoned',
        prunable: false,
        branch: linkedBranch,
        ageDays: abandoned.ageDays,
        aheadPrimary: abandoned.aheadPrimary,
        behindPrimary: abandoned.behindPrimary,
        abandonmentReasons: abandoned.abandonmentReasons,
      })
    }
  }

  return items
}

export function extractErrorMessage(err: unknown): string {
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message
  }
  return ''
}

export function isBranchNotFullyMergedError(errOrMessage: unknown): boolean {
  const message = extractErrorMessage(errOrMessage)
  if (!message) return false
  return /not fully merged|not yet merged to|没有完全合并|尚未被合并到分支|git branch -D/i.test(message)
}

/** Detect Git refusing to remove a worktree because it contains modified or untracked files. */
export function isDirtyWorktreeError(errOrMessage: unknown): boolean {
  const message = extractErrorMessage(errOrMessage)
  if (!message) return false
  return /contains modified or untracked files|包含修改或未(?:跟踪|追蹤)的(?:文件|檔案)|use --force to delete|uncommitted changes/i.test(message)
}

export async function deleteLocalBranchWithMergedFallback(params: {
  driver: Pick<IGitDriver, 'deleteBranch'>
  repo: string
  branch: string
  force?: boolean
  fallbackOnNotFullyMerged?: boolean
}): Promise<{ ok: boolean; message: string }> {
  const { driver, repo, branch, force, fallbackOnNotFullyMerged } = params
  const invoke = (nextForce: boolean | undefined) => (nextForce === undefined ? driver.deleteBranch(repo, branch) : driver.deleteBranch(repo, branch, nextForce))

  try {
    const res = await invoke(force)
    if (res && res.ok === false) {
      if (!force && fallbackOnNotFullyMerged && isBranchNotFullyMergedError(res.message)) {
        return await driver.deleteBranch(repo, branch, true)
      }
      return res
    }
    return res
  } catch (err) {
    if (!force && fallbackOnNotFullyMerged && isBranchNotFullyMergedError(err)) {
      return await driver.deleteBranch(repo, branch, true)
    }
    throw err
  }
}
