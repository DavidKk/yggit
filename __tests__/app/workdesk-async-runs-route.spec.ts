/** @jest-environment node */

jest.mock('@/lib/auth/service', () => ({
  assertAuthorizedRequest: jest.fn(async () => undefined),
  getRequestAuthContext: jest.fn(async () => ({
    authEnabled: false,
    authenticated: true,
    user: { id: 'admin', username: 'admin', displayName: 'Admin', role: 'admin', permissions: ['agent:use', 'repo:read', 'repo:write', 'users:manage'] },
  })),
  isRequestAuthorizedForPermission: jest.fn(() => true),
}))

const mockTriggerRun = jest.fn()

jest.mock('@/services/git/workdesk-watch-background-run', () => {
  const actual = jest.requireActual('@/services/git/workdesk-watch-background-run')
  return {
    ...actual,
    triggerServerWorkdeskTaskRun: (...args: unknown[]) => mockTriggerRun(...args),
  }
})

import { GET as agentRunsGet } from '@/app/api/git/agent/runs/route'
import { PATCH as workdeskTasksPatch } from '@/app/api/git/workdesk/agent-tasks/route'
import { registerGlobalActiveRun, resetGlobalActiveRunsForTest } from '@/services/agent/active-runs-registry'

const LOCAL_HEADERS = {
  'Content-Type': 'application/json',
  origin: 'http://localhost:9009',
  referer: 'http://localhost:9009/local/workdesk',
  'sec-fetch-site': 'same-origin',
}

describe('Workdesk async run & global active runs API routes', () => {
  beforeEach(() => {
    resetGlobalActiveRunsForTest()
    mockTriggerRun.mockReset()
  })

  afterEach(() => {
    resetGlobalActiveRunsForTest()
  })

  it('returns active global model runs from GET /api/git/agent/runs', async () => {
    registerGlobalActiveRun({
      runId: 'run_watch_demo',
      sessionId: 'workdesk:task_1',
      projectKey: 'local:workdesk',
      kind: 'workdesk_watch',
      title: 'Semantic Conflict Watch',
      phaseLabel: 'Scanning 12 repos',
      taskId: 'task_1',
      modelLabel: 'GPT-5',
      status: 'running',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      cancellable: true,
    })

    const req = new Request('http://localhost:9009/api/git/agent/runs', {
      method: 'GET',
      headers: LOCAL_HEADERS,
    })
    const res = await agentRunsGet(req as never, {} as never)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.runs).toHaveLength(1)
    expect(json.runs[0]).toMatchObject({
      runId: 'run_watch_demo',
      kind: 'workdesk_watch',
      taskId: 'task_1',
      phaseLabel: 'Scanning 12 repos',
    })
  })

  it('returns 200 with runId on fresh trigger and 409 conflict on concurrent duplicate run', async () => {
    const sampleTask = {
      id: 'task_watch_1',
      title: 'Guard Watch',
      description: 'desc',
      instruction: 'check',
      category: 'security',
      enabled: true,
      activeRunId: 'run_bg_1',
      activeSessionId: 'workdesk:task_watch_1',
      createdAt: 1,
      updatedAt: 2,
    }

    mockTriggerRun
      .mockReturnValueOnce({
        ok: true,
        runId: 'run_bg_1',
        sessionId: 'workdesk:task_watch_1',
        task: sampleTask,
      })
      .mockReturnValueOnce({
        ok: false,
        conflict: true,
        error: 'Task is already running',
        activeRunId: 'run_bg_1',
        sessionId: 'workdesk:task_watch_1',
        task: sampleTask,
      })

    const req1 = new Request('http://localhost:9009/api/git/workdesk/agent-tasks', {
      method: 'PATCH',
      headers: LOCAL_HEADERS,
      body: JSON.stringify({ taskId: 'task_watch_1', action: 'run' }),
    })
    const res1 = await workdeskTasksPatch(req1 as never, {} as never)
    expect(res1.status).toBe(200)
    const json1 = await res1.json()
    expect(json1.ok).toBe(true)
    expect(json1.runId).toBe('run_bg_1')
    expect(json1.task.activeRunId).toBe('run_bg_1')

    const req2 = new Request('http://localhost:9009/api/git/workdesk/agent-tasks', {
      method: 'PATCH',
      headers: LOCAL_HEADERS,
      body: JSON.stringify({ taskId: 'task_watch_1', action: 'run' }),
    })
    const res2 = await workdeskTasksPatch(req2 as never, {} as never)
    expect(res2.status).toBe(409)
    const json2 = await res2.json()
    expect(json2.ok).toBe(false)
    expect(json2.data?.activeRunId).toBe('run_bg_1')
  })
})
