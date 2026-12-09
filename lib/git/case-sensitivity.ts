import type { GitFileChange } from './types'

export type GitCaseIssueKind = 'rename' | 'collision'

export interface GitCaseIssue {
  kind: GitCaseIssueKind
  oldPath: string
  newPath: string
  paths: string[]
  staged: boolean
}

export interface GitCaseAudit {
  coreIgnoreCase: boolean
  issues: GitCaseIssue[]
}

/**
 * Find groups of repository-relative paths that differ only by letter case
 * (e.g. `src/Button.tsx` and `src/button.tsx`).
 */
export function findCaseCollisions(paths: string[]): string[][] {
  const groups = new Map<string, Set<string>>()
  for (const raw of paths) {
    const clean = raw.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    let bucket = groups.get(key)
    if (!bucket) {
      bucket = new Set()
      groups.set(key, bucket)
    }
    bucket.add(clean)
  }
  const collisions: string[][] = []
  for (const bucket of groups.values()) {
    if (bucket.size > 1) {
      collisions.push([...bucket].sort())
    }
  }
  return collisions
}

/**
 * True when two distinct repo-relative paths are identical when compared case-insensitively.
 */
export function isCaseOnlyPathChange(oldPath: string, newPath: string): boolean {
  const a = oldPath.trim()
  const b = newPath.trim()
  return Boolean(a && b && a !== b && a.toLowerCase() === b.toLowerCase())
}

/**
 * Detects case-only renames and case collisions directly from a `GitFileChange[]` list.
 * Used both on Edge driver scans and as a client-side fallback guard before commit.
 */
export function detectCaseIssuesInFileChanges(files: GitFileChange[]): GitCaseIssue[] {
  const issues: GitCaseIssue[] = []
  const seenKeys = new Set<string>()

  // 1. Existing R entries or pre-tagged case-only rename entries
  for (const file of files) {
    if (file.status === 'R' && file.oldPath && isCaseOnlyPathChange(file.oldPath, file.path)) {
      const key = `rename:${file.path.toLowerCase()}`
      if (!seenKeys.has(key)) {
        seenKeys.add(key)
        issues.push({
          kind: 'rename',
          oldPath: file.oldPath,
          newPath: file.path,
          paths: [file.oldPath, file.path],
          staged: Boolean(file.staged && !file.unstaged),
        })
      }
    }
  }

  // 2. Unpaired D + A pairs that share the same lowercase path
  const byLower = new Map<string, GitFileChange[]>()
  for (const file of files) {
    if (!file.path) continue
    const key = file.path.toLowerCase()
    const list = byLower.get(key)
    if (list) list.push(file)
    else byLower.set(key, [file])
  }

  for (const [lowerKey, group] of byLower.entries()) {
    const distinctPaths = [...new Set(group.map((g) => g.path))]
    if (distinctPaths.length < 2) continue

    const deleted = group.filter((g) => g.status === 'D')
    const added = group.filter((g) => g.status === 'A')
    const nonDeleted = group.filter((g) => g.status !== 'D')

    if (deleted.length === 1 && added.length === 1 && nonDeleted.length === 1) {
      const key = `rename:${lowerKey}`
      if (!seenKeys.has(key)) {
        seenKeys.add(key)
        issues.push({
          kind: 'rename',
          oldPath: deleted[0].path,
          newPath: added[0].path,
          paths: [deleted[0].path, added[0].path],
          staged: Boolean(deleted[0].staged && added[0].staged && !deleted[0].unstaged && !added[0].unstaged),
        })
      }
      continue
    }

    if (nonDeleted.length > 1) {
      const sorted = distinctPaths.sort()
      issues.push({
        kind: 'collision',
        oldPath: sorted[0],
        newPath: sorted[sorted.length - 1],
        paths: sorted,
        staged: group.some((g) => Boolean(g.staged)),
      })
    }
  }

  return issues
}
