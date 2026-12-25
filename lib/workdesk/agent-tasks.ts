import { parseSkillMarkdown } from '@/lib/skills/parser'
import { type AwarenessEventKind, normalizeWatchCapabilities, type SkillAwarenessConfig, type SkillDescriptor, type SkillWatchContextCapability } from '@/lib/skills/types'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import type { DeltaSkeletonL0, StagedDeltaBundle } from '@/lib/workdesk/delta-types'
import type { WorkdeskStoreData } from '@/lib/workdesk/types'

export type AgentTaskCategory = 'branch' | 'merge' | 'standard' | 'review'
export type AgentTaskOrigin = 'preset' | 'user' | 'agent'

export interface WorkdeskTaskPreset {
  presetId: string
  title: string
  description: string
  category: AgentTaskCategory
  defaultEnabled?: boolean
  defaultInstruction: string
  contextCapabilities?: SkillWatchContextCapability[]
  defaultScope: {
    branches?: string[]
    paths?: string[]
    events?: Array<'revisit' | 'rewrite' | 'sync'>
  }
}

export interface WorkdeskAgentTaskMatch {
  matchedAt: number
  repoKey: string
  repoAlias: string
  projectGroup?: string
  branch?: string
  targetBranch?: string
  commit?: string
  author?: string
  authorEmail?: string
  isMine?: boolean
  repoHasMyActivity?: boolean
  paths?: string[]
  codeSnippet?: string
  severity: 'blocking' | 'warning' | 'info'
  summary: string
  detailsUrl?: string
}

export interface WorkdeskAgentTask {
  id: string
  source: 'agent'
  origin?: AgentTaskOrigin
  skillId?: string
  title: string
  description: string
  instruction: string
  category: AgentTaskCategory
  presetId?: string
  isCustomized?: boolean
  repoFilter?: string[]
  branchFilter?: string[]
  pathFilter?: string[]
  events?: Array<'revisit' | 'rewrite' | 'sync'>
  alwaysInclude?: boolean
  priority?: number
  contextCapabilities?: SkillWatchContextCapability[]
  enabled: boolean
  createdAt: number
  updatedAt: number
  activeRunId?: string
  activeSessionId?: string
  activePhase?: string
  runningStartedAt?: number
  lastRunId?: string
  lastRunAt?: number
  lastRunStatus?: 'ok' | 'no_model' | 'error'
  lastRunMessage?: string
  lastResults?: WorkdeskAgentTaskMatch[]
}

export const RETIRED_WORKDESK_PRESET_IDS: ReadonlySet<string> = new Set([
  'builtin_sensitive_commit_guard',
  'preset_release_readiness',
  'builtin_release_branch_awareness',
  'preset_history_rewrite_guard',
  'builtin_delta_rewrite_awareness',
  'builtin_sensitive_path_awareness',
  'builtin_protected_trunk_guard',
  'builtin_workspace_triage_advisor',
])

export function isRetiredWorkdeskPresetTask(task: Pick<WorkdeskAgentTask, 'id' | 'presetId' | 'skillId'>): boolean {
  return (
    RETIRED_WORKDESK_PRESET_IDS.has(task.presetId || '') ||
    RETIRED_WORKDESK_PRESET_IDS.has(task.skillId || '') ||
    task.id === 'agent_builtin_sensitive_commit_guard' ||
    task.id === 'agent_preset_release_readiness' ||
    task.id === 'agent_builtin_release_branch_awareness' ||
    task.id === 'agent_preset_history_rewrite_guard' ||
    task.id === 'agent_builtin_delta_rewrite_awareness' ||
    task.id === 'agent_builtin_sensitive_path_awareness' ||
    task.id === 'agent_preset_sensitive_paths' ||
    task.id === 'agent_builtin_protected_trunk_guard' ||
    task.id === 'agent_builtin_workspace_triage_advisor'
  )
}

export const WORKDESK_TASK_PRESETS: readonly WorkdeskTaskPreset[] = [
  {
    presetId: 'preset_trunk_sync_conflict_watch',
    title: 'Trunk Sync & Semantic Conflict Pre-Check',
    description:
      'Summarizes recent commits merged to trunk, detects silent deleted-import/deleted-dependency breakages with merge-tree preview, and ignores normal dependency version bumps.',
    category: 'merge',
    defaultEnabled: true,
    contextCapabilities: ['upstreamSyncDelta'],
    defaultInstruction:
      'Summarize recent commits merged into the default trunk, identify merge-tree overlaps and deleted upstream imports/symbols/dependencies that newly added local code relies on, ignore benign dependency version progressions (such as Go v1.0/v1.1 -> v1.2), and return empty when safe.',
    defaultScope: {
      events: ['sync', 'revisit'],
    },
  },
]

export const WORKDESK_PRESET_I18N_KEYS: Record<string, { titleKey: string; descKey: string; hintKey: string }> = {
  preset_trunk_sync_conflict_watch: {
    titleKey: 'workdesk.customTasks.presets.trunkSyncConflict.title',
    descKey: 'workdesk.customTasks.presets.trunkSyncConflict.desc',
    hintKey: 'workdesk.customTasks.presets.trunkSyncConflict.hint',
  },
  builtin_trunk_sync_conflict_watch: {
    titleKey: 'workdesk.customTasks.presets.trunkSyncConflict.title',
    descKey: 'workdesk.customTasks.presets.trunkSyncConflict.desc',
    hintKey: 'workdesk.customTasks.presets.trunkSyncConflict.hint',
  },
  builtin_debug_bypass_and_halfbaked_watch: {
    titleKey: 'workdesk.customTasks.presets.debugBypass.title',
    descKey: 'workdesk.customTasks.presets.debugBypass.desc',
    hintKey: 'workdesk.customTasks.presets.debugBypass.hint',
  },
  builtin_scope_creep_watch: {
    titleKey: 'workdesk.customTasks.presets.scopeCreep.title',
    descKey: 'workdesk.customTasks.presets.scopeCreep.desc',
    hintKey: 'workdesk.customTasks.presets.scopeCreep.hint',
  },
  builtin_cross_repo_contract_watch: {
    titleKey: 'workdesk.customTasks.presets.crossRepoContract.title',
    descKey: 'workdesk.customTasks.presets.crossRepoContract.desc',
    hintKey: 'workdesk.customTasks.presets.crossRepoContract.hint',
  },
  builtin_duplicate_and_stash_watch: {
    titleKey: 'workdesk.customTasks.presets.duplicateStash.title',
    descKey: 'workdesk.customTasks.presets.duplicateStash.desc',
    hintKey: 'workdesk.customTasks.presets.duplicateStash.hint',
  },
  builtin_intent_vs_behavior_watch: {
    titleKey: 'workdesk.customTasks.presets.intentBehavior.title',
    descKey: 'workdesk.customTasks.presets.intentBehavior.desc',
    hintKey: 'workdesk.customTasks.presets.intentBehavior.hint',
  },
}

const LEGACY_PRESET_TO_SKILL_ID: Record<string, string> = {
  preset_trunk_sync_conflict_watch: 'builtin_trunk_sync_conflict_watch',
}

export function resolveSkillIdForTask(task: Pick<WorkdeskAgentTask, 'skillId' | 'presetId'>): string | undefined {
  if (task.skillId?.trim()) return task.skillId.trim()
  if (task.presetId && LEGACY_PRESET_TO_SKILL_ID[task.presetId]) {
    return LEGACY_PRESET_TO_SKILL_ID[task.presetId]
  }
  return task.presetId?.startsWith('builtin_') ? task.presetId : undefined
}

/**
 * Resolve localized title, description, and rule instruction for built-in uncustomized Workdesk preset watch tasks.
 */
export function resolveLocalizedPresetWatchCopy(
  task: Pick<WorkdeskAgentTask, 'presetId' | 'skillId' | 'isCustomized' | 'title' | 'description' | 'instruction'>,
  translate: (key: string) => string
): { title: string; description: string; instruction: string } {
  const presetKey = !task.isCustomized ? resolveSkillIdForTask(task) || task.presetId : undefined
  const entry = presetKey ? WORKDESK_PRESET_I18N_KEYS[presetKey] : undefined
  const pickTranslated = (key: string | undefined, fallback: string) => {
    if (!key) return fallback
    const val = translate(key)
    return val && !val.startsWith('workdesk.customTasks.') ? val : fallback
  }
  return {
    title: pickTranslated(entry?.titleKey, task.title),
    description: pickTranslated(entry?.descKey, task.description),
    instruction: pickTranslated(entry?.hintKey, task.instruction),
  }
}

export function findWorkdeskTaskForSkill(skill: Pick<SkillDescriptor, 'id' | 'presetId'>, tasks: WorkdeskAgentTask[]): WorkdeskAgentTask | undefined {
  return tasks.find((task) => {
    const resolvedSkillId = resolveSkillIdForTask(task)
    if (resolvedSkillId === skill.id) return true
    if (skill.presetId && (resolvedSkillId === skill.presetId || task.presetId === skill.presetId)) return true
    return false
  })
}

export function inferWorkdeskDefaultsForSkill(skill: SkillDescriptor): {
  category: AgentTaskCategory
  instruction: string
  repoFilter?: string[]
  branchFilter?: string[]
  pathFilter?: string[]
  events?: AwarenessEventKind[]
  alwaysInclude?: boolean
  priority?: number
  contextCapabilities?: SkillWatchContextCapability[]
} {
  const lower = `${skill.id} ${skill.name} ${skill.description} ${skill.compactHint || ''}`.toLowerCase()
  let category: AgentTaskCategory = 'review'
  if (/(merge|conflict|release|hotfix|合并|合入|冲突|发版)/.test(lower)) {
    category = 'merge'
  } else if (/(branch|rewrite|reset|drift|stash|worktree|分支|改写|重置|暂存)/.test(lower)) {
    category = 'branch'
  } else if (/(commit|standard|config|categoriz|lint|规范|依赖|分组|配置)/.test(lower)) {
    category = 'standard'
  }

  const parsedCaps = skill.contextCapabilities?.length
    ? normalizeWatchCapabilities(skill.contextCapabilities)
    : skill.content
      ? normalizeWatchCapabilities(parseSkillMarkdown(skill.content).contextCapabilities)
      : []

  return {
    category,
    instruction: skill.compactHint?.trim() || skill.description.trim() || skill.name,
    ...(skill.awareness?.scope?.repos?.length ? { repoFilter: [...skill.awareness.scope.repos] } : {}),
    ...(skill.awareness?.scope?.branches?.length ? { branchFilter: [...skill.awareness.scope.branches] } : {}),
    events: skill.awareness?.scope?.events?.length ? [...skill.awareness.scope.events] : ['revisit'],
    ...(skill.awareness?.alwaysInclude ? { alwaysInclude: true } : {}),
    ...(typeof skill.awareness?.priority === 'number' ? { priority: skill.awareness.priority } : {}),
    ...(parsedCaps.length > 0 ? { contextCapabilities: parsedCaps } : {}),
  }
}

export function resolveTaskContextCapabilities(
  task: Pick<WorkdeskAgentTask, 'contextCapabilities' | 'title' | 'description' | 'instruction' | 'events'>
): SkillWatchContextCapability[] {
  if (task.contextCapabilities && task.contextCapabilities.length > 0) {
    return normalizeWatchCapabilities(task.contextCapabilities)
  }
  const caps: SkillWatchContextCapability[] = []
  const text = `${task.title} ${task.description} ${task.instruction}`.toLowerCase()
  if (task.events?.includes('sync') || /(master|main|trunk|upstream|merge-base|merge-tree|go\.mod|package\.json|主干|上游|隐性冲突|合并动态|依赖删减)/.test(text)) {
    caps.push('upstreamSyncDelta')
  }
  if (/(stash|暂存区外|沉睡|重复实现|duplicate)/.test(text)) {
    caps.push('stashDigest')
  }
  if (/(cross-repo|multi-repo|contract|schema|proto|openapi|跨仓|契约)/.test(text)) {
    caps.push('crossRepoContracts')
  }
  if (/(unpushed|commit|debug|bypass|scope creep|refactor|退化|半成品|调试|货不对板|顺手改歪|提交)/.test(text)) {
    caps.push('unpushedDiffs')
  }
  return caps
}

export function cleanScopeList(patterns?: string[]): string[] {
  return (patterns || []).map((raw) => raw.trim()).filter(Boolean)
}

export function taskToAwarenessConfig(task: Pick<WorkdeskAgentTask, 'alwaysInclude' | 'priority' | 'repoFilter' | 'branchFilter' | 'events'>): SkillAwarenessConfig {
  const repos = cleanScopeList(task.repoFilter)
  const branches = cleanScopeList(task.branchFilter)
  const hasScope = Boolean(repos.length || branches.length || task.events?.length)
  return {
    alwaysInclude: Boolean(task.alwaysInclude),
    priority: typeof task.priority === 'number' ? task.priority : 0,
    ...(hasScope
      ? {
          scope: {
            ...(repos.length ? { repos } : {}),
            ...(branches.length ? { branches } : {}),
            ...(task.events?.length ? { events: [...task.events] } : {}),
          },
        }
      : {}),
  }
}

export function resolveAgentTaskOrigin(task: Pick<WorkdeskAgentTask, 'origin' | 'presetId'>): AgentTaskOrigin {
  if (task.origin) return task.origin
  return task.presetId ? 'preset' : 'agent'
}

export interface ParsedSmartWatchPrompt {
  title: string
  instruction: string
  category: AgentTaskCategory
  branchFilter?: string[]
  pathFilter?: string[]
}

const KNOWN_BRANCH_TOKEN_RE = /(?:^|[\s`"'，,（(])((?:release|feat|feature|hotfix|fix)\/[a-z0-9_.*-]+|main|master|develop)(?=$|[\s`"'，,。；;：:）)])/gi
const KNOWN_PATH_TOKEN_RE = /(?:^|[\s`"'，,（(])((?:\.?[a-z0-9_.-]+\/)+[a-z0-9_.*-]*|package\.json|pnpm-lock\.yaml|next\.config\.[a-z]+)(?=$|[\s`"'，,）)])/gi

/**
 * Extracts branch patterns, directory paths, lane category, and a short title from
 * a single-line natural-language watch request so users rarely need multi-field forms.
 */
export function parseSmartWatchPrompt(raw: string): ParsedSmartWatchPrompt {
  const instruction = raw.trim()
  const branchSet = new Set<string>()
  for (const match of instruction.matchAll(KNOWN_BRANCH_TOKEN_RE)) {
    const candidate = match[1]?.trim()
    if (candidate) branchSet.add(candidate)
  }
  const branches = Array.from(branchSet)

  const pathSet = new Set<string>()
  for (const match of instruction.matchAll(KNOWN_PATH_TOKEN_RE)) {
    const candidate = match[1]?.trim()
    if (!candidate) continue
    // Exclude matches that are already classified as branch wildcard patterns
    if (/^(release|feat|feature|hotfix|fix)\//i.test(candidate)) continue
    pathSet.add(candidate)
  }
  const paths = Array.from(pathSet)

  const lower = instruction.toLowerCase()
  let category: AgentTaskCategory = 'review'
  if (/(合并|合入|发布|发版|冲突|merge|release|hotfix|conflict)/.test(lower)) {
    category = 'merge'
  } else if (/(分支|改写|强推|重置|落后|领先|branch|rewrite|reset|rebase|drift)/.test(lower)) {
    category = 'branch'
  } else if (/(规范|依赖|配置|工作流|package\.json|workflow|lint|standard|config)/.test(lower)) {
    category = 'standard'
  }

  const stripped = instruction.replace(/^(请|帮我|帮忙|麻烦|我想|希望|需要|如果|当)?(盯紧|关注|监控|留意|追踪|提醒我)?/, '').trim()
  const concise = (stripped || instruction).replace(/\s+/g, ' ')
  const title = concise.length > 26 ? `${concise.slice(0, 25)}…` : concise

  return {
    title,
    instruction,
    category,
    ...(branches.length > 0 ? { branchFilter: branches } : {}),
    ...(paths.length > 0 ? { pathFilter: paths } : {}),
  }
}

export function buildDefaultSeededPresetTasks(now: number = Date.now()): WorkdeskAgentTask[] {
  return WORKDESK_TASK_PRESETS.filter((preset) => preset.defaultEnabled).map((preset) => ({
    id: `agent_${preset.presetId}`,
    source: 'agent',
    origin: 'preset',
    ...(LEGACY_PRESET_TO_SKILL_ID[preset.presetId] ? { skillId: LEGACY_PRESET_TO_SKILL_ID[preset.presetId] } : {}),
    presetId: preset.presetId,
    title: preset.title,
    description: preset.description,
    instruction: preset.defaultInstruction,
    category: preset.category,
    ...(preset.defaultScope.branches?.length ? { branchFilter: [...preset.defaultScope.branches] } : {}),
    ...(preset.defaultScope.paths?.length ? { pathFilter: [...preset.defaultScope.paths] } : {}),
    ...(preset.defaultScope.events?.length ? { events: [...preset.defaultScope.events] } : {}),
    ...(preset.contextCapabilities?.length ? { contextCapabilities: [...preset.contextCapabilities] } : {}),
    alwaysInclude: true,
    priority: 10,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  }))
}

const PROTECTED_TRUNK_BASE_PATTERNS = ['main', 'master', 'trunk', 'prod', 'production', 'release', 'release/*', 'hotfix/*'] as const

function matchSingleBranchPattern(trimmedLower: string, normalizedLower: string, patternLower: string, defaultBranchLower?: string): boolean {
  if (!patternLower) return false
  if (patternLower === '*') return true
  if (patternLower === '@default' || patternLower === '$default') {
    if (defaultBranchLower) {
      return trimmedLower === defaultBranchLower || normalizedLower === defaultBranchLower
    }
    return normalizedLower === 'main' || normalizedLower === 'master'
  }
  if (patternLower === '@protected' || patternLower === '$protected') {
    if (defaultBranchLower && (trimmedLower === defaultBranchLower || normalizedLower === defaultBranchLower)) {
      return true
    }
    return PROTECTED_TRUNK_BASE_PATTERNS.some((p) => matchSingleBranchPattern(trimmedLower, normalizedLower, p, defaultBranchLower))
  }
  if (patternLower.includes('*')) {
    const escaped = patternLower.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    const re = new RegExp(`^${escaped}$`)
    return re.test(trimmedLower) || re.test(normalizedLower)
  }
  return trimmedLower === patternLower || normalizedLower === patternLower
}

/**
 * Match a branch name against semantic tokens (`@default`, `@protected`), exact branch names,
 * or glob wildcards (`release/*`, `*hotfix*`), avoiding false-positive substring hits.
 */
export function matchBranchPatterns(branchName: string, patterns: string[], context?: { defaultBranch?: string }): boolean {
  const trimmed = branchName.trim().toLowerCase()
  if (!trimmed) return false
  const normalized = trimmed.replace(/^origin\//, '')
  const defaultLower =
    context?.defaultBranch
      ?.trim()
      .toLowerCase()
      .replace(/^origin\//, '') || undefined
  return patterns.some((raw) => matchSingleBranchPattern(trimmed, normalized, raw.trim().toLowerCase(), defaultLower))
}

export function wildcardMatch(value: string, patterns: string[]): boolean {
  const lower = value.trim().toLowerCase()
  return patterns.some((raw) => {
    const p = raw.trim().toLowerCase()
    if (!p) return false
    if (p === '*') return true
    if (p.endsWith('*')) return lower.startsWith(p.slice(0, -1))
    return lower === p || lower.includes(p)
  })
}

const SEVERITY_WEIGHT: Record<WorkdeskAgentTaskMatch['severity'], number> = {
  blocking: 3,
  warning: 2,
  info: 1,
}

/**
 * Deduplicate and prioritize Workdesk agent watch matches across multi-repo evaluations.
 */
export function dedupeWorkdeskAgentMatches(matches: WorkdeskAgentTaskMatch[], limit = 30): WorkdeskAgentTaskMatch[] {
  const deduped = new Map<string, WorkdeskAgentTaskMatch>()
  for (const m of matches) {
    const key = `${m.repoAlias.toLowerCase()}::${m.branch || ''}::${m.summary}`
    const prev = deduped.get(key)
    if (!prev || SEVERITY_WEIGHT[m.severity] > SEVERITY_WEIGHT[prev.severity]) {
      deduped.set(key, m)
    }
  }
  return [...deduped.values()].sort((a, b) => SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity] || a.repoAlias.localeCompare(b.repoAlias)).slice(0, limit)
}

/**
 * Deterministically evaluates a custom `source: 'agent'` task against an L0 delta skeleton,
 * optional full staged delta bundle, and optional Workdesk store (`items` or persisted `findings`).
 */
export function evaluateAgentTaskAgainstDelta(
  task: WorkdeskAgentTask,
  skeleton?: DeltaSkeletonL0 | null,
  workdeskStore?: WorkdeskStoreData | null,
  bundle?: StagedDeltaBundle | null
): WorkdeskAgentTaskMatch[] {
  if (!task.enabled) return []
  const now = Date.now()
  const matches: WorkdeskAgentTaskMatch[] = []

  const repoPatterns = cleanScopeList(task.repoFilter)
  const branchPatterns = cleanScopeList(task.branchFilter)
  const pathPatterns = cleanScopeList(task.pathFilter)

  const storeItems = workdeskStore?.items?.length ? workdeskStore.items : workdeskStore?.findings?.length ? Object.values(clusterFindingsToCards(workdeskStore.findings).items) : []

  if (skeleton) {
    const repoMatches = repoPatterns.length === 0 || wildcardMatch(skeleton.repoAlias, repoPatterns) || wildcardMatch(skeleton.repoKey, repoPatterns)
    if (repoMatches) {
      for (const anom of skeleton.anomalies) {
        if (branchPatterns.length > 0 && !matchBranchPatterns(anom.branch, branchPatterns)) continue
        matches.push({
          matchedAt: now,
          repoKey: skeleton.repoKey,
          repoAlias: skeleton.repoAlias,
          branch: anom.branch,
          severity: 'warning',
          summary: `${anom.branch}: ${anom.summary}`,
        })
      }

      for (const grp of skeleton.groups) {
        const branchHit = branchPatterns.length === 0 || matchBranchPatterns(grp.branch, branchPatterns)
        const pathHit = pathPatterns.length === 0 || grp.topModules.some((m) => wildcardMatch(m, pathPatterns))
        if (!branchHit || !pathHit) continue
        if (grp.riskFlags.length > 0 || branchPatterns.length > 0 || pathPatterns.length > 0) {
          matches.push({
            matchedAt: now,
            repoKey: skeleton.repoKey,
            repoAlias: skeleton.repoAlias,
            branch: grp.branch,
            paths: grp.topModules,
            severity: grp.riskFlags.includes('rewrite') || grp.riskFlags.includes('sensitive_path') ? 'warning' : 'info',
            summary: `${grp.branch} (${grp.commitCount} commits, ${grp.fileCount} files): ${grp.sampleSubject || grp.topModules.join(', ')}`,
          })
        }
      }

      if (bundle?.fileHotspots?.length && pathPatterns.length > 0) {
        const hotspotsByBranch = new Map<string, string[]>()
        for (const hotspot of bundle.fileHotspots) {
          if (branchPatterns.length > 0 && !matchBranchPatterns(hotspot.branch, branchPatterns)) continue
          if (!wildcardMatch(hotspot.path, pathPatterns)) continue
          const arr = hotspotsByBranch.get(hotspot.branch) || []
          if (!arr.includes(hotspot.path)) arr.push(hotspot.path)
          hotspotsByBranch.set(hotspot.branch, arr)
        }
        for (const [branch, matchedFiles] of hotspotsByBranch.entries()) {
          matches.push({
            matchedAt: now,
            repoKey: skeleton.repoKey,
            repoAlias: skeleton.repoAlias,
            branch,
            paths: matchedFiles.slice(0, 12),
            severity: 'warning',
            summary: `${branch}: matched ${matchedFiles.slice(0, 3).join(', ')}${matchedFiles.length > 3 ? ` (+${matchedFiles.length - 3})` : ''}`,
          })
        }
      }
    }
  }

  for (const item of storeItems) {
    if (item.state === 'safe') continue
    if (repoPatterns.length > 0 && !wildcardMatch(item.repoAlias, repoPatterns) && !wildcardMatch(item.repoId, repoPatterns)) {
      continue
    }
    if (branchPatterns.length > 0 && !matchBranchPatterns(item.name, branchPatterns)) {
      continue
    }
    if (pathPatterns.length > 0 && !(item.paths || []).some((p) => wildcardMatch(p, pathPatterns))) {
      continue
    }
    matches.push({
      matchedAt: now,
      repoKey: item.repoId,
      repoAlias: item.repoAlias,
      branch: item.name,
      paths: item.paths,
      severity: item.state === 'bad' ? 'blocking' : 'warning',
      summary: `${item.repoAlias}/${item.name}: ${item.summary}`,
      detailsUrl: `/workdesk/tasks/${encodeURIComponent(item.cardId)}/items/${encodeURIComponent(item.id)}`,
    })
  }

  return dedupeWorkdeskAgentMatches(matches)
}
