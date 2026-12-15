import type { ScanResult } from '@/lib/workdesk/engine'
import type { Finding, WorkItem } from '@/lib/workdesk/types'

import { getDisabledProgramTaskIdSet } from './program-tasks'

export type WorkdeskAutoLevel = 'off' | 'safe_only' | 'safe_and_warn'

export interface WorkdeskAutomationSpec {
  taskId: string
  scenarioId: 'default-branch-sync' | 'clean-merged-branch' | 'clean-stale-stash'
  maxAllowedLevel: Exclude<WorkdeskAutoLevel, 'off'>
  defaultWhenEnabled: Exclude<WorkdeskAutoLevel, 'off'>
}

const AUTOMATION_STORAGE_KEY = 'yggit.workdesk.automation_policy.v1'
export const WORKDESK_AUTOMATION_CHANGED_EVENT = 'yggit:workdesk_automation_changed'
export const WORKDESK_AUTO_EXECUTED_EVENT = 'yggit:workdesk_auto_executed'
export const AUTO_RETRY_COOLDOWN_MS = 10 * 60 * 1000

const WORKDESK_AUTOMATION_SPECS: readonly WorkdeskAutomationSpec[] = [
  {
    taskId: 'sync-default-branches',
    scenarioId: 'default-branch-sync',
    maxAllowedLevel: 'safe_only',
    defaultWhenEnabled: 'safe_only',
  },
  {
    taskId: 'clean-merged-branches',
    scenarioId: 'clean-merged-branch',
    maxAllowedLevel: 'safe_only',
    defaultWhenEnabled: 'safe_only',
  },
  {
    taskId: 'clean-stale-stashes',
    scenarioId: 'clean-stale-stash',
    maxAllowedLevel: 'safe_and_warn',
    defaultWhenEnabled: 'safe_only',
  },
] as const

const SPEC_BY_TASK_ID = new Map(WORKDESK_AUTOMATION_SPECS.map((spec) => [spec.taskId, spec]))

/** Look up automation eligibility & ceiling tier for a deterministic Workdesk task. */
export function getWorkdeskAutomationSpec(taskId?: string | null): WorkdeskAutomationSpec | undefined {
  const clean = (taskId || '').trim()
  return clean ? SPEC_BY_TASK_ID.get(clean) : undefined
}

/** True only when a Workdesk task can safely support background Agent-queued auto-handling. */
export function isTaskAutomationSupported(taskId?: string | null): boolean {
  return Boolean(getWorkdeskAutomationSpec(taskId))
}

/** Return allowed non-off automation levels for a task, or empty if manual-only locked. */
export function getAllowedAutomationLevels(taskId?: string | null): WorkdeskAutoLevel[] {
  const spec = getWorkdeskAutomationSpec(taskId)
  if (!spec) return ['off']
  return spec.maxAllowedLevel === 'safe_and_warn' ? ['off', 'safe_only', 'safe_and_warn'] : ['off', 'safe_only']
}

export function clampAutomationLevelForTask(taskId: string, level: WorkdeskAutoLevel): WorkdeskAutoLevel {
  const spec = getWorkdeskAutomationSpec(taskId)
  if (!spec || level === 'off') return 'off'
  if (level === 'safe_and_warn' && spec.maxAllowedLevel === 'safe_only') return 'safe_only'
  return level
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
      if (val !== 'safe_only' && val !== 'safe_and_warn') continue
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

export function subscribeWorkdeskAutomationPolicies(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onCustom = () => listener()
  const onStorage = (e: StorageEvent) => {
    if (e.key === AUTOMATION_STORAGE_KEY) listener()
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
  const maxTier = effectiveLevel === 'safe_and_warn' ? 2 : 1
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

export function listAutomatableTaskIds(): string[] {
  return WORKDESK_AUTOMATION_SPECS.map((s) => s.taskId)
}
