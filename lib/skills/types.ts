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

export interface SkillTriggerSpec {
  keywords?: string[]
  afterTools?: string[]
}

export type AwarenessEventKind = 'revisit' | 'rewrite' | 'sync'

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
  triggers?: SkillTriggerSpec
  compactHint?: string
  awareness?: SkillAwarenessConfig
  /** Explicit opt-in flag controlling whether this Skill can appear in Workdesk Watch Rules */
  awarenessEnabled?: boolean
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
  metadata: Record<string, unknown>
}
