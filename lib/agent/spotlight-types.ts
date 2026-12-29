import type { SpotlightTarget } from '@/services/git/agent-merge-queries'

export type { SpotlightTarget }

export type SidebarSpotlightSection = 'local' | 'remote' | 'stash' | 'tag' | 'worktree' | 'submodule'

export interface AgentSidebarAnnotation {
  section: SidebarSpotlightSection
  /** Internal canonical identifier for UI lookup (e.g. branch name, stash name, tag name, worktree path, submodule path). */
  id: string
  /** Optional external WebMCP id when distinct from internal DOM key (e.g. worktree-1). */
  itemId?: string
  /** Optional commit/object hash used to track stash or ref existence across index shifts. */
  hash?: string
  label?: string
  role: 'primary' | 'related' | 'candidate'
  evidenceGrade: 'Fact' | 'Derived' | 'Hypothesis'
  reason: string
}

export interface AgentCodeAnnotation {
  file: string
  startLine: number
  endLine?: number
  side?: 'old' | 'new' | 'both'
  commitHash?: string
  title?: string
  message: string
  severity?: 'info' | 'warn' | 'error' | 'agent'
  author?: string
}

/** Match a commit/stash hash against a spotlight lookup map using exact match first and short-hash prefix fallback. */
export function findSpotlightTargetForHash<T>(spotlightMap: Map<string, T> | undefined, hash?: string | null): T | undefined {
  if (!spotlightMap || spotlightMap.size === 0 || !hash) return undefined
  const lower = hash.toLowerCase()
  const exact = spotlightMap.get(lower)
  if (exact !== undefined) return exact
  for (const [key, value] of spotlightMap) {
    if (key.length >= 6 && (lower.startsWith(key) || key.startsWith(lower))) {
      return value
    }
  }
  return undefined
}

/** Check whether a commit/stash hash matches any active spotlight hash key (exact or short-hash prefix). */
export function hasSpotlightHashMatch(spotlightHashes: Set<string> | null | undefined, hash?: string | null): boolean {
  if (!spotlightHashes || spotlightHashes.size === 0 || !hash) return false
  const lower = hash.toLowerCase()
  if (spotlightHashes.has(lower)) return true
  for (const key of spotlightHashes) {
    if (key.length >= 6 && (lower.startsWith(key) || key.startsWith(lower))) {
      return true
    }
  }
  return false
}
