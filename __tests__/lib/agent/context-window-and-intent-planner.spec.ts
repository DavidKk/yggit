import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  ensureCompleteBranchQueryReply,
  extractBranchQueryReportFromToolResult,
  recordCompletedRoundSignature,
  shouldForceCompactSynthesis,
  shouldShortCircuitDuplicateToolRound,
} from '@/lib/agent/branch-reply-helper'
import { planTurnWithIntentSubagent, sanitizeExecutionPlan } from '@/lib/agent/intent-planner'
import {
  clearRecordedContextWindows,
  DEFAULT_UNKNOWN_CONTEXT_WINDOW,
  extractContextWindowFromError,
  isContextOverflowError,
  recordKnownContextWindow,
  resolveEffectiveContextWindow,
  shouldSplitTurnExecution,
} from '@/lib/agent/model-context-window'
import { buildModelCatalogProbePlan, extractModelsFromResponse, probeModelCatalogWith } from '@/lib/agent/models-catalog'
import { expandActiveToolsOnLookupMiss, resolveTurnExecutionStrategy } from '@/lib/agent/turn-context-strategy'
import { type AgentToolDefinition, DEFAULT_AGENT_CONFIG } from '@/lib/agent/types'
import { getServerAgentThread, startServerAgentRun } from '@/services/agent/run-manager'

const SAMPLE_TOOLS: AgentToolDefinition[] = [
  'yggit_get_project_context',
  'get_merged_branches',
  'yggit_audit_branches',
  'yggit_cleanup_branches',
  'yggit_audit_stashes',
  'yggit_cleanup_stale_stashes',
  'yggit_merge_branch',
  'sync_branch',
  'get_recent_commits',
  'propose_follow_up_actions',
  'run_subtask',
].map((name) => ({
  type: 'function',
  function: {
    name,
    description: `Tool ${name}`,
    parameters: { type: 'object', properties: {} },
  },
}))

describe('Context-window discovery, 200K passthrough default, AI intent planner, and overflow auto-split', () => {
  beforeEach(() => {
    clearRecordedContextWindows()
  })

  it('extracts contextWindow metadata when returned and enriches Gemini OpenAI-compat probe from native endpoint', async () => {
    const anthropic = extractModelsFromResponse({
      data: [{ id: 'claude-3-7-sonnet', display_name: 'Claude 3.7 Sonnet', max_input_tokens: 200000, max_tokens: 8192 }],
    })
    expect(anthropic).toEqual([{ id: 'claude-3-7-sonnet', name: 'Claude 3.7 Sonnet', contextWindow: 200000, maxOutputTokens: 8192 }])

    const vllm = extractModelsFromResponse({
      data: [{ id: 'local-qwen', max_model_len: 8192 }],
    })
    expect(vllm).toEqual([{ id: 'local-qwen', name: 'local-qwen', contextWindow: 8192 }])

    const plan = buildModelCatalogProbePlan({
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'gm-test-key',
    })
    expect(plan.geminiNativeModelsUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models?key=gm-test-key')

    const catalog = await probeModelCatalogWith(plan, async (url) => {
      if (url.includes('/openai/models')) {
        return { ok: true, status: 200, json: { data: [{ id: 'gemini-2.5-pro' }] } }
      }
      return {
        ok: true,
        status: 200,
        json: { models: [{ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', inputTokenLimit: 1048576, outputTokenLimit: 65536 }] },
      }
    })
    expect(catalog.models).toEqual([{ id: 'gemini-2.5-pro', name: 'gemini-2.5-pro', contextWindow: 1048576, maxOutputTokens: 65536 }])
  })

  it('defaults unknown OpenAPI models to 200K passthrough and splits only when window is small or payload overflows', () => {
    const unknownOpenAi = { provider: 'openai' as const, baseUrl: 'https://api.openai.com/v1', model: 'custom-unlisted' }
    expect(resolveEffectiveContextWindow(unknownOpenAi)).toBe(DEFAULT_UNKNOWN_CONTEXT_WINDOW)
    expect(
      shouldSplitTurnExecution({
        config: unknownOpenAi,
        messages: [{ content: '找出已经合并到 master 的分支' }],
        tools: SAMPLE_TOOLS,
      })
    ).toMatchObject({ split: false, reason: 'passthrough', contextWindow: 200_000 })

    // Recorded small upstream limit switches immediately to split mode
    recordKnownContextWindow(unknownOpenAi, 8192)
    expect(
      shouldSplitTurnExecution({
        config: unknownOpenAi,
        messages: [{ content: '找出已经合并到 master 的分支' }],
        tools: SAMPLE_TOOLS,
      })
    ).toMatchObject({ split: true, reason: 'known_small_window', contextWindow: 8192 })

    // Chrome built-in browser-ai splits cleanly
    expect(
      shouldSplitTurnExecution({
        config: { provider: 'browser-ai', model: 'gemini-nano' },
        messages: [{ content: '找出已经合并到 master 的分支' }],
        tools: SAMPLE_TOOLS,
      }).split
    ).toBe(true)

    expect(isContextOverflowError(new Error("This model's maximum context length is 16384 tokens"))).toBe(true)
    expect(extractContextWindowFromError("This model's maximum context length is 16384 tokens")).toBe(16384)
    expect(isContextOverflowError(new Error('Rate limit exceeded: tokens per minute (TPM)'))).toBe(false)
  })

  it('prevents read-only branch queries from exposing destructive cleanup tools even if planner hallucinates them', async () => {
    const confusedPlan = sanitizeExecutionPlan(
      {
        intent: 'cleanup_or_delete',
        tasks: [{ goal: '查分支顺便删掉', toolNames: ['get_merged_branches', 'yggit_cleanup_branches'] }],
      },
      '找出已经合并到 master 的分支',
      SAMPLE_TOOLS,
      [],
      true
    )
    expect(confusedPlan.intent).toBe('read_only')
    expect(confusedPlan.tasks[0]?.toolNames).toEqual(['get_merged_branches'])
    expect(confusedPlan.tasks[0]?.toolNames).not.toContain('yggit_cleanup_branches')

    const explicitCleanup = await planTurnWithIntentSubagent({
      prompt: '删除已经合并到 master 的本地分支',
      history: [],
      availableTools: SAMPLE_TOOLS,
      signal: new AbortController().signal,
      runPlannerStep: async () => ({
        id: 'plan_1',
        content: JSON.stringify({
          intent: 'cleanup_or_delete',
          tasks: [{ goal: '清理已合并到本地的分支', toolNames: ['yggit_cleanup_branches'] }],
        }),
        latencyMs: 5,
      }),
    })
    expect(explicitCleanup.intent).toBe('cleanup_or_delete')
    expect(explicitCleanup.tasks[0]?.toolNames).toContain('yggit_cleanup_branches')

    // Affirmative confirmation following a prior cleanup proposal is also honored
    const confirmedFollowUp = sanitizeExecutionPlan(
      {
        intent: 'cleanup_or_delete',
        tasks: [{ goal: '执行删除已合并分支', toolNames: ['yggit_cleanup_branches'] }],
      },
      '确认',
      SAMPLE_TOOLS,
      [{ id: 'a1', role: 'assistant', content: '查到 3 个已合并本地分支，需要帮你清理删除吗？', createdAt: 1 }],
      true
    )
    expect(confirmedFollowUp.intent).toBe('cleanup_or_delete')
    expect(confirmedFollowUp.tasks[0]?.toolNames).toContain('yggit_cleanup_branches')
  })

  it('bypasses Step 0 planner on unknown 200K passthrough models', async () => {
    const plannerSpy = jest.fn()
    const strategy = await resolveTurnExecutionStrategy({
      config: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
      prompt: '找出已经合并到 master 的分支',
      history: [],
      systemMessagesForEstimation: [{ id: 'u1', role: 'user', content: '找出已经合并到 master 的分支', createdAt: 1 }],
      availableTools: SAMPLE_TOOLS,
      signal: new AbortController().signal,
      runPlannerStep: plannerSpy,
    })
    expect(strategy.isSplit).toBe(false)
    expect(strategy.activeTools).toHaveLength(SAMPLE_TOOLS.length)
    expect(plannerSpy).not.toHaveBeenCalled()
  })

  it('recovers from HTTP 400 context overflow on unknown models by learning limit, running planner, and completing cleanly', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-overflow-retry-'))
    const calls: Array<{ toolsCount: number; promptSample: string }> = []
    try {
      startServerAgentRun({
        projectKey: 'local:path:/tmp/overflow-test',
        messages: [
          { id: 'u1', role: 'user', content: '找出已经合并到 master 的分支', createdAt: 1 },
          { id: 'a1', role: 'assistant', content: '', isStreaming: true, createdAt: 2 },
        ],
        assistantMsgId: 'a1',
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'byop', baseUrl: 'https://proxy.example.com/v1', model: 'secret-small-proxy' },
        dataDir: tempDir,
        llmRunner: async ({ messages, tools }) => {
          calls.push({ toolsCount: tools?.length || 0, promptSample: messages.map((m) => m.content).join('\n') })
          // Attempt 1: unknown 200K default sends all tools -> upstream rejects with 16K context overflow
          if (calls.length === 1) {
            throw new Error("This model's maximum context length is 16384 tokens. However, your messages resulted in 19000 tokens.")
          }
          // Attempt 2 (Step 0 Planner, tools=[]): returns read-only plan
          if (calls.length === 2 && (tools?.length || 0) === 0) {
            return {
              id: 'planner_ok',
              content: '{"intent":"read_only","tasks":[{"goal":"查询已合并分支","toolNames":["get_merged_branches"]}]}',
              latencyMs: 5,
            }
          }
          // Attempt 3: scoped read-only worker answers cleanly with only get_merged_branches provided
          return {
            id: 'worker_ok',
            content: '已查到合入 master 的分支，无删改操作。',
            latencyMs: 8,
          }
        },
      })

      await new Promise((r) => setTimeout(r, 80))
      const persisted = getServerAgentThread('local:path:/tmp/overflow-test', { dataDir: tempDir })
      expect(persisted.activeRun?.status).toBe('completed')
      expect(persisted.messages[1]?.content).toContain('已查到合入 master 的分支')
      expect(calls[0]?.toolsCount).toBeGreaterThan(10)
      expect(calls[1]?.toolsCount).toBe(0)
      expect(calls[2]?.toolsCount).toBe(1)
      expect(resolveEffectiveContextWindow({ provider: 'byop', baseUrl: 'https://proxy.example.com/v1', model: 'secret-small-proxy' })).toBe(16384)
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('forces tool-free synthesis after compact read-only branch query and appends branch inventory when weak model omits names', () => {
    expect(
      shouldForceCompactSynthesis({
        isSplit: true,
        isCompactTier: true,
        plannedTaskCount: 1,
        currentSig: 'get_merged_branches:master',
        seenSignatures: new Set(),
        roundCalls: [{ toolName: 'get_merged_branches', ok: true }],
      })
    ).toBe(true)

    expect(
      shouldForceCompactSynthesis({
        isSplit: false,
        isCompactTier: false,
        currentSig: 'get_merged_branches:master',
        seenSignatures: new Set(),
        roundCalls: [{ toolName: 'get_merged_branches', ok: true }],
      })
    ).toBe(false)

    const report = extractBranchQueryReportFromToolResult('get_merged_branches', {
      ok: true,
      targetBranch: 'master',
      resolvedTargetBranch: 'master',
      totalMergedCount: 155,
      localMergedCount: 2,
      remoteMergedCount: 153,
      localMergedBranches: ['hotfix/a', 'hotfix/b'],
      mergedBranches: [
        { name: 'hotfix/a', isRemote: false },
        { name: 'hotfix/b', isRemote: false },
        { name: 'origin/feature/x', isRemote: true },
      ],
      summary: '当前共有 155 个分支已合并到 master。',
    })
    expect(report).not.toBeNull()

    const expanded = ensureCompleteBranchQueryReply('好的，已找出合并到 master 的分支。', report!)
    expect(expanded).toContain('hotfix/a')
    expect(expanded).toContain('hotfix/b')
    expect(expanded).toContain('origin/feature/x')

    const alreadyDetailed = ensureCompleteBranchQueryReply('已合并分支包括 `hotfix/a` 等。', report!)
    expect(alreadyDetailed).toBe('已合并分支包括 `hotfix/a` 等。')
  })

  it('forces synthesis and short-circuits duplicate tool rounds when standard-tier models repeat seen signatures', () => {
    const seen = new Set(['yggit_audit_branches:{"kind":"local"}'])

    expect(
      shouldForceCompactSynthesis({
        isSplit: false,
        isCompactTier: false,
        currentSig: 'yggit_audit_branches:{"kind":"local"}',
        seenSignatures: seen,
        roundCalls: [{ toolName: 'yggit_audit_branches', ok: false }],
      })
    ).toBe(true)

    expect(
      shouldShortCircuitDuplicateToolRound({
        seenSignatures: seen,
        currentSig: 'yggit_audit_branches:{"kind":"local"}',
        cleanedContent: '目前有 1 个 hotfix 分支已合并到 test 但未合并到 master。',
      })
    ).toBe(true)

    expect(
      shouldShortCircuitDuplicateToolRound({
        seenSignatures: seen,
        currentSig: 'yggit_audit_branches:{"kind":"local"}',
        cleanedContent: '   ',
      })
    ).toBe(false)

    expect(
      shouldShortCircuitDuplicateToolRound({
        seenSignatures: seen,
        currentSig: 'yggit_audit_branches:{"kind":"remote"}',
        cleanedContent: '已有内容但不是重复签名',
      })
    ).toBe(false)

    // A successful state-mutating tool resets prior read-only signatures so post-mutation re-checks work normally
    const mutated = recordCompletedRoundSignature({
      seenSignatures: seen,
      currentSig: 'yggit_merge_branch:{"source":"hotfix/a","target":"test"}',
      executedCalls: [{ toolName: 'yggit_merge_branch', args: { source: 'hotfix/a', target: 'test' }, ok: true }],
    })
    expect(mutated).toBe(true)
    expect(
      shouldShortCircuitDuplicateToolRound({
        seenSignatures: seen,
        currentSig: 'yggit_audit_branches:{"kind":"local"}',
        cleanedContent: '已完成合并，正在复核剩余未合并分支：',
      })
    ).toBe(false)
  })

  it('expands activeTools mid-turn with branch/commit recovery tools on target_branch_not_found or commit_not_found', () => {
    const mkTool = (name: string): AgentToolDefinition => ({
      type: 'function',
      function: { name, description: name, parameters: { type: 'object', properties: {} } },
    })
    const availableTools = ['check_branch_containment', 'yggit_audit_branches', 'get_branches', 'find_commits', 'propose_follow_up_actions'].map(mkTool)
    const activeTools = [availableTools[0]]
    const allowed = new Set(availableTools.map((t) => t.function.name))

    // Healthy calls keep activeTools slim without unnecessary bloat.
    expect(
      expandActiveToolsOnLookupMiss({
        activeTools,
        availableTools,
        allowedToolNames: allowed,
        toolResults: [{ ok: true, result: { contained: false } }],
      })
    ).toBeNull()

    // Missing branch/commit lookup unlocks audit, discovery, and follow-up prompt tools for the retry round.
    const expanded = expandActiveToolsOnLookupMiss({
      activeTools,
      availableTools,
      allowedToolNames: allowed,
      toolResults: [{ ok: false, result: { code: 'target_branch_not_found', requestedTarget: 'RELEASE' } }],
    })
    expect(expanded?.map((t) => t.function.name)).toEqual(['check_branch_containment', 'yggit_audit_branches', 'get_branches', 'find_commits', 'propose_follow_up_actions'])
  })
})
