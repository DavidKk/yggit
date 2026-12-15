import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { NextRequest } from 'next/server'

import { GET as getSessionLogsRoute } from '@/app/api/git/agent/session-logs/route'
import { FABRICATED_ACTION_NUDGE_SYSTEM_PROMPT, isFabricatedExecutionReply, stripPseudoCardMarkers, translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { appendStallNudgeMessages, resolveFinalAgentReplyText } from '@/lib/agent/branch-reply-helper'
import { compactHistoryForModel, compactToolResultForModel, resolveModelBudgetTier } from '@/lib/agent/context-compaction'
import { extractDeterministicEpisodeSummary } from '@/lib/agent/episode-distiller'
import { sanitizeExecutionPlan } from '@/lib/agent/intent-planner'
import { assessAgentToolCall } from '@/lib/agent/permissions'
import { AGENT_RUN_TIMEOUT_MS, createRunDeadlineController, createStuckLoopDetector } from '@/lib/agent/run-runtime-policy'
import { clearSessionLogs, QUERY_SESSION_LOGS_TOOL_DEFINITION, querySessionLogs, recordSessionLog, type RecordSessionLogInput } from '@/lib/agent/session-log-store'
import { executeSubtaskOrchestration } from '@/lib/agent/subtask-orchestrator'
import { applyCompactPromptIfNeeded, normalizeToolArgsForExecution, selectRelevantTools } from '@/lib/agent/tool-pruning'
import type { AgentChatMessage, AgentToolDefinition } from '@/lib/agent/types'
import { appendServerSessionLog, readServerSessionLogs } from '@/services/agent/session-logs'

describe('Agent runtime policy, compaction, weak-model pruning, and isolated subtask orchestration', () => {
  it('enforces a 10-minute default deadline and detects only identical call+outcome loops', async () => {
    expect(AGENT_RUN_TIMEOUT_MS).toBe(600_000)

    const fastDeadline = createRunDeadlineController(30)
    expect(fastDeadline.signal.aborted).toBe(false)
    await new Promise((r) => setTimeout(r, 60))
    expect(fastDeadline.signal.aborted).toBe(true)
    expect(fastDeadline.didTimeout()).toBe(true)
    fastDeadline.cleanup()

    const detector = createStuckLoopDetector(3)
    // Advancing pagination args or differing outcomes never trips the stuck detector
    expect(detector.recordRound('audit:offset=0', 'ok:items=10')).toBe(false)
    expect(detector.recordRound('audit:offset=10', 'ok:items=10')).toBe(false)
    expect(detector.recordRound('audit:offset=20', 'ok:items=7')).toBe(false)

    // Exact same call + exact same outcome repeated 3 times trips the detector
    expect(detector.recordRound('status:{}', 'ok:clean')).toBe(false)
    expect(detector.recordRound('status:{}', 'ok:clean')).toBe(false)
    expect(detector.recordRound('status:{}', 'ok:clean')).toBe(true)
  })

  it('compacts oversized tool JSON outputs and folds older tool turns without exceeding compact budget', () => {
    expect(resolveModelBudgetTier({ provider: 'browser-ai', model: 'gemini-nano' })).toBe('compact')
    expect(resolveModelBudgetTier({ provider: 'browser-local', model: 'qwen3.5-0.8b-q4' })).toBe('compact')
    expect(resolveModelBudgetTier({ provider: 'ollama', model: 'qwen2.5:7b', contextWindow: 8_192 })).toBe('compact')
    expect(resolveModelBudgetTier({ provider: 'ollama', model: 'qwen2.5:7b' })).toBe('large')
    expect(resolveModelBudgetTier({ provider: 'claude', model: 'claude-sonnet-4' })).toBe('large')

    const largeList = Array.from({ length: 80 }, (_, idx) => ({
      id: `stash@{${idx}}`,
      subject: `WIP feature payload number ${idx} with long description text`,
    }))
    const compactedJson = compactToolResultForModel({ ok: true, total: 80, items: largeList }, 1_200)
    expect(compactedJson.length).toBeLessThanOrEqual(1_250)
    const parsed = JSON.parse(compactedJson) as { total: number; shown: number; truncatedForContext: boolean; items: unknown[] }
    expect(parsed.total).toBe(80)
    expect(parsed.truncatedForContext).toBe(true)
    expect(parsed.items.length).toBeGreaterThan(0)

    const longHistory: AgentChatMessage[] = [
      { id: 'sys', role: 'system', content: 'System instructions', createdAt: 0 },
      { id: 'u1', role: 'user', content: 'Check old stashes', createdAt: 1 },
    ]
    for (let i = 0; i < 6; i += 1) {
      longHistory.push({
        id: `a_${i}`,
        role: 'assistant',
        content: '',
        tool_calls: [{ id: `tc_${i}`, type: 'function', function: { name: 'yggit_audit_stashes', arguments: '{}' } }],
        createdAt: i * 2 + 2,
      })
      longHistory.push({
        id: `t_${i}`,
        role: 'tool',
        name: 'yggit_audit_stashes',
        tool_call_id: `tc_${i}`,
        content: JSON.stringify({ total: 80, items: largeList.slice(i * 10, i * 10 + 10) }),
        createdAt: i * 2 + 3,
      })
    }

    const compactMsgs = compactHistoryForModel(longHistory, 'compact')
    const olderTool = compactMsgs.find((m) => m.id === 't_0')
    expect(olderTool?.content).toContain('[Compacted prior result from yggit_audit_stashes]')
    const totalChars = compactMsgs.reduce((acc, m) => acc + (m.content?.length || 0), 0)
    expect(totalChars).toBeLessThanOrEqual(7_600)
  })

  it('prunes irrelevant tool schemas for compact models and coerces weak-model string arguments', () => {
    const sampleTools: AgentToolDefinition[] = [
      'yggit_get_project_context',
      'yggit_audit_stashes',
      'get_branches',
      'get_merged_branches',
      'get_unmerged_branches',
      'check_branch_containment',
      'get_today_merges',
      'yggit_audit_branches',
      'yggit_cleanup_branches',
      'yggit_merge_branch',
      'navigate_ui',
      'set_ui_theme',
      'open_project',
      'list_projects',
      'find_commits',
      'get_recent_commits',
      'run_git_command',
      'run_subtask',
    ].map((name) => ({
      type: 'function' as const,
      function: {
        name,
        description: name,
        parameters: {
          type: 'object' as const,
          properties: name === 'yggit_audit_stashes' ? { minAgeDays: { type: 'integer' }, onlyOrphanBranch: { type: 'boolean' } } : {},
        },
      },
    }))

    const pruned = selectRelevantTools('查一下超过10天的stash有哪些', sampleTools, 'compact')
    const prunedNames = pruned.map((t) => t.function.name)
    expect(prunedNames).toContain('yggit_audit_stashes')
    expect(prunedNames).not.toContain('set_ui_theme')
    expect(prunedNames).not.toContain('open_project')

    const mergedQueryPruned = selectRelevantTools('查已经合并到 MASTER 的分支', sampleTools, 'compact').map((t) => t.function.name)
    expect(mergedQueryPruned).toContain('get_merged_branches')
    expect(mergedQueryPruned).toContain('check_branch_containment')
    expect(mergedQueryPruned).toContain('get_today_merges')
    expect(mergedQueryPruned).not.toContain('yggit_merge_branch')

    // Contextual follow-up without explicit keywords preserves domain branch tools from prior turns
    const followUpPruned = selectRelevantTools('帮我删除上面列出的前两个', sampleTools, 'compact', [
      { id: 'u1', role: 'user', content: '查已经合并到 master 的分支', createdAt: 1 },
      { id: 'a1', role: 'assistant', content: '已找到 8 个分支...', createdAt: 2 },
      { id: 'u2', role: 'user', content: '帮我删除上面列出的前两个', createdAt: 3 },
    ]).map((t) => t.function.name)
    expect(followUpPruned).toContain('yggit_audit_branches')
    expect(followUpPruned).toContain('yggit_cleanup_branches')
    expect(followUpPruned).toContain('get_merged_branches')

    // Contextual follow-up mentioning overlapping keywords (e.g. commit/switch) still keeps prior branch domain tools
    const mixedFollowUpPruned = selectRelevantTools('帮我看一下上面这些分支的提交记录', sampleTools, 'compact', [
      { id: 'u1', role: 'user', content: '查已经合并到 master 的分支', createdAt: 1 },
      {
        id: 't1',
        role: 'tool',
        name: 'get_merged_branches',
        tool_call_id: 'call_1',
        content: '{"mergedBranches":[{"name":"hotfix/a"}]}',
        createdAt: 2,
      },
    ]).map((t) => t.function.name)
    expect(mixedFollowUpPruned).toContain('get_recent_commits')
    expect(mixedFollowUpPruned).toContain('get_merged_branches')
    expect(mixedFollowUpPruned).toContain('yggit_cleanup_branches')

    // Follow-up compaction preserves quotedMessage + deferred approvalCard summaries and never emits orphaned leading tool messages
    const compactedFollowUp = compactHistoryForModel(
      [
        { id: 'u1', role: 'user', content: '清理 9 月 stash', createdAt: 1 },
        {
          id: 'a1',
          role: 'assistant',
          content: '已在下方生成确认操作卡片：',
          approvalCard: {
            approval: {
              id: 'app1',
              tool: 'yggit_cleanup_stale_stashes',
              args: {},
              commandPreview: 'yggit_cleanup_stale_stashes({})',
              risk: 'destructive',
              summary: 'Drop stashes matching month=9',
              createdAt: 1,
            },
            calls: [],
            status: 'approved',
            resultSummary: '2: WIP a · WIP b',
          },
          createdAt: 2,
        },
        {
          id: 'u2',
          role: 'user',
          content: '再删掉第三个',
          quotedMessage: { id: 'a1', role: 'assistant', content: 'Drop stashes matching month=9 -> 2: WIP a · WIP b' },
          createdAt: 3,
        },
      ],
      'compact'
    )
    const compactedAssistant = compactedFollowUp.find((m) => m.id === 'a1')
    expect(compactedAssistant?.content).toContain('Approval Card (approved)')
    expect(compactedAssistant?.content).toContain('2: WIP a · WIP b')
    const compactedQuotedUser = compactedFollowUp.find((m) => m.id === 'u2')
    expect(compactedQuotedUser?.content).toContain('[Quoted assistant message]')
    expect(compactedQuotedUser?.content).toContain('Drop stashes matching month=9')

    // Self-healing of corrupted existing sessions: recovers missing tool.name, drops isError turns, and strips incomplete tool_calls
    const healed = compactHistoryForModel(
      [
        { id: 'u1', role: 'user', content: '查已合并分支', createdAt: 1 },
        {
          id: 'a1',
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_merged_branches', arguments: '{}' } }],
          createdAt: 2,
        },
        { id: 't1', role: 'tool', tool_call_id: 'c1', content: '{"mergedBranches":[]}', createdAt: 3 },
        { id: 'a_err', role: 'assistant', content: 'Gateway error (400)', isError: true, createdAt: 4 },
        {
          id: 'a_broken',
          role: 'assistant',
          content: 'Interrupted turn',
          tool_calls: [{ id: 'c_missing', type: 'function', function: { name: 'yggit_audit_branches', arguments: '{}' } }],
          createdAt: 5,
        },
        { id: 't_orphan', role: 'tool', tool_call_id: 'c_other', content: 'orphan', createdAt: 6 },
        { id: 'u2', role: 'user', content: '再查一次', createdAt: 7 },
      ],
      'standard'
    )
    expect(healed.find((m) => m.id === 't1')?.name).toBe('get_merged_branches')
    expect(healed.some((m) => m.id === 'a_err')).toBe(false)
    expect(healed.some((m) => m.id === 't_orphan')).toBe(false)
    expect(healed.find((m) => m.id === 'a_broken')?.tool_calls).toBeUndefined()

    const stashDef = sampleTools.find((t) => t.function.name === 'yggit_audit_stashes')
    const coerced = normalizeToolArgsForExecution({ minAgeDays: '10', onlyOrphanBranch: 'false' }, stashDef)
    expect(coerced).toEqual({ minAgeDays: 10, onlyOrphanBranch: false })

    const compactSys = applyCompactPromptIfNeeded([{ id: 's', role: 'system', content: 'You are Git Agent, an expert Git diagnostic ...', createdAt: 0 }], 'compact')
    expect(compactSys[0]?.content).toContain('multiple steps')

    // Follow-up local branch query after merged branch query keeps branch tools without polluting from verbose JSON tool payloads
    const localFollowUpTools = selectRelevantTools('本地的分支有哪些？', sampleTools, 'compact', [
      { id: 'u1', role: 'user', content: '找出已经合并到 master 的', createdAt: 1 },
      {
        id: 't1',
        role: 'tool',
        name: 'get_merged_branches',
        tool_call_id: 'call_1',
        content: '{"mergedBranches":[{"name":"hotfix/settings-ui-theme-open-project"}],"summary":"ok"}',
        createdAt: 2,
      },
      { id: 'a1', role: 'assistant', content: '共 2 个分支已合并到 master', createdAt: 3 },
    ]).map((t) => t.function.name)
    expect(localFollowUpTools).toContain('get_merged_branches')
    expect(localFollowUpTools).toContain('yggit_audit_branches')
    expect(localFollowUpTools).not.toContain('navigate_ui')

    // Large mergedBranches payloads preserve structured digest & localMergedBranches instead of raw string mid-JSON truncation
    const largeMergedPayload = JSON.stringify({
      targetBranch: 'master',
      resolvedTargetBranch: 'master',
      localMergedCount: 2,
      remoteMergedCount: 30,
      localMergedBranches: ['hotfix/a', 'hotfix/b'],
      mergedBranches: Array.from({ length: 32 }, (_, idx) => ({
        name: idx < 2 ? `hotfix/${idx}` : `origin/feature/${idx}`,
        isRemote: idx >= 2,
        latestCommit: { hash: `abc${idx}`, shortHash: `abc${idx}`, subject: `Merge feature ${idx} into master`, author: 'dev', date: '2026-12-01' },
      })),
      summary: '本地已合并分支（2 个）：hotfix/a、hotfix/b',
    })
    const compactedMerged = compactToolResultForModel(largeMergedPayload, 900)
    expect(JSON.parse(compactedMerged)).toMatchObject({
      localMergedBranches: ['hotfix/a', 'hotfix/b'],
      summary: '本地已合并分支（2 个）：hotfix/a、hotfix/b',
    })
  })

  it('executes sequential staged subtasks with live incremental progress and session-log lookup', async () => {
    clearSessionLogs('sess_stage_test')

    // Orchestrator meta-tools must be treated as readonly so main-thread batches never block behind write approvals.
    expect(assessAgentToolCall('query_session_logs').risk).toBe('readonly')
    expect(assessAgentToolCall('get_merged_branches').risk).toBe('readonly')
    expect(assessAgentToolCall('run_subtask').risk).toBe('readonly')

    const availableTools: AgentToolDefinition[] = [
      { type: 'function', function: { name: 'run_subtask', description: 'subtask', parameters: { type: 'object', properties: {} } } },
      QUERY_SESSION_LOGS_TOOL_DEFINITION,
      { type: 'function', function: { name: 'yggit_audit_stashes', description: 'audit', parameters: { type: 'object', properties: {} } } },
      { type: 'function', function: { name: 'get_unmerged_branches', description: 'unmerged', parameters: { type: 'object', properties: {} } } },
    ]

    const seenToolSets: string[][] = []
    const timelineEvents: string[] = []
    const progressSnapshots: string[] = []
    const recordedLogs: RecordSessionLogInput[] = []
    let llmCall = 0

    const res = await executeSubtaskOrchestration({
      args: {
        tasks: [
          { goal: 'Stage A: Check stashes older than 10 days', toolNames: ['yggit_audit_stashes'] },
          { goal: 'Stage B: List unmerged branches', toolNames: ['get_unmerged_branches'] },
        ],
      },
      availableTools,
      budgetTier: 'standard',
      signal: new AbortController().signal,
      sessionId: 'sess_stage_test',
      runId: 'run_stage_1',
      t: translateForLocale('zh'),
      onLog: (entry) => {
        recordedLogs.push(entry)
        recordSessionLog(entry)
        timelineEvents.push(`log:${entry.kind}:${entry.stageIndex ?? ''}`)
      },
      onStageProgress: (markdown, completed) => {
        progressSnapshots.push(markdown)
        timelineEvents.push(`progress:${completed.length}`)
      },
      runLlmStep: async ({ tools, messages }) => {
        seenToolSets.push(tools.map((t) => t.function.name))
        llmCall += 1
        const sysPrompt = messages.find((m) => m.role === 'system')?.content || ''
        const userGoal = messages.find((m) => m.role === 'user')?.content || ''
        if (userGoal.includes('Stage A')) {
          timelineEvents.push('llm:stage_a')
          if (!messages.some((m) => m.role === 'tool')) {
            return {
              id: `sub_${llmCall}`,
              content: '',
              toolCalls: [{ id: 'tc1', type: 'function', function: { name: 'yggit_audit_stashes', arguments: '{"minAgeDays":10}' } }],
            }
          }
          return { id: `sub_${llmCall}`, content: 'Stage A finished: Found 3 old stashes.' }
        }
        timelineEvents.push('llm:stage_b')
        // Verify Stage B receives Stage A's completed summary in context immediately.
        expect(sysPrompt).toContain('Found 3 old stashes')
        return { id: `sub_${llmCall}`, content: 'Stage B finished: Found 2 unmerged branches.' }
      },
      executeTool: async () => ({ ok: true, result: { total: 3 } }),
    })

    expect(res.ok).toBe(true)
    const payload = res.result as { subtasksCount: number; results: Array<{ index: number; summary: string; ok: boolean }> }
    expect(payload.subtasksCount).toBe(2)
    expect(payload.results.every((r) => r.ok)).toBe(true)
    expect(seenToolSets.every((set) => !set.includes('run_subtask'))).toBe(true)
    expect(seenToolSets.every((set) => set.includes('query_session_logs'))).toBe(true)

    // Stage A must report live progress BEFORE Stage B LLM execution begins (initial plan + 2 stages = 3 snapshots).
    expect(progressSnapshots.length).toBe(3)
    expect(progressSnapshots[1]).toContain('✓')
    expect(progressSnapshots[1]).toContain('Stage A')
    expect(progressSnapshots[1]).toContain('▸')
    expect(timelineEvents.indexOf('progress:1')).toBeGreaterThan(-1)
    expect(timelineEvents.indexOf('progress:1')).toBeLessThan(timelineEvents.indexOf('llm:stage_b'))

    const stored = querySessionLogs({ sessionId: 'sess_stage_test' })
    expect(stored.some((entry) => entry.kind === 'plan')).toBe(true)
    expect(stored.filter((entry) => entry.kind === 'stage_done')).toHaveLength(2)
    expect(recordedLogs.filter((entry) => entry.kind === 'stage_done')).toHaveLength(2)
  })

  it('persists masked server session logs by sessionId and enforces local guard on /api/git/agent/session-logs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-session-logs-'))
    try {
      appendServerSessionLog(
        {
          sessionId: 'sess_srv_a',
          runId: 'run_a1',
          kind: 'stage_done',
          ok: true,
          stepName: 'Audit stashes',
          message: 'Completed with token=glpat-secret9876543210abcd',
        },
        { dataDir: tmpDir }
      )
      appendServerSessionLog(
        {
          sessionId: 'sess_srv_b',
          runId: 'run_b1',
          kind: 'error',
          ok: false,
          message: 'Unrelated session error',
        },
        { dataDir: tmpDir }
      )

      const filteredA = readServerSessionLogs({ sessionId: 'sess_srv_a', dataDir: tmpDir })
      expect(filteredA).toHaveLength(1)
      expect(filteredA[0].message).not.toContain('glpat-secret9876543210abcd')
      expect(filteredA[0].message).toContain('[MASKED_TOKEN]')

      const edgeReq = new NextRequest('http://localhost:9009/api/git/agent/session-logs?sessionId=sess_srv_a', {
        headers: {
          origin: 'http://localhost:9009',
          referer: 'http://localhost:9009/settings/models',
          'sec-fetch-site': 'same-origin',
        },
      })
      const edgeRes = await getSessionLogsRoute(edgeReq, { params: Promise.resolve({}) })
      expect(edgeRes.status).toBe(403)

      const localReq = new NextRequest('http://localhost:9009/api/git/agent/session-logs?sessionId=__missing_session__', {
        headers: {
          origin: 'http://localhost:9009',
          referer: 'http://localhost:9009/local/git',
          'sec-fetch-site': 'same-origin',
        },
      })
      const localRes = await getSessionLogsRoute(localReq, { params: Promise.resolve({}) })
      expect(localRes.status).toBe(200)
      const localJson = (await localRes.json()) as { ok: boolean; total: number; entries: unknown[] }
      expect(localJson.ok).toBe(true)
      expect(localJson.total).toBe(0)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('preserves local and remote merged branch entries when compacting large get_merged_branches payloads', () => {
    const localBranches = Array.from({ length: 7 }, (_, i) => `hotfix/local-${i}`)
    const mergedBranches = [
      ...localBranches.map((name, i) => ({
        name,
        isRemote: false,
        latestCommit: { hash: `abc000${i}1234567890`, shortHash: `abc000${i}`, subject: `fix branch ${i}`, author: 'dev', date: '2026-12-01' },
      })),
      ...Array.from({ length: 43 }, (_, i) => ({
        name: `origin/feature/JZY-${3000 + i}/task`,
        isRemote: true,
        latestCommit: { hash: `def000${i}1234567890`, shortHash: `def000${i}`, subject: `feature ${i}`, author: 'dev', date: '2026-12-01' },
      })),
    ]
    const payload = {
      targetBranch: 'master',
      totalMergedCount: 154,
      localMergedCount: 7,
      remoteMergedCount: 147,
      localMergedBranches: localBranches,
      cleanupEligibleLocalBranches: localBranches,
      mergedBranches,
      summary: `当前共有 154 个分支已合并到 master。${'x'.repeat(2400)}`,
    }
    const compacted = JSON.parse(compactToolResultForModel(payload, 3_200)) as {
      shown: number
      mergedBranches: Array<{ name: string; isRemote: boolean }>
      compactSummaryRows?: string[]
    }
    expect(compacted.shown).toBeGreaterThan(7)
    expect(compacted.mergedBranches.length).toBeGreaterThan(0)
    const combinedNames = [...compacted.mergedBranches.map((b) => b.name), ...(compacted.compactSummaryRows ?? [])]
    expect(combinedNames.some((n) => n.startsWith('origin/feature/'))).toBe(true)
  })

  it('collapses bare tool-name planner goals back to user prompt and passes parentPrompt to distinct subtasks', async () => {
    const tools: AgentToolDefinition[] = ['get_merged_branches', 'find_commits'].map((name) => ({
      type: 'function' as const,
      function: { name, description: name, parameters: { type: 'object' as const, properties: {} } },
    }))
    const plan = sanitizeExecutionPlan(
      {
        intent: 'read_only',
        tasks: [
          { goal: 'get_merged_branches', toolNames: ['get_merged_branches'] },
          { goal: 'find_commits', toolNames: ['find_commits'] },
        ],
      },
      '最近合并到 test 分支是哪条',
      tools,
      [],
      true
    )
    expect(plan.tasks).toEqual([{ goal: '最近合并到 test 分支是哪条', toolNames: ['get_merged_branches', 'find_commits'] }])

    let capturedSys = ''
    await executeSubtaskOrchestration({
      args: { tasks: [{ goal: 'Check commits', toolNames: ['find_commits'] }] },
      parentPrompt: '最近合并到 test 分支是哪条',
      availableTools: tools,
      budgetTier: 'compact',
      signal: new AbortController().signal,
      t: translateForLocale('zh'),
      runLlmStep: async ({ messages }) => {
        capturedSys = messages.find((m) => m.role === 'system')?.content || ''
        return { id: 'ok', content: 'done' }
      },
      executeTool: async () => ({ ok: true, result: {} }),
    })
    expect(capturedSys).toContain('最近合并到 test 分支是哪条')
  })

  it('detects and blocks fabricated pseudo-approval cards and unexecuted deletion claims', () => {
    const hallucinatedReply =
      '任务卡已刷新为 1 个项目 · 1 分支，目标为 chess-plugin-component 的 revert/zhongjiahao/rerender-issue。现在启动安全队列并弹出确认清单执行。\n[Approval Card (approved): 分批执行：清理已合并本地分支 -> 已通过安全队列完成任务【clean-merged-branches】：成功 1 个，未完成（失败/跳过） 0 个： chess-plugin-component (revert/zhongjiahao/rerender-issue) · 已删除分支 revert/zhongjiahao/rerender-issue（曾为 6135f22）。]'

    // Only read-only get_workdesk_task executed -> must flag as fabricated
    expect(isFabricatedExecutionReply(hallucinatedReply, [{ name: 'get_workdesk_task', ok: true }])).toBe(true)
    expect(stripPseudoCardMarkers(hallucinatedReply)).not.toContain('[Approval Card')

    // Legitimate deletion after real cleanup tool succeeds without pseudo-card syntax is allowed
    expect(isFabricatedExecutionReply('已删除分支 revert/zhongjiahao/rerender-issue', [{ name: 'yggit_cleanup_branches', ok: true }])).toBe(false)

    // Final reply resolver rejects fabricated output even if retry did not produce a tool call
    const resolved = resolveFinalAgentReplyText({
      rawContent: hallucinatedReply,
      hasDeferredApproval: false,
      deferredProse: '',
      latestAuditedStashes: [],
      latestBranchReport: null,
      toolExecutions: [{ name: 'get_workdesk_task', args: {}, ok: true, outputPreview: '{}', durationMs: 5 }],
      hitLoopGuard: false,
      t: translateForLocale('zh'),
    })
    expect(resolved.isFallbackReply).toBe(true)
    expect(resolved.cleanedContent).not.toContain('已删除分支')
    expect(resolved.cleanedContent).not.toContain('Approval Card')

    // Nudge builder strips pseudo-cards and injects the corrective system instruction
    const nudged = appendStallNudgeMessages([], hallucinatedReply, FABRICATED_ACTION_NUDGE_SYSTEM_PROMPT)
    expect(nudged.some((m) => m.role === 'system' && m.content.includes('execute_workdesk_batch'))).toBe(true)
    expect(nudged.find((m) => m.role === 'assistant')?.content).not.toContain('[Approval Card')

    // Episode distiller strips pseudo-card blocks from persisted memory
    const episode = extractDeterministicEpisodeSummary({
      projectKey: 'local:global',
      sessionId: 'sess_test',
      userPrompt: '清理已合并本地分支',
      assistantReply: hallucinatedReply,
      outcome: 'completed',
      locale: 'zh',
    })
    expect(episode.summaryL1).not.toContain('[Approval Card')
    expect(episode.excerpts?.[1]?.content).not.toContain('[Approval Card')
  })
})
