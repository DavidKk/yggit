'use client'

import { getDriverMode } from '@/lib/git/driver'
import { currentLocale } from '@/lib/i18n/current'
import type { WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import type { WorkdeskBatchExecutionReport } from '@/lib/workdesk/batch-queue-types'
import type { ScanResult } from '@/lib/workdesk/engine'
import { addIgnoredWorkdeskTargets, isWorkdeskTargetIgnored } from '@/lib/workdesk/ignored-targets'
import { isForegroundBusy } from '@/lib/workdesk/scheduler'
import type { WorkItem } from '@/lib/workdesk/types'

import {
  getTaskAutomationLevel,
  getWorkdeskAutomationPolicies,
  getWorkdeskAutomationSpec,
  isWatchTaskAutomationEnabled,
  selectAutoAgentFallbackTargets,
  selectAutoRunnableTargets,
  WORKDESK_AUTO_EXECUTED_EVENT,
  WORKDESK_AUTOMATION_MIN_INTERVAL_MS,
  type WorkdeskAutoLevel,
} from './automation-policy'

export interface WorkdeskAutoExecutionEventDetail {
  taskId: string
  level: Exclude<WorkdeskAutoLevel, 'off'>
  itemIds: string[]
  report: WorkdeskBatchExecutionReport
  executedAt: number
}

const AUTOMATION_RUNTIME_STORAGE_KEY = 'yggit.workdesk.automation_runtime.v1'

interface PersistedAutomationRuntimeLedger {
  version: 1
  lastEvaluatedScanAt: number
  lastTaskRunAt: Record<string, number>
  ruleSignatures: Record<string, string>
  watchSignatures: Record<string, string>
  failureCooldowns: Record<string, number>
}

const failureCooldownByKey = new Map<string, number>()
const dispatchedWatchSignatureByTaskId = new Map<string, string>()
const dispatchedRuleSignatureByTaskId = new Map<string, string>()
const lastTaskRunAtByTaskId = new Map<string, number>()
let lastEvaluatedScanAt = 0
let runtimeLedgerHydrated = false

let activeSweepPromise: Promise<WorkdeskAutoExecutionEventDetail[]> | null = null
let activeSweepExecuting = false

function hydrateAutomationRuntimeLedger(): void {
  if (runtimeLedgerHydrated) return
  runtimeLedgerHydrated = true
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(AUTOMATION_RUNTIME_STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Partial<PersistedAutomationRuntimeLedger> | null
    if (!parsed || typeof parsed !== 'object') return
    if (typeof parsed.lastEvaluatedScanAt === 'number' && Number.isFinite(parsed.lastEvaluatedScanAt)) {
      lastEvaluatedScanAt = parsed.lastEvaluatedScanAt
    }
    for (const [k, v] of Object.entries(parsed.lastTaskRunAt ?? {})) {
      if (typeof v === 'number' && Number.isFinite(v)) lastTaskRunAtByTaskId.set(k, v)
    }
    for (const [k, v] of Object.entries(parsed.ruleSignatures ?? {})) {
      if (typeof v === 'string' && v) dispatchedRuleSignatureByTaskId.set(k, v)
    }
    for (const [k, v] of Object.entries(parsed.watchSignatures ?? {})) {
      if (typeof v === 'string' && v) dispatchedWatchSignatureByTaskId.set(k, v)
    }
    for (const [k, v] of Object.entries(parsed.failureCooldowns ?? {})) {
      if (typeof v === 'number' && Number.isFinite(v)) failureCooldownByKey.set(k, v)
    }
  } catch {
    // Ignore storage read errors
  }
}

function persistAutomationRuntimeLedger(): void {
  if (typeof window === 'undefined') return
  try {
    const payload: PersistedAutomationRuntimeLedger = {
      version: 1,
      lastEvaluatedScanAt,
      lastTaskRunAt: Object.fromEntries(lastTaskRunAtByTaskId.entries()),
      ruleSignatures: Object.fromEntries(dispatchedRuleSignatureByTaskId.entries()),
      watchSignatures: Object.fromEntries(dispatchedWatchSignatureByTaskId.entries()),
      failureCooldowns: Object.fromEntries(failureCooldownByKey.entries()),
    }
    window.localStorage.setItem(AUTOMATION_RUNTIME_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota errors
  }
}

/** Force re-reading runtime ledger from localStorage (used in cross-reload persistence tests). */
export function reloadWorkdeskAutomationRuntimeForTests(): void {
  failureCooldownByKey.clear()
  dispatchedWatchSignatureByTaskId.clear()
  dispatchedRuleSignatureByTaskId.clear()
  lastTaskRunAtByTaskId.clear()
  lastEvaluatedScanAt = 0
  runtimeLedgerHydrated = false
  hydrateAutomationRuntimeLedger()
}

export function clearWorkdeskAutomationCooldowns(taskId?: string): void {
  hydrateAutomationRuntimeLedger()
  if (!taskId) {
    failureCooldownByKey.clear()
    dispatchedWatchSignatureByTaskId.clear()
    dispatchedRuleSignatureByTaskId.clear()
    lastTaskRunAtByTaskId.clear()
    lastEvaluatedScanAt = 0
    runtimeLedgerHydrated = true
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(AUTOMATION_RUNTIME_STORAGE_KEY)
      } catch {
        // Ignore storage delete errors
      }
    }
    return
  }
  dispatchedWatchSignatureByTaskId.delete(taskId)
  dispatchedRuleSignatureByTaskId.delete(taskId)
  lastTaskRunAtByTaskId.delete(taskId)
  const prefix = `${taskId}::`
  for (const key of Array.from(failureCooldownByKey.keys())) {
    if (key.startsWith(prefix)) failureCooldownByKey.delete(key)
  }
  persistAutomationRuntimeLedger()
}

export function isWorkdeskAutomationRunning(): boolean {
  return activeSweepExecuting
}

/** Build a focused Yggi Agent prompt for handling high-risk / semantic Workdesk rule items. */
export function buildProgramAgentAutomationPrompt(taskId: string, cardTitle: string, items: WorkItem[], locale: string = currentLocale()): string {
  const preview = items
    .slice(0, 8)
    .map((it, idx) => `${idx + 1}. [${it.state}] ${it.repoAlias || it.repoId} (${it.name}): ${it.summary}`)
    .join('\n')
  const extraCount = Math.max(0, items.length - 8)
  if (locale.startsWith('en')) {
    return (
      `[Workdesk High-Risk Auto-Handle] Rule task "${cardTitle}" (taskId: ${taskId}) has ${items.length} high-risk/pending item(s):\n` +
      `${preview}${extraCount > 0 ? `\n...and ${extraCount} more` : ''}\n` +
      `Please investigate and resolve these using your available tools (safely isolate uncommitted state before risky git actions, follow your permission approval flow for destructive/remote operations, and report clear per-item results).`
    )
  }
  return (
    `【工作台高危自动处理】任务「${cardTitle}」（taskId: ${taskId}）存在 ${items.length} 项高危/需研判项：\n` +
    `${preview}${extraCount > 0 ? `\n...另有 ${extraCount} 项` : ''}\n` +
    `请直接调用可用工具展开排查并安全处理（涉及风险操作时先检查当前工作区并妥善隔离保护，不可逆或远程操作按权限策略确认，完成后按项目汇报具体处理结果）。`
  )
}

export async function runWorkdeskAutomationSweep(
  result: ScanResult,
  options?: {
    force?: boolean
    now?: number
    locale?: string
    fetchImpl?: typeof fetch
    isAgentBusy?: boolean
    sendMessage?: (prompt: string) => Promise<void> | void
    onAgentDispatched?: (taskId: string, cardTitle: string, count: number) => void
    markResolved?: (scenarioId: 'default-branch-sync' | 'clean-merged-branch' | 'clean-stale-stash', items: ReadonlyArray<{ repoId: string; branch?: string }>) => void
    markIgnored?: (scenarioId: 'default-branch-sync' | 'clean-merged-branch' | 'clean-stale-stash', items: ReadonlyArray<{ repoId: string; branch?: string }>) => void
    onExecuted?: (detail: WorkdeskAutoExecutionEventDetail) => void
  }
): Promise<WorkdeskAutoExecutionEventDetail[]> {
  if (getDriverMode() !== 'local') return []
  if (!options?.force && isForegroundBusy()) return []
  if (activeSweepPromise) return activeSweepPromise

  hydrateAutomationRuntimeLedger()
  const now = options?.now ?? Date.now()
  if (!options?.force && result.lastChecked > 0 && lastEvaluatedScanAt > 0 && result.lastChecked <= lastEvaluatedScanAt) {
    return []
  }

  const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined)

  const policies = getWorkdeskAutomationPolicies()
  const enabledTaskIds = Object.keys(policies)
  if (enabledTaskIds.length === 0) return []

  const cardById = new Map(result.cards.map((c) => [c.id, c]))

  const run = async (): Promise<WorkdeskAutoExecutionEventDetail[]> => {
    activeSweepExecuting = true
    const executed: WorkdeskAutoExecutionEventDetail[] = []
    let agentTurnUsed = Boolean(options?.isAgentBusy)
    if (result.lastChecked > lastEvaluatedScanAt) {
      lastEvaluatedScanAt = result.lastChecked
      persistAutomationRuntimeLedger()
    }
    try {
      for (const taskId of enabledTaskIds) {
        if (!options?.force && isForegroundBusy()) break
        const level = getTaskAutomationLevel(taskId)
        const spec = getWorkdeskAutomationSpec(taskId)
        if (level === 'off') continue

        const prevTaskRunAt = lastTaskRunAtByTaskId.get(taskId) ?? 0
        if (!options?.force && prevTaskRunAt > 0 && now - prevTaskRunAt < WORKDESK_AUTOMATION_MIN_INTERVAL_MS) {
          continue
        }

        let didRunForTask = false
        const selection = spec
          ? selectAutoRunnableTargets({
              taskId,
              result,
              level,
              cooldownByKey: failureCooldownByKey,
              now,
            })
          : { itemIds: [], cooldownKeyByItemId: {}, skippedAboveTier: 0, skippedCooldown: 0 }

        if (spec && selection.itemIds.length > 0 && fetchFn) {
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
            if (res.ok) {
              didRunForTask = true
              const report = (await res.json()) as WorkdeskBatchExecutionReport
              const execNow = options?.now ?? Date.now()
              for (const unresolved of report.unresolvedItems ?? []) {
                const key = (unresolved.itemId && selection.cooldownKeyByItemId[unresolved.itemId]) || `${taskId}::${unresolved.repoId}::${unresolved.branch || ''}`
                failureCooldownByKey.set(key, execNow)
              }

              const resolvedItems = (report.succeededItems ?? []).filter((it) => Boolean(it.repoId)).map((it) => ({ repoId: it.repoId, branch: it.branch }))
              if (resolvedItems.length > 0 && options?.markResolved) {
                options.markResolved(spec.scenarioId, resolvedItems)
              }

              const autoIgnoredItems = (report.unresolvedItems ?? []).filter((it) => it.autoIgnored === true && Boolean(it.repoId))
              if (autoIgnoredItems.length > 0) {
                addIgnoredWorkdeskTargets(
                  autoIgnoredItems.map((it) => ({
                    taskId,
                    repoId: it.repoId,
                    repoAlias: it.repoAlias,
                    markState: 'invalid' as const,
                    markedBy: 'program' as const,
                    reason: it.reasonMessage,
                    auto: true,
                    ignoredAt: execNow,
                  }))
                )
                options?.markIgnored?.(
                  spec.scenarioId,
                  autoIgnoredItems.map((it) => ({ repoId: it.repoId, branch: it.branch }))
                )
              }

              const detail: WorkdeskAutoExecutionEventDetail = {
                taskId,
                level,
                itemIds: selection.itemIds,
                report,
                executedAt: execNow,
              }
              executed.push(detail)
              options?.onExecuted?.(detail)
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent<WorkdeskAutoExecutionEventDetail>(WORKDESK_AUTO_EXECUTED_EVENT, { detail }))
              }
            }
          } catch {
            for (const key of Object.values(selection.cooldownKeyByItemId)) {
              failureCooldownByKey.set(key, options?.now ?? Date.now())
            }
          }
        }

        // High-risk (level === 'all'): hand off remaining L3 or non-batch items directly to Yggi Agent
        if (level === 'all' && !agentTurnUsed && options?.sendMessage) {
          const agentItems = selectAutoAgentFallbackTargets({
            taskId,
            result,
            level,
            excludeItemIds: new Set(selection.itemIds),
            cooldownByKey: failureCooldownByKey,
            now,
          })
          if (agentItems.length > 0) {
            const sig = `${taskId}::${agentItems.map((it) => `${it.id}:${it.state}`).join('|')}`
            if (options?.force || dispatchedRuleSignatureByTaskId.get(taskId) !== sig) {
              dispatchedRuleSignatureByTaskId.set(taskId, sig)
              agentTurnUsed = true
              didRunForTask = true
              const cardTitle = cardById.get(taskId)?.title || taskId
              const prompt = buildProgramAgentAutomationPrompt(taskId, cardTitle, agentItems, options?.locale)
              try {
                options.onAgentDispatched?.(taskId, cardTitle, agentItems.length)
                await options.sendMessage(prompt)
              } catch {
                dispatchedRuleSignatureByTaskId.delete(taskId)
              }
            }
          }
        }

        if (didRunForTask) {
          lastTaskRunAtByTaskId.set(taskId, options?.now ?? Date.now())
        }
        persistAutomationRuntimeLedger()
      }
      return executed
    } finally {
      activeSweepExecuting = false
    }
  }

  const promise = run().finally(() => {
    activeSweepExecuting = false
    if (activeSweepPromise === promise) {
      activeSweepPromise = null
    }
  })
  activeSweepPromise = promise
  return promise
}

/** Build a scoped Yggi Agent prompt for automatically handling newly matched Watch rule items. */
export function buildWatchAutomationPrompt(task: WorkdeskAgentTask, locale: string = currentLocale()): string {
  const matches = task.lastResults ?? []
  const preview = matches
    .slice(0, 6)
    .map((m, idx) => `${idx + 1}. [${m.severity}] ${m.repoAlias || m.repoKey}${m.branch ? ` (${m.branch})` : ''}: ${m.summary}`)
    .join('\n')
  const extraCount = Math.max(0, matches.length - 6)
  if (locale.startsWith('en')) {
    return (
      `[Workdesk Auto-Handle] Watch rule "${task.title}" (taskId: ${task.id}) detected ${matches.length} issue(s):\n` +
      `${preview}${extraCount > 0 ? `\n...and ${extraCount} more` : ''}\n` +
      `Rule instruction: ${task.instruction}\n` +
      `Please analyze these findings and handle them safely (skip conflicting/unsafe working trees without destructive reset/checkout --, request confirmation for any risky writes, and summarize actions + results).`
    )
  }
  return (
    `【工作台自动处理】关注任务「${task.title}」（taskId: ${task.id}）命中 ${matches.length} 项问题：\n` +
    `${preview}${extraCount > 0 ? `\n...另有 ${extraCount} 项` : ''}\n` +
    `关注规则：${task.instruction}\n` +
    `请自动分析并安全处理以上命中项（如遇冲突或未保存现场请安全跳过，严禁 reset/checkout -- 等破坏性操作；需要授权的高风险操作请按权限策略处理，完成后汇总处理结果）。`
  )
}

function computeWatchDispatchSignature(task: WorkdeskAgentTask): string {
  const runPart = task.lastRunId || String(task.lastRunAt || 0)
  const itemsPart = (task.lastResults ?? []).map((m) => `${m.repoKey}:${m.branch || ''}:${m.severity}`).join('|')
  return `${runPart}::${itemsPart}`
}

/**
 * Dispatch an Agent handling turn when an opt-in Watch task finishes with open matches.
 * Guarded by local mode, foreground idle status, 15-minute minimum interval, per-runId deduplication, and active turn check.
 */
export async function dispatchWatchTaskAutomation(
  task: WorkdeskAgentTask,
  options: {
    force?: boolean
    now?: number
    isAgentBusy?: boolean
    locale?: string
    sendMessage: (prompt: string) => Promise<void> | void
    onTriggered?: (task: WorkdeskAgentTask, count: number) => void
  }
): Promise<boolean> {
  if (getDriverMode() !== 'local') return false
  if (options.isAgentBusy || (!options.force && isForegroundBusy())) return false
  if (!task.enabled || !isWatchTaskAutomationEnabled(task.id)) return false
  if (task.lastRunStatus !== 'ok' || !task.lastResults || task.lastResults.length === 0) return false

  hydrateAutomationRuntimeLedger()
  const now = options.now ?? Date.now()
  const prevTaskRunAt = lastTaskRunAtByTaskId.get(task.id) ?? 0
  if (!options.force && prevTaskRunAt > 0 && now - prevTaskRunAt < WORKDESK_AUTOMATION_MIN_INTERVAL_MS) {
    return false
  }

  const activeMatches = task.lastResults.filter((m) => !isWorkdeskTargetIgnored(task.id, m.repoKey, m.repoAlias))
  if (activeMatches.length === 0) return false
  const filteredTask: WorkdeskAgentTask = activeMatches.length === task.lastResults.length ? task : { ...task, lastResults: activeMatches }

  const signature = computeWatchDispatchSignature(filteredTask)
  if (!options.force && dispatchedWatchSignatureByTaskId.get(task.id) === signature) return false

  dispatchedWatchSignatureByTaskId.set(task.id, signature)
  lastTaskRunAtByTaskId.set(task.id, now)
  persistAutomationRuntimeLedger()
  try {
    const prompt = buildWatchAutomationPrompt(filteredTask, options.locale)
    options.onTriggered?.(filteredTask, activeMatches.length)
    await options.sendMessage(prompt)
    return true
  } catch {
    dispatchedWatchSignatureByTaskId.delete(task.id)
    if (prevTaskRunAt > 0) lastTaskRunAtByTaskId.set(task.id, prevTaskRunAt)
    else lastTaskRunAtByTaskId.delete(task.id)
    persistAutomationRuntimeLedger()
    return false
  }
}
