import { planTurnWithIntentSubagent, sanitizeExecutionPlan } from '@/lib/agent/intent-planner'
import { assessAgentToolCall, buildRuntimePermissionConfig } from '@/lib/agent/permissions'
import { projectTurnTools } from '@/lib/agent/project-turn-tools'
import { executeSubtaskOrchestration } from '@/lib/agent/subtask-orchestrator'
import { selectRelevantTools } from '@/lib/agent/tool-pruning'
import { filterToolsForWorkspaceScope, isWorkdeskMultiRepoPathname } from '@/lib/agent/tool-scope'
import { executeTurnBatchWithApproval } from '@/lib/agent/turn-tool-executor'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { WORKDESK_AGENT_TOOLS } from '@/lib/agent/workdesk-agent-tools'
import { isWorkdeskBatchCapableTask, listSupportedWorkdeskBatchTaskIds } from '@/lib/workdesk/task-registry'

const MIXED_TOOLS: AgentToolDefinition[] = [
  'yggit_get_project_context',
  'run_subtask',
  'query_session_logs',
  'check_repo_operability',
  'sync_branch',
  'get_branches',
  'yggit_audit_branches',
  'yggit_cleanup_branches',
  'get_recent_commits',
  'open_project',
  'list_projects',
  'navigate_ui',
  'set_ui_theme',
  'propose_follow_up_actions',
  ...WORKDESK_AGENT_TOOLS.map((t) => t.function.name),
].map((name) => {
  const existing = WORKDESK_AGENT_TOOLS.find((w) => w.function.name === name)
  if (existing) return existing
  return {
    type: 'function',
    function: {
      name,
      description: `Tool ${name}`,
      parameters: { type: 'object', properties: {} },
    },
  }
})

describe('universal queued subtasks and compact-model Workdesk batch capabilities', () => {
  it('exposes Workdesk batch and operability tools on /workdesk and isolates single-repo page tools by workspaceScope', () => {
    const session = projectTurnTools('local', '', false, 'workdesk')
    const names = session.definitions.map((d) => d.function.name)
    expect(names).toContain('execute_workdesk_batch')
    expect(names).toContain('get_task_results')
    expect(names).toContain('check_repo_operability')
    expect(names).toContain('yggit_inspect_remote_repo')
    expect(names).not.toContain('yggit_audit_branches')
    expect(names).not.toContain('yggit_cleanup_branches')

    expect(isWorkdeskMultiRepoPathname('/local/workdesk/tasks/clean-merged-branches')).toBe(true)
    expect(isWorkdeskMultiRepoPathname('/local/workdesk/tasks/clean-merged-branches/items/item_1')).toBe(false)
    expect(isWorkdeskBatchCapableTask('sync-default-branches')).toBe(true)
    expect(isWorkdeskBatchCapableTask('clean-merged-branches')).toBe(true)
    expect(isWorkdeskBatchCapableTask('clean-stale-stashes')).toBe(true)
    expect(listSupportedWorkdeskBatchTaskIds()).toEqual(['sync-default-branches', 'clean-merged-branches', 'clean-stale-stashes'])

    const scopedTools = filterToolsForWorkspaceScope(
      [
        ...MIXED_TOOLS,
        { type: 'function', function: { name: 'yggit_audit_branches', description: 'audit branches', parameters: { type: 'object', properties: {} } } },
        { type: 'function', function: { name: 'yggit_cleanup_branches', description: 'cleanup branches', parameters: { type: 'object', properties: {} } } },
      ],
      { workspaceScope: 'workdesk', repo: '' }
    ).map((t) => t.function.name)
    expect(scopedTools).toContain('execute_workdesk_batch')
    expect(scopedTools).not.toContain('yggit_audit_branches')
    expect(scopedTools).not.toContain('yggit_cleanup_branches')
  })

  it('keeps Workdesk batch tools available for compact/small models while respecting read-only intent guardrails', async () => {
    const prunedCompact = selectRelevantTools('请分批同步工作台任务 sync-default-branches，一次过完成并汇总失败原因', MIXED_TOOLS, 'compact')
    const prunedNames = prunedCompact.map((t) => t.function.name)
    expect(prunedNames).toContain('execute_workdesk_batch')
    expect(prunedNames).toContain('check_repo_operability')
    expect(prunedNames).toContain('run_subtask')

    // Read-only planner intent strips mutating execute_workdesk_batch even if task list hallucinates it
    const readOnlyPlan = sanitizeExecutionPlan(
      {
        intent: 'read_only',
        mode: 'queue',
        concurrency: 8,
        tasks: [{ goal: '查看同步默认分支任务有哪些项目', toolNames: ['get_task_results', 'execute_workdesk_batch'] }],
      },
      '帮我看一下工作台同步默认分支里有哪些项目',
      MIXED_TOOLS,
      [],
      true
    )
    expect(readOnlyPlan.intent).toBe('read_only')
    expect(readOnlyPlan.tasks[0]?.toolNames).not.toContain('execute_workdesk_batch')

    // Missing planner output fails closed to read_only without regex heuristics
    const fallbackPlan = sanitizeExecutionPlan(null, '请分批同步工作台任务 sync-default-branches', MIXED_TOOLS, [], false)
    expect(fallbackPlan.intent).toBe('read_only')
    expect(fallbackPlan.tasks.flatMap((t) => t.toolNames)).not.toContain('execute_workdesk_batch')

    // Explicit batch queue execution plan preserves queue mode and clamps concurrency into 2..4
    const plan = await planTurnWithIntentSubagent({
      prompt: '帮我通过队列一次过完成 sync-default-branches 默认分支同步，并发 3',
      history: [],
      availableTools: MIXED_TOOLS,
      signal: new AbortController().signal,
      runPlannerStep: async () => ({
        id: 'plan_1',
        content: JSON.stringify({
          intent: 'mutate',
          mode: 'queue',
          concurrency: 6,
          tasks: [{ goal: '执行 sync-default-branches 队列批处理', toolNames: ['execute_workdesk_batch'] }],
        }),
      }),
    })
    expect(plan.intent).toBe('mutate')
    expect(plan.mode).toBe('queue')
    expect(plan.concurrency).toBe(4)
    expect(plan.tasks[0]?.toolNames).toContain('execute_workdesk_batch')
  })

  it('marks execute_workdesk_batch dryRun as readonly and actual batch runs as remote_fetch_pull write', () => {
    const dryAssessment = assessAgentToolCall('execute_workdesk_batch', { taskId: 'sync-default-branches', dryRun: true })
    expect(dryAssessment.risk).toBe('readonly')

    const writeAssessment = assessAgentToolCall('execute_workdesk_batch', { taskId: 'sync-default-branches' })
    expect(writeAssessment.risk).toBe('write')
    expect(writeAssessment.category).toBe('remote_fetch_pull')

    const checkAssessment = assessAgentToolCall('check_repo_operability', { repo: '/tmp/a', requiresCheckout: true })
    expect(checkAssessment.risk).toBe('readonly')
  })

  it('runs run_subtask in queue mode with pre-flight conflict skipping and zero destructive commands', async () => {
    const executedGoals: string[] = []
    const llmCalls: string[] = []

    const out = await executeSubtaskOrchestration({
      args: {
        mode: 'queue',
        concurrency: 2,
        staggerMs: 0,
        tasks: [
          { goal: 'Switch repo A and check', origin: 'git.a.com', repo: '/repos/a', branch: 'main', requiresCheckout: true },
          { goal: 'Sync repo B', origin: 'git.b.com', repo: '/repos/b', branch: 'main' },
        ],
      },
      availableTools: MIXED_TOOLS,
      budgetTier: 'compact',
      signal: new AbortController().signal,
      t: (k: string) => k,
      executeTool: async (name, args, ctx) => {
        if (name === 'check_repo_operability') {
          if (args.repo === '/repos/a') {
            return {
              ok: true,
              result: {
                operable: false,
                reasonCode: 'conflict_in_progress',
                reasonMessage: '当前正在解冲突，已终止',
                suggestion: '解完冲突后再重试',
              },
            }
          }
          return { ok: true, result: { operable: true } }
        }
        executedGoals.push(`${name}:${ctx?.repoOverride || args.repo}`)
        return { ok: true, result: { synced: true } }
      },
      runLlmStep: async ({ messages }) => {
        const userGoal = messages.find((m) => m.role === 'user')?.content || ''
        llmCalls.push(userGoal)
        return { id: `sub_res_${llmCalls.length}`, content: `Done: ${userGoal}` }
      },
    })

    // Conflicted repo /repos/a was stopped by pre-flight without even calling LLM step on it
    expect(llmCalls).toEqual(['Sync repo B'])
    expect(out.ok).toBe(true)
    const payload = out.result as { mode: string; succeededCount: number; failedCount: number; unresolved: Array<{ repo?: string; reasonCode?: string }> }
    expect(payload.mode).toBe('queue')
    expect(payload.succeededCount).toBe(1)
    expect(payload.failedCount).toBe(1)
    expect(payload.unresolved[0]).toMatchObject({ repo: '/repos/a', reasonCode: 'conflict_in_progress' })
  })

  it('requests confirmation only ONCE upfront for an entire queued multi-repo batch and skips per-item re-prompts', async () => {
    const requestBatchApproval = jest.fn(async () => true)
    const perItemRequestApproval = jest.fn(async () => true)
    const syncedRepos: string[] = []
    let llmRound = 0

    const out = await executeSubtaskOrchestration({
      args: {
        mode: 'queue',
        concurrency: 2,
        staggerMs: 0,
        tasks: [
          { goal: 'Sync master in repo-a', toolNames: ['sync_branch'], repo: '/repos/repo-a', origin: 'git.a.com', branch: 'master' },
          { goal: 'Sync master in repo-b', toolNames: ['sync_branch'], repo: '/repos/repo-b', origin: 'git.a.com', branch: 'master' },
          { goal: 'Sync master in repo-c', toolNames: ['sync_branch'], repo: '/repos/repo-c', origin: 'git.b.com', branch: 'master' },
        ],
      },
      availableTools: MIXED_TOOLS,
      budgetTier: 'compact',
      signal: new AbortController().signal,
      permissionConfig: buildRuntimePermissionConfig('ask_all'),
      requestBatchApproval,
      t: (k: string) => k,
      runLlmStep: async ({ messages }) => {
        const hasToolResult = messages.some((m) => m.role === 'tool')
        if (hasToolResult) {
          return { id: `sub_done_${++llmRound}`, content: 'Synced' }
        }
        const goal = messages.find((m) => m.role === 'user')?.content || ''
        return {
          id: `sub_call_${++llmRound}`,
          content: '',
          toolCalls: [
            {
              id: `tc_${llmRound}`,
              type: 'function',
              function: { name: 'sync_branch', arguments: JSON.stringify({ branch: 'master', goal }) },
            },
          ],
        }
      },
      executeTool: async (name, args, ctx) => {
        if (name === 'check_repo_operability') {
          return { ok: true, result: { operable: true } }
        }
        const [res] = await executeTurnBatchWithApproval({
          calls: [{ toolName: name, parsedArgs: args }],
          navigated: false,
          permissionConfig: buildRuntimePermissionConfig('ask_all'),
          batchGrant: ctx?.batchGrant,
          withApprovalLock: ctx?.withApprovalLock,
          requestApproval: perItemRequestApproval,
          executeCall: async (call) => {
            syncedRepos.push(String(call.parsedArgs.repo || ctx?.repoOverride || ''))
            return { ok: true, result: { ok: true } }
          },
        })
        return res
      },
    })

    expect(out.ok).toBe(true)
    expect(requestBatchApproval).toHaveBeenCalledTimes(1)
    expect(perItemRequestApproval).not.toHaveBeenCalled()
    expect(syncedRepos.sort()).toEqual(['/repos/repo-a', '/repos/repo-b', '/repos/repo-c'])
  })
})
