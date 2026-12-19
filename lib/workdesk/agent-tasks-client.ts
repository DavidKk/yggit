'use client'

import { notifyAgentRunsChanged } from '@/lib/agent/local-server-sync'
import { getDriverMode } from '@/lib/git/driver'
import { readStoredLocale } from '@/lib/i18n'
import { saveSkill } from '@/lib/skills/storage'
import type { SkillDescriptor } from '@/lib/skills/types'
import { isTeamWorkspaceScopeActive, readScopedUserConfig, writeScopedUserConfig } from '@/lib/team/scoped-user-config'
import {
  type AgentTaskCategory,
  type AgentTaskOrigin,
  buildDefaultSeededPresetTasks,
  evaluateAgentTaskAgainstDelta,
  isRetiredWorkdeskPresetTask,
  WORKDESK_TASK_PRESETS,
  type WorkdeskAgentTask,
  type WorkdeskAgentTaskMatch,
} from '@/lib/workdesk/agent-tasks'
import { readClientDeltaSnapshot } from '@/lib/workdesk/delta-query'
import { loadWorkdeskStore } from '@/lib/workdesk/storage'

const EDGE_TASKS_STORAGE_KEY = 'yggit.workdesk.agent_tasks.v1'
export const WORKDESK_AGENT_TASKS_CHANGED_EVENT = 'yggit:workdesk_agent_tasks_changed'

export function notifyWorkdeskAgentTasksChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(WORKDESK_AGENT_TASKS_CHANGED_EVENT))
  }
}

interface EdgeTasksStoreShape {
  version: 1
  initialized: boolean
  dismissedPresetIds: string[]
  tasks: WorkdeskAgentTask[]
}

function readEdgeTasks(): WorkdeskAgentTask[] {
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<EdgeTasksStoreShape>('workdesk_rules')
    if (scoped && Array.isArray(scoped.tasks)) {
      return scoped.tasks.filter((t) => !isRetiredWorkdeskPresetTask(t))
    }
    return buildDefaultSeededPresetTasks()
  }
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(EDGE_TASKS_STORAGE_KEY)
    if (!raw) {
      const seeded = buildDefaultSeededPresetTasks()
      const initPayload: EdgeTasksStoreShape = { version: 1, initialized: true, dismissedPresetIds: [], tasks: seeded }
      window.localStorage.setItem(EDGE_TASKS_STORAGE_KEY, JSON.stringify(initPayload))
      return seeded
    }
    const parsed = JSON.parse(raw) as WorkdeskAgentTask[] | EdgeTasksStoreShape
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.tasks) ? parsed.tasks : []
    return list.filter((t) => !isRetiredWorkdeskPresetTask(t))
  } catch {
    return []
  }
}

function writeEdgeTasks(tasks: WorkdeskAgentTask[]): void {
  if (isTeamWorkspaceScopeActive()) {
    const payload: EdgeTasksStoreShape = { version: 1, initialized: true, dismissedPresetIds: [], tasks }
    void writeScopedUserConfig('workdesk_rules', payload)
    notifyWorkdeskAgentTasksChanged()
    return
  }
  if (typeof window !== 'undefined') {
    try {
      const payload: EdgeTasksStoreShape = { version: 1, initialized: true, dismissedPresetIds: [], tasks }
      window.localStorage.setItem(EDGE_TASKS_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // Ignore storage quota errors
    }
  }
  notifyWorkdeskAgentTasksChanged()
}

function isSystemCardId(taskId: string): boolean {
  return /^(sync-default-branches|standard-repo-hygiene|standard-project-organization|code-review-pending-push|worktree-parallel-dev|merge-diverged-branches)$/.test(taskId.trim())
}

export async function executeEdgeWorkdeskAgentTool(toolName: string, args: Record<string, unknown>): Promise<{ ok: boolean; result: unknown }> {
  const tasks = readEdgeTasks()
  const store = await loadWorkdeskStore().catch(() => null)

  switch (toolName) {
    case 'list_task_presets':
      return { ok: true, result: { total: WORKDESK_TASK_PRESETS.length, presets: WORKDESK_TASK_PRESETS } }

    case 'list_workdesk_tasks': {
      const sourceFilter = typeof args.source === 'string' ? args.source : 'all'
      const catFilter = typeof args.category === 'string' ? args.category.trim().toLowerCase() : ''
      const agentTasks = sourceFilter === 'git' ? [] : tasks.filter((t) => !catFilter || t.category.toLowerCase() === catFilter)
      const systemCards =
        sourceFilter === 'agent'
          ? []
          : (store?.cards || [])
              .filter((c) => !catFilter || c.categoryId.toLowerCase() === catFilter)
              .map((c) => ({
                id: c.id,
                source: c.categorySource === 'rule' ? 'rule' : 'git',
                title: c.title,
                summary: c.summary,
                categoryId: c.categoryId,
                state: c.state,
                itemCount: c.itemIds.length,
                updatedAt: c.updatedAt,
              }))
      return { ok: true, result: { agentTasks, systemCards } }
    }

    case 'get_workdesk_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, result: { error: 'taskId is required' } }
      const agentTask = tasks.find((t) => t.id === taskId)
      if (agentTask) return { ok: true, result: { source: 'agent', task: agentTask } }
      const card = store?.cards?.find((c) => c.id === taskId)
      if (!card) return { ok: false, result: { error: `Workdesk task "${taskId}" was not found.` } }
      const items = (store?.items || []).filter((i) => i.cardId === card.id)
      return { ok: true, result: { source: card.categorySource === 'rule' ? 'rule' : 'git', card, items: items.slice(0, 30), totalItems: items.length } }
    }

    case 'get_task_results': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, result: { error: 'taskId is required' } }
      const agentTask = tasks.find((t) => t.id === taskId)
      if (agentTask) {
        return { ok: true, result: { taskId, source: 'agent', lastRunAt: agentTask.lastRunAt || null, results: agentTask.lastResults || [] } }
      }
      const items = (store?.items || []).filter((i) => i.cardId === taskId)
      return {
        ok: true,
        result: {
          taskId,
          source: 'git',
          total: items.length,
          results: items.slice(0, 30).map((item) => ({
            id: item.id,
            cardId: item.cardId,
            repoAlias: item.repoAlias,
            name: item.name,
            state: item.state,
            summary: item.summary,
            detailsUrl: `/workdesk/tasks/${encodeURIComponent(item.cardId)}/items/${encodeURIComponent(item.id)}`,
          })),
        },
      }
    }

    case 'create_agent_task': {
      const title = typeof args.title === 'string' ? args.title.trim() : ''
      const instruction = typeof args.instruction === 'string' ? args.instruction.trim() : ''
      const skillId = typeof args.skillId === 'string' ? args.skillId.trim() : undefined
      const presetId = typeof args.presetId === 'string' ? args.presetId.trim() : undefined
      const preset = presetId ? WORKDESK_TASK_PRESETS.find((p) => p.presetId === presetId) : undefined
      if (!title && !preset && !skillId) return { ok: false, result: { error: 'title, presetId, or skillId is required' } }
      const now = Date.now()
      if (skillId) {
        const existingIdx = tasks.findIndex((t) => t.skillId === skillId || t.presetId === skillId)
        if (existingIdx !== -1) {
          const cur = tasks[existingIdx]
          const updated: WorkdeskAgentTask = {
            ...cur,
            skillId,
            ...(title ? { title } : {}),
            ...(typeof args.description === 'string' ? { description: args.description.trim() } : {}),
            ...(instruction ? { instruction } : {}),
            ...(typeof args.category === 'string' ? { category: args.category as AgentTaskCategory } : {}),
            ...(Array.isArray(args.repoFilter) ? { repoFilter: args.repoFilter.filter((v): v is string => typeof v === 'string') } : {}),
            ...(Array.isArray(args.branchFilter) ? { branchFilter: args.branchFilter.filter((v): v is string => typeof v === 'string') } : {}),
            ...(Array.isArray(args.pathFilter) ? { pathFilter: args.pathFilter.filter((v): v is string => typeof v === 'string') } : {}),
            ...(Array.isArray(args.events) ? { events: args.events.filter((v): v is 'revisit' | 'rewrite' | 'sync' => v === 'revisit' || v === 'rewrite' || v === 'sync') } : {}),
            ...(typeof args.alwaysInclude === 'boolean' ? { alwaysInclude: args.alwaysInclude } : {}),
            ...(typeof args.priority === 'number' ? { priority: args.priority } : {}),
            enabled: args.enabled !== false,
            updatedAt: now,
          }
          tasks[existingIdx] = updated
          writeEdgeTasks(tasks)
          return { ok: true, result: { task: updated } }
        }
      }
      const origin: AgentTaskOrigin = args.origin === 'preset' || args.origin === 'user' || args.origin === 'agent' ? args.origin : preset ? 'preset' : 'agent'
      const task: WorkdeskAgentTask = {
        id: `agent_task_${now.toString(36)}`,
        source: 'agent',
        origin,
        ...(skillId ? { skillId } : {}),
        title: title || preset!.title,
        description: typeof args.description === 'string' ? args.description.trim() : preset?.description || '',
        instruction: instruction || preset?.defaultInstruction || '',
        category: (typeof args.category === 'string' ? args.category : preset?.category || 'review') as AgentTaskCategory,
        ...(preset ? { presetId: preset.presetId } : presetId ? { presetId } : {}),
        ...(Array.isArray(args.repoFilter) ? { repoFilter: args.repoFilter.filter((v): v is string => typeof v === 'string') } : {}),
        ...(Array.isArray(args.branchFilter)
          ? { branchFilter: args.branchFilter.filter((v): v is string => typeof v === 'string') }
          : preset?.defaultScope.branches
            ? { branchFilter: [...preset.defaultScope.branches] }
            : {}),
        ...(Array.isArray(args.pathFilter)
          ? { pathFilter: args.pathFilter.filter((v): v is string => typeof v === 'string') }
          : preset?.defaultScope.paths
            ? { pathFilter: [...preset.defaultScope.paths] }
            : {}),
        ...(Array.isArray(args.events)
          ? { events: args.events.filter((v): v is 'revisit' | 'rewrite' | 'sync' => v === 'revisit' || v === 'rewrite' || v === 'sync') }
          : preset?.defaultScope.events
            ? { events: [...preset.defaultScope.events] }
            : {}),
        ...(typeof args.alwaysInclude === 'boolean' ? { alwaysInclude: args.alwaysInclude } : {}),
        ...(typeof args.priority === 'number' ? { priority: args.priority } : {}),
        enabled: args.enabled !== false,
        createdAt: now,
        updatedAt: now,
      }
      writeEdgeTasks([task, ...tasks])
      return { ok: true, result: { task } }
    }

    case 'update_workdesk_task':
    case 'toggle_workdesk_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, result: { error: 'taskId is required' } }
      if (isSystemCardId(taskId) || store?.cards?.some((c) => c.id === taskId && c.categorySource !== 'agent')) {
        return { ok: false, result: { error: `Deterministic system Workdesk task "${taskId}" cannot be modified by Agent tools.` } }
      }
      const idx = tasks.findIndex((t) => t.id === taskId)
      if (idx === -1) return { ok: false, result: { error: `Agent Workdesk task "${taskId}" was not found.` } }
      const cur = tasks[idx]
      const updated: WorkdeskAgentTask = {
        ...cur,
        ...(typeof args.skillId === 'string' && args.skillId.trim() ? { skillId: args.skillId.trim() } : {}),
        ...(typeof args.title === 'string' && args.title.trim() ? { title: args.title.trim() } : {}),
        ...(typeof args.description === 'string' ? { description: args.description.trim() } : {}),
        ...(typeof args.instruction === 'string' && args.instruction.trim() ? { instruction: args.instruction.trim() } : {}),
        ...(typeof args.category === 'string' ? { category: args.category as AgentTaskCategory } : {}),
        ...(Array.isArray(args.repoFilter) ? { repoFilter: args.repoFilter.filter((v): v is string => typeof v === 'string') } : {}),
        ...(Array.isArray(args.branchFilter) ? { branchFilter: args.branchFilter.filter((v): v is string => typeof v === 'string') } : {}),
        ...(Array.isArray(args.pathFilter) ? { pathFilter: args.pathFilter.filter((v): v is string => typeof v === 'string') } : {}),
        ...(Array.isArray(args.events) ? { events: args.events.filter((v): v is 'revisit' | 'rewrite' | 'sync' => v === 'revisit' || v === 'rewrite' || v === 'sync') } : {}),
        ...(typeof args.alwaysInclude === 'boolean' ? { alwaysInclude: args.alwaysInclude } : {}),
        ...(typeof args.priority === 'number' ? { priority: args.priority } : {}),
        ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
        updatedAt: Date.now(),
      }
      tasks[idx] = updated
      writeEdgeTasks(tasks)
      return { ok: true, result: { task: updated } }
    }

    case 'delete_agent_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      if (!taskId) return { ok: false, result: { error: 'taskId is required' } }
      if (isSystemCardId(taskId) || store?.cards?.some((c) => c.id === taskId && c.categorySource !== 'agent')) {
        return { ok: false, result: { error: `Deterministic system Workdesk task "${taskId}" cannot be deleted by Agent tools.` } }
      }
      const next = tasks.filter((t) => t.id !== taskId)
      if (next.length === tasks.length) return { ok: false, result: { error: `Agent Workdesk task "${taskId}" was not found.` } }
      writeEdgeTasks(next)
      return { ok: true, result: { deletedId: taskId } }
    }

    case 'run_workdesk_task': {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : ''
      const idx = tasks.findIndex((t) => t.id === taskId)
      if (idx === -1) return { ok: false, result: { error: `Agent Workdesk task "${taskId}" was not found.` } }
      const snapshotId = typeof args.snapshotId === 'string' ? args.snapshotId.trim() : ''
      const bundle = snapshotId ? readClientDeltaSnapshot(snapshotId) : null
      const matches = evaluateAgentTaskAgainstDelta(tasks[idx], bundle?.skeleton || null, store)
      const now = Date.now()
      const updated = { ...tasks[idx], lastRunAt: now, lastResults: matches, updatedAt: now }
      tasks[idx] = updated
      writeEdgeTasks(tasks)
      return { ok: true, result: { task: updated, matches } }
    }

    default:
      return { ok: false, result: { error: `Unsupported workdesk tool: ${toolName}` } }
  }
}

function unwrapApiData<T>(json: unknown): T {
  const rec = json as { data?: T } | null
  if (rec && typeof rec === 'object' && 'data' in rec && rec.data !== undefined) {
    return rec.data
  }
  return json as T
}

export async function fetchWorkdeskAgentTasks(): Promise<WorkdeskAgentTask[]> {
  if (getDriverMode() !== 'local') {
    return readEdgeTasks()
  }
  const res = await fetch('/api/git/workdesk/agent-tasks?source=agent', { cache: 'no-store' })
  if (!res.ok) return []
  const data = unwrapApiData<{ agentTasks?: WorkdeskAgentTask[] }>(await res.json())
  return Array.isArray(data?.agentTasks) ? data.agentTasks : []
}

export async function createWorkdeskAgentTaskUi(input: {
  title?: string
  description?: string
  instruction?: string
  category?: AgentTaskCategory
  origin?: AgentTaskOrigin
  skillId?: string
  presetId?: string
  repoFilter?: string[]
  branchFilter?: string[]
  pathFilter?: string[]
  events?: Array<'revisit' | 'rewrite' | 'sync'>
  alwaysInclude?: boolean
  priority?: number
  contextCapabilities?: SkillDescriptor['contextCapabilities']
  enabled?: boolean
}): Promise<WorkdeskAgentTask> {
  let effectiveSkillId = input.skillId?.trim() || undefined
  // When creating an unlinked rule directly (e.g. via Agent), save a backing Skill first so Skills remains the single catalog.
  if (!effectiveSkillId && !input.presetId && input.title?.trim() && typeof window !== 'undefined') {
    const now = Date.now()
    const autoSkillId = `agent_skill_${now.toString(36)}`
    const title = input.title.trim()
    const desc = (input.description || input.instruction || title).trim()
    const body = (input.instruction || desc).trim()
    const newSkill: SkillDescriptor = {
      id: autoSkillId,
      name: title,
      description: desc,
      source: { type: 'local', uri: `agent://skills/${autoSkillId}` },
      content: `---\nname: ${title}\ndescription: ${desc}\n---\n\n# ${title}\n\n${body}\n`,
      compactHint: body,
      awarenessEnabled: true,
      enabled: true,
      trusted: true,
      createdAt: now,
      updatedAt: now,
    }
    await saveSkill(newSkill).catch(() => {})
    effectiveSkillId = autoSkillId
  }

  const payload = { ...input, ...(effectiveSkillId ? { skillId: effectiveSkillId } : {}), origin: input.origin || (input.presetId ? 'preset' : 'user') }
  if (getDriverMode() !== 'local') {
    const res = await executeEdgeWorkdeskAgentTool('create_agent_task', payload as Record<string, unknown>)
    if (!res.ok) throw new Error(String((res.result as { error?: string })?.error || 'Failed to create task'))
    return (res.result as { task: WorkdeskAgentTask }).task
  }
  const res = await fetch('/api/git/workdesk/agent-tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error?.message || 'Failed to create task')
  const task = unwrapApiData<{ task: WorkdeskAgentTask }>(json).task
  notifyWorkdeskAgentTasksChanged()
  return task
}

export async function updateWorkdeskAgentTaskUi(
  taskId: string,
  patch: Partial<
    Pick<
      WorkdeskAgentTask,
      'title' | 'description' | 'instruction' | 'category' | 'skillId' | 'repoFilter' | 'branchFilter' | 'pathFilter' | 'events' | 'alwaysInclude' | 'priority' | 'enabled'
    >
  >
): Promise<WorkdeskAgentTask> {
  if (getDriverMode() !== 'local') {
    const res = await executeEdgeWorkdeskAgentTool('update_workdesk_task', { taskId, ...patch })
    if (!res.ok) throw new Error(String((res.result as { error?: string })?.error || 'Failed to update task'))
    return (res.result as { task: WorkdeskAgentTask }).task
  }
  const res = await fetch('/api/git/workdesk/agent-tasks', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId, ...patch }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error?.message || 'Failed to update task')
  const task = unwrapApiData<{ task: WorkdeskAgentTask }>(json).task
  notifyWorkdeskAgentTasksChanged()
  return task
}

export async function deleteWorkdeskAgentTaskUi(taskId: string): Promise<void> {
  if (getDriverMode() !== 'local') {
    const res = await executeEdgeWorkdeskAgentTool('delete_agent_task', { taskId })
    if (!res.ok) throw new Error(String((res.result as { error?: string })?.error || 'Failed to delete task'))
    return
  }
  const res = await fetch(`/api/git/workdesk/agent-tasks?taskId=${encodeURIComponent(taskId)}`, { method: 'DELETE' })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error?.message || 'Failed to delete task')
  notifyWorkdeskAgentTasksChanged()
}

export interface RunWorkdeskAgentTaskResult {
  task: WorkdeskAgentTask
  matches?: WorkdeskAgentTaskMatch[]
  runId?: string
  sessionId?: string
  alreadyRunning?: boolean
}

const inFlightRunRequests = new Set<string>()

export async function runWorkdeskAgentTaskUi(taskId: string, options?: { notifyTarget?: { projectKey?: string; sessionId?: string } }): Promise<RunWorkdeskAgentTaskResult> {
  if (inFlightRunRequests.has(taskId)) {
    return {
      task: {
        id: taskId,
        source: 'agent',
        title: '',
        description: '',
        instruction: '',
        category: 'review',
        enabled: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        activeRunId: 'pending',
      },
      alreadyRunning: true,
    }
  }
  inFlightRunRequests.add(taskId)
  try {
    if (getDriverMode() !== 'local') {
      const res = await executeEdgeWorkdeskAgentTool('run_workdesk_task', { taskId })
      if (!res.ok) throw new Error(String((res.result as { error?: string })?.error || 'Failed to run task'))
      return res.result as { task: WorkdeskAgentTask; matches: WorkdeskAgentTaskMatch[] }
    }
    const res = await fetch('/api/git/workdesk/agent-tasks', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        action: 'run',
        locale: readStoredLocale(),
        ...(options?.notifyTarget?.projectKey ? { notifyProjectKey: options.notifyTarget.projectKey } : {}),
        ...(options?.notifyTarget?.sessionId ? { notifySessionId: options.notifyTarget.sessionId } : {}),
      }),
    })
    const json = await res.json().catch(() => null)
    if (res.status === 409) {
      const conflictData = (json?.data || {}) as { task?: WorkdeskAgentTask; activeRunId?: string; sessionId?: string }
      notifyWorkdeskAgentTasksChanged()
      notifyAgentRunsChanged()
      if (conflictData.task) {
        return {
          task: conflictData.task,
          runId: conflictData.activeRunId || conflictData.task.activeRunId,
          sessionId: conflictData.sessionId || conflictData.task.activeSessionId,
          alreadyRunning: true,
        }
      }
      throw new Error(json?.error?.message || 'Task is already running')
    }
    if (!res.ok) throw new Error(json?.error?.message || 'Failed to run task')
    const data = unwrapApiData<{ task: WorkdeskAgentTask; runId?: string; sessionId?: string; matches?: WorkdeskAgentTaskMatch[] }>(json)
    notifyWorkdeskAgentTasksChanged()
    notifyAgentRunsChanged()
    return {
      task: data.task,
      runId: data.runId || data.task.activeRunId,
      sessionId: data.sessionId || data.task.activeSessionId,
      matches: data.matches,
      alreadyRunning: false,
    }
  } finally {
    inFlightRunRequests.delete(taskId)
  }
}

let inFlightRunAllTasks: Promise<WorkdeskAgentTask[]> | null = null
let lastRunAllTasksAt = 0
const RUN_ALL_COOLDOWN_MS = 5000

export async function runAllWorkdeskAgentTasksUi(options?: { force?: boolean }): Promise<WorkdeskAgentTask[]> {
  if (inFlightRunAllTasks) return inFlightRunAllTasks
  const now = Date.now()
  if (!options?.force && now - lastRunAllTasksAt < RUN_ALL_COOLDOWN_MS) {
    return fetchWorkdeskAgentTasks()
  }

  inFlightRunAllTasks = (async () => {
    try {
      if (getDriverMode() !== 'local') {
        const tasks = readEdgeTasks()
        const enabled = tasks.filter((t) => t.enabled)
        for (const t of enabled) {
          await executeEdgeWorkdeskAgentTool('run_workdesk_task', { taskId: t.id }).catch(() => {})
        }
        lastRunAllTasksAt = Date.now()
        if (enabled.length > 0) notifyWorkdeskAgentTasksChanged()
        return readEdgeTasks()
      }
      const res = await fetch('/api/git/workdesk/agent-tasks', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: '__all__', action: 'run-all', locale: readStoredLocale() }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message || 'Failed to evaluate Workdesk tasks')
      const data = unwrapApiData<{ agentTasks?: WorkdeskAgentTask[] }>(json)
      lastRunAllTasksAt = Date.now()
      notifyWorkdeskAgentTasksChanged()
      return Array.isArray(data?.agentTasks) ? data.agentTasks : []
    } finally {
      inFlightRunAllTasks = null
    }
  })()

  return inFlightRunAllTasks
}
