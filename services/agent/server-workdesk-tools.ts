import { WORKDESK_TASK_PRESETS } from '@/lib/workdesk/agent-tasks'
import type { WorkdeskBatchTargetItem } from '@/lib/workdesk/batch-queue-types'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import {
  createServerAgentTask,
  deleteServerAgentTask,
  getWorkdeskTaskDetailForAgent,
  listAllWorkdeskTasksForAgent,
  readServerWorkdeskStore,
  runServerAgentWorkdeskTask,
  updateServerAgentTask,
} from '@/services/git/workdesk-agent-tasks-store'
import { executeWorkdeskBatchTask } from '@/services/git/workdesk-batch-executor'

export interface ServerWorkdeskToolResult {
  ok: boolean
  data?: Record<string, unknown>
  error?: string
}

export function executeLocalServerWorkdeskTool(tool: string, args: Record<string, unknown> = {}, baseDir?: string): ServerWorkdeskToolResult {
  switch (tool) {
    case 'list_task_presets':
      return { ok: true, data: { total: WORKDESK_TASK_PRESETS.length, presets: WORKDESK_TASK_PRESETS } }

    case 'list_workdesk_tasks': {
      const source = args.source === 'git' || args.source === 'agent' ? args.source : 'all'
      const category = typeof args.category === 'string' ? args.category : undefined
      return { ok: true, data: listAllWorkdeskTasksForAgent({ source, category }, baseDir) }
    }

    case 'get_workdesk_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const detail = getWorkdeskTaskDetailForAgent(taskId, baseDir)
      if (!detail) return { ok: false, error: `Workdesk task "${taskId}" was not found.` }
      return { ok: true, data: detail }
    }

    case 'get_task_results': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const detail = getWorkdeskTaskDetailForAgent(taskId, baseDir)
      if (!detail) return { ok: false, error: `Workdesk task "${taskId}" was not found.` }
      if (detail.source === 'agent') {
        const task = detail.task as { lastRunAt?: number; lastResults?: unknown[] }
        return {
          ok: true,
          data: { taskId, source: 'agent', lastRunAt: task.lastRunAt || null, results: task.lastResults || [] },
        }
      }
      const store = readServerWorkdeskStore(baseDir)
      const allStoreItems =
        Array.isArray(store?.items) && store.items.length > 0
          ? store.items
          : Array.isArray(store?.findings) && store.findings.length > 0
            ? Object.values(clusterFindingsToCards(store.findings).items)
            : []
      const items = allStoreItems.filter((item) => item.cardId === taskId)
      const offset = typeof args.offset === 'number' && Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0
      const limit = typeof args.limit === 'number' && Number.isInteger(args.limit) && args.limit >= 1 ? Math.min(100, args.limit) : 50
      return {
        ok: true,
        data: {
          taskId,
          source: detail.source,
          total: items.length,
          offset,
          results: items.slice(offset, offset + limit).map((item) => ({
            id: item.id,
            cardId: item.cardId,
            repoId: item.repoId,
            repoAlias: item.repoAlias,
            name: item.name,
            state: item.state,
            summary: item.summary,
            meta: item.meta,
            detailsUrl: `/workdesk/tasks/${encodeURIComponent(item.cardId)}/items/${encodeURIComponent(item.id)}`,
          })),
        },
      }
    }

    case 'create_agent_task': {
      const title = typeof args.title === 'string' ? args.title.trim() : ''
      const instruction = typeof args.instruction === 'string' ? args.instruction.trim() : ''
      const presetId = typeof args.presetId === 'string' ? args.presetId.trim() : undefined
      if (!title && !presetId) {
        return { ok: false, error: 'title or presetId is required for create_agent_task' }
      }
      const task = createServerAgentTask(
        {
          title,
          description: typeof args.description === 'string' ? args.description : undefined,
          instruction,
          category: typeof args.category === 'string' ? (args.category as 'branch' | 'merge' | 'standard' | 'review') : undefined,
          presetId,
          repoFilter: Array.isArray(args.repoFilter) ? args.repoFilter.filter((v): v is string => typeof v === 'string') : undefined,
          branchFilter: Array.isArray(args.branchFilter) ? args.branchFilter.filter((v): v is string => typeof v === 'string') : undefined,
          pathFilter: Array.isArray(args.pathFilter) ? args.pathFilter.filter((v): v is string => typeof v === 'string') : undefined,
          enabled: args.enabled !== false,
        },
        baseDir
      )
      return { ok: true, data: { task } }
    }

    case 'update_workdesk_task':
    case 'toggle_workdesk_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const res = updateServerAgentTask(
        taskId,
        {
          ...(typeof args.title === 'string' ? { title: args.title } : {}),
          ...(typeof args.description === 'string' ? { description: args.description } : {}),
          ...(typeof args.instruction === 'string' ? { instruction: args.instruction } : {}),
          ...(typeof args.category === 'string' ? { category: args.category as 'branch' | 'merge' | 'standard' | 'review' } : {}),
          ...(Array.isArray(args.repoFilter) ? { repoFilter: args.repoFilter.filter((v): v is string => typeof v === 'string') } : {}),
          ...(Array.isArray(args.branchFilter) ? { branchFilter: args.branchFilter.filter((v): v is string => typeof v === 'string') } : {}),
          ...(Array.isArray(args.pathFilter) ? { pathFilter: args.pathFilter.filter((v): v is string => typeof v === 'string') } : {}),
          ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
        },
        baseDir
      )
      return res.ok ? { ok: true, data: { task: res.task } } : { ok: false, error: res.error }
    }

    case 'delete_agent_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const res = deleteServerAgentTask(taskId, baseDir)
      return res.ok ? { ok: true, data: { deletedId: res.deletedId } } : { ok: false, error: res.error }
    }

    case 'run_workdesk_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const snapshotId = typeof args.snapshotId === 'string' ? args.snapshotId.trim() : undefined
      const res = runServerAgentWorkdeskTask(taskId, { snapshotId }, baseDir)
      return res.ok ? { ok: true, data: { task: res.task, matches: res.matches } } : { ok: false, error: res.error }
    }

    default:
      return { ok: false, error: `Unsupported workdesk server tool: ${tool}` }
  }
}

/**
 * Execute async queue-paced Workdesk batch tools on the local server.
 */
export async function executeLocalServerWorkdeskBatchTool(args: Record<string, unknown> = {}, baseDir?: string): Promise<ServerWorkdeskToolResult> {
  const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
  if (!taskId) {
    return { ok: false, error: 'taskId is required for execute_workdesk_batch' }
  }

  const concurrency = typeof args.concurrency === 'number' ? args.concurrency : undefined
  const dryRun = args.dryRun === true
  const locale = typeof args.locale === 'string' ? args.locale : undefined
  const repoIds = Array.isArray(args.repoIds) ? args.repoIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : undefined
  const itemIds = Array.isArray(args.itemIds) ? args.itemIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : undefined
  const items = Array.isArray(args.items) ? (args.items as WorkdeskBatchTargetItem[]) : undefined

  const report = await executeWorkdeskBatchTask({
    taskId,
    concurrency,
    dryRun,
    repoIds,
    itemIds,
    items,
    locale,
    baseDir,
  })
  const noMatchedTargets = Boolean(repoIds?.length) && report.total === 0
  return {
    ok: !noMatchedTargets && report.unresolvedItems.every((item) => item.reasonCode !== 'unsupported_task'),
    data: report as unknown as Record<string, unknown>,
    ...(noMatchedTargets
      ? { error: report.summaryText || `No matching open Workdesk items found for: ${repoIds?.join(', ')}` }
      : report.unresolvedItems.some((item) => item.reasonCode === 'unsupported_task')
        ? { error: report.unresolvedItems[0]?.reasonMessage || `Unsupported batch task: ${taskId}` }
        : {}),
  }
}
