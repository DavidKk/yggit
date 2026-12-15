'use client'

import { getDriverMode } from '@/lib/git/driver'
import { currentLocale } from '@/lib/i18n/current'
import type { WorkdeskBatchExecutionReport } from '@/lib/workdesk/batch-queue-types'
import type { ScanResult } from '@/lib/workdesk/engine'
import { isForegroundBusy } from '@/lib/workdesk/scheduler'

import {
  getTaskAutomationLevel,
  getWorkdeskAutomationPolicies,
  getWorkdeskAutomationSpec,
  selectAutoRunnableTargets,
  WORKDESK_AUTO_EXECUTED_EVENT,
  type WorkdeskAutoLevel,
} from './automation-policy'

export interface WorkdeskAutoExecutionEventDetail {
  taskId: string
  level: Exclude<WorkdeskAutoLevel, 'off'>
  itemIds: string[]
  report: WorkdeskBatchExecutionReport
  executedAt: number
}

const failureCooldownByKey = new Map<string, number>()
let activeSweepPromise: Promise<WorkdeskAutoExecutionEventDetail[]> | null = null
let activeSweepExecuting = false

export function clearWorkdeskAutomationCooldowns(taskId?: string): void {
  if (!taskId) {
    failureCooldownByKey.clear()
    return
  }
  const prefix = `${taskId}::`
  for (const key of Array.from(failureCooldownByKey.keys())) {
    if (key.startsWith(prefix)) failureCooldownByKey.delete(key)
  }
}

export function isWorkdeskAutomationRunning(): boolean {
  return activeSweepExecuting
}

export async function runWorkdeskAutomationSweep(
  result: ScanResult,
  options?: {
    force?: boolean
    locale?: string
    fetchImpl?: typeof fetch
    markResolved?: (scenarioId: 'default-branch-sync' | 'clean-merged-branch' | 'clean-stale-stash', items: ReadonlyArray<{ repoId: string; branch?: string }>) => void
    onExecuted?: (detail: WorkdeskAutoExecutionEventDetail) => void
  }
): Promise<WorkdeskAutoExecutionEventDetail[]> {
  if (getDriverMode() !== 'local') return []
  if (!options?.force && isForegroundBusy()) return []
  if (activeSweepPromise) return activeSweepPromise

  const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined)
  if (!fetchFn) return []

  const policies = getWorkdeskAutomationPolicies()
  const enabledTaskIds = Object.keys(policies)
  if (enabledTaskIds.length === 0) return []

  const run = async (): Promise<WorkdeskAutoExecutionEventDetail[]> => {
    activeSweepExecuting = true
    const executed: WorkdeskAutoExecutionEventDetail[] = []
    try {
      for (const taskId of enabledTaskIds) {
        if (!options?.force && isForegroundBusy()) break
        const level = getTaskAutomationLevel(taskId)
        const spec = getWorkdeskAutomationSpec(taskId)
        if (level === 'off' || !spec) continue

        const selection = selectAutoRunnableTargets({
          taskId,
          result,
          level,
          cooldownByKey: failureCooldownByKey,
        })
        if (selection.itemIds.length === 0) continue

        try {
          const res = await fetchFn('/api/git/workdesk/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              taskId,
              itemIds: selection.itemIds,
              concurrency: 3,
              locale: options?.locale || currentLocale(),
            }),
          })
          if (!res.ok) continue

          const report = (await res.json()) as WorkdeskBatchExecutionReport
          const now = Date.now()
          for (const unresolved of report.unresolvedItems ?? []) {
            const key = (unresolved.itemId && selection.cooldownKeyByItemId[unresolved.itemId]) || `${taskId}::${unresolved.repoId}::${unresolved.branch || ''}`
            failureCooldownByKey.set(key, now)
          }

          const resolvedItems = (report.succeededItems ?? []).filter((it) => Boolean(it.repoId)).map((it) => ({ repoId: it.repoId, branch: it.branch }))
          if (resolvedItems.length > 0 && options?.markResolved) {
            options.markResolved(spec.scenarioId, resolvedItems)
          }

          const detail: WorkdeskAutoExecutionEventDetail = {
            taskId,
            level,
            itemIds: selection.itemIds,
            report,
            executedAt: now,
          }
          executed.push(detail)
          options?.onExecuted?.(detail)
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent<WorkdeskAutoExecutionEventDetail>(WORKDESK_AUTO_EXECUTED_EVENT, { detail }))
          }
        } catch {
          for (const key of Object.values(selection.cooldownKeyByItemId)) {
            failureCooldownByKey.set(key, Date.now())
          }
        }
      }
      return executed
    } finally {
      activeSweepExecuting = false
      activeSweepPromise = null
    }
  }

  activeSweepPromise = run()
  return activeSweepPromise
}
