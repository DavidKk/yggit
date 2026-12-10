'use client'

import { useCallback, useEffect, useState } from 'react'

import type { useNotification } from '@/components/notification/useNotification'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { resolveAgentChatProjectKey } from '@/lib/agent/chat-storage'
import { subscribeLocalServerRunStream } from '@/lib/agent/local-server-sync'
import type { MessageKey } from '@/lib/i18n'
import type { WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import type { RunWorkdeskAgentTaskResult } from '@/lib/workdesk/agent-tasks-client'

interface UseWorkdeskWatchRunControllerOptions {
  matchedAgentTask?: WorkdeskAgentTask
  runTask: (taskId: string, options?: { notifyTarget?: { projectKey?: string; sessionId?: string } }) => Promise<RunWorkdeskAgentTaskResult | void>
  refreshTasks?: () => Promise<void>
  notify: ReturnType<typeof useNotification>
  t: (key: MessageKey, params?: Record<string, string | number>) => string
}

/**
 * Coordinates Workdesk watch task background run locking (`activeRunId`), live SSE phase updates,
 * automatic result refresh upon run completion, and unified Agent cancellation.
 */
export function useWorkdeskWatchRunController({ matchedAgentTask, runTask, refreshTasks, notify, t }: UseWorkdeskWatchRunControllerOptions) {
  const agentCtx = useOptionalAgent()
  const [submittingRun, setSubmittingRun] = useState(false)
  const [streamPhase, setStreamPhase] = useState<string>('')
  const [stoppingRun, setStoppingRun] = useState(false)

  const globalRuns = agentCtx?.globalActiveRuns || []
  const matchedGlobalRun = matchedAgentTask
    ? globalRuns.find((r) => r.taskId === matchedAgentTask.id || (matchedAgentTask.activeRunId && r.runId === matchedAgentTask.activeRunId))
    : undefined

  const activeRunId = matchedGlobalRun?.runId || matchedAgentTask?.activeRunId || ''
  const activeSessionId = matchedGlobalRun?.sessionId || matchedAgentTask?.activeSessionId || (matchedAgentTask ? `workdesk:${matchedAgentTask.id}` : '')
  const activeModelLabel = matchedGlobalRun?.modelLabel
  const isWatchRunning = Boolean(submittingRun || activeRunId)
  const activePhase = (matchedGlobalRun?.phaseLabel || streamPhase || matchedAgentTask?.activePhase || '').trim()

  useEffect(() => {
    if (!activeRunId || activeRunId === 'pending' || process.env.NODE_ENV === 'test') {
      setStreamPhase('')
      return
    }
    const unsubscribe = subscribeLocalServerRunStream({
      projectKey: 'local:workdesk',
      sessionId: activeSessionId,
      runId: activeRunId,
      onThread: (thread) => {
        const phase = thread.activeRun?.phaseLabel?.trim()
        if (phase) setStreamPhase(phase)
        const status = thread.activeRun?.status
        if (status && status !== 'running' && status !== 'awaiting_approval') {
          setStreamPhase('')
          void refreshTasks?.()
        }
      },
    })
    return () => {
      unsubscribe()
    }
  }, [activeRunId, activeSessionId, refreshTasks])

  const activeRepo = agentCtx?.activeRepo
  const notifyProjectKey = agentCtx ? resolveAgentChatProjectKey(activeRepo || '', undefined, 'local') : undefined
  const notifySessionId = agentCtx?.sessionId

  const handleRunWatchTask = useCallback(async () => {
    if (!matchedAgentTask || isWatchRunning) return
    setSubmittingRun(true)
    try {
      const notifyTarget = notifyProjectKey ? { projectKey: notifyProjectKey, sessionId: notifySessionId } : undefined
      const res = notifyTarget ? await runTask(matchedAgentTask.id, { notifyTarget }) : await runTask(matchedAgentTask.id)
      if (res?.alreadyRunning) {
        notify.info(t('workdesk.customTasks.runAlreadyRunningToast' as MessageKey) || 'Check task is already running in background')
      } else if (res?.runId || res?.task?.activeRunId) {
        notify.success(t('workdesk.customTasks.runStartedToast' as MessageKey) || 'Check started in background')
      } else {
        const count = res?.matches?.length ?? 0
        notify.success(t('workdesk.customTasks.runDoneToast' as MessageKey, { count }) || `Check completed (${count} matches)`)
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('workdesk.customTasks.actionFailedToast' as MessageKey) || 'Action failed')
    } finally {
      setSubmittingRun(false)
    }
  }, [isWatchRunning, matchedAgentTask, notify, notifyProjectKey, notifySessionId, runTask, t])

  const handleStopWatchRun = useCallback(async () => {
    if (!activeRunId || !agentCtx?.cancelGlobalRun || stoppingRun) return
    setStoppingRun(true)
    try {
      await agentCtx.cancelGlobalRun(activeRunId)
      await refreshTasks?.()
    } finally {
      setStoppingRun(false)
    }
  }, [activeRunId, agentCtx, refreshTasks, stoppingRun])

  return {
    activeRunId,
    activeSessionId,
    activePhase,
    activeModelLabel,
    isWatchRunning,
    stoppingRun,
    handleRunWatchTask,
    handleStopWatchRun,
  }
}
