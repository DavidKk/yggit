import type { AgentOperationRisk, AgentOperationScope, AgentPermissionCategory } from '@/lib/agent/permissions'
import type { WorkdeskBatchOperationKind } from '@/lib/workdesk/batch-queue-types'

export type WorkdeskBatchTaskLabelKey = 'syncDefaultTask' | 'cleanMergedTask' | 'cleanStaleStashesTask'

export interface WorkdeskBatchTaskCapability {
  taskId: string
  operation: WorkdeskBatchOperationKind
  risk: Exclude<AgentOperationRisk, 'blocked'>
  scope: AgentOperationScope
  approvalCategory: AgentPermissionCategory
  labelKey: WorkdeskBatchTaskLabelKey
  requireRemote: boolean
  blockIfDirtyOnTargetBranch: boolean
}

const REGISTRY: readonly WorkdeskBatchTaskCapability[] = [
  {
    taskId: 'sync-default-branches',
    operation: 'sync_default_branch',
    risk: 'write',
    scope: 'remote',
    approvalCategory: 'remote_fetch_pull',
    labelKey: 'syncDefaultTask',
    requireRemote: true,
    blockIfDirtyOnTargetBranch: true,
  },
  {
    taskId: 'clean-merged-branches',
    operation: 'clean_merged_branch',
    risk: 'destructive',
    scope: 'local',
    approvalCategory: 'branch_delete',
    labelKey: 'cleanMergedTask',
    requireRemote: false,
    blockIfDirtyOnTargetBranch: false,
  },
  {
    taskId: 'clean-stale-stashes',
    operation: 'clean_stale_stash',
    risk: 'destructive',
    scope: 'local',
    approvalCategory: 'stash_drop',
    labelKey: 'cleanStaleStashesTask',
    requireRemote: false,
    blockIfDirtyOnTargetBranch: false,
  },
]

const CAPABILITY_BY_TASK_ID = new Map(REGISTRY.map((entry) => [entry.taskId, entry]))

/** Look up declared batch-queue capability metadata for a Workdesk task/card ID. */
export function getWorkdeskBatchTaskCapability(taskId?: string | null): WorkdeskBatchTaskCapability | undefined {
  const key = (taskId || '').trim()
  return key ? CAPABILITY_BY_TASK_ID.get(key) : undefined
}

/** Return true when a Workdesk task/card ID supports origin-paced queue batch execution. */
export function isWorkdeskBatchCapableTask(taskId?: string | null): boolean {
  return Boolean(getWorkdeskBatchTaskCapability(taskId))
}

/** Return all Workdesk task IDs currently registered for safe queue batch execution. */
export function listSupportedWorkdeskBatchTaskIds(): string[] {
  return REGISTRY.map((entry) => entry.taskId)
}
