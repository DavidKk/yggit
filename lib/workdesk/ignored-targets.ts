import type { WorkdeskIgnoredTarget } from '@/lib/workdesk/types'

export const WORKDESK_IGNORED_TARGETS_KEY = 'yggit.workdesk.ignored_targets.v1'
export const WORKDESK_IGNORED_TARGETS_EVENT = 'yggit:workdesk_ignored_targets_changed'

const SCENARIO_TO_TASK_ID: Record<string, string> = {
  'default-branch-sync': 'sync-default-branches',
  'clean-merged-branch': 'clean-merged-branches',
  'clean-stale-stash': 'clean-stale-stashes',
}

let memoryTargets: WorkdeskIgnoredTarget[] | null = null
const listeners = new Set<() => void>()

export function resolveCanonicalWorkdeskTaskId(taskIdOrScenarioId?: string): string {
  const clean = (taskIdOrScenarioId || '').trim()
  if (!clean) return ''
  return SCENARIO_TO_TASK_ID[clean] || clean
}

function normalizeRepoToken(value?: string): string {
  return (value || '').trim().toLowerCase()
}

export function normalizeIgnoredWorkdeskTargets(raw: unknown): WorkdeskIgnoredTarget[] {
  if (!Array.isArray(raw)) return []
  const dedup = new Map<string, WorkdeskIgnoredTarget>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<WorkdeskIgnoredTarget>
    const taskId = resolveCanonicalWorkdeskTaskId(typeof rec.taskId === 'string' ? rec.taskId : '')
    const repoId = typeof rec.repoId === 'string' ? rec.repoId.trim() : ''
    const repoAlias = typeof rec.repoAlias === 'string' && rec.repoAlias.trim() ? rec.repoAlias.trim() : undefined
    if (!taskId || (!repoId && !repoAlias)) continue
    const key = `${taskId}::${normalizeRepoToken(repoId || repoAlias)}`
    const ignoredAt = typeof rec.ignoredAt === 'number' && Number.isFinite(rec.ignoredAt) ? rec.ignoredAt : Date.now()
    dedup.set(key, {
      taskId,
      repoId: repoId || repoAlias!,
      ...(repoAlias ? { repoAlias } : {}),
      ...(typeof rec.reason === 'string' && rec.reason.trim() ? { reason: rec.reason.trim() } : {}),
      ignoredAt,
      ...(rec.auto ? { auto: true } : {}),
    })
  }
  return Array.from(dedup.values())
}

export function matchesIgnoredWorkdeskTarget(
  entry: Pick<WorkdeskIgnoredTarget, 'taskId' | 'repoId' | 'repoAlias'>,
  taskIdOrScenarioId: string,
  repoId?: string,
  repoAlias?: string
): boolean {
  const targetTask = resolveCanonicalWorkdeskTaskId(taskIdOrScenarioId)
  if (!targetTask || resolveCanonicalWorkdeskTaskId(entry.taskId) !== targetTask) return false

  const entryId = normalizeRepoToken(entry.repoId)
  const entryAlias = normalizeRepoToken(entry.repoAlias)
  const candidateId = normalizeRepoToken(repoId)
  const candidateAlias = normalizeRepoToken(repoAlias)

  if (candidateId && (entryId === candidateId || (entryAlias && entryAlias === candidateId))) return true
  if (candidateAlias && (entryAlias === candidateAlias || entryId === candidateAlias)) return true
  if (candidateId && entryAlias && (candidateId.endsWith(`/${entryAlias}`) || candidateId.endsWith(`\\${entryAlias}`))) return true
  if (entryId && candidateAlias && (entryId.endsWith(`/${candidateAlias}`) || entryId.endsWith(`\\${candidateAlias}`))) return true
  return false
}

export function isWorkdeskTargetIgnoredInList(targets: ReadonlyArray<WorkdeskIgnoredTarget> | undefined, taskIdOrScenarioId: string, repoId?: string, repoAlias?: string): boolean {
  if (!targets || targets.length === 0) return false
  return targets.some((entry) => matchesIgnoredWorkdeskTarget(entry, taskIdOrScenarioId, repoId, repoAlias))
}

export function mergeIgnoredWorkdeskTargets(
  existing: ReadonlyArray<WorkdeskIgnoredTarget> | undefined,
  incoming: ReadonlyArray<Omit<WorkdeskIgnoredTarget, 'ignoredAt'> & { ignoredAt?: number }>
): WorkdeskIgnoredTarget[] {
  return normalizeIgnoredWorkdeskTargets([
    ...(existing ?? []),
    ...incoming.map((item) => ({
      ...item,
      ignoredAt: item.ignoredAt ?? Date.now(),
    })),
  ])
}

function readLocalTargets(): WorkdeskIgnoredTarget[] {
  if (memoryTargets !== null) return memoryTargets
  if (typeof window === 'undefined' || !window.localStorage) {
    return []
  }
  try {
    const raw = window.localStorage.getItem(WORKDESK_IGNORED_TARGETS_KEY)
    const parsed = raw ? normalizeIgnoredWorkdeskTargets(JSON.parse(raw)) : []
    memoryTargets = parsed
    return parsed
  } catch {
    return []
  }
}

function writeLocalTargets(next: WorkdeskIgnoredTarget[]): void {
  const normalized = normalizeIgnoredWorkdeskTargets(next)
  memoryTargets = normalized
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (normalized.length === 0) {
        window.localStorage.removeItem(WORKDESK_IGNORED_TARGETS_KEY)
      } else {
        window.localStorage.setItem(WORKDESK_IGNORED_TARGETS_KEY, JSON.stringify(normalized))
      }
      window.dispatchEvent(new CustomEvent(WORKDESK_IGNORED_TARGETS_EVENT, { detail: normalized }))
    } catch {
      // Ignore storage access errors
    }
  }
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getIgnoredWorkdeskTargets(): WorkdeskIgnoredTarget[] {
  return readLocalTargets()
}

export function isWorkdeskTargetIgnored(taskIdOrScenarioId: string, repoId?: string, repoAlias?: string): boolean {
  return isWorkdeskTargetIgnoredInList(readLocalTargets(), taskIdOrScenarioId, repoId, repoAlias)
}

export function addIgnoredWorkdeskTargets(items: ReadonlyArray<Omit<WorkdeskIgnoredTarget, 'ignoredAt'> & { ignoredAt?: number }>): WorkdeskIgnoredTarget[] {
  if (items.length === 0) return readLocalTargets()
  const merged = mergeIgnoredWorkdeskTargets(readLocalTargets(), items)
  writeLocalTargets(merged)
  return merged
}

export function hydrateIgnoredWorkdeskTargets(serverTargets: ReadonlyArray<WorkdeskIgnoredTarget> | undefined): WorkdeskIgnoredTarget[] {
  const local = readLocalTargets()
  if (!serverTargets || serverTargets.length === 0) return local
  const merged = mergeIgnoredWorkdeskTargets(local, serverTargets)
  if (merged.length !== local.length) {
    writeLocalTargets(merged)
  }
  return merged
}

export function clearIgnoredWorkdeskTargets(taskIdOrScenarioId?: string): WorkdeskIgnoredTarget[] {
  if (!taskIdOrScenarioId) {
    writeLocalTargets([])
    return []
  }
  const canonical = resolveCanonicalWorkdeskTaskId(taskIdOrScenarioId)
  const remaining = readLocalTargets().filter((item) => resolveCanonicalWorkdeskTaskId(item.taskId) !== canonical)
  writeLocalTargets(remaining)
  return remaining
}

export function subscribeWorkdeskIgnoredTargets(listener: () => void): () => void {
  listeners.add(listener)
  if (typeof window === 'undefined') {
    return () => {
      listeners.delete(listener)
    }
  }
  const onEvent = () => listener()
  const onStorage = (e: StorageEvent) => {
    if (e.key === WORKDESK_IGNORED_TARGETS_KEY) {
      memoryTargets = null
      listener()
    }
  }
  window.addEventListener(WORKDESK_IGNORED_TARGETS_EVENT, onEvent)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener(WORKDESK_IGNORED_TARGETS_EVENT, onEvent)
    window.removeEventListener('storage', onStorage)
  }
}

/** Reset cached memory targets for isolated Jest runs. */
export function resetIgnoredWorkdeskTargetsCache(): void {
  memoryTargets = null
}
