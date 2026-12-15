import type { ScanResult } from '@/lib/workdesk/engine'
import type { Finding, WorkItem } from '@/lib/workdesk/types'

import { getDisabledProgramTaskIdSet, WORKDESK_PROGRAM_TASKS } from './program-tasks'

export type WorkdeskAutoLevel = 'off' | 'safe_only' | 'safe_and_warn' | 'all'

export interface WorkdeskAutomationSpec {
  taskId: string
  scenarioId: 'default-branch-sync' | 'clean-merged-branch' | 'clean-stale-stash'
  maxDeterministicLevel: 'safe_only' | 'safe_and_warn'
}

const KNOWN_PROGRAM_TASK_IDS = new Set(WORKDESK_PROGRAM_TASKS.map((t) => t.id))

const AUTOMATION_STORAGE_KEY = 'yggit.workdesk.automation_policy.v1'
const WATCH_AUTOMATION_STORAGE_KEY = 'yggit.workdesk.automation_policy.watch.v1'
export const WORKDESK_AUTOMATION_CHANGED_EVENT = 'yggit:workdesk_automation_changed'
export const WORKDESK_AUTO_EXECUTED_EVENT = 'yggit:workdesk_auto_executed'
export const WORKDESK_WATCH_RUN_FINISHED_EVENT = 'yggit:workdesk_watch_run_finished'
export const AUTO_RETRY_COOLDOWN_MS = 10 * 60 * 1000

const WORKDESK_AUTOMATION_SPECS: readonly WorkdeskAutomationSpec[] = [
  {
    taskId: 'sync-default-branches',
    scenarioId: 'default-branch-sync',
    maxDeterministicLevel: 'safe_only',
  },
  {
    taskId: 'clean-merged-branches',
    scenarioId: 'clean-merged-branch',
    maxDeterministicLevel: 'safe_only',
  },
  {
    taskId: 'clean-stale-stashes',
    scenarioId: 'clean-stale-stash',
    maxDeterministicLevel: 'safe_and_warn',
  },
] as const

const SPEC_BY_TASK_ID = new Map(WORKDESK_AUTOMATION_SPECS.map((spec) => [spec.taskId, spec]))

/** Look up deterministic batch automation spec when a task supports queue execution for L1/L2. */
export function getWorkdeskAutomationSpec(taskId?: string | null): WorkdeskAutomationSpec | undefined {
  const clean = (taskId || '').trim()
  return clean ? SPEC_BY_TASK_ID.get(clean) : undefined
}

/** True for all known Workdesk tasks; high-risk tasks route through Yggi Agent after risk confirmation. */
export function isTaskAutomationSupported(taskId?: string | null): boolean {
  const clean = (taskId || '').trim()
  return Boolean(clean && (SPEC_BY_TASK_ID.has(clean) || KNOWN_PROGRAM_TASK_IDS.has(clean)))
}

/** Return allowed automation levels for a task (`all` unlocks L3/Agent handling after confirmation). */
export function getAllowedAutomationLevels(taskId?: string | null): WorkdeskAutoLevel[] {
  if (!isTaskAutomationSupported(taskId)) return ['off']
  const spec = getWorkdeskAutomationSpec(taskId)
  if (!spec) return ['off', 'all']
  return spec.maxDeterministicLevel === 'safe_and_warn' ? ['off', 'safe_only', 'safe_and_warn', 'all'] : ['off', 'safe_only', 'all']
}

export function requiresHighRiskConfirmation(level: WorkdeskAutoLevel): boolean {
  return level === 'all'
}

export function clampAutomationLevelForTask(taskId: string, level: WorkdeskAutoLevel): WorkdeskAutoLevel {
  if (!isTaskAutomationSupported(taskId) || level === 'off') return 'off'
  const allowed = getAllowedAutomationLevels(taskId)
  if (allowed.includes(level)) return level
  const spec = getWorkdeskAutomationSpec(taskId)
  if (!spec) return level === 'all' ? 'all' : 'off'
  return spec.maxDeterministicLevel
}

/** Read persisted per-task automation policy map (`off` entries are omitted). */
export function getWorkdeskAutomationPolicies(): Record<string, Exclude<WorkdeskAutoLevel, 'off'>> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(AUTOMATION_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, Exclude<WorkdeskAutoLevel, 'off'>> = {}
    for (const [taskId, val] of Object.entries(parsed)) {
      if (val !== 'safe_only' && val !== 'safe_and_warn' && val !== 'all') continue
      const normalized = clampAutomationLevelForTask(taskId, val)
      if (normalized !== 'off') out[taskId] = normalized
    }
    return out
  } catch {
    return {}
  }
}

export function getTaskAutomationLevel(taskId: string): WorkdeskAutoLevel {
  const policies = getWorkdeskAutomationPolicies()
  return policies[taskId] ?? 'off'
}

export function setTaskAutomationLevel(taskId: string, requestedLevel: WorkdeskAutoLevel): Record<string, Exclude<WorkdeskAutoLevel, 'off'>> {
  const current = getWorkdeskAutomationPolicies()
  const next = { ...current }
  const normalized = clampAutomationLevelForTask(taskId, requestedLevel)
  if (normalized === 'off') {
    delete next[taskId]
  } else {
    next[taskId] = normalized
  }

  if (typeof window !== 'undefined') {
    try {
      if (Object.keys(next).length === 0) {
        window.localStorage.removeItem(AUTOMATION_STORAGE_KEY)
      } else {
        window.localStorage.setItem(AUTOMATION_STORAGE_KEY, JSON.stringify(next))
      }
    } catch {
      // Ignore storage write errors
    }
    window.dispatchEvent(new CustomEvent(WORKDESK_AUTOMATION_CHANGED_EVENT, { detail: { policies: next } }))
  }
  return next
}

/** Read persisted opt-in map for custom Skill Watch task automation (all default OFF). */
export function getWorkdeskWatchAutomationMap(): Record<string, true> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(WATCH_AUTOMATION_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, true> = {}
    for (const [taskId, val] of Object.entries(parsed)) {
      if (val === true && taskId.trim()) out[taskId] = true
    }
    return out
  } catch {
    return {}
  }
}

export function isWatchTaskAutomationEnabled(taskId?: string | null): boolean {
  const clean = (taskId || '').trim()
  if (!clean) return false
  return getWorkdeskWatchAutomationMap()[clean] === true
}

export function setWatchTaskAutomationEnabled(taskId: string, enabled: boolean): Record<string, true> {
  const clean = (taskId || '').trim()
  const current = getWorkdeskWatchAutomationMap()
  const next: Record<string, true> = { ...current }
  if (clean) {
    if (enabled) next[clean] = true
    else delete next[clean]
  }
  if (typeof window !== 'undefined') {
    try {
      if (Object.keys(next).length === 0) {
        window.localStorage.removeItem(WATCH_AUTOMATION_STORAGE_KEY)
      } else {
        window.localStorage.setItem(WATCH_AUTOMATION_STORAGE_KEY, JSON.stringify(next))
      }
    } catch {
      // Ignore storage write errors
    }
    window.dispatchEvent(new CustomEvent(WORKDESK_AUTOMATION_CHANGED_EVENT, { detail: { watchPolicies: next } }))
  }
  return next
}

export const RECOMMENDED_AUTOMATION_PRESET: Readonly<Record<string, Exclude<WorkdeskAutoLevel, 'off'>>> = {
  'sync-default-branches': 'safe_only',
  'clean-merged-branches': 'safe_only',
  'clean-stale-stashes': 'safe_only',
}

/**
 * Enable L1 low-risk automation for routine tasks (`sync-default-branches`, `clean-merged-branches`,
 * `clean-stale-stashes`) while preserving any higher tiers already confirmed by the user.
 */
export function applyRecommendedAutomationPreset(): Record<string, Exclude<WorkdeskAutoLevel, 'off'>> {
  const current = getWorkdeskAutomationPolicies()
  const next: Record<string, Exclude<WorkdeskAutoLevel, 'off'>> = { ...current }
  for (const [taskId, level] of Object.entries(RECOMMENDED_AUTOMATION_PRESET)) {
    if (!next[taskId]) next[taskId] = level
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUTOMATION_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage write errors
    }
    window.dispatchEvent(new CustomEvent(WORKDESK_AUTOMATION_CHANGED_EVENT, { detail: { policies: next } }))
  }
  return next
}

/** Reset both program and Watch task automation back to full manual (`off`). */
export function resetAllWorkdeskAutomationToManual(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(AUTOMATION_STORAGE_KEY)
      window.localStorage.removeItem(WATCH_AUTOMATION_STORAGE_KEY)
    } catch {
      // Ignore storage remove errors
    }
    window.dispatchEvent(new CustomEvent(WORKDESK_AUTOMATION_CHANGED_EVENT, { detail: { policies: {}, watchPolicies: {} } }))
  }
}

export function subscribeWorkdeskAutomationPolicies(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onCustom = () => listener()
  const onStorage = (e: StorageEvent) => {
    if (e.key === AUTOMATION_STORAGE_KEY || e.key === WATCH_AUTOMATION_STORAGE_KEY) listener()
  }
  window.addEventListener(WORKDESK_AUTOMATION_CHANGED_EVENT, onCustom)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(WORKDESK_AUTOMATION_CHANGED_EVENT, onCustom)
    window.removeEventListener('storage', onStorage)
  }
}

export function resolveWorkdeskItemSeverityTier(item: Pick<WorkItem, 'state'>): 1 | 2 | 3 {
  if (item.state === 'bad') return 3
  if (item.state === 'warn') return 2
  return 1
}

export function selectAutoRunnableTargets(params: { taskId: string; result: ScanResult; level: WorkdeskAutoLevel; cooldownByKey?: ReadonlyMap<string, number>; now?: number }): {
  itemIds: string[]
  cooldownKeyByItemId: Record<string, string>
  skippedAboveTier: number
  skippedCooldown: number
} {
  const { taskId, result, level, cooldownByKey, now = Date.now() } = params
  const spec = getWorkdeskAutomationSpec(taskId)
  if (!spec || level === 'off') {
    return { itemIds: [], cooldownKeyByItemId: {}, skippedAboveTier: 0, skippedCooldown: 0 }
  }
  if (getDisabledProgramTaskIdSet().has(taskId)) {
    return { itemIds: [], cooldownKeyByItemId: {}, skippedAboveTier: 0, skippedCooldown: 0 }
  }

  const effectiveLevel = clampAutomationLevelForTask(taskId, level)
  if (effectiveLevel === 'off') {
    return { itemIds: [], cooldownKeyByItemId: {}, skippedAboveTier: 0, skippedCooldown: 0 }
  }
  const specCeiling = spec.maxDeterministicLevel === 'safe_and_warn' ? 2 : 1
  const requestedTier = effectiveLevel === 'all' ? specCeiling : effectiveLevel === 'safe_and_warn' ? 2 : 1
  const maxTier = Math.min(specCeiling, requestedTier)
  const findingsById = new Map<string, Finding>(result.findings.map((f) => [f.id, f]))

  const itemIds: string[] = []
  const cooldownKeyByItemId: Record<string, string> = {}
  let skippedAboveTier = 0
  let skippedCooldown = 0

  for (const item of Object.values(result.items)) {
    if (item.cardId !== taskId) continue
    const tier = resolveWorkdeskItemSeverityTier(item)
    if (tier > maxTier) {
      skippedAboveTier += 1
      continue
    }

    const linkedFindings = (item.findingIds ?? []).map((fid) => findingsById.get(fid)).filter((f): f is Finding => Boolean(f))
    if (linkedFindings.length > 0 && linkedFindings.every((f) => f.lifecycle !== 'open')) {
      continue
    }

    const dedupKey = `${taskId}::${linkedFindings[0]?.fingerprint || item.repoId}::${item.name}`
    const lastFailedAt = cooldownByKey?.get(dedupKey)
    if (typeof lastFailedAt === 'number' && now - lastFailedAt < AUTO_RETRY_COOLDOWN_MS) {
      skippedCooldown += 1
      continue
    }

    itemIds.push(item.id)
    cooldownKeyByItemId[item.id] = dedupKey
  }

  return { itemIds, cooldownKeyByItemId, skippedAboveTier, skippedCooldown }
}

/**
 * Select open items requiring full Yggi Agent handling when `level === 'all'` (L3/high-risk on
 * batch tasks, or all open items on tasks without a deterministic batch endpoint).
 */
export function selectAutoAgentFallbackTargets(params: {
  taskId: string
  result: ScanResult
  level: WorkdeskAutoLevel
  excludeItemIds?: ReadonlySet<string>
  cooldownByKey?: ReadonlyMap<string, number>
  now?: number
}): WorkItem[] {
  const { taskId, result, level, excludeItemIds, cooldownByKey, now = Date.now() } = params
  if (!isTaskAutomationSupported(taskId) || clampAutomationLevelForTask(taskId, level) !== 'all') return []
  if (getDisabledProgramTaskIdSet().has(taskId)) return []

  const spec = getWorkdeskAutomationSpec(taskId)
  const specCeiling = spec ? (spec.maxDeterministicLevel === 'safe_and_warn' ? 2 : 1) : 0
  const findingsById = new Map<string, Finding>(result.findings.map((f) => [f.id, f]))
  const selected: WorkItem[] = []

  for (const item of Object.values(result.items)) {
    if (item.cardId !== taskId) continue
    if (excludeItemIds?.has(item.id)) continue
    const tier = resolveWorkdeskItemSeverityTier(item)
    if (spec && tier <= specCeiling) continue

    const linkedFindings = (item.findingIds ?? []).map((fid) => findingsById.get(fid)).filter((f): f is Finding => Boolean(f))
    if (linkedFindings.length > 0 && linkedFindings.every((f) => f.lifecycle !== 'open')) continue

    const dedupKey = `${taskId}::agent::${linkedFindings[0]?.fingerprint || item.repoId}::${item.name}`
    const lastFailedAt = cooldownByKey?.get(dedupKey)
    if (typeof lastFailedAt === 'number' && now - lastFailedAt < AUTO_RETRY_COOLDOWN_MS) continue

    selected.push(item)
  }

  return selected
}

export function listAutomatableTaskIds(): string[] {
  return WORKDESK_PROGRAM_TASKS.map((t) => t.id)
}
