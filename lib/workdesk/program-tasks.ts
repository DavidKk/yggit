/**
 * Catalog and client preference store for deterministic Workdesk program tasks (`categorySource: 'rule'`).
 */

export type WorkdeskProgramTaskCategory = 'branch' | 'merge' | 'standard' | 'review'

export interface WorkdeskProgramTaskMeta {
  id: string
  i18nKey: string
  categoryId: WorkdeskProgramTaskCategory
}

export const WORKDESK_PROGRAM_TASKS: readonly WorkdeskProgramTaskMeta[] = [
  { id: 'sync-default-branches', i18nKey: 'syncDefaultBranches', categoryId: 'branch' },
  { id: 'remote-health-audit', i18nKey: 'remoteHealthAudit', categoryId: 'branch' },
  { id: 'worktree-parallel-dev', i18nKey: 'worktreeParallelDev', categoryId: 'branch' },
  { id: 'clean-merged-branches', i18nKey: 'cleanMergedBranches', categoryId: 'branch' },
  { id: 'clean-stale-stashes', i18nKey: 'cleanStaleStashes', categoryId: 'branch' },
  { id: 'review-stale-diverged-branches', i18nKey: 'reviewStaleDivergedBranches', categoryId: 'branch' },
  { id: 'clean-worktrees', i18nKey: 'cleanWorktrees', categoryId: 'branch' },
  { id: 'merge-diverged-branches', i18nKey: 'mergeDivergedBranches', categoryId: 'merge' },
  { id: 'standard-repo-hygiene', i18nKey: 'standardRepoHygiene', categoryId: 'standard' },
  { id: 'standard-case-sensitivity', i18nKey: 'standardCaseSensitivity', categoryId: 'standard' },
  { id: 'standard-project-organization', i18nKey: 'standardProjectOrganization', categoryId: 'standard' },
  { id: 'review-pending-commits', i18nKey: 'reviewPendingCommits', categoryId: 'review' },
  { id: 'review-sensitive-secrets', i18nKey: 'reviewSensitiveSecrets', categoryId: 'review' },
] as const

export const PROGRAM_CARD_I18N_MAP: Record<string, string> = Object.fromEntries(WORKDESK_PROGRAM_TASKS.map((t) => [t.id, t.i18nKey]))

const DISABLED_PROGRAM_TASKS_KEY = 'yggit.workdesk.disabled_program_tasks.v1'
export const WORKDESK_PROGRAM_TASKS_CHANGED_EVENT = 'yggit:workdesk_program_tasks_changed'

const KNOWN_PROGRAM_TASK_IDS = new Set(WORKDESK_PROGRAM_TASKS.map((t) => t.id))

export function getDisabledProgramTaskIds(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(DISABLED_PROGRAM_TASKS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return Array.from(new Set(parsed.filter((id): id is string => typeof id === 'string' && KNOWN_PROGRAM_TASK_IDS.has(id))))
  } catch {
    return []
  }
}

export function getDisabledProgramTaskIdSet(): Set<string> {
  return new Set(getDisabledProgramTaskIds())
}

function writeDisabledProgramTaskIds(ids: string[]): string[] {
  const normalized = Array.from(new Set(ids.filter((id) => KNOWN_PROGRAM_TASK_IDS.has(id))))
  if (typeof window !== 'undefined') {
    try {
      if (normalized.length === 0) {
        window.localStorage.removeItem(DISABLED_PROGRAM_TASKS_KEY)
      } else {
        window.localStorage.setItem(DISABLED_PROGRAM_TASKS_KEY, JSON.stringify(normalized))
      }
    } catch {
      // Ignore storage write failures in restricted environments
    }
    window.dispatchEvent(new CustomEvent(WORKDESK_PROGRAM_TASKS_CHANGED_EVENT, { detail: { disabledIds: normalized } }))
  }
  return normalized
}

export function setProgramTaskEnabled(taskId: string, enabled: boolean): string[] {
  if (!KNOWN_PROGRAM_TASK_IDS.has(taskId)) return getDisabledProgramTaskIds()
  const next = new Set(getDisabledProgramTaskIds())
  if (enabled) {
    next.delete(taskId)
  } else {
    next.add(taskId)
  }
  return writeDisabledProgramTaskIds([...next])
}

export function resetProgramTasksEnabled(): string[] {
  return writeDisabledProgramTaskIds([])
}

export function subscribeDisabledProgramTaskIds(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onChanged = () => listener()
  const onStorage = (e: StorageEvent) => {
    if (e.key === DISABLED_PROGRAM_TASKS_KEY) listener()
  }
  window.addEventListener(WORKDESK_PROGRAM_TASKS_CHANGED_EVENT, onChanged)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(WORKDESK_PROGRAM_TASKS_CHANGED_EVENT, onChanged)
    window.removeEventListener('storage', onStorage)
  }
}
