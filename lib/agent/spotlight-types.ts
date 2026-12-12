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
