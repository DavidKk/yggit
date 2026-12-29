import type { SpotlightContextValue } from './spotlight-context'
import type { AgentSidebarAnnotation, SidebarSpotlightSection, SpotlightTarget } from './spotlight-types'
import type { AgentChatMessage } from './types'

const MAX_PERSISTED_SPOTLIGHT_TARGETS = 200

const VALID_SECTIONS = new Set<SidebarSpotlightSection>(['local', 'remote', 'stash', 'tag', 'worktree', 'submodule'])
const VALID_ROLES = new Set(['primary', 'related', 'candidate'])
const VALID_GRADES = new Set(['Fact', 'Derived', 'Hypothesis'])

export function sanitizeSpotlightTargets(raw: unknown): SpotlightTarget[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const out: SpotlightTarget[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<SpotlightTarget>
    if (typeof rec.hash !== 'string' || !rec.hash.trim()) continue
    out.push({
      hash: rec.hash.trim(),
      shortHash: typeof rec.shortHash === 'string' && rec.shortHash.trim() ? rec.shortHash.trim() : rec.hash.trim().slice(0, 7),
      role: VALID_ROLES.has(String(rec.role)) ? (rec.role as SpotlightTarget['role']) : 'related',
      evidenceGrade: VALID_GRADES.has(String(rec.evidenceGrade)) ? (rec.evidenceGrade as SpotlightTarget['evidenceGrade']) : 'Fact',
      reason: typeof rec.reason === 'string' ? rec.reason : '',
      ...(typeof rec.subject === 'string' ? { subject: rec.subject } : {}),
      ...(typeof rec.author === 'string' ? { author: rec.author } : {}),
      ...(typeof rec.date === 'string' ? { date: rec.date } : {}),
    })
    if (out.length >= MAX_PERSISTED_SPOTLIGHT_TARGETS) break
  }
  return out.length > 0 ? out : undefined
}

export function sanitizeSidebarSpotlightTargets(raw: unknown): AgentSidebarAnnotation[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const out: AgentSidebarAnnotation[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<AgentSidebarAnnotation>
    if (!VALID_SECTIONS.has(rec.section as SidebarSpotlightSection) || typeof rec.id !== 'string' || !rec.id.trim()) continue
    out.push({
      section: rec.section as SidebarSpotlightSection,
      id: rec.id,
      ...(typeof rec.itemId === 'string' && rec.itemId ? { itemId: rec.itemId } : {}),
      ...(typeof rec.hash === 'string' && rec.hash ? { hash: rec.hash } : {}),
      ...(typeof rec.label === 'string' && rec.label ? { label: rec.label } : {}),
      role: VALID_ROLES.has(String(rec.role)) ? (rec.role as AgentSidebarAnnotation['role']) : 'related',
      evidenceGrade: VALID_GRADES.has(String(rec.evidenceGrade)) ? (rec.evidenceGrade as AgentSidebarAnnotation['evidenceGrade']) : 'Fact',
      reason: typeof rec.reason === 'string' ? rec.reason : '',
    })
    if (out.length >= MAX_PERSISTED_SPOTLIGHT_TARGETS) break
  }
  return out.length > 0 ? out : undefined
}

export function extractSpotlightSnapshotFromToolResult(source: { spotlightTargets?: unknown; sidebarSpotlightTargets?: unknown; result?: unknown }): {
  spotlightTargets?: SpotlightTarget[]
  sidebarSpotlightTargets?: AgentSidebarAnnotation[]
} {
  const resultObj = source.result && typeof source.result === 'object' ? (source.result as Record<string, unknown>) : null
  const spotlightTargets = sanitizeSpotlightTargets(source.spotlightTargets ?? resultObj?.spotlightTargets)
  const sidebarSpotlightTargets = sanitizeSidebarSpotlightTargets(source.sidebarSpotlightTargets ?? resultObj?.sidebarSpotlightTargets)
  return {
    ...(spotlightTargets ? { spotlightTargets } : {}),
    ...(sidebarSpotlightTargets ? { sidebarSpotlightTargets } : {}),
  }
}

export function extractSpotlightSnapshotFromUiEffects(effects: Array<{ tool?: string; args?: Record<string, unknown> }> | undefined): {
  spotlightTargets?: SpotlightTarget[]
  sidebarSpotlightTargets?: AgentSidebarAnnotation[]
} {
  if (!Array.isArray(effects) || effects.length === 0) return {}
  let spotlightTargets: SpotlightTarget[] | undefined
  let sidebarSpotlightTargets: AgentSidebarAnnotation[] | undefined
  for (const eff of effects) {
    if (eff.tool === 'spotlight_commits' && eff.args?.targets) {
      const next = sanitizeSpotlightTargets(eff.args.targets)
      if (next) spotlightTargets = next
    } else if (eff.tool === 'yggit_mark_sidebar_items' && eff.args?.targets) {
      const next = sanitizeSidebarSpotlightTargets(eff.args.targets)
      if (next) sidebarSpotlightTargets = next
    }
  }
  return {
    ...(spotlightTargets ? { spotlightTargets } : {}),
    ...(sidebarSpotlightTargets ? { sidebarSpotlightTargets } : {}),
  }
}

/**
 * Accumulates spotlight/sidebar targets across one agent turn or batch and outputs persisted message fields.
 */
export function createSpotlightSnapshotCollector(resolveRepo: () => string | undefined) {
  let spotlightTargets: SpotlightTarget[] | undefined
  let sidebarSpotlightTargets: AgentSidebarAnnotation[] | undefined

  return {
    capture(source: { spotlightTargets?: unknown; sidebarSpotlightTargets?: unknown; result?: unknown }) {
      const next = extractSpotlightSnapshotFromToolResult(source)
      if (next.spotlightTargets) spotlightTargets = next.spotlightTargets
      if (next.sidebarSpotlightTargets) sidebarSpotlightTargets = next.sidebarSpotlightTargets
    },
    toMessageFields(): Partial<Pick<AgentChatMessage, 'spotlightTargets' | 'sidebarSpotlightTargets' | 'spotlightRepo'>> {
      const repo = resolveRepo()?.trim()
      if (!spotlightTargets && !sidebarSpotlightTargets && !repo) return {}
      return {
        ...(spotlightTargets ? { spotlightTargets } : {}),
        ...(sidebarSpotlightTargets ? { sidebarSpotlightTargets } : {}),
        ...(repo ? { spotlightRepo: repo } : {}),
      }
    },
  }
}

export function countMessageSpotlightTargets(message: Pick<AgentChatMessage, 'spotlightTargets' | 'sidebarSpotlightTargets'> | undefined | null): number {
  if (!message) return 0
  return (message.spotlightTargets?.length ?? 0) + (message.sidebarSpotlightTargets?.length ?? 0)
}

export function isMessageSpotlightRepoCompatible(message: Pick<AgentChatMessage, 'spotlightRepo'>, activeRepo?: string): boolean {
  if (!message.spotlightRepo || !activeRepo) return true
  return message.spotlightRepo === activeRepo
}

export function areMessageSpotlightTargetsActive(
  message: Pick<AgentChatMessage, 'spotlightTargets' | 'sidebarSpotlightTargets'>,
  spotlight: Pick<SpotlightContextValue, 'active' | 'targets' | 'sidebarTargets'> | null | undefined
): boolean {
  if (!spotlight) return false
  const commitTargets = message.spotlightTargets ?? []
  const sidebarTargets = message.sidebarSpotlightTargets ?? []
  if (commitTargets.length === 0 && sidebarTargets.length === 0) return false

  const activeCommits = spotlight.active ? spotlight.targets : []
  const activeSidebar = spotlight.sidebarTargets ?? []
  if (activeCommits.length !== commitTargets.length || activeSidebar.length !== sidebarTargets.length) {
    return false
  }
  for (let i = 0; i < commitTargets.length; i += 1) {
    if (activeCommits[i]?.hash !== commitTargets[i]?.hash) return false
  }
  for (let i = 0; i < sidebarTargets.length; i += 1) {
    if (activeSidebar[i]?.section !== sidebarTargets[i]?.section || activeSidebar[i]?.id !== sidebarTargets[i]?.id) {
      return false
    }
  }
  return true
}

/**
 * Replay or clear persisted commit/sidebar spotlight highlights attached to an assistant message.
 */
export function toggleMessageSpotlight(
  message: Pick<AgentChatMessage, 'spotlightTargets' | 'sidebarSpotlightTargets'>,
  spotlight:
    | Pick<SpotlightContextValue, 'active' | 'targets' | 'sidebarTargets' | 'clearSpotlight' | 'setSpotlightTargets' | 'setSidebarSpotlightTargets' | 'locateSidebarItem'>
    | null
    | undefined
): boolean {
  if (!spotlight) return false
  const commitTargets = message.spotlightTargets ?? []
  const sidebarTargets = message.sidebarSpotlightTargets ?? []
  if (commitTargets.length === 0 && sidebarTargets.length === 0) return false

  if (areMessageSpotlightTargetsActive(message, spotlight)) {
    spotlight.clearSpotlight()
    return false
  }

  spotlight.clearSpotlight()
  if (commitTargets.length > 0) {
    spotlight.setSpotlightTargets(commitTargets)
  }
  if (sidebarTargets.length > 0) {
    spotlight.setSidebarSpotlightTargets?.(sidebarTargets)
    const primary = sidebarTargets.find((item) => item.role === 'primary') ?? sidebarTargets[0]
    if (primary) {
      spotlight.locateSidebarItem?.(primary.section, primary.id)
    }
  }
  return true
}
