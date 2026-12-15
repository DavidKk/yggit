'use client'

import type React from 'react'
import { useEffect } from 'react'

import { extractProjectCandidatesFromBatchReport, formatProjectBatchMarkdown } from '@/lib/agent/project-batch-card'
import type { AgentChatMessage } from '@/lib/agent/types'
import { currentLocale } from '@/lib/i18n/current'
import { MESSAGES } from '@/lib/i18n/messages'
import { translate } from '@/lib/i18n/t'
import { subscribeWorkdeskAutomationPolicies, WORKDESK_AUTO_EXECUTED_EVENT } from '@/lib/workdesk/automation-policy'
import { clearWorkdeskAutomationCooldowns, isWorkdeskAutomationRunning, runWorkdeskAutomationSweep, type WorkdeskAutoExecutionEventDetail } from '@/lib/workdesk/automation-runner'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { PROGRAM_CARD_I18N_MAP } from '@/lib/workdesk/program-tasks'
import { getWorkdeskBatchTaskCapability } from '@/lib/workdesk/task-registry'

interface NotifyApi {
  success: (msg: string) => void
  info: (msg: string) => void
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
 * and appends structured execution receipts into the unified Yggi Agent session.
 */
export function useWorkdeskAutomationSync(params: { sessionId: string; setMessages: React.Dispatch<React.SetStateAction<AgentChatMessage[]>>; notify: NotifyApi }): void {
  const { sessionId, setMessages, notify } = params

  useEffect(() => {
    const triggerSweep = (clearCooldown = false) => {
      if (isWorkdeskAutomationRunning()) return
      if (clearCooldown) clearWorkdeskAutomationCooldowns()
      const latest = workdeskEngine.getLatestResult()
      if (!latest) return
      void runWorkdeskAutomationSweep(latest, {
        markResolved: (scenarioId, items) => workdeskEngine.markBatchItemsResolved(scenarioId, items),
      })
    }

    const unsubEngine = workdeskEngine.subscribe((result) => {
      if (isWorkdeskAutomationRunning()) return
      void runWorkdeskAutomationSweep(result, {
        markResolved: (scenarioId, items) => workdeskEngine.markBatchItemsResolved(scenarioId, items),
      })
    })
    const unsubPolicy = subscribeWorkdeskAutomationPolicies(() => {
      triggerSweep(true)
    })

    const handleAutoExecuted = (event: Event) => {
      const detail = (event as CustomEvent<WorkdeskAutoExecutionEventDetail>).detail
      if (!detail?.report) return

      const locale = currentLocale()
      const tree = MESSAGES[locale] ?? MESSAGES.en
      const tFn = (key: string, p?: Record<string, string | number>) => translate(tree, key as never, p)
      const taskTitle = resolveLocalizedWorkdeskTaskTitle(detail.taskId, locale)
      const capability = getWorkdeskBatchTaskCapability(detail.taskId)
      const projectResults = extractProjectCandidatesFromBatchReport(detail.report)
      const resultSummary = formatProjectBatchMarkdown(detail.report, detail.report.summaryText)
      const okTotal = (detail.report.succeededCount || 0) + (detail.report.alreadyUpToDateCount || 0)
      const skippedTotal = (detail.report.skippedCount || 0) + (detail.report.failedCount || 0)
      const allFailed = detail.report.failedCount > 0 && okTotal === 0

      const cardTitle = `${tFn('workdesk.automation.agentCardPrefix') || 'Auto'} · ${taskTitle}`
      const msg: AgentChatMessage = {
        id: `auto_${detail.taskId}_${detail.executedAt}`,
        role: 'assistant',
        content: tFn('workdesk.automation.agentMessageLead', { title: taskTitle, ok: okTotal, skipped: skippedTotal }) || cardTitle,
        createdAt: detail.executedAt,
        sessionId,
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
            completed: projectResults.length,
            total: projectResults.length,
            succeeded: okTotal,
            unresolved: skippedTotal,
          },
        },
      }
      setMessages((prev) => [...prev, msg])

      const toastMsg = tFn('workdesk.automation.executedToast', { title: taskTitle, ok: okTotal, skipped: skippedTotal })
      if (toastMsg && !toastMsg.startsWith('workdesk.automation.')) {
        if (okTotal > 0) notify.success(toastMsg)
        else notify.info(toastMsg)
      }
    }

    window.addEventListener(WORKDESK_AUTO_EXECUTED_EVENT, handleAutoExecuted)
    return () => {
      unsubEngine()
      unsubPolicy()
      window.removeEventListener(WORKDESK_AUTO_EXECUTED_EVENT, handleAutoExecuted)
    }
  }, [notify, sessionId, setMessages])
}
