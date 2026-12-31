'use client'

import type React from 'react'
import { useEffect, useRef } from 'react'

import { isWorkdeskAutomationSessionId, WORKDESK_AUTOMATION_SESSION_ID } from '@/lib/agent/automated-message'
import { extractProjectCandidatesFromBatchReport, formatProjectBatchMarkdown } from '@/lib/agent/project-batch-card'
import type { AgentChatMessage } from '@/lib/agent/types'
import type { AgentSessionTarget } from '@/lib/agent/use-agent-chat-sync'
import { getDriverMode } from '@/lib/git/driver'
import { currentLocale } from '@/lib/i18n/current'
import { MESSAGES } from '@/lib/i18n/messages'
import { translate } from '@/lib/i18n/t'
import { fetchWorkdeskAgentTasks } from '@/lib/workdesk/agent-tasks-client'
import {
  getWorkdeskAutomationPolicies,
  getWorkdeskWatchAutomationMap,
  WORKDESK_AUTO_EXECUTED_EVENT,
  WORKDESK_AUTOMATION_CHANGED_EVENT,
  WORKDESK_WATCH_RUN_FINISHED_EVENT,
} from '@/lib/workdesk/automation-policy'
import {
  clearWorkdeskAutomationCooldowns,
  dispatchWatchTaskAutomation,
  isWorkdeskAutomationRunning,
  runWorkdeskAutomationSweep,
  type WorkdeskAutoExecutionEventDetail,
} from '@/lib/workdesk/automation-runner'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { addIgnoredWorkdeskTargets } from '@/lib/workdesk/ignored-targets'
import { PROGRAM_CARD_I18N_MAP } from '@/lib/workdesk/program-tasks'
import { getWorkdeskBatchTaskCapability } from '@/lib/workdesk/task-registry'

interface NotifyAction {
  label: string
  onClick: () => void
}

interface NotifyApi {
  success: (msg: string, duration?: number, action?: NotifyAction) => void
  info: (msg: string, duration?: number, action?: NotifyAction) => void
}

function resolveLocalizedWorkdeskTaskTitle(taskId: string, locale = currentLocale()): string {
  const tree = MESSAGES[locale] ?? MESSAGES.en
  const i18nKey = PROGRAM_CARD_I18N_MAP[taskId]
  const cards = tree.workdesk?.cards as Record<string, { title?: string }> | undefined
  const title = i18nKey ? cards?.[i18nKey]?.title : undefined
  return title || taskId
}

/**
 * Coordinates Workdesk background auto-execution policies with `workdeskEngine` scans
 * and opt-in Skill Watch rule completions.
 * - Strictly routes all automated receipts and Agent dispatches into the dedicated
 *   `WORKDESK_AUTOMATION_SESSION_ID` (`sess_workdesk_auto`) so user chat sessions are never polluted or hijacked.
 * - Mounts once (`[]`) and ignores synchronous cached replays, so creating or switching chat sessions never triggers runs.
 */
export function useWorkdeskAutomationSync(params: {
  sessionId: string
  projectKey?: string
  setMessages: (updater: React.SetStateAction<AgentChatMessage[]>, target?: AgentSessionTarget) => void
  notify: NotifyApi
  isProcessing?: boolean
  sendMessage?: (prompt: string) => Promise<void> | void
  onInspectAutomationSession?: () => void
}): void {
  const { sessionId, projectKey, setMessages, notify, isProcessing = false, sendMessage, onInspectAutomationSession } = params
  const activeSessionIdRef = useRef(sessionId)
  activeSessionIdRef.current = sessionId
  const projectKeyRef = useRef(projectKey)
  projectKeyRef.current = projectKey
  const setMessagesRef = useRef(setMessages)
  setMessagesRef.current = setMessages
  const notifyRef = useRef(notify)
  notifyRef.current = notify
  const busyRef = useRef(isProcessing)
  busyRef.current = isProcessing
  const sendMessageRef = useRef(sendMessage)
  sendMessageRef.current = sendMessage
  const onInspectRef = useRef(onInspectAutomationSession)
  onInspectRef.current = onInspectAutomationSession

  useEffect(() => {
    const buildInspectToastAction = (locale = currentLocale()): NotifyAction | undefined => {
      if (!onInspectRef.current || isWorkdeskAutomationSessionId(activeSessionIdRef.current)) return undefined
      const tree = MESSAGES[locale] ?? MESSAGES.en
      const label = translate(tree, 'gitAgent.bgRunViewResult' as never)
      return {
        label: label && !label.startsWith('gitAgent.') ? label : 'View',
        onClick: () => onInspectRef.current?.(),
      }
    }

    const runRuleSweep = (result: NonNullable<ReturnType<typeof workdeskEngine.getLatestResult>>, force = false) => {
      if (isWorkdeskAutomationRunning()) return
      void runWorkdeskAutomationSweep(result, {
        force,
        isAgentBusy: busyRef.current,
        sendMessage: sendMessageRef.current,
        onAgentDispatched: (taskId, _cardTitle, count) => {
          const locale = currentLocale()
          const tree = MESSAGES[locale] ?? MESSAGES.en
          const title = resolveLocalizedWorkdeskTaskTitle(taskId, locale)
          const msg = translate(tree, 'workdesk.automation.programAgentTriggeredToast' as never, { title, count })
          if (msg && !msg.startsWith('workdesk.automation.')) {
            notifyRef.current.info(msg, undefined, buildInspectToastAction(locale))
          }
        },
        markResolved: (scenarioId, items) => workdeskEngine.markBatchItemsResolved(scenarioId, items),
        markIgnored: (scenarioId, items) => workdeskEngine.markBatchItemsIgnored(scenarioId, items),
      })
    }

    const triggerRuleSweepOnPolicyChange = (changedTaskId?: string) => {
      if (isWorkdeskAutomationRunning()) return
      const activePolicies = getWorkdeskAutomationPolicies()
      if (Object.keys(activePolicies).length === 0) return
      if (changedTaskId && !activePolicies[changedTaskId]) return
      clearWorkdeskAutomationCooldowns(changedTaskId)
      const latest = workdeskEngine.getLatestResult()
      if (!latest) return
      runRuleSweep(latest, true)
    }

    const triggerWatchSweep = async (targetTaskId?: string, force = false) => {
      const dispatch = sendMessageRef.current
      if (!dispatch || busyRef.current || getDriverMode() !== 'local') return
      const watchMap = getWorkdeskWatchAutomationMap()
      const enabledWatchIds = Object.keys(watchMap)
      if (enabledWatchIds.length === 0) return
      if (targetTaskId && !watchMap[targetTaskId]) return

      try {
        const tasks = await fetchWorkdeskAgentTasks()
        const candidates = targetTaskId ? tasks.filter((item) => item.id === targetTaskId) : tasks.filter((item) => Boolean(watchMap[item.id]))
        for (const task of candidates) {
          if (busyRef.current) break
          const sent = await dispatchWatchTaskAutomation(task, {
            force,
            isAgentBusy: busyRef.current,
            sendMessage: dispatch,
            onTriggered: (matchedTask, count) => {
              const locale = currentLocale()
              const tree = MESSAGES[locale] ?? MESSAGES.en
              const msg = translate(tree, 'workdesk.automation.watchTriggeredToast' as never, { title: matchedTask.title, count })
              if (msg && !msg.startsWith('workdesk.automation.')) {
                notifyRef.current.info(msg, undefined, buildInspectToastAction(locale))
              }
            },
          })
          if (sent) break
        }
      } catch {
        // Ignore transient watch task read failures
      }
    }

    // Ignore synchronous `cachedResult` replay emitted inside `workdeskEngine.subscribe()`;
    // only react to subsequent live scan completions so mount / reload / session switches never auto-fire.
    let isInitialSyncReplay = true
    const unsubEngine = workdeskEngine.subscribe((result) => {
      if (isInitialSyncReplay) return
      runRuleSweep(result, false)
    })
    isInitialSyncReplay = false

    const handlePolicyChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string; enabled?: boolean; policies?: unknown; watchPolicies?: unknown }>).detail
      if (detail?.enabled === false) return
      if (detail?.watchPolicies !== undefined) {
        if (detail.taskId) clearWorkdeskAutomationCooldowns(detail.taskId)
        void triggerWatchSweep(detail?.taskId, true)
        if (detail.policies === undefined) return
      }
      triggerRuleSweepOnPolicyChange(detail?.taskId)
    }

    const handleStoragePolicyChanged = (event: StorageEvent) => {
      if (event.key === 'yggit.workdesk.automation_policy.v1') {
        triggerRuleSweepOnPolicyChange()
      } else if (event.key === 'yggit.workdesk.automation_policy.watch.v1') {
        void triggerWatchSweep(undefined, false)
      }
    }

    const handleWatchFinished = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string }>).detail
      void triggerWatchSweep(detail?.taskId, false)
    }

    const handleAutoExecuted = (event: Event) => {
      const detail = (event as CustomEvent<WorkdeskAutoExecutionEventDetail>).detail
      if (!detail?.report) return

      const locale = currentLocale()
      const tree = MESSAGES[locale] ?? MESSAGES.en
      const tFn = (key: string, p?: Record<string, string | number>) => translate(tree, key as never, p)
      const taskTitle = resolveLocalizedWorkdeskTaskTitle(detail.taskId, locale)
      const capability = getWorkdeskBatchTaskCapability(detail.taskId)
      const unresolvedReportItems = detail.report.unresolvedItems ?? []
      const autoIgnoredItems = unresolvedReportItems.filter((it) => it.autoIgnored === true && Boolean(it.repoId))
      if (autoIgnoredItems.length > 0) {
        addIgnoredWorkdeskTargets(
          autoIgnoredItems.map((it) => ({
            taskId: detail.taskId,
            repoId: it.repoId,
            repoAlias: it.repoAlias,
            markState: 'invalid' as const,
            markedBy: 'program' as const,
            reason: it.reasonMessage,
            auto: true,
            ignoredAt: detail.executedAt,
          }))
        )
        const scenario = detail.taskId === 'clean-merged-branches' ? 'clean-merged-branch' : detail.taskId === 'clean-stale-stashes' ? 'clean-stale-stash' : 'default-branch-sync'
        workdeskEngine.markBatchItemsIgnored(
          scenario,
          autoIgnoredItems.map((it) => ({ repoId: it.repoId, branch: it.branch }))
        )
      }

      const sanitizedUnresolved = unresolvedReportItems.map((it) =>
        it.autoIgnored
          ? {
              ...it,
              reasonMessage:
                it.reasonMessage.includes('已标记失效') || it.reasonMessage.includes('已自动忽略') || it.reasonMessage.includes('Auto-ignored')
                  ? it.reasonMessage
                  : `${it.reasonMessage}（已标记失效）`,
            }
          : it
      )
      const sanitizedReport = {
        ...detail.report,
        succeededItems: [],
        unresolvedItems: sanitizedUnresolved,
      }
      const projectResults = extractProjectCandidatesFromBatchReport(sanitizedReport)
      const resultSummary = formatProjectBatchMarkdown(sanitizedReport, detail.report.summaryText)
      const okTotal = (detail.report.succeededCount || 0) + (detail.report.alreadyUpToDateCount || 0)
      const skippedTotal = (detail.report.skippedCount || 0) + (detail.report.failedCount || 0)
      const allFailed = detail.report.failedCount > 0 && okTotal === 0

      const targetSessionId = WORKDESK_AUTOMATION_SESSION_ID
      const cardTitle = `${tFn('workdesk.automation.agentCardPrefix') || 'Auto'} · ${taskTitle}`
      const msg: AgentChatMessage = {
        id: `auto_${detail.taskId}_${detail.executedAt}`,
        role: 'assistant',
        messageSource: 'workdesk_auto',
        content: tFn('workdesk.automation.agentMessageLead', { title: taskTitle, ok: okTotal, skipped: skippedTotal }) || cardTitle,
        createdAt: detail.executedAt,
        sessionId: targetSessionId,
        approvalCard: {
          approval: {
            id: `auto_app_${detail.taskId}_${detail.executedAt}`,
            tool: 'execute_workdesk_batch',
            args: { taskId: detail.taskId, itemIds: detail.itemIds },
            commandPreview: '',
            risk: capability?.risk ?? 'write',
            scope: capability?.scope ?? 'local',
            category: capability?.approvalCategory,
            summary: cardTitle,
            projectCandidates: projectResults,
            createdAt: detail.executedAt,
          },
          calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: detail.taskId, itemIds: detail.itemIds } }],
          status: allFailed ? 'error' : 'approved',
          resolvedAt: detail.executedAt,
          selectedIds: projectResults.map((p) => p.id),
          projectResults,
          resultSummary,
          batchProgress: {
            phase: 'done',
            completed: okTotal + unresolvedReportItems.length,
            total: okTotal + unresolvedReportItems.length,
            succeeded: okTotal,
            unresolved: skippedTotal,
          },
        },
      }
      const targetProj = projectKeyRef.current
      setMessagesRef.current((prev) => [...prev, msg], targetProj ? { projectKey: targetProj, sessionId: targetSessionId } : undefined)

      const toastMsg = tFn('workdesk.automation.executedToast', { title: taskTitle, ok: okTotal, skipped: skippedTotal })
      if (toastMsg && !toastMsg.startsWith('workdesk.automation.')) {
        const inspectAction = buildInspectToastAction(locale)
        if (okTotal > 0) notifyRef.current.success(toastMsg, undefined, inspectAction)
        else notifyRef.current.info(toastMsg, undefined, inspectAction)
      }
    }

    window.addEventListener(WORKDESK_AUTOMATION_CHANGED_EVENT, handlePolicyChanged)
    window.addEventListener('storage', handleStoragePolicyChanged)
    window.addEventListener(WORKDESK_AUTO_EXECUTED_EVENT, handleAutoExecuted)
    window.addEventListener(WORKDESK_WATCH_RUN_FINISHED_EVENT, handleWatchFinished)
    return () => {
      unsubEngine()
      window.removeEventListener(WORKDESK_AUTOMATION_CHANGED_EVENT, handlePolicyChanged)
      window.removeEventListener('storage', handleStoragePolicyChanged)
      window.removeEventListener(WORKDESK_AUTO_EXECUTED_EVENT, handleAutoExecuted)
      window.removeEventListener(WORKDESK_WATCH_RUN_FINISHED_EVENT, handleWatchFinished)
    }
  }, [])
}
