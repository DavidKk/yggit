import { stripRemotePrefix } from '@/lib/git/branch-context-menu'
import type { MergeComparisonPerspective, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import type { GitHistoryBranch } from '@/lib/git/scope'
import { scoreSearchFields } from '@/lib/git/search-rank'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView } from '@/lib/git/types'

export type BaseInferenceSource = 'mr' | 'nearest-ancestor' | 'default-trunk' | 'manual'

export interface BranchComparisonSession {
  /** Base branch against which the fork point (`merge-base`) is computed. */
  base: GitHistoryBranch
  /** Target branch whose net changes since `merge-base` are inspected. */
  target: GitHistoryBranch
  /** How `base` was chosen. */
  baseSource: BaseInferenceSource
  /** Overlay uncommitted local worktree changes on top of `target` (valid only when `target` is the checked-out local branch). */
  includeWorktree: boolean
}

export interface BranchComparisonDiffRequest {
  perspective: MergeComparisonPerspective
  previewBase: string
  previewHead: string
}

export const YGGIT_BRANCH_COMPARE_EVENT = 'yggit:open_branch_comparison'

export type OpenBranchComparisonEventDetail =
  | { mode: 'single'; branchName: string; isRemote?: boolean; base?: GitHistoryBranch; includeWorktree?: boolean }
  | { mode: 'pair'; first: GitHistoryBranch; second: GitHistoryBranch }

export function dispatchOpenBranchComparison(detail: OpenBranchComparisonEventDetail): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<OpenBranchComparisonEventDetail>(YGGIT_BRANCH_COMPARE_EVENT, { detail }))
}

const DEFAULT_TRUNK_NAMES = ['main', 'master', 'develop', 'dev', 'trunk'] as const
const INTEGRATION_PREFIX_RE = /^(?:stg|staging|release|pre|uat|prod)(?:\/|$|-)/i

/** Resolve the 40/64-hex commit tip SHA for a local or remote branch from `GitLogView`. */
export function resolveBranchTipHash(view: Pick<GitLogView, 'branches' | 'remotes'> | null | undefined, branch: GitHistoryBranch): string {
  if (!view) return ''
  if (branch.kind === 'local') {
    return view.branches.find((item) => item.name === branch.name)?.tip || ''
  }
  return view.remotes.find((item) => item.name === branch.name)?.tip || ''
}

/** Check whether two `GitHistoryBranch` references denote the exact same ref. */
export function isSameHistoryBranch(a: GitHistoryBranch | null | undefined, b: GitHistoryBranch | null | undefined): boolean {
  return Boolean(a && b && a.kind === b.kind && a.name === b.name)
}

/** Check whether `candidate` is `target` itself or `target`'s same-name remote tracking branch (e.g. `origin/feat/foo` for `feat/foo`). */
function isSelfOrSameTrackingBranch(target: GitHistoryBranch, candidate: GitHistoryBranch, remoteNames: string[]): boolean {
  if (isSameHistoryBranch(target, candidate)) return true
  const cleanTarget = target.kind === 'remote' ? stripRemotePrefix(target.name, remoteNames) : target.name
  const cleanCandidate = candidate.kind === 'remote' ? stripRemotePrefix(candidate.name, remoteNames) : candidate.name
  return Boolean(cleanTarget && cleanCandidate && cleanTarget === cleanCandidate)
}

function classifyBranchTrunkWeight(branch: GitHistoryBranch, primaryBranch: string | undefined, remoteNames: string[]): number {
  const clean = branch.kind === 'remote' ? stripRemotePrefix(branch.name, remoteNames) : branch.name
  const lower = clean.toLowerCase()
  const isOrigin = branch.kind === 'remote' && (branch.name.startsWith('origin/') || branch.name.startsWith('upstream/'))
  const isPrimary = Boolean(primaryBranch && (clean === primaryBranch || branch.name === primaryBranch || branch.name === `origin/${primaryBranch}`))

  if (isPrimary) return isOrigin ? 110 : 90
  if ((DEFAULT_TRUNK_NAMES as readonly string[]).includes(lower)) return isOrigin ? 100 : 75
  if (INTEGRATION_PREFIX_RE.test(clean)) return isOrigin ? 85 : 65
  return 0
}

/** Collect all reachable commit hashes from `startHash` within the loaded `commits` window. */
function collectWindowAncestors(startHash: string, parentsByHash: Map<string, string[]>): Set<string> {
  const visited = new Set<string>()
  if (!startHash) return visited
  const queue = [startHash]
  let cursor = 0
  while (cursor < queue.length) {
    const current = queue[cursor++]!
    if (visited.has(current)) continue
    visited.add(current)
    const parents = parentsByHash.get(current)
    if (!parents) continue
    for (const parent of parents) {
      if (parent && !visited.has(parent)) queue.push(parent)
    }
  }
  return visited
}

/**
 * Collect commit hashes reachable from `targetTip` that are NOT ancestors of `baseTip` (or stop at `mergeBaseHash`),
 * returning both the unique hashes in the loaded window and whether a common ancestor was observed in the window.
 */
export function collectUniqueBranchCommits(params: { commits: readonly GitCommit[]; baseTip: string; targetTip: string; mergeBaseHash?: string }): {
  uniqueHashes: string[]
  hitCommonAncestor: boolean
} {
  const { commits, baseTip, targetTip, mergeBaseHash } = params
  if (!targetTip) return { uniqueHashes: [], hitCommonAncestor: false }
  if (baseTip && baseTip === targetTip) return { uniqueHashes: [], hitCommonAncestor: true }

  const parentsByHash = new Map<string, string[]>()
  const knownHashes = new Set<string>()
  for (const commit of commits) {
    knownHashes.add(commit.hash)
    parentsByHash.set(commit.hash, commit.parents)
  }

  const baseAncestors = collectWindowAncestors(baseTip, parentsByHash)
  if (mergeBaseHash) {
    baseAncestors.add(mergeBaseHash)
    for (const anc of collectWindowAncestors(mergeBaseHash, parentsByHash)) {
      baseAncestors.add(anc)
    }
  }

  if (baseAncestors.has(targetTip)) {
    return { uniqueHashes: [], hitCommonAncestor: true }
  }

  const uniqueSet = new Set<string>()
  let hitCommonAncestor = false
  const queue = [targetTip]
  let cursor = 0

  while (cursor < queue.length) {
    const current = queue[cursor++]!
    if (baseAncestors.has(current)) {
      hitCommonAncestor = true
      continue
    }
    if (uniqueSet.has(current)) continue
    if (knownHashes.has(current)) {
      uniqueSet.add(current)
    }
    const parents = parentsByHash.get(current)
    if (!parents) continue
    for (const parent of parents) {
      if (!parent) continue
      if (baseAncestors.has(parent)) {
        hitCommonAncestor = true
      } else if (!uniqueSet.has(parent)) {
        queue.push(parent)
      }
    }
  }

  // Preserve topological/chronological display order from `commits`
  const ordered = commits.filter((c) => uniqueSet.has(c.hash)).map((c) => c.hash)
  return { uniqueHashes: ordered, hitCommonAncestor }
}

function findMatchingBranchRef(view: Pick<GitLogView, 'branches' | 'remotes'>, branchName: string, preferredRemote?: string): GitHistoryBranch | null {
  const trimmed = branchName.trim()
  if (!trimmed) return null
  if (preferredRemote) {
    const exactRemote = view.remotes.find((r) => r.remote === preferredRemote && r.branch === trimmed)
    if (exactRemote) return { kind: 'remote', name: exactRemote.name }
  }
  const originRemote = view.remotes.find((r) => r.remote === 'origin' && r.branch === trimmed)
  if (originRemote) return { kind: 'remote', name: originRemote.name }
  const anyRemote = view.remotes.find((r) => r.name === trimmed || r.branch === trimmed)
  if (anyRemote) return { kind: 'remote', name: anyRemote.name }
  const local = view.branches.find((b) => b.name === trimmed)
  if (local) return { kind: 'local', name: local.name }
  return null
}

/**
 * Deterministically infer the most appropriate fork-point base branch for `target`:
 * 1. Open MR/PR target branch matching `target` as sourceBranch;
 * 2. Trunk / integration candidate (`origin/main`, `origin/master`, `stg/*`, `release/*`, etc.) with the nearest common ancestor (minimum positive unique commit count);
 * 3. Highest-priority default trunk fallback.
 */
export function inferBestBaseBranch(params: {
  view: Pick<GitLogView, 'branches' | 'remotes' | 'commits' | 'primaryBranch' | 'branch'>
  target: GitHistoryBranch
  openMrs?: readonly Pick<PlatformMergeRequestSummary, 'sourceBranch' | 'targetBranch' | 'state' | 'remoteName'>[]
}): { base: GitHistoryBranch; baseSource: BaseInferenceSource } | null {
  const { view, target, openMrs } = params
  const remoteNames = Array.from(new Set(view.remotes.map((r) => r.remote).filter(Boolean)))
  const cleanTargetName = target.kind === 'remote' ? stripRemotePrefix(target.name, remoteNames) : target.name

  // Priority 1: Open MR / PR targeting a known base branch
  if (openMrs && openMrs.length > 0) {
    const matchedMr = openMrs.find((mr) => mr.state === 'open' && mr.sourceBranch === cleanTargetName && mr.targetBranch && mr.targetBranch !== cleanTargetName)
    if (matchedMr) {
      const resolvedMrTarget = findMatchingBranchRef(view, matchedMr.targetBranch, matchedMr.remoteName)
      if (resolvedMrTarget && !isSameHistoryBranch(resolvedMrTarget, target)) {
        return { base: resolvedMrTarget, baseSource: 'mr' }
      }
    }
  }

  const allBranches: GitHistoryBranch[] = [
    ...view.remotes.map((r): GitHistoryBranch => ({ kind: 'remote', name: r.name })),
    ...view.branches.map((b): GitHistoryBranch => ({ kind: 'local', name: b.name })),
  ].filter((candidate) => !isSelfOrSameTrackingBranch(target, candidate, remoteNames))

  if (allBranches.length === 0) {
    const fallbackOther = [
      ...view.remotes.map((r): GitHistoryBranch => ({ kind: 'remote', name: r.name })),
      ...view.branches.map((b): GitHistoryBranch => ({ kind: 'local', name: b.name })),
    ].find((candidate) => !isSameHistoryBranch(candidate, target))
    return fallbackOther ? { base: fallbackOther, baseSource: 'default-trunk' } : null
  }

  const trunkPool = allBranches
    .map((branch) => ({
      branch,
      weight: classifyBranchTrunkWeight(branch, view.primaryBranch, remoteNames),
      tip: resolveBranchTipHash(view, branch),
    }))
    .filter((entry) => entry.weight > 0 && Boolean(entry.tip))
    .sort((a, b) => b.weight - a.weight)

  const targetTip = resolveBranchTipHash(view, target)
  const candidatesToProbe = trunkPool.length > 0 ? trunkPool : allBranches.map((branch) => ({ branch, weight: 10, tip: resolveBranchTipHash(view, branch) }))

  // Priority 2: Nearest common ancestor in loaded commit DAG
  if (targetTip && view.commits.length > 0) {
    let bestPositive: { branch: GitHistoryBranch; uniqueCount: number; weight: number } | null = null
    let bestZero: { branch: GitHistoryBranch; weight: number } | null = null

    for (const candidate of candidatesToProbe) {
      if (!candidate.tip) continue
      const { uniqueHashes, hitCommonAncestor } = collectUniqueBranchCommits({
        commits: view.commits,
        baseTip: candidate.tip,
        targetTip,
      })
      if (!hitCommonAncestor) continue
      if (uniqueHashes.length > 0) {
        if (!bestPositive || uniqueHashes.length < bestPositive.uniqueCount || (uniqueHashes.length === bestPositive.uniqueCount && candidate.weight > bestPositive.weight)) {
          bestPositive = { branch: candidate.branch, uniqueCount: uniqueHashes.length, weight: candidate.weight }
        }
      } else if (!bestZero || candidate.weight > bestZero.weight) {
        bestZero = { branch: candidate.branch, weight: candidate.weight }
      }
    }

    if (bestPositive) {
      return { base: bestPositive.branch, baseSource: 'nearest-ancestor' }
    }
    if (bestZero) {
      return { base: bestZero.branch, baseSource: 'nearest-ancestor' }
    }
  }

  // Priority 3: Default trunk fallback
  const topCandidate = candidatesToProbe[0]
  return topCandidate ? { base: topCandidate.branch, baseSource: 'default-trunk' } : null
}

/**
 * Order two explicitly selected branches into `{ base, target }`:
 * If one branch is a trunk/integration branch and the other is a feature branch, place trunk as `base` and feature as `target`.
 */
export function resolvePairComparisonOrder(
  first: GitHistoryBranch,
  second: GitHistoryBranch,
  view?: Pick<GitLogView, 'remotes' | 'primaryBranch'> | null
): { base: GitHistoryBranch; target: GitHistoryBranch } {
  const remoteNames = Array.from(new Set((view?.remotes ?? []).map((r) => r.remote).filter(Boolean)))
  const wFirst = classifyBranchTrunkWeight(first, view?.primaryBranch, remoteNames)
  const wSecond = classifyBranchTrunkWeight(second, view?.primaryBranch, remoteNames)
  if (wSecond > wFirst) {
    return { base: second, target: first }
  }
  return { base: first, target: second }
}

/** Rank and filter all selectable branches (local + remote) for the Base Branch switcher dropdown. */
export function listSelectableComparisonBranches(params: {
  view: Pick<GitLogView, 'branches' | 'remotes' | 'primaryBranch'>
  exclude?: GitHistoryBranch
  query?: string
}): GitHistoryBranch[] {
  const { view, exclude, query = '' } = params
  const remoteNames = Array.from(new Set(view.remotes.map((r) => r.remote).filter(Boolean)))
  const all: Array<{ item: GitHistoryBranch; weight: number }> = [
    ...view.remotes.map((r) => {
      const item: GitHistoryBranch = { kind: 'remote', name: r.name }
      return { item, weight: classifyBranchTrunkWeight(item, view.primaryBranch, remoteNames) }
    }),
    ...view.branches.map((b) => {
      const item: GitHistoryBranch = { kind: 'local', name: b.name }
      return { item, weight: classifyBranchTrunkWeight(item, view.primaryBranch, remoteNames) + (b.current ? 5 : 0) }
    }),
  ].filter((entry) => !isSameHistoryBranch(entry.item, exclude))

  const trimmed = query.trim()
  if (!trimmed) {
    return all
      .sort((a, b) => {
        if (b.weight !== a.weight) return b.weight - a.weight
        if (a.item.kind !== b.item.kind) return a.item.kind === 'local' ? -1 : 1
        return a.item.name.localeCompare(b.item.name)
      })
      .map((entry) => entry.item)
  }

  const scored: Array<{ item: GitHistoryBranch; score: number; weight: number }> = []
  for (const entry of all) {
    const clean = entry.item.kind === 'remote' ? stripRemotePrefix(entry.item.name, remoteNames) : entry.item.name
    const score = scoreSearchFields(trimmed, [clean, entry.item.name])
    if (score !== null) {
      scored.push({ item: entry.item, score, weight: entry.weight })
    }
  }
  scored.sort((a, b) => a.score - b.score || b.weight - a.weight || a.item.name.localeCompare(b.item.name))
  return scored.map((entry) => entry.item)
}

/** Build the `ReadCommitDiffOptions` preview coordinates for an active `BranchComparisonSession`. */
export function buildBranchComparisonDiffRequest(
  view: Pick<GitLogView, 'branches' | 'remotes' | 'branch'> | null | undefined,
  session: BranchComparisonSession | null | undefined
): BranchComparisonDiffRequest | null {
  if (!view || !session) return null
  const baseTip = resolveBranchTipHash(view, session.base)
  const targetTip = resolveBranchTipHash(view, session.target)
  if (!baseTip || !targetTip) return null
  const canUseWorktree = session.includeWorktree && session.target.kind === 'local' && session.target.name === view.branch
  return {
    perspective: 'source-intent',
    previewBase: baseTip,
    previewHead: canUseWorktree ? GIT_WORKTREE_HASH : targetTip,
  }
}
