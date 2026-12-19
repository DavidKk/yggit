import { NextResponse } from 'next/server'

import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { normalizeWatchCapabilities } from '@/lib/skills/types'
import type { UserConfigEntry } from '@/lib/team/types'
import {
  createServerAgentTask,
  deleteServerAgentTask,
  exportPortableWorkdeskRulesSnapshot,
  hydratePortableWorkdeskRulesSnapshot,
  listAllWorkdeskTasksForAgent,
  type PortableWorkdeskRulesPayload,
  updateServerAgentTask,
} from '@/services/git/workdesk-agent-tasks-store'
import { runAllEnabledServerWorkdeskTasksLive } from '@/services/git/workdesk-skill-watch-runner'
import { triggerServerWorkdeskTaskRun } from '@/services/git/workdesk-watch-background-run'
import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from '@/services/team/client-binding'

export const runtime = 'nodejs'

async function pullTeamWorkdeskRules(): Promise<void> {
  const status = getClientTeamBindingStatus()
  if (!status.connected || status.paused) return
  try {
    const res = await forwardAuthenticatedTeamRequest('/api/team/user-configs/workdesk_rules')
    if (!res.ok) return
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      data?: { entry?: UserConfigEntry<PortableWorkdeskRulesPayload> | null }
    } | null
    if (body?.data?.entry?.payload) {
      hydratePortableWorkdeskRulesSnapshot(body.data.entry.payload)
    }
  } catch {
    // Keep isolated local team workdesk cache intact when offline
  }
}

async function pushTeamWorkdeskRules(): Promise<void> {
  const status = getClientTeamBindingStatus()
  if (!status.connected || status.paused) return
  try {
    const snapshot = exportPortableWorkdeskRulesSnapshot()
    await forwardAuthenticatedTeamRequest('/api/team/user-configs/workdesk_rules', {
      method: 'PUT',
      body: JSON.stringify({ payload: snapshot }),
    })
  } catch {
    // Keep isolated local team workdesk cache intact when offline
  }
}

export const GET = defineApiRoute('get:/api/git/workdesk/agent-tasks', async ({ request }) => {
  try {
    await pullTeamWorkdeskRules()
    const url = new URL(request.url)
    const source = (url.searchParams.get('source') || 'all') as 'all' | 'git' | 'agent'
    const category = url.searchParams.get('category') || undefined
    return apiOk(listAllWorkdeskTasksForAgent({ source, category }))
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to list Workdesk agent tasks')
  }
})

export const POST = defineApiRoute('post:/api/git/workdesk/agent-tasks', async ({ request }) => {
  try {
    const body = (await request.json()) as {
      title?: unknown
      description?: unknown
      instruction?: unknown
      category?: unknown
      origin?: unknown
      skillId?: unknown
      presetId?: unknown
      repoFilter?: unknown
      branchFilter?: unknown
      pathFilter?: unknown
      events?: unknown
      alwaysInclude?: unknown
      priority?: unknown
      contextCapabilities?: unknown
      enabled?: unknown
    }
    const title = typeof body?.title === 'string' ? body.title.trim() : ''
    const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : ''
    const skillId = typeof body?.skillId === 'string' ? body.skillId.trim() : undefined
    const presetId = typeof body?.presetId === 'string' ? body.presetId.trim() : undefined
    if (!title && !presetId && !skillId) {
      return apiBadRequest('title, presetId, or skillId is required')
    }
    const task = createServerAgentTask({
      title,
      description: typeof body?.description === 'string' ? body.description : undefined,
      instruction,
      category: typeof body?.category === 'string' ? (body.category as 'branch' | 'merge' | 'standard' | 'review') : undefined,
      origin: body?.origin === 'preset' || body?.origin === 'user' || body?.origin === 'agent' ? body.origin : undefined,
      skillId,
      presetId,
      repoFilter: Array.isArray(body?.repoFilter) ? body.repoFilter.filter((v): v is string => typeof v === 'string') : undefined,
      branchFilter: Array.isArray(body?.branchFilter) ? body.branchFilter.filter((v): v is string => typeof v === 'string') : undefined,
      pathFilter: Array.isArray(body?.pathFilter) ? body.pathFilter.filter((v): v is string => typeof v === 'string') : undefined,
      events: Array.isArray(body?.events) ? body.events.filter((v): v is 'revisit' | 'rewrite' | 'sync' => v === 'revisit' || v === 'rewrite' || v === 'sync') : undefined,
      alwaysInclude: typeof body?.alwaysInclude === 'boolean' ? body.alwaysInclude : undefined,
      priority: typeof body?.priority === 'number' ? body.priority : undefined,
      contextCapabilities: Array.isArray(body?.contextCapabilities) ? normalizeWatchCapabilities(body.contextCapabilities) : undefined,
      enabled: body?.enabled !== false,
    })
    await pushTeamWorkdeskRules()
    return apiOk({ task })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to create Workdesk agent task')
  }
})

export const PATCH = defineApiRoute('patch:/api/git/workdesk/agent-tasks', async ({ request }) => {
  try {
    const body = (await request.json()) as {
      taskId?: unknown
      action?: unknown
      locale?: unknown
      snapshotId?: unknown
      notifyProjectKey?: unknown
      notifySessionId?: unknown
      title?: unknown
      description?: unknown
      instruction?: unknown
      category?: unknown
      skillId?: unknown
      repoFilter?: unknown
      branchFilter?: unknown
      pathFilter?: unknown
      events?: unknown
      alwaysInclude?: unknown
      priority?: unknown
      contextCapabilities?: unknown
      enabled?: unknown
    }
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    if (!taskId) {
      return apiBadRequest('taskId is required')
    }

    const locale = typeof body?.locale === 'string' ? body.locale.trim() : undefined

    if (body?.action === 'run-all') {
      const result = await runAllEnabledServerWorkdeskTasksLive({ locale })
      return apiOk({ agentTasks: result.tasks })
    }

    if (body?.action === 'run') {
      const snapshotId = typeof body?.snapshotId === 'string' ? body.snapshotId.trim() : undefined
      const notifyProjectKey = typeof body?.notifyProjectKey === 'string' ? body.notifyProjectKey.trim() : undefined
      const notifySessionId = typeof body?.notifySessionId === 'string' ? body.notifySessionId.trim() : undefined
      const runRes = triggerServerWorkdeskTaskRun(taskId, {
        snapshotId,
        locale,
        ...(notifyProjectKey ? { notifyTarget: { projectKey: notifyProjectKey, ...(notifySessionId ? { sessionId: notifySessionId } : {}) } } : {}),
      })
      if (!runRes.ok) {
        if (runRes.conflict) {
          return NextResponse.json(
            {
              ok: false,
              error: { code: 'CONFLICT', message: runRes.error },
              data: { task: runRes.task, activeRunId: runRes.activeRunId, sessionId: runRes.sessionId },
            },
            { status: 409 }
          )
        }
        return apiBadRequest(runRes.error)
      }
      return apiOk({ task: runRes.task, runId: runRes.runId, sessionId: runRes.sessionId })
    }

    const updated = updateServerAgentTask(taskId, {
      ...(typeof body?.skillId === 'string' ? { skillId: body.skillId } : {}),
      ...(typeof body?.title === 'string' ? { title: body.title } : {}),
      ...(typeof body?.description === 'string' ? { description: body.description } : {}),
      ...(typeof body?.instruction === 'string' ? { instruction: body.instruction } : {}),
      ...(typeof body?.category === 'string' ? { category: body.category as 'branch' | 'merge' | 'standard' | 'review' } : {}),
      ...(Array.isArray(body?.repoFilter) ? { repoFilter: body.repoFilter.filter((v): v is string => typeof v === 'string') } : {}),
      ...(Array.isArray(body?.branchFilter) ? { branchFilter: body.branchFilter.filter((v): v is string => typeof v === 'string') } : {}),
      ...(Array.isArray(body?.pathFilter) ? { pathFilter: body.pathFilter.filter((v): v is string => typeof v === 'string') } : {}),
      ...(Array.isArray(body?.events) ? { events: body.events.filter((v): v is 'revisit' | 'rewrite' | 'sync' => v === 'revisit' || v === 'rewrite' || v === 'sync') } : {}),
      ...(typeof body?.alwaysInclude === 'boolean' ? { alwaysInclude: body.alwaysInclude } : {}),
      ...(typeof body?.priority === 'number' ? { priority: body.priority } : {}),
      ...(Array.isArray(body?.contextCapabilities) ? { contextCapabilities: normalizeWatchCapabilities(body.contextCapabilities) } : {}),
      ...(typeof body?.enabled === 'boolean' ? { enabled: body.enabled } : {}),
    })
    if (!updated.ok) return apiBadRequest(updated.error)
    await pushTeamWorkdeskRules()
    return apiOk({ task: updated.task })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to update Workdesk agent task')
  }
})

export const DELETE = defineApiRoute('delete:/api/git/workdesk/agent-tasks', async ({ request }) => {
  try {
    const url = new URL(request.url)
    let taskId = url.searchParams.get('taskId')?.trim() || ''
    if (!taskId) {
      const body = (await request.json().catch(() => null)) as { taskId?: unknown } | null
      taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    }
    if (!taskId) {
      return apiBadRequest('taskId is required')
    }
    const deleted = deleteServerAgentTask(taskId)
    if (!deleted.ok) return apiBadRequest(deleted.error)
    await pushTeamWorkdeskRules()
    return apiOk({ deletedId: deleted.deletedId })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to delete Workdesk agent task')
  }
})
