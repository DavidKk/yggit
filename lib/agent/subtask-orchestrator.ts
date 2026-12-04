import { buildToolCallSignature, resolveFallbackAssistantContent, type ToolExecutionSummary, type TranslateFn } from './agent-reply-fallback'
import { compactHistoryForModel, compactToolResultForModel, getContextBudgetSpec, type ModelBudgetTier } from './context-compaction'
import { parseFallbackToolCalls, stripToolCodeBlocks } from './fallback-tool-parser'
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
      'Plan and execute multi-stage sub-jobs (A -> B -> C -> D) sequentially in isolated short contexts. Emits live progress immediately after each stage completes and logs findings to the current session store so later stages can query them via query_session_logs.',
    parameters: {
      type: 'object',
      properties: {
        goal: {
          type: 'string',
          description: 'Single concrete sub-goal for one sub-job (use this or tasks[]).',
        },
        toolNames: {
          type: 'array',
          description: 'Optional whitelist of tool names needed for this sub-job.',
        },
        tasks: {
          type: 'array',
          description: 'Ordered stage plan ({ goal, toolNames? }) executed step-by-step with immediate progress reporting after each completed stage.',
        },
      },
      required: [],
    },
  },
}

interface SingleSubtaskSpec {
  goal: string
  toolNames?: string[]
}

export interface SubtaskStageResult {
  index: number
  goal: string
  ok: boolean
  stepsExecuted: number
  summary: string
}

export interface SubtaskOrchestratorOptions {
  args: Record<string, unknown>
  parentPrompt?: string
  availableTools: AgentToolDefinition[]
  budgetTier: ModelBudgetTier
  signal: AbortSignal
  sessionId?: string
  runId?: string
  t: TranslateFn
  runLlmStep: (opts: { messages: AgentChatMessage[]; tools: AgentToolDefinition[]; signal: AbortSignal }) => Promise<AgentCompletionResponse>
  executeTool: (name: string, parsedArgs: Record<string, unknown>) => Promise<{ ok: boolean; result: unknown }>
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
          specs.push({ goal, toolNames: names })
        }
      }
    }
  }
  const singleGoal = typeof args.goal === 'string' ? args.goal.trim() : typeof args.prompt === 'string' ? args.prompt.trim() : ''
  if (specs.length === 0 && singleGoal) {
    const names = Array.isArray(args.toolNames) ? args.toolNames.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : undefined
    specs.push({ goal: singleGoal, toolNames: names })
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

async function runSingleSubtask(spec: SingleSubtaskSpec, index: number, priorStages: SubtaskStageResult[], options: SubtaskOrchestratorOptions): Promise<SubtaskStageResult> {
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

  const cleanParentPrompt = parentPrompt?.trim()
  const parentContext = cleanParentPrompt && cleanParentPrompt !== spec.goal ? `\n\nOriginal user request (preserve target branch names & constraints): ${cleanParentPrompt}` : ''

  const systemMsg: AgentChatMessage = {
    id: `sub_sys_${index}`,
    role: 'system',
    content: `You are an isolated Yggi sub-job runner. Use ONLY the provided tools to resolve this stage concisely, citing concrete names, IDs, or counts.${parentContext}${priorContext}`,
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
      const exec = await executeTool(tc.function.name, normalizedArgs)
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
    ok: !signal.aborted && !hitLoopGuard,
    stepsExecuted: executions.length,
    summary: compactToolResultForModel(summary, Math.min(budget.maxToolResultChars, 2_500)),
  }
}

/**
 * Plan and execute multi-stage sub-jobs step-by-step (`A -> B -> C -> D`), emitting live stage
 * completions immediately and persisting stage findings to the local Session Log store.
 */
export async function executeSubtaskOrchestration(options: SubtaskOrchestratorOptions): Promise<{ ok: boolean; result: unknown }> {
  const specs = parseSubtaskSpecs(options.args)
  if (specs.length === 0) {
    return { ok: false, result: 'Provide a non-empty goal or tasks[] array for run_subtask.' }
  }

  const sessionId = options.sessionId || 'default'
  const runId = options.runId || 'subtask_run'
  const completed: SubtaskStageResult[] = []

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
    const stageRes = await runSingleSubtask(specs[idx], idx, completed, options)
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
      subtasksCount: completed.length,
      totalPlanned: specs.length,
      results: completed,
    },
  }
}
