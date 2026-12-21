import type { GitCommit } from '@/lib/git/types'

export type GraphNavDirection = 'up' | 'down'

export interface ResolveFirstParentStepOptions {
  /** Optional active commit attribution filter set; dimmed commits on the same branch are skipped. */
  matchedHashes?: ReadonlySet<string> | null
  /** Previously visited child hash when stepping back up so Down → Up is symmetric at fork points. */
  preferredUpHash?: string | null
}

export type FirstParentTarget = { kind: 'commit'; commit: GitCommit } | { kind: 'locate'; hash: string }

/**
 * Resolve the next commit along the current branch's first-parent lineage, returning a `{ kind: 'locate', hash }`
 * target when the immediate first-parent (or `preferredUpHash`) is outside the currently loaded commit window.
 */
export function resolveFirstParentTarget(
  commits: readonly GitCommit[],
  currentHash: string,
  direction: GraphNavDirection,
  options?: ResolveFirstParentStepOptions
): FirstParentTarget | null {
  if (!currentHash || commits.length === 0) return null

  const byHash = new Map<string, GitCommit>()
  const indexByHash = new Map<string, number>()
  for (let i = 0; i < commits.length; i++) {
    const commit = commits[i]
    byHash.set(commit.hash, commit)
    indexByHash.set(commit.hash, i)
  }

  const start = byHash.get(currentHash)
  if (!start) return null

  const matched = options?.matchedHashes ?? null
  const isAllowed = (commit: GitCommit) => !matched || matched.has(commit.hash)

  if (direction === 'down') {
    const visited = new Set<string>([start.hash])
    let cursor = start
    while (cursor.parents.length > 0) {
      const nextHash = cursor.parents[0]
      if (!nextHash || visited.has(nextHash)) return null
      visited.add(nextHash)
      const nextCommit = byHash.get(nextHash)
      if (!nextCommit) {
        // First-parent exists on Git history but is not yet in the loaded segment; let caller locate it.
        return { kind: 'locate', hash: nextHash }
      }
      if (isAllowed(nextCommit)) return { kind: 'commit', commit: nextCommit }
      cursor = nextCommit
    }
    return null
  }

  // direction === 'up'
  const firstParentChildren = new Map<string, GitCommit[]>()
  for (let i = 0; i < commits.length; i++) {
    const commit = commits[i]
    const firstParent = commit.parents[0]
    if (!firstParent) continue
    const list = firstParentChildren.get(firstParent)
    if (list) list.push(commit)
    else firstParentChildren.set(firstParent, [commit])
  }

  const preferredUp = options?.preferredUpHash ?? null
  if (preferredUp) {
    const preferredCommit = byHash.get(preferredUp)
    if (!preferredCommit) {
      return { kind: 'locate', hash: preferredUp }
    }
    if (preferredCommit.parents[0] === start.hash && isAllowed(preferredCommit)) {
      return { kind: 'commit', commit: preferredCommit }
    }
  }

  const pickChild = (hash: string): GitCommit | null => {
    const children = firstParentChildren.get(hash)
    if (!children || children.length === 0) return null
    const parentIndex = indexByHash.get(hash) ?? commits.length
    // Prefer the closest child above this commit in the graph order (largest index < parentIndex).
    const above = children.filter((child) => (indexByHash.get(child.hash) ?? commits.length) < parentIndex)
    if (above.length > 0) {
      above.sort((a, b) => (indexByHash.get(b.hash) ?? 0) - (indexByHash.get(a.hash) ?? 0))
      return above[0]
    }
    return children[0]
  }

  const visited = new Set<string>([start.hash])
  let cursorHash = start.hash
  while (true) {
    const nextCommit = pickChild(cursorHash)
    if (!nextCommit || visited.has(nextCommit.hash)) return null
    visited.add(nextCommit.hash)
    if (isAllowed(nextCommit)) return { kind: 'commit', commit: nextCommit }
    cursorHash = nextCommit.hash
  }
}

/**
 * Resolve the next loaded commit along the current branch's first-parent lineage.
 * - `down` steps to `parents[0]`, never crossing into merged-in `parents[1..]` branches.
 * - `up` steps to a child whose `parents[0]` is the current commit, never jumping into a merge commit
 *   that only merged this branch in as a secondary parent.
 */
export function resolveFirstParentStep(
  commits: readonly GitCommit[],
  currentHash: string,
  direction: GraphNavDirection,
  options?: ResolveFirstParentStepOptions
): GitCommit | null {
  const target = resolveFirstParentTarget(commits, currentHash, direction, options)
  return target?.kind === 'commit' ? target.commit : null
}
