import { buildToolCallSignature, resolveFallbackAssistantContent, type ToolExecutionSummary, type TranslateFn } from './agent-reply-fallback'
import { compactHistoryForModel, compactToolResultForModel, getContextBudgetSpec, type ModelBudgetTier } from './context-compaction'
import { parseFallbackToolCalls, stripToolCodeBlocks } from './fallback-tool-parser'
import { executeOriginAwareQueue } from './origin-queue'
import { type AgentRuntimePermissionConfig, assessTransactionBatch, createScopedBatchApprovalGrant, type ScopedBatchApprovalGrant, type TransactionBatchItem } from './permissions'
import { createStuckLoopDetector } from './run-runtime-policy'
import { QUERY_SESSION_LOGS_TOOL_NAME, type RecordSessionLogInput } from './session-log-store'
import { normalizeToolArgsForExecution, selectRelevantTools } from './tool-pruning'
import type { AgentChatMessage, AgentCompletionResponse, AgentToolDefinition } from './types'

export const SUBTASK_TOOL_NAME = 'run_subtask'

export const SUBTASK_TOOL_DEFINITION: AgentToolDefinition = {
  type: 'function',
  function: {
    name: SUBTASK_TOOL_NAME,
    description:
      'Plan and execute multi-stage sub-jobs sequentially (A -> B -> C) or in an origin-paced staggered concurrent queue (mode="queue", concurrency 2..4, <=2 per remote host) in isolated short contexts. Ideal for both large and compact models when decomposing complex or multi-repository batch tasks with per-item failure reporting.',
    parameters: {
      type: 'object',
      properties: {
        goal: {
          type: 'string',
          description: 'Single concrete sub-goal for one sub-job (use this or tasks[]).',
        },
        mode: {
          type: 'string',
          enum: ['sequential', 'queue'],
          description: 'Execution mode: "sequential" (ordered dependent stages) or "queue" (rate-limit-safe origin-paced concurrent pool, 2..4 workers).',
        },
        concurrency: {
          type: 'integer',
          description: 'Queue mode concurrency clamped to 2..4 (default 3). Ignored in sequential mode.',
        },
        staggerMs: {
          type: 'integer',
          description: 'Optional millisecond stagger interval between queued launches (default 300).',
        },
        toolNames: {
          type: 'array',
          description: 'Optional whitelist of tool names needed for this sub-job.',
        },
        tasks: {
          type: 'array',
          description:
            'Ordered or queued sub-job specs ({ goal, toolNames?, origin?, repo?, branch?, requiresCheckout? }). When mode="queue", items execute with bounded per-origin concurrency and operability pre-checks.',
        },
      },
      required: [],
    },
  },
}

interface SingleSubtaskSpec {
  goal: string
  toolNames?: string[]
  origin?: string
  repo?: string
  branch?: string
  requiresCheckout?: boolean
}

export interface SubtaskStageResult {
  index: number
  goal: string
  repo?: string
  origin?: string
  ok: boolean
  skipped?: boolean
  reasonCode?: string
  stepsExecuted: number
  summary: string
}

export interface SubtaskChildExecContext {
  repoOverride?: string
  batchGrant?: ScopedBatchApprovalGrant
  withApprovalLock?: <T>(fn: () => Promise<T>) => Promise<T>
}

export interface SubtaskBatchApprovalRequest {
  id: string
  tool: string
  args: Record<string, unknown>
  commandPreview: string
  risk: 'readonly' | 'write' | 'destructive' | 'blocked'
  scope: 'local' | 'remote'
  category?: TransactionBatchItem['category']
  summary: string
  steps: TransactionBatchItem[]
}

export interface SubtaskOrchestratorOptions {
  args: Record<string, unknown>
  parentPrompt?: string
  availableTools: AgentToolDefinition[]
  budgetTier: ModelBudgetTier
  signal: AbortSignal
  sessionId?: string
  runId?: string
  permissionConfig?: AgentRuntimePermissionConfig
  requestBatchApproval?: (request: SubtaskBatchApprovalRequest) => Promise<boolean>
  t: TranslateFn
  runLlmStep: (opts: { messages: AgentChatMessage[]; tools: AgentToolDefinition[]; signal: AbortSignal }) => Promise<AgentCompletionResponse>
  executeTool: (name: string, parsedArgs: Record<string, unknown>, context?: SubtaskChildExecContext) => Promise<{ ok: boolean; result: unknown }>
  onStageProgress?: (markdownProgress: string, completed: SubtaskStageResult[]) => void
  onLog?: (entry: RecordSessionLogInput) => void
}

function parseSubtaskSpecs(args: Record<string, unknown>): SingleSubtaskSpec[] {
  const specs: SingleSubtaskSpec[] = []
  if (Array.isArray(args.tasks)) {
    for (const item of args.tasks) {
      if (typeof item === 'string' && item.trim()) {
        specs.push({ goal: item.trim() })
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>
        const goal = typeof rec.goal === 'string' ? rec.goal.trim() : typeof rec.prompt === 'string' ? rec.prompt.trim() : ''
        if (goal) {
          const names = Array.isArray(rec.toolNames) ? rec.toolNames.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : undefined
          const origin = typeof rec.origin === 'string' && rec.origin.trim() ? rec.origin.trim() : undefined
          const repo = typeof rec.repo === 'string' && rec.repo.trim() ? rec.repo.trim() : undefined
          const branch = typeof rec.branch === 'string' && rec.branch.trim() ? rec.branch.trim() : undefined
          const requiresCheckout = rec.requiresCheckout === true ? true : undefined
          specs.push({ goal, toolNames: names, origin, repo, branch, requiresCheckout })
        }
      }
    }
  }
  const singleGoal = typeof args.goal === 'string' ? args.goal.trim() : typeof args.prompt === 'string' ? args.prompt.trim() : ''
  if (specs.length === 0 && singleGoal) {
    const names = Array.isArray(args.toolNames) ? args.toolNames.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : undefined
    const origin = typeof args.origin === 'string' && args.origin.trim() ? args.origin.trim() : undefined
    const repo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined
    const branch = typeof args.branch === 'string' && args.branch.trim() ? args.branch.trim() : undefined
    const requiresCheckout = args.requiresCheckout === true ? true : undefined
    specs.push({ goal: singleGoal, toolNames: names, origin, repo, branch, requiresCheckout })
  }
  return specs
}

function formatIncrementalPlanProgress(specs: SingleSubtaskSpec[], completed: SubtaskStageResult[], activeIdx: number): string {
  const lines = specs.map((spec, idx) => {
    const done = completed.find((c) => c.index === idx)
    if (done) {
      const mark = done.ok ? '✓' : '✗'
      const snippet = done.summary.replace(/\s+/g, ' ').trim().slice(0, 260)
      return `- ${mark} **${idx + 1}/${specs.length}. ${spec.goal}**: ${snippet}`
    }
    if (idx === activeIdx) {
      return `- ▸ **${idx + 1}/${specs.length}. ${spec.goal}** ...`
    }
    return `- ○ ${idx + 1}/${specs.length}. ${spec.goal}`
  })
  return lines.join('\n')
}

async function runSingleSubtask(
  spec: SingleSubtaskSpec,
  index: number,
  priorStages: SubtaskStageResult[],
  options: SubtaskOrchestratorOptions,
  childBatchContext?: Pick<SubtaskChildExecContext, 'batchGrant' | 'withApprovalLock'>
): Promise<SubtaskStageResult> {
  const { availableTools, budgetTier, parentPrompt, signal, t, runLlmStep, executeTool } = options
  const budget = getContextBudgetSpec(budgetTier)

  // Never allow nested recursive subtask calls; always include query_session_logs if available
  const childCandidates = availableTools.filter((tool) => tool.function.name !== SUBTASK_TOOL_NAME)
  let scopedTools =
    spec.toolNames && spec.toolNames.length > 0
      ? childCandidates.filter((tool) => spec.toolNames!.includes(tool.function.name) || tool.function.name === QUERY_SESSION_LOGS_TOOL_NAME)
      : selectRelevantTools(spec.goal, childCandidates, budgetTier === 'large' ? 'standard' : budgetTier)
  if (scopedTools.length === 0) scopedTools = childCandidates
  const allowedSet = new Set(scopedTools.map((tool) => tool.function.name))
  const paramMap = new Map(scopedTools.map((tool) => [tool.function.name, Object.keys(tool.function.parameters?.properties || {})]))
  const defMap = new Map(scopedTools.map((tool) => [tool.function.name, tool]))

  const priorContext =
    priorStages.length > 0
      ? `\n\nCompleted earlier stages in this session (use query_session_logs if deeper details are needed):\n${priorStages
          .map((s) => `- [${s.index + 1}] ${s.goal}: ${s.summary.replace(/\s+/g, ' ').slice(0, 240)}`)
          .join('\n')}`
      : ''

  const repoContextLine = spec.repo ? `\n\nTarget repository for this sub-job: ${spec.repo}` : ''
  const cleanParentPrompt = parentPrompt?.trim()
  const parentContext = cleanParentPrompt && cleanParentPrompt !== spec.goal ? `\n\nOriginal user request (preserve target branch names & constraints): ${cleanParentPrompt}` : ''

  const systemMsg: AgentChatMessage = {
    id: `sub_sys_${index}`,
    role: 'system',
    content: `You are an isolated Yggi sub-job runner. Use ONLY the provided tools to resolve this stage concisely, citing concrete names, IDs, or counts. If the repository is resolving conflicts or unsafe for branch switching, STOP and report the blocker without running git reset/checkout --/restore.${repoContextLine}${parentContext}${priorContext}`,
    createdAt: 0,
  }
  const userMsg: AgentChatMessage = {
    id: `sub_usr_${index}`,
    role: 'user',
    content: spec.goal,
    createdAt: Date.now(),
  }

  let history: AgentChatMessage[] = [systemMsg, userMsg]
  const executions: ToolExecutionSummary[] = []
  const loopDetector = createStuckLoopDetector()
  let hitLoopGuard = false
  let lastRes: AgentCompletionResponse | null = null

  while (!signal.aborted) {
    const modelMessages = compactHistoryForModel(history, budgetTier)
    lastRes = await runLlmStep({ messages: modelMessages, tools: scopedTools, signal })

    const native = lastRes.toolCalls ?? []
    const fallback = native.length ? undefined : parseFallbackToolCalls(lastRes.content || '', allowedSet, paramMap)
    const toolCalls = native.length ? native : (fallback?.toolCalls ?? [])
    if (!toolCalls.length) break

    const toolMessages: AgentChatMessage[] = []
    const outcomeDigests: string[] = []
    for (const tc of toolCalls) {
      let rawArgs: Record<string, unknown> = {}
      try {
        const parsed: unknown = JSON.parse(tc.function.arguments || '{}')
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) rawArgs = parsed as Record<string, unknown>
      } catch {
        rawArgs = {}
      }
      const normalizedArgs = normalizeToolArgsForExecution(rawArgs, defMap.get(tc.function.name))
      if (spec.repo && typeof normalizedArgs.repo !== 'string') {
        normalizedArgs.repo = spec.repo
      }
      const exec = await executeTool(tc.function.name, normalizedArgs, {
        ...(spec.repo ? { repoOverride: spec.repo } : {}),
        ...(childBatchContext?.batchGrant ? { batchGrant: childBatchContext.batchGrant } : {}),
        ...(childBatchContext?.withApprovalLock ? { withApprovalLock: childBatchContext.withApprovalLock } : {}),
      })
      const shaped = compactToolResultForModel(exec.result, budget.maxToolResultChars)
      executions.push({ name: tc.function.name, ok: exec.ok, outputPreview: shaped.slice(0, 600) })
      outcomeDigests.push(`${tc.function.name}:${exec.ok}:${shaped.slice(0, 120)}`)
      toolMessages.push({
        id: `sub_tool_${tc.id}_${Date.now()}`,
        role: 'tool',
        name: tc.function.name,
        tool_call_id: tc.id,
        content: shaped,
        createdAt: Date.now(),
      })
    }

    if (loopDetector.recordRound(buildToolCallSignature(toolCalls), outcomeDigests.join('|'))) {
      hitLoopGuard = true
      break
    }

    history = [
      ...history,
      {
        id: `sub_asst_${index}_${executions.length}`,
        role: 'assistant',
        content: fallback?.cleanedContent ?? stripToolCodeBlocks(lastRes.content || ''),
        tool_calls: toolCalls,
        createdAt: Date.now(),
      },
      ...toolMessages,
    ]
  }

  const stripped = stripToolCodeBlocks(lastRes?.content || '')
  const summary = stripped.trim()
    ? stripped
    : resolveFallbackAssistantContent(
        {
          rawContent: lastRes?.content,
          toolExecutions: executions,
          hitToolLimit: hitLoopGuard,
          aborted: signal.aborted,
        },
        t
      )

  return {
    index,
    goal: spec.goal,
    ...(spec.repo ? { repo: spec.repo } : {}),
    ...(spec.origin ? { origin: spec.origin } : {}),
    ok: !signal.aborted && !hitLoopGuard,
    stepsExecuted: executions.length,
    summary: compactToolResultForModel(summary, Math.min(budget.maxToolResultChars, 2_500)),
  }
}

async function runQueuePreFlightIfTargeted(spec: SingleSubtaskSpec, index: number, options: SubtaskOrchestratorOptions): Promise<SubtaskStageResult | null> {
  if (!spec.repo) return null
  const hasOperabilityTool = options.availableTools.some((tool) => tool.function.name === 'check_repo_operability')
  if (!hasOperabilityTool) return null

  const checkArgs: Record<string, unknown> = {
    repo: spec.repo,
    ...(spec.branch ? { targetBranch: spec.branch } : {}),
    ...(spec.requiresCheckout ? { requiresCheckout: true } : {}),
  }
  const checkRes = await options.executeTool('check_repo_operability', checkArgs, { repoOverride: spec.repo })
  if (!checkRes.ok || !checkRes.result || typeof checkRes.result !== 'object') return null

  const checkObj = checkRes.result as { operable?: unknown; reasonCode?: unknown; reasonMessage?: unknown; suggestion?: unknown }
  if (checkObj.operable !== false) return null

  const reasonCode = typeof checkObj.reasonCode === 'string' ? checkObj.reasonCode : 'repo_blocked'
  const reasonMsg = typeof checkObj.reasonMessage === 'string' ? checkObj.reasonMessage : 'Repository is currently blocked and cannot be modified safely'
  const suggestion = typeof checkObj.suggestion === 'string' && checkObj.suggestion ? ` (${checkObj.suggestion})` : ''
  return {
    index,
    goal: spec.goal,
    repo: spec.repo,
    ...(spec.origin ? { origin: spec.origin } : {}),
    ok: false,
    skipped: true,
    reasonCode,
    stepsExecuted: 1,
    summary: `${reasonMsg}${suggestion}`,
  }
}

/**
 * Plan and execute multi-stage sub-jobs step-by-step (`A -> B -> C -> D`) or through an origin-paced staggered queue (`mode="queue"`).
 */
export async function executeSubtaskOrchestration(options: SubtaskOrchestratorOptions): Promise<{ ok: boolean; result: unknown }> {
  const specs = parseSubtaskSpecs(options.args)
  if (specs.length === 0) {
    return { ok: false, result: 'Provide a non-empty goal or tasks[] array for run_subtask.' }
  }

  const sessionId = options.sessionId || 'default'
  const runId = options.runId || 'subtask_run'
  const requestedMode = options.args.mode === 'queue' ? 'queue' : 'sequential'
  const concurrency = typeof options.args.concurrency === 'number' ? options.args.concurrency : undefined
  const staggerMs = typeof options.args.staggerMs === 'number' ? options.args.staggerMs : undefined
  const completed: SubtaskStageResult[] = []
  const batchGrant = createScopedBatchApprovalGrant(runId)

  let approvalChain: Promise<unknown> = Promise.resolve()
  const withApprovalLock = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = approvalChain.then(fn, fn)
    approvalChain = next.catch(() => undefined)
    return next
  }

  // Upfront scoped batch approval when planned tasks declare tools requiring confirmation.
  if (options.permissionConfig) {
    const plannedCalls: Array<{ toolName: string; args: Record<string, unknown> }> = []
    for (const spec of specs) {
      for (const name of spec.toolNames ?? []) {
        plannedCalls.push({
          toolName: name,
          args: {
            ...(spec.repo ? { repo: spec.repo } : {}),
            ...(spec.branch ? { branch: spec.branch } : {}),
          },
        })
      }
    }
    if (plannedCalls.length > 0) {
      const assessed = assessTransactionBatch(plannedCalls, options.permissionConfig)
      if (assessed.hasBlockedOrDenied) {
        return {
          ok: false,
          result: assessed.deniedItem?.summary || 'Batch plan blocked by Agent permission policy.',
        }
      }
      if (assessed.requiresApproval && options.requestBatchApproval) {
        const primaryAsk = assessed.items.find((item) => item.decision === 'ask') ?? assessed.items[0]
        const approved = await options.requestBatchApproval({
          id: `batch_approval_${runId}`,
          tool: primaryAsk?.tool || SUBTASK_TOOL_NAME,
          args: primaryAsk?.args || {},
          commandPreview: '',
          risk: assessed.highestRisk,
          scope: assessed.effectiveScope,
          category: primaryAsk?.category,
          summary: `Batch execution plan (${specs.length} tasks: ${specs
            .map((s) => s.repo?.split('/').filter(Boolean).pop() || s.goal.slice(0, 24))
            .slice(0, 4)
            .join(', ')}${specs.length > 4 ? ', ...' : ''})`,
          steps: assessed.items,
        })
        if (!approved) {
          return {
            ok: false,
            result: 'User declined permission for this queued batch execution plan.',
          }
        }
        for (const item of assessed.items) {
          if (item.decision === 'ask') {
            batchGrant.allowedTools.add(item.tool)
            batchGrant.allowedCategories.add(item.category)
            if (item.risk === 'destructive') batchGrant.allowDestructive = true
          }
        }
      }
    }
  }

  const childBatchContext = { batchGrant, withApprovalLock }

  if (requestedMode === 'queue' && specs.length > 1) {
    options.onLog?.({
      sessionId,
      runId,
      kind: 'plan',
      ok: true,
      totalStages: specs.length,
      message: `Queued ${specs.length} sub-job(s) in origin-paced pool (concurrency=${concurrency ?? 3}).`,
    })
    options.onStageProgress?.(formatIncrementalPlanProgress(specs, completed, 0), [])

    const queueItems = specs.map((spec, idx) => ({
      id: `${idx}:${spec.repo || spec.goal.slice(0, 32)}`,
      origin: spec.origin || 'local',
      repoKey: spec.repo || undefined,
      spec,
      index: idx,
    }))

    const outcomes = await executeOriginAwareQueue({
      items: queueItems,
      concurrency,
      staggerMs,
      signal: options.signal,
      onProgress: (progress) => {
        const snapshot = `队列处理中 · 已完成 ${progress.completed} / ${progress.total}${progress.activeIds.length > 0 ? ` · 进行中 ${progress.activeIds.length} 项` : ''}`
        options.onStageProgress?.(snapshot, [...completed])
      },
      onAbortedResult: (entry) => ({
        index: entry.index,
        goal: entry.spec.goal,
        ...(entry.spec.repo ? { repo: entry.spec.repo } : {}),
        ok: false,
        skipped: true,
        reasonCode: 'aborted',
        stepsExecuted: 0,
        summary: 'Sub-job cancelled before execution.',
      }),
      runItem: async (entry) => {
        const blocked = await runQueuePreFlightIfTargeted(entry.spec, entry.index, options)
        const stageRes = blocked ?? (await runSingleSubtask(entry.spec, entry.index, [], options, childBatchContext))
        completed.push(stageRes)
        options.onLog?.({
          sessionId,
          runId,
          kind: 'stage_done',
          ok: stageRes.ok,
          stageIndex: entry.index,
          totalStages: specs.length,
          stepName: entry.spec.goal,
          message: stageRes.summary.slice(0, 800),
          details: stageRes.summary,
        })
        return {
          ok: stageRes.ok,
          result: stageRes,
        }
      },
    })

    const ordered = outcomes.map((o) => o.result).sort((a, b) => a.index - b.index)
    const succeededCount = ordered.filter((r) => r.ok).length
    const unresolved = ordered.filter((r) => !r.ok)

    return {
      ok: succeededCount > 0,
      result: {
        mode: 'queue',
        subtasksCount: ordered.length,
        totalPlanned: specs.length,
        succeededCount,
        failedCount: unresolved.length,
        unresolved,
        results: ordered,
      },
    }
  }

  options.onLog?.({
    sessionId,
    runId,
    kind: 'plan',
    ok: true,
    totalStages: specs.length,
    message: `Planned ${specs.length} sub-job stage(s): ${specs.map((s, i) => `${i + 1}. ${s.goal}`).join(' -> ')}`,
  })
  options.onStageProgress?.(formatIncrementalPlanProgress(specs, completed, 0), [])

  for (let idx = 0; idx < specs.length && !options.signal.aborted; idx += 1) {
    const stageRes = await runSingleSubtask(specs[idx], idx, completed, options, childBatchContext)
    completed.push(stageRes)

    options.onLog?.({
      sessionId,
      runId,
      kind: 'stage_done',
      ok: stageRes.ok,
      stageIndex: idx,
      totalStages: specs.length,
      stepName: specs[idx].goal,
      message: stageRes.summary.slice(0, 800),
      details: stageRes.summary,
    })

    const nextActive = idx + 1 < specs.length ? idx + 1 : -1
    options.onStageProgress?.(formatIncrementalPlanProgress(specs, completed, nextActive), [...completed])
  }

  return {
    ok: completed.some((item) => item.ok),
    result: {
      mode: 'sequential',
      subtasksCount: completed.length,
      totalPlanned: specs.length,
      results: completed,
    },
  }
}
