/**
 * Agent Skills Standard Types
 * Conforms to the open Agent Skills specification (https://agentskills.io/)
 */

export type SkillSourceType = 'local' | 'github' | 'builtin' | 'remote'

export interface SkillSource {
  type: SkillSourceType
  uri: string
  branch?: string
  directory?: string
}

export type AgentSkillAction = 'branch_naming' | 'commit_message' | 'review_comment' | (string & {})

export type SkillExecutionScope = 'workdesk' | 'repo' | 'global'

export interface SkillTriggerSpec {
  keywords?: string[]
  afterTools?: string[]
  requiredTools?: string[]
  mcpServers?: string[]
  scope?: SkillExecutionScope
  actions?: AgentSkillAction[]
}

export type AwarenessEventKind = 'revisit' | 'rewrite' | 'sync'

export type SkillWatchContextCapability = 'upstreamSyncDelta' | 'unpushedDiffs' | 'stashDigest' | 'crossRepoContracts'

export const VALID_WATCH_CONTEXT_CAPABILITIES: ReadonlySet<SkillWatchContextCapability> = new Set(['upstreamSyncDelta', 'unpushedDiffs', 'stashDigest', 'crossRepoContracts'])

export function normalizeWatchCapabilities(raw?: unknown): SkillWatchContextCapability[] {
  if (!Array.isArray(raw)) return []
  const result: SkillWatchContextCapability[] = []
  for (const item of raw) {
    if (typeof item === 'string' && VALID_WATCH_CONTEXT_CAPABILITIES.has(item as SkillWatchContextCapability)) {
      const cap = item as SkillWatchContextCapability
      if (!result.includes(cap)) result.push(cap)
    }
  }
  return result
}

export interface SkillAwarenessConfig {
  scope?: {
    repos?: string[]
    branches?: string[]
    events?: AwarenessEventKind[]
  }
  priority?: number
  alwaysInclude?: boolean
}

export interface SkillAwarenessStats {
  invocationCount: number
  hitCount: number
  lastInvokedAt?: number
  feedback?: 'effective' | 'ineffective' | null
}

export interface SkillDescriptor {
  id: string
  name: string
  description: string
  source: SkillSource
  content: string // Full SKILL.md Markdown
  references?: Record<string, string> // Optional reference documents (path -> text)
  version?: string
  commitSha?: string
  presetId?: string
  presetVersion?: number
  isCustomized?: boolean
  /** Marks system meta-Skills as view-only in Skill Management (cannot be edited, disabled, or deleted). */
  readOnly?: boolean
  /** Marks Skills pushed centrally from a connected Yggit Team Server. */
  teamManaged?: boolean
  triggers?: SkillTriggerSpec
  compactHint?: string
  awareness?: SkillAwarenessConfig
  /** Explicit opt-in flag controlling whether this Skill can appear in Workdesk Watch Rules */
  awarenessEnabled?: boolean
  /** Read-only repository context slices required when evaluated as a Workdesk Watch task */
  contextCapabilities?: SkillWatchContextCapability[]
  stats?: SkillAwarenessStats
  enabled: boolean
  trusted: boolean
  createdAt: number
  updatedAt: number
}

/**
 * Resolves whether a Skill is opted in for Workdesk proactive awareness.
 * Falls back to `Boolean(skill.awareness)` for built-in or legacy awareness Skills.
 */
export function isSkillAwarenessOptedIn(skill: Pick<SkillDescriptor, 'awarenessEnabled' | 'awareness'>): boolean {
  if (typeof skill.awarenessEnabled === 'boolean') return skill.awarenessEnabled
  return Boolean(skill.awareness)
}

export interface ParsedSkillMd {
  name: string
  description: string
  body: string
  triggers?: SkillTriggerSpec
  compactHint?: string
  contextCapabilities?: SkillWatchContextCapability[]
  metadata: Record<string, unknown>
}
