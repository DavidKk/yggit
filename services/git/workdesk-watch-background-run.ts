import crypto from 'node:crypto'

import { buildWorkdeskWatchNavigationCard, buildWorkdeskWatchTargetHref } from '@/lib/agent/navigation-cards'
import type { AgentChatMessage, AgentPersistedSuggestionCard } from '@/lib/agent/types'
import type { WorkdeskAgentTask, WorkdeskAgentTaskMatch } from '@/lib/workdesk/agent-tasks'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import {
  emitGlobalRunFinished,
  findGlobalActiveRunByTaskId,
  registerGlobalActiveRun,
  unregisterGlobalActiveRun,
  updateGlobalActiveRun,
} from '@/services/agent/active-runs-registry'
import { resolveActiveServerLlmTarget } from '@/services/agent/active-server-profile'
import { publishServerAgentThread } from '@/services/agent/run-manager'
import { type LocalServerAgentThread, readServerAgentThread, writeServerAgentThread } from '@/services/agent/run-store'
import { appendServerSessionLog } from '@/services/agent/session-logs'
import { listServerAgentTasks, updateServerAgentTask } from '@/services/git/workdesk-agent-tasks-store'
import { evaluateAgentTaskWithPureAgent, type PureAgentTaskRunnerDeps, resolveTargetRepoContexts } from '@/services/git/workdesk-skill-watch-runner'

export const WORKDESK_THREAD_PROJECT_KEY = 'local:workdesk'

export function getWorkdeskWatchSessionId(taskId: string): string {
  return `workdesk:${taskId}`
}

interface ActiveWatchRunHandle {
  runId: string
  sessionId: string
  controller: AbortController
}

const globalState = globalThis as typeof globalThis & {
  __yggitWorkdeskActiveWatchRuns?: Map<string, ActiveWatchRunHandle>
}

const activeWatchRuns = (globalState.__yggitWorkdeskActiveWatchRuns ??= new Map())

export type TriggerWorkdeskTaskRunResult =
  | {
      ok: true
      runId: string
      sessionId: string
      task: WorkdeskAgentTask
    }
  | {
      ok: false
      conflict: true
      activeRunId: string
      sessionId: string
      task: WorkdeskAgentTask
      error: string
    }
  | {
      ok: false
      conflict?: false
      error: string
    }

function formatWatchMatchDigest(matches: WorkdeskAgentTaskMatch[], status: 'ok' | 'no_model' | 'error', message?: string): string {
  if (status === 'no_model') {
    return message || '纯 Agent 盯防任务需要先在模型设置中配置可用的服务端模型，暂未执行语义检测。'
  }
  if (status === 'error') {
    return message || '后台检查失败。'
  }
  if (matches.length === 0) {
    return '检查完成：未发现符合规则的问题项。'
  }
  const lines = matches.slice(0, 8).map((m) => `- [${m.severity}] ${m.repoAlias || m.repoKey}${m.branch ? ` (${m.branch})` : ''}: ${m.summary}`)
  const extra = matches.length > 8 ? `\n- ... 另有 ${matches.length - 8} 条结果` : ''
  return `检查完成：共命中 ${matches.length} 条风险：\n${lines.join('\n')}${extra}`
}

function buildSeedThreadMessages(task: WorkdeskAgentTask, runId: string, sessionId: string, initialPhase: string, now: number): AgentChatMessage[] {
  const userContent = redactSensitiveContentForAi(`[Workdesk Watch] ${task.title}${task.instruction ? `\nRule: ${task.instruction.slice(0, 400)}` : ''}`)
  return [
    {
      id: `${runId}_user`,
      role: 'user',
      content: userContent,
      createdAt: now,
      sessionId,
      runId,
    },
    {
      id: runId,
      role: 'assistant',
      content: initialPhase,
      isStreaming: true,
      createdAt: now,
      sessionId,
      runId,
    },
  ]
}

function appendWatchCompletionToNotifyThread(params: {
  notifyTarget?: { projectKey?: string; sessionId?: string }
  workdeskSessionId: string
  runId: string
  content: string
  suggestionCard: AgentPersistedSuggestionCard
  isError?: boolean
  dataDir?: string
}): void {
  const projectKey = params.notifyTarget?.projectKey?.trim()
  if (!projectKey) return
  const targetSession = params.notifyTarget?.sessionId?.trim() || undefined
  if (projectKey === WORKDESK_THREAD_PROJECT_KEY && targetSession === params.workdeskSessionId) return

  try {
    const existing = readServerAgentThread(projectKey, { dataDir: params.dataDir, sessionId: targetSession })
    const pushId = `wd_push_${params.runId}`
    if (existing.messages.some((m) => m.id === pushId || (m.runId === params.runId && m.role === 'assistant'))) {
      return
    }
    const now = Date.now()
    const appended: AgentChatMessage = {
      id: pushId,
      role: 'assistant',
      content: params.content,
      suggestionCard: params.suggestionCard,
      ...(targetSession ? { sessionId: targetSession } : {}),
      runId: params.runId,
      isStreaming: false,
      ...(params.isError ? { isError: true } : {}),
      createdAt: now,
    }
    const updated: LocalServerAgentThread = {
      ...existing,
      updatedAt: now,
      seq: existing.seq + 1,
      messages: [...existing.messages, appended],
      activeResultSummary: params.content.split('\n')[0]?.slice(0, 140) || existing.activeResultSummary,
    }
    writeServerAgentThread(updated, { dataDir: params.dataDir, sessionId: targetSession })
    publishServerAgentThread(updated)
  } catch {
    // Best-effort notification append to user's sidebar thread
  }
}

async function executeWatchRunAsync(params: {
  task: WorkdeskAgentTask
  runId: string
  sessionId: string
  controller: AbortController
  startedAt: number
  modelLabel?: string
  notifyTarget?: { projectKey?: string; sessionId?: string }
  deps?: PureAgentTaskRunnerDeps
}): Promise<void> {
  const { task, runId, sessionId, controller, startedAt, notifyTarget, deps } = params
  const dataDir = deps?.baseDir
  let currentModelLabel = params.modelLabel

  const writeAndEmitThread = (
    status: 'running' | 'completed' | 'failed' | 'cancelled',
    phaseOrSummary: string,
    extra?: { error?: string; suggestionCard?: AgentPersistedSuggestionCard }
  ): void => {
    const existing = readServerAgentThread(WORKDESK_THREAD_PROJECT_KEY, { dataDir, sessionId })
    const now = Date.now()
    const baseMessages = existing.messages.length > 0 ? existing.messages : buildSeedThreadMessages(task, runId, sessionId, phaseOrSummary, startedAt)
    const isTerminal = status !== 'running'
    const nextMessages = baseMessages.map((msg) => {
      if (msg.id !== runId) return msg
      return {
        ...msg,
        content: phaseOrSummary,
        isStreaming: !isTerminal,
        ...(extra?.suggestionCard ? { suggestionCard: extra.suggestionCard } : {}),
        ...(isTerminal && status === 'failed' ? { isError: true } : {}),
        ...(isTerminal ? { durationMs: Math.max(0, now - startedAt) } : {}),
      }
    })
    const thread: LocalServerAgentThread = {
      version: 1,
      projectKey: WORKDESK_THREAD_PROJECT_KEY,
      sessionId,
      updatedAt: now,
      seq: existing.seq + 1,
      messages: nextMessages,
      activeResultSummary: isTerminal ? phaseOrSummary.slice(0, 280) : null,
      activeRun: {
        runId,
        projectKey: WORKDESK_THREAD_PROJECT_KEY,
        sessionId,
        kind: 'workdesk_watch',
        title: task.title,
        phaseLabel: phaseOrSummary.slice(0, 140),
        taskId: task.id,
        ...(currentModelLabel ? { modelLabel: currentModelLabel } : {}),
        status,
        startedAt,
        updatedAt: now,
        ...(extra?.error ? { error: extra.error } : {}),
        uiEffects: [],
      },
      lastCompletedRunId: isTerminal ? runId : existing.lastCompletedRunId,
    }
    writeServerAgentThread(thread, { dataDir, sessionId })
    publishServerAgentThread(thread)
  }

  const updatePhase = (phase: string, detail?: { modelLabel?: string }) => {
    if (controller.signal.aborted) return
    if (detail?.modelLabel) currentModelLabel = detail.modelLabel
    updateGlobalActiveRun(runId, {
      phaseLabel: phase,
      ...(currentModelLabel ? { modelLabel: currentModelLabel } : {}),
    })
    updateServerAgentTask(
      task.id,
      {
        activePhase: phase,
      },
      dataDir
    )
    writeAndEmitThread('running', phase)
  }

  try {
    updatePhase('正在并发探测本地仓库变更上下文…')
    const contexts = await resolveTargetRepoContexts([task], deps?.projects)
    if (controller.signal.aborted) {
      throw new Error('Check cancelled by user')
    }

    updatePhase(`已扫描 ${contexts.length} 个本地仓库，正在筛选活跃目标并准备评估…`)
    const evalRes = await evaluateAgentTaskWithPureAgent(
      task,
      contexts,
      {
        llmRunner: deps?.llmRunner,
        activeTarget: deps?.activeTarget,
        baseDir: dataDir,
        bypassCache: deps?.bypassCache ?? true,
        signal: controller.signal,
        onPhase: (phase, detail) => {
          updatePhase(phase, detail)
        },
      },
      Date.now()
    )

    if (controller.signal.aborted) {
      throw new Error('Check cancelled by user')
    }

    const finishedAt = Date.now()
    const summaryText = formatWatchMatchDigest(evalRes.matches, evalRes.status, evalRes.message)
    const navCard = buildWorkdeskWatchNavigationCard({
      task,
      matches: evalRes.matches,
      status: evalRes.status,
      runId,
      summary: summaryText,
    })
    const targetHref = buildWorkdeskWatchTargetHref(task.id, evalRes.matches)

    updateServerAgentTask(
      task.id,
      {
        activeRunId: null,
        lastRunId: runId,
        lastRunAt: finishedAt,
        lastRunStatus: evalRes.status,
        lastRunMessage: evalRes.message || '',
        lastResults: evalRes.matches,
      },
      dataDir
    )
    appendServerSessionLog(
      {
        sessionId,
        runId,
        kind: evalRes.status === 'error' ? 'error' : 'summary',
        ok: evalRes.status === 'ok',
        toolName: 'workdesk_watch_scan',
        message: summaryText,
      },
      { dataDir }
    )
    writeAndEmitThread(evalRes.status === 'error' ? 'failed' : 'completed', summaryText, {
      ...(evalRes.status === 'error' ? { error: evalRes.message } : {}),
      suggestionCard: navCard,
    })
    appendWatchCompletionToNotifyThread({
      notifyTarget,
      workdeskSessionId: sessionId,
      runId,
      content: summaryText,
      suggestionCard: navCard,
      isError: evalRes.status === 'error',
      dataDir,
    })
    emitGlobalRunFinished({
      runId,
      projectKey: WORKDESK_THREAD_PROJECT_KEY,
      sessionId,
      kind: 'workdesk_watch',
      title: task.title,
      taskId: task.id,
      ...(currentModelLabel ? { modelLabel: currentModelLabel } : {}),
      status: evalRes.status === 'error' ? 'failed' : 'completed',
      summary: summaryText,
      targetHref,
      finishedAt,
    })
  } catch (err) {
    const cancelled = controller.signal.aborted
    const errMsg = cancelled ? '检查已取消。' : err instanceof Error ? err.message : 'Agent 规则执行失败'
    const finishedAt = Date.now()
    const errorNavCard = cancelled
      ? undefined
      : buildWorkdeskWatchNavigationCard({
          task,
          matches: [],
          status: 'error',
          runId,
          summary: errMsg,
        })
    updateServerAgentTask(
      task.id,
      {
        activeRunId: null,
        lastRunId: runId,
        lastRunAt: finishedAt,
        lastRunStatus: cancelled ? task.lastRunStatus || 'ok' : 'error',
        lastRunMessage: cancelled ? errMsg : errMsg,
      },
      dataDir
    )
    appendServerSessionLog(
      {
        sessionId,
        runId,
        kind: 'error',
        ok: false,
        toolName: 'workdesk_watch_scan',
        message: errMsg,
      },
      { dataDir }
    )
    writeAndEmitThread(cancelled ? 'cancelled' : 'failed', errMsg, { error: errMsg, ...(errorNavCard ? { suggestionCard: errorNavCard } : {}) })
    if (!cancelled && errorNavCard) {
      appendWatchCompletionToNotifyThread({
        notifyTarget,
        workdeskSessionId: sessionId,
        runId,
        content: errMsg,
        suggestionCard: errorNavCard,
        isError: true,
        dataDir,
      })
    }
    emitGlobalRunFinished({
      runId,
      projectKey: WORKDESK_THREAD_PROJECT_KEY,
      sessionId,
      kind: 'workdesk_watch',
      title: task.title,
      taskId: task.id,
      ...(currentModelLabel ? { modelLabel: currentModelLabel } : {}),
      status: cancelled ? 'cancelled' : 'failed',
      summary: errMsg,
      targetHref: buildWorkdeskWatchTargetHref(task.id),
      finishedAt,
    })
  } finally {
    const active = activeWatchRuns.get(task.id)
    if (active?.runId === runId) {
      activeWatchRuns.delete(task.id)
    }
    unregisterGlobalActiveRun(runId)
  }
}

/**
 * Atomically binds a Workdesk watch task to a real background runId and starts asynchronous scanning/evaluation.
 * Rejects concurrent triggers for the same taskId with `{ ok: false, conflict: true }`.
 */
export function triggerServerWorkdeskTaskRun(
  taskId: string,
  options?: PureAgentTaskRunnerDeps & { snapshotId?: string; notifyTarget?: { projectKey?: string; sessionId?: string } }
): TriggerWorkdeskTaskRunResult {
  const tasks = listServerAgentTasks(options?.baseDir)
  const task = tasks.find((t) => t.id === taskId)
  if (!task) {
    return { ok: false, error: `Agent Workdesk task "${taskId}" was not found.` }
  }

  const existingHandle = activeWatchRuns.get(taskId)
  const existingGlobal = findGlobalActiveRunByTaskId(taskId)
  if (existingHandle || existingGlobal || task.activeRunId) {
    const lockedRunId = existingHandle?.runId || existingGlobal?.runId || task.activeRunId!
    const lockedSessionId = existingHandle?.sessionId || existingGlobal?.sessionId || task.activeSessionId || getWorkdeskWatchSessionId(task.id)
    return {
      ok: false,
      conflict: true,
      activeRunId: lockedRunId,
      sessionId: lockedSessionId,
      task,
      error: `Check task "${task.title}" is already running.`,
    }
  }

  const startedAt = Date.now()
  const runId = `watch_${startedAt.toString(36)}_${crypto.randomBytes(3).toString('hex')}`
  const sessionId = getWorkdeskWatchSessionId(task.id)
  const controller = new AbortController()
  activeWatchRuns.set(task.id, { runId, sessionId, controller })

  const activeTarget = options?.activeTarget !== undefined ? options.activeTarget : resolveActiveServerLlmTarget()
  const modelLabel = activeTarget ? activeTarget.profileName || activeTarget.config.model || activeTarget.config.provider : undefined
  const initialPhase = '正在准备检查并探测本地仓库…'

  const updatedRes = updateServerAgentTask(
    task.id,
    {
      activeRunId: runId,
      activeSessionId: sessionId,
      activePhase: initialPhase,
      runningStartedAt: startedAt,
    },
    options?.baseDir
  )
  const boundTask = updatedRes.ok ? updatedRes.task : { ...task, activeRunId: runId, activeSessionId: sessionId, activePhase: initialPhase, runningStartedAt: startedAt }

  registerGlobalActiveRun(
    {
      runId,
      projectKey: WORKDESK_THREAD_PROJECT_KEY,
      sessionId,
      kind: 'workdesk_watch',
      title: boundTask.title,
      phaseLabel: initialPhase,
      taskId: boundTask.id,
      ...(modelLabel ? { modelLabel } : {}),
      status: 'running',
      startedAt,
      updatedAt: startedAt,
      cancellable: true,
    },
    () => {
      controller.abort()
    }
  )

  const seedThread: LocalServerAgentThread = {
    version: 1,
    projectKey: WORKDESK_THREAD_PROJECT_KEY,
    sessionId,
    updatedAt: startedAt,
    seq: startedAt,
    messages: buildSeedThreadMessages(boundTask, runId, sessionId, initialPhase, startedAt),
    activeResultSummary: null,
    activeRun: {
      runId,
      projectKey: WORKDESK_THREAD_PROJECT_KEY,
      sessionId,
      kind: 'workdesk_watch',
      title: boundTask.title,
      phaseLabel: initialPhase,
      taskId: boundTask.id,
      ...(modelLabel ? { modelLabel } : {}),
      status: 'running',
      startedAt,
      updatedAt: startedAt,
      uiEffects: [],
    },
    lastCompletedRunId: null,
  }
  writeServerAgentThread(seedThread, { dataDir: options?.baseDir, sessionId })
  publishServerAgentThread(seedThread)
  appendServerSessionLog(
    {
      sessionId,
      runId,
      kind: 'plan',
      ok: true,
      toolName: 'workdesk_watch_scan',
      message: `Started Workdesk watch check for "${boundTask.title}"`,
    },
    { dataDir: options?.baseDir }
  )

  void executeWatchRunAsync({
    task: boundTask,
    runId,
    sessionId,
    controller,
    startedAt,
    modelLabel,
    notifyTarget: options?.notifyTarget,
    deps: options,
  })

  return { ok: true, runId, sessionId, task: boundTask }
}

/** Cancel helper usable in tests/ops by taskId. */
export function cancelWorkdeskTaskRunByTaskId(taskId: string): boolean {
  const handle = activeWatchRuns.get(taskId)
  if (!handle) return false
  handle.controller.abort()
  return true
}
