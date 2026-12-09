import type { AwarenessEventKind, SkillAwarenessConfig, SkillDescriptor } from '@/lib/skills/types'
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
  branch?: string
  paths?: string[]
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
  enabled: boolean
  createdAt: number
  updatedAt: number
  lastRunAt?: number
  lastResults?: WorkdeskAgentTaskMatch[]
}

export const WORKDESK_TASK_PRESETS: readonly WorkdeskTaskPreset[] = [
  {
    presetId: 'preset_sensitive_paths',
    title: 'Sensitive Path Guard',
    description: 'Watch high-risk directories (e.g. payments, auth, migrations) for multi-author overlap or unexpected churn.',
    category: 'review',
    defaultEnabled: true,
    defaultInstruction: 'Flag commits touching payment, auth, or migration files, especially when modified by multiple contributors.',
    defaultScope: { paths: ['src/payment/', 'src/auth/', 'migrations/'], events: ['revisit', 'rewrite'] },
  },
  {
    presetId: 'preset_release_readiness',
    title: 'Release Branch Readiness',
    description: 'Track unmerged feature deltas, history rewrites, and stale sync state on release branches.',
    category: 'merge',
    defaultEnabled: true,
    defaultInstruction: 'Highlight any non-fast-forward history rewrites or blocking merge findings affecting release branches.',
    defaultScope: { branches: ['main', 'master', 'release/*'], events: ['revisit', 'rewrite', 'sync'] },
  },
  {
    presetId: 'preset_history_rewrite_guard',
    title: 'History Rewrite & Ref Drift Guard',
    description: 'Detect non-fast-forward resets, vanished branches, or behind-to-ahead baseline flips on shared branches.',
    category: 'branch',
    defaultEnabled: true,
    defaultInstruction: 'Alert when local snapshot diffing detects rewritten commits, vanished refs, or behind-to-ahead reversals.',
    defaultScope: { branches: ['main', 'master', 'release/*', 'develop'], events: ['rewrite', 'sync'] },
  },
  {
    presetId: 'preset_parallel_branch_watch',
    title: 'Active Feature Drift Watch',
    description: 'Keep tabs on feature branches that flip behind/ahead or drift significantly from upstream.',
    category: 'branch',
    defaultInstruction: 'Notify when tracked feature branches flip from behind to ahead or accumulate large uncommitted churn.',
    defaultScope: { branches: ['feat/*', 'feature/*'], events: ['revisit', 'sync'] },
  },
  {
    presetId: 'preset_hotfix_urgent',
    title: 'Hotfix Fast-Track Watch',
    description: 'Prioritize urgent hotfix/fix branches for unmerged state or conflict risks against release targets.',
    category: 'merge',
    defaultInstruction: 'Surface hotfix/* and fix/* branch progress and any merge/rebase blockers immediately.',
    defaultScope: { branches: ['hotfix/*', 'fix/*'], events: ['revisit', 'rewrite'] },
  },
  {
    presetId: 'preset_config_env_watch',
    title: 'Build & Dependency Guard',
    description: 'Track lockfiles, CI workflows, and core build configs so infra edits are highlighted early.',
    category: 'standard',
    defaultInstruction: 'Call out modifications to package manifests, lockfiles, and workflow configurations.',
    defaultScope: { paths: ['package.json', 'pnpm-lock.yaml', '.github/workflows/', 'next.config'], events: ['revisit'] },
  },
] as const

export const WORKDESK_PRESET_I18N_KEYS: Record<string, { titleKey: string; descKey: string }> = {
  builtin_sensitive_path_awareness: {
    titleKey: 'workdesk.customTasks.presets.sensitivePathsTitle',
    descKey: 'workdesk.customTasks.presets.sensitivePathsDesc',
  },
  builtin_release_branch_awareness: {
    titleKey: 'workdesk.customTasks.presets.releaseReadinessTitle',
    descKey: 'workdesk.customTasks.presets.releaseReadinessDesc',
  },
  builtin_delta_rewrite_awareness: {
    titleKey: 'workdesk.customTasks.presets.historyRewriteTitle',
    descKey: 'workdesk.customTasks.presets.historyRewriteDesc',
  },
  preset_sensitive_paths: {
    titleKey: 'workdesk.customTasks.presets.sensitivePathsTitle',
    descKey: 'workdesk.customTasks.presets.sensitivePathsDesc',
  },
  preset_release_readiness: {
    titleKey: 'workdesk.customTasks.presets.releaseReadinessTitle',
    descKey: 'workdesk.customTasks.presets.releaseReadinessDesc',
  },
  preset_history_rewrite_guard: {
    titleKey: 'workdesk.customTasks.presets.historyRewriteTitle',
    descKey: 'workdesk.customTasks.presets.historyRewriteDesc',
  },
  preset_parallel_branch_watch: {
    titleKey: 'workdesk.customTasks.presets.parallelWatchTitle',
    descKey: 'workdesk.customTasks.presets.parallelWatchDesc',
  },
  preset_hotfix_urgent: {
    titleKey: 'workdesk.customTasks.presets.hotfixTitle',
    descKey: 'workdesk.customTasks.presets.hotfixDesc',
  },
  preset_config_env_watch: {
    titleKey: 'workdesk.customTasks.presets.configEnvTitle',
    descKey: 'workdesk.customTasks.presets.configEnvDesc',
  },
}

const LEGACY_PRESET_TO_SKILL_ID: Record<string, string> = {
  preset_history_rewrite_guard: 'builtin_delta_rewrite_awareness',
  preset_sensitive_paths: 'builtin_sensitive_path_awareness',
  preset_release_readiness: 'builtin_release_branch_awareness',
}

export function resolveSkillIdForTask(task: Pick<WorkdeskAgentTask, 'skillId' | 'presetId'>): string | undefined {
  if (task.skillId?.trim()) return task.skillId.trim()
  if (task.presetId && LEGACY_PRESET_TO_SKILL_ID[task.presetId]) {
    return LEGACY_PRESET_TO_SKILL_ID[task.presetId]
  }
  return task.presetId?.startsWith('builtin_') ? task.presetId : undefined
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

  return {
    category,
    instruction: skill.compactHint?.trim() || skill.description.trim() || skill.name,
    ...(skill.awareness?.scope?.repos?.length ? { repoFilter: [...skill.awareness.scope.repos] } : {}),
    ...(skill.awareness?.scope?.branches?.length ? { branchFilter: [...skill.awareness.scope.branches] } : {}),
    events: skill.awareness?.scope?.events?.length ? [...skill.awareness.scope.events] : ['revisit'],
    ...(skill.awareness?.alwaysInclude ? { alwaysInclude: true } : {}),
    ...(typeof skill.awareness?.priority === 'number' ? { priority: skill.awareness.priority } : {}),
  }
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
  return [
    {
      id: 'agent_builtin_delta_rewrite_awareness',
      source: 'agent',
      origin: 'preset',
      skillId: 'builtin_delta_rewrite_awareness',
      presetId: 'builtin_delta_rewrite_awareness',
      title: 'History Rewrite & Drift Briefing',
      description: 'Detect non-fast-forward resets, vanished branches, or behind-to-ahead baseline flips on shared branches.',
      instruction: 'Alert when local snapshot diffing detects rewritten commits, vanished refs, or behind-to-ahead reversals.',
      category: 'branch',
      branchFilter: ['main', 'master', 'release/*', 'develop'],
      events: ['rewrite', 'sync'],
      alwaysInclude: true,
      priority: 9,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent_builtin_sensitive_path_awareness',
      source: 'agent',
      origin: 'preset',
      skillId: 'builtin_sensitive_path_awareness',
      presetId: 'builtin_sensitive_path_awareness',
      title: 'Sensitive Directory Delta Briefing',
      description: 'Watch high-risk directories (e.g. payments, auth, migrations) for multi-author overlap or unexpected churn.',
      instruction: 'Flag commits touching payment, auth, or migration files, especially when modified by multiple contributors.',
      category: 'review',
      pathFilter: ['src/payment/', 'src/auth/', 'migrations/'],
      events: ['revisit', 'rewrite'],
      priority: 8,
      enabled: true,
      createdAt: now + 1,
      updatedAt: now + 1,
    },
    {
      id: 'agent_builtin_release_branch_awareness',
      source: 'agent',
      origin: 'preset',
      skillId: 'builtin_release_branch_awareness',
      presetId: 'builtin_release_branch_awareness',
      title: 'Release & Blockers Delta Briefing',
      description: 'Track unmerged feature deltas, history rewrites, and stale sync state on release branches.',
      instruction: 'Highlight any non-fast-forward history rewrites or blocking merge findings affecting release branches.',
      category: 'merge',
      branchFilter: ['main', 'master', 'release/*'],
      events: ['revisit', 'rewrite', 'sync'],
      priority: 8,
      enabled: true,
      createdAt: now + 2,
      updatedAt: now + 2,
    },
  ]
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

  if (skeleton) {
    const repoMatches = repoPatterns.length === 0 || wildcardMatch(skeleton.repoAlias, repoPatterns) || wildcardMatch(skeleton.repoKey, repoPatterns)
    if (repoMatches) {
      for (const anom of skeleton.anomalies) {
        if (branchPatterns.length > 0 && !wildcardMatch(anom.branch, branchPatterns)) continue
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
        const branchHit = branchPatterns.length === 0 || wildcardMatch(grp.branch, branchPatterns)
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
          if (branchPatterns.length > 0 && !wildcardMatch(hotspot.branch, branchPatterns)) continue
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

  const storeItems = workdeskStore?.items?.length ? workdeskStore.items : workdeskStore?.findings?.length ? Object.values(clusterFindingsToCards(workdeskStore.findings).items) : []

  for (const item of storeItems) {
    if (item.state === 'safe') continue
    if (repoPatterns.length > 0 && !wildcardMatch(item.repoAlias, repoPatterns) && !wildcardMatch(item.repoId, repoPatterns)) {
      continue
    }
    if (branchPatterns.length > 0 && !wildcardMatch(item.name, branchPatterns)) {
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
