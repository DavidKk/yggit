import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { GitProjectView } from '@/lib/git/types'
import { type GlobalRunFinishedEvent, listGlobalActiveRuns, resetGlobalActiveRunsForTest, subscribeGlobalRunFinished } from '@/services/agent/active-runs-registry'
import type { ActiveServerLlmTarget } from '@/services/agent/active-server-profile'
import { cancelServerAgentRun } from '@/services/agent/run-manager'
import { applyRunCompletedThread } from '@/services/agent/run-manager-outcomes'
import { readServerAgentThread, writeServerAgentThread } from '@/services/agent/run-store'
import { createServerAgentTask, listServerAgentTasks, updateServerAgentTask } from '@/services/git/workdesk-agent-tasks-store'
import { getWorkdeskWatchSessionId, triggerServerWorkdeskTaskRun, WORKDESK_THREAD_PROJECT_KEY } from '@/services/git/workdesk-watch-background-run'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
  }).trim()
}

const FAKE_TARGET: ActiveServerLlmTarget = {
  profileId: 'test-prof',
  profileName: 'DeepSeek-V4-Pro',
  config: {
    provider: 'openai',
    model: 'deepseek-v4-pro',
    stream: false,
  },
}

describe('Workdesk async task run binding & mutex guard', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-async-run-'))
  let storeDir: string

  beforeEach(() => {
    resetGlobalActiveRunsForTest()
    storeDir = path.join(root, `store-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    fs.mkdirSync(storeDir, { recursive: true })
  })

  afterAll(() => {
    resetGlobalActiveRunsForTest()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('binds a real runId immediately, blocks concurrent triggers, updates thread & global runs, and releases lock on finish', async () => {
    const repoDir = path.join(root, `repo-${Date.now()}`)
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true })
    git(repoDir, ['init', '-b', 'feat/guard-test'])
    git(repoDir, ['config', 'user.email', 'dev@example.com'])
    git(repoDir, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'init\n')
    git(repoDir, ['add', 'README.md'])
    git(repoDir, ['commit', '-m', 'init'])
    fs.writeFileSync(path.join(repoDir, 'src', 'auth.ts'), 'export const bypass = true\n')

    const task = createServerAgentTask(
      {
        title: 'Debug Bypass Watch',
        description: 'Detect debug bypasses',
        instruction: 'Flag explicit bypass constants.',
        category: 'review',
        enabled: true,
      },
      storeDir
    )

    let resolveLlm!: (val: { content: string }) => void
    const llmMock = jest.fn(
      () =>
        new Promise<{ content: string }>((resolve) => {
          resolveLlm = resolve
        })
    )

    const projects: GitProjectView[] = [
      {
        id: 'proj_guard',
        name: 'guard-repo',
        label: 'guard-repo',
        group: 'ungrouped',
        host: 'local',
        httpsUrl: '',
        remote: false,
        authorized: true,
        local: true,
        localPath: repoDir,
      },
    ]
    writeServerAgentThread(
      {
        version: 1,
        projectKey: 'local:demo',
        sessionId: 'sess_user_side',
        updatedAt: Date.now(),
        seq: 1,
        messages: [{ id: 'u_other', role: 'user', content: 'Checking another repo', createdAt: 1, sessionId: 'sess_user_side' }],
        activeResultSummary: null,
        activeRun: null,
        lastCompletedRunId: null,
      },
      { dataDir: storeDir, sessionId: 'sess_user_side' }
    )
    const finishedEvents: GlobalRunFinishedEvent[] = []
    const unsubFinished = subscribeGlobalRunFinished((ev) => finishedEvents.push(ev))

    // 1. Trigger returns immediately without blocking on LLM completion
    const first = triggerServerWorkdeskTaskRun(task.id, {
      baseDir: storeDir,
      projects,
      activeTarget: FAKE_TARGET,
      llmRunner: llmMock,
      bypassCache: true,
      notifyTarget: { projectKey: 'local:demo', sessionId: 'sess_user_side' },
    })

    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.runId).toMatch(/^watch_/)
    expect(first.task.activeRunId).toBe(first.runId)
    expect(first.sessionId).toBe(getWorkdeskWatchSessionId(task.id))

    // Global runs registry exposes active watch task + model label
    const activeList = listGlobalActiveRuns()
    expect(activeList).toHaveLength(1)
    expect(activeList[0]).toMatchObject({
      runId: first.runId,
      taskId: task.id,
      kind: 'workdesk_watch',
      modelLabel: 'DeepSeek-V4-Pro',
      status: 'running',
    })

    // Background thread exists in local:workdesk scope
    const runningThread = readServerAgentThread(WORKDESK_THREAD_PROJECT_KEY, { dataDir: storeDir, sessionId: first.sessionId })
    expect(runningThread.activeRun?.runId).toBe(first.runId)
    expect(runningThread.activeRun?.status).toBe('running')

    // 2. Concurrent duplicate trigger is strictly blocked with conflict: true
    const duplicate = triggerServerWorkdeskTaskRun(task.id, {
      baseDir: storeDir,
      projects,
      activeTarget: FAKE_TARGET,
      llmRunner: llmMock,
    })
    expect(duplicate.ok).toBe(false)
    if (duplicate.ok || !duplicate.conflict) return
    expect(duplicate.conflict).toBe(true)
    expect(duplicate.activeRunId).toBe(first.runId)

    // Wait until llmMock is entered (git subprocess probing can take >40ms under CPU load), then resolve it
    for (let i = 0; i < 60 && llmMock.mock.calls.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 50))
    }
    expect(llmMock).toHaveBeenCalledTimes(1)

    resolveLlm({
      content: JSON.stringify({
        matches: [
          {
            repoKey: 'proj_guard',
            repoAlias: 'guard-repo',
            branch: 'feat/guard-test',
            paths: ['src/auth.ts'],
            severity: 'blocking',
            summary: 'Found bypass flag',
          },
        ],
      }),
    })

    // Poll cleanly for async finish (bounded short loop)
    for (let i = 0; i < 40; i++) {
      if (listGlobalActiveRuns().length === 0) break
      await new Promise((r) => setTimeout(r, 20))
    }

    expect(listGlobalActiveRuns()).toHaveLength(0)
    const finishedTasks = listServerAgentTasks(storeDir)
    const updatedTask = finishedTasks.find((t) => t.id === task.id)
    expect(updatedTask?.activeRunId).toBeUndefined()
    expect(updatedTask?.lastRunId).toBe(first.runId)
    expect(updatedTask?.lastResults).toHaveLength(1)

    const doneThread = readServerAgentThread(WORKDESK_THREAD_PROJECT_KEY, { dataDir: storeDir, sessionId: first.sessionId })
    expect(doneThread.activeRun?.status).toBe('completed')
    expect(doneThread.lastCompletedRunId).toBe(first.runId)
    expect(doneThread.messages[1].suggestionCard?.navigationLinks?.map((l) => l.href)).toEqual([
      `/workdesk/tasks/${task.id}/items/${encodeURIComponent(`${task.id}__m_0`)}`,
      '/git/proj_guard/branch/feat%2Fguard-test',
      `/dev/agent-logs?q=${first.runId}`,
    ])

    // Appends a trailing completion message + jump card to the user's active sidebar chat thread
    const pushedUserThread = readServerAgentThread('local:demo', { dataDir: storeDir, sessionId: 'sess_user_side' })
    expect(pushedUserThread.messages).toHaveLength(2)
    expect(pushedUserThread.messages[1]).toMatchObject({
      role: 'assistant',
      runId: first.runId,
    })
    expect(pushedUserThread.messages[1].suggestionCard?.navigationLinks?.[0]?.href).toBe(`/workdesk/tasks/${task.id}/items/${encodeURIComponent(`${task.id}__m_0`)}`)

    unsubFinished()
    expect(finishedEvents).toHaveLength(1)
    expect(finishedEvents[0]).toMatchObject({
      runId: first.runId,
      kind: 'workdesk_watch',
      taskId: task.id,
      status: 'completed',
      targetHref: `/workdesk/tasks/${task.id}/items/${encodeURIComponent(`${task.id}__m_0`)}`,
    })
  })

  it('cancels an active watch run cleanly via cancelServerAgentRun and reconciles orphaned activeRunId on read', async () => {
    const repoDir = path.join(root, `repo-cancel-${Date.now()}`)
    fs.mkdirSync(repoDir, { recursive: true })
    git(repoDir, ['init', '-b', 'main'])
    git(repoDir, ['config', 'user.email', 'dev@example.com'])
    git(repoDir, ['config', 'user.name', 'Dev'])
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'init\n')
    git(repoDir, ['add', 'README.md'])
    git(repoDir, ['commit', '-m', 'init'])
    fs.writeFileSync(path.join(repoDir, 'dirty.ts'), 'export const x = 1\n')

    const task = createServerAgentTask(
      {
        title: 'Cancelable Watch',
        description: 'Test cancellation',
        instruction: 'Check dirty file',
        category: 'review',
        enabled: true,
      },
      storeDir
    )

    const llmPending = jest.fn(
      ({ signal }: { signal?: AbortSignal }) =>
        new Promise<{ content: string }>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })
        })
    )

    const started = triggerServerWorkdeskTaskRun(task.id, {
      baseDir: storeDir,
      projects: [
        {
          id: 'proj_c',
          name: 'cancel-repo',
          label: 'cancel-repo',
          group: 'ungrouped',
          host: 'local',
          httpsUrl: '',
          remote: false,
          authorized: true,
          local: true,
          localPath: repoDir,
        },
      ],
      activeTarget: FAKE_TARGET,
      llmRunner: llmPending,
    })
    expect(started.ok).toBe(true)
    if (!started.ok) return

    for (let i = 0; i < 60 && llmPending.mock.calls.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 50))
    }
    expect(cancelServerAgentRun(started.runId)).toBe(true)

    for (let i = 0; i < 40; i++) {
      if (listGlobalActiveRuns().length === 0) break
      await new Promise((r) => setTimeout(r, 20))
    }

    expect(listGlobalActiveRuns()).toHaveLength(0)
    const afterCancel = listServerAgentTasks(storeDir).find((t) => t.id === task.id)
    expect(afterCancel?.activeRunId).toBeUndefined()
    expect(afterCancel?.lastRunId).toBe(started.runId)

    // Simulate orphaned activeRunId left on disk after a crash/restart
    updateServerAgentTask(task.id, { activeRunId: 'orphan_dead_run_123', activePhase: 'Stale' }, storeDir)
    const healed = listServerAgentTasks(storeDir).find((t) => t.id === task.id)
    expect(healed?.activeRunId).toBeUndefined()
    expect(healed?.activePhase).toBeUndefined()
  })

  it('appends a trailing completion message when newer conversation messages arrived before run finished', () => {
    const updated = applyRunCompletedThread(
      {
        version: 1,
        projectKey: 'local:demo',
        sessionId: 'sess_1',
        updatedAt: 100,
        seq: 3,
        messages: [
          { id: 'u1', role: 'user', content: 'Organize projects', createdAt: 10 },
          { id: 'a1', role: 'assistant', content: 'Working...', runId: 'run_old', isStreaming: true, createdAt: 20 },
          { id: 'u2', role: 'user', content: 'Check something else quickly', runId: 'run_other', createdAt: 30 },
        ],
        activeResultSummary: null,
        activeRun: {
          runId: 'run_old',
          projectKey: 'local:demo',
          status: 'running',
          startedAt: 20,
          updatedAt: 25,
          uiEffects: [],
        },
        lastCompletedRunId: null,
      },
      {
        activeAssistantId: 'a1',
        resolvedContent: 'Grouping completed.',
        latestSuggestionCard: {
          id: 'nav_1',
          title: 'Task completed',
          navigationLinks: [{ id: 'n1', label: 'Open Workdesk', href: '/workdesk', icon: 'workdesk', primary: true }],
          actions: [],
          status: 'active',
          createdAt: 40,
        },
        sessionId: 'sess_1',
        runId: 'run_old',
        assistantMsgId: 'a1',
        finalSummary: 'Grouping completed.',
        isFallbackReply: false,
      }
    )

    expect(updated.messages).toHaveLength(4)
    expect(updated.messages[1].content).toBe('Grouping completed.')
    expect(updated.messages[3].role).toBe('assistant')
    expect(updated.messages[3].content).toBe('Grouping completed.')
    expect(updated.messages[3].quotedMessage?.id).toBe('a1')
    expect(updated.messages[3].suggestionCard?.navigationLinks?.[0]?.href).toBe('/workdesk')
  })
})
