/** @jest-environment jsdom */
import { buildWorkdeskTools, type WorkdeskToolContext } from '@/components/workdesk/workdesk-webmcp-tools'
import { clearSessionLogs, recordSessionLog } from '@/lib/agent/session-log-store'
import { recordAgentTrace } from '@/lib/agent/trace-logger'
import { clearAllLogs, recordLog } from '@/lib/logger'
import { buildWorkspaceLogsTools } from '@/lib/mcp/logs-webmcp-tools'
import { workdeskEngine } from '@/lib/workdesk/engine'

describe('Workspace Logs & Workdesk WebMCP tools', () => {
  beforeEach(async () => {
    await clearAllLogs()
  })

  it('queries masked service logs, agent traces, diagnostic reports, and navigates to logs page', async () => {
    const traceId = 'tr_webmcp_test_01'
    recordLog('error', 'git', 'Failed with token=glpat-secret1234567890abcdef', 'Bearer supersecretvalue12345', traceId)
    recordLog('info', 'mcp', 'Healthy startup', undefined, 'tr_other_02')

    recordAgentTrace({
      traceId,
      sessionId: 'sess_webmcp_01',
      runId: 'run_webmcp_01',
      provider: 'openai',
      model: 'gpt-test',
      repo: 'https://user:pass1234@git.example.test/org/repo.git',
      userPrompt: 'Inspect apiKey=sk_secret_token_999999 failure',
      requestMessages: [],
      toolNames: ['yggit_get_service_logs'],
      matchedSkills: ['git-debug'],
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [{ name: 'yggit_get_service_logs', args: { level: 'error' }, ok: true, outputPreview: '{"totalMatching":1}', durationMs: 12 }],
      rawTurnOneContent: 'checking',
      visibleContent: 'done',
      durationMs: 120,
      status: 'error',
      error: 'Push blocked with token=glpat-secret1234567890abcdef',
    })

    clearSessionLogs('sess_webmcp_01')
    recordSessionLog({
      sessionId: 'sess_webmcp_01',
      runId: 'run_webmcp_01',
      kind: 'stage_done',
      ok: true,
      stepName: 'Stage 1',
      stageIndex: 1,
      totalStages: 2,
      message: 'Stage 1 completed with token=glpat-secret1234567890abcdef',
    })

    const openLogsPage = jest.fn()
    const tools = new Map(buildWorkspaceLogsTools(() => ({ openLogsPage })).map((tool) => [tool.name, tool]))

    const logsRes = (await tools.get('yggit_get_service_logs')!.execute({ level: 'error', traceId })) as {
      totalMatching: number
      entries: Array<{ message: string; details?: string }>
    }
    expect(logsRes.totalMatching).toBe(1)
    expect(logsRes.entries[0].message).not.toContain('glpat-secret1234567890abcdef')
    expect(logsRes.entries[0].details).toContain('[MASKED_TOKEN]')

    const tracesRes = (await tools.get('yggit_get_agent_traces')!.execute({
      sessionId: 'sess_webmcp_01',
      runId: 'run_webmcp_01',
      status: 'error',
      includeToolPayloads: true,
    })) as {
      totalMatching: number
      traces: Array<{ sessionId?: string; runId?: string; userPrompt: string; error?: string; toolExecutions: Array<{ name: string; ok: boolean }> }>
    }
    expect(tracesRes.totalMatching).toBe(1)
    expect(tracesRes.traces[0].sessionId).toBe('sess_webmcp_01')
    expect(tracesRes.traces[0].runId).toBe('run_webmcp_01')
    expect(tracesRes.traces[0].error).not.toContain('glpat-secret1234567890abcdef')
    expect(tracesRes.traces[0].toolExecutions[0].name).toBe('yggit_get_service_logs')

    const sessionLogsRes = (await tools.get('yggit_get_session_logs')!.execute({
      sessionId: 'sess_webmcp_01',
      kind: 'stage_done',
    })) as {
      totalMatching: number
      entries: Array<{ sessionId: string; runId: string; message: string }>
    }
    expect(sessionLogsRes.totalMatching).toBe(1)
    expect(sessionLogsRes.entries[0].runId).toBe('run_webmcp_01')
    expect(sessionLogsRes.entries[0].message).not.toContain('glpat-secret1234567890abcdef')

    const report = (await tools.get('yggit_export_diagnostic_report')!.execute({ traceId })) as { ok: boolean; markdown: string }
    expect(report.ok).toBe(true)
    expect(report.markdown).toContain('Diagnostic Logs')
    expect(report.markdown).not.toContain('glpat-secret1234567890abcdef')

    expect(tools.get('yggit_open_diagnostic_logs')!.execute({ tab: 'context' })).toEqual({ ok: true, tab: 'context' })
    expect(openLogsPage).toHaveBeenCalledWith('context')
  })

  it('reads workdesk state, lists items with analysis, triggers scan, and manages cards', async () => {
    const openTask = jest.fn()
    const closeTask = jest.fn()
    const dismissCard = jest.fn()
    const undoDismissCard = jest.fn()
    const moveCardLane = jest.fn()
    const navigateGitRepo = jest.fn()

    const ctx: WorkdeskToolContext = {
      locale: 'en-US',
      cards: [
        {
          id: 'sync-default-branches',
          groupKey: 'branch',
          title: 'Sync Default Branches',
          summary: '1 repo behind origin',
          scope: '1 project',
          iconName: 'LuGitBranch',
          categoryId: 'branch',
          categorySource: 'rule',
          state: 'prepared',
          itemIds: ['item-1'],
          createdAt: 1000,
          updatedAt: 2000,
        },
      ],
      itemsMap: {
        'item-1': {
          id: 'item-1',
          cardId: 'sync-default-branches',
          repoId: '/tmp/yggit-fixture-repo',
          repoAlias: 'fixture-repo',
          name: 'main',
          summary: 'Remote ahead by 2 commits',
          state: 'warn',
          findingIds: ['f-1'],
          commit: 'a'.repeat(40),
        },
      },
      activeTaskId: 'sync-default-branches',
      activeItemId: 'item-1',
      openTask,
      closeTask,
      dismissCard,
      undoDismissCard,
      moveCardLane,
      navigateGitRepo,
    }

    const scanSpy = jest.spyOn(workdeskEngine, 'scan').mockResolvedValue({
      cards: ctx.cards,
      items: ctx.itemsMap,
      findings: [],
      lastChecked: 3000,
    })

    const tools = new Map(buildWorkdeskTools(() => ctx).map((tool) => [tool.name, tool]))

    expect(tools.get('yggit_get_workdesk_state')!.execute({})).toMatchObject({
      activeTaskId: 'sync-default-branches',
      cardCount: 1,
      cards: [{ id: 'sync-default-branches', states: { warn: 1 } }],
    })

    const itemsRes = tools.get('yggit_list_workdesk_items')!.execute({ includeAnalysis: true }) as {
      items: Array<{ id: string; analysis?: { solution: string } }>
    }
    expect(itemsRes.items).toHaveLength(1)
    expect(itemsRes.items[0].analysis?.solution).toBeTruthy()

    await expect(tools.get('yggit_scan_workdesk')!.execute({})).resolves.toMatchObject({ ok: true, cardCount: 1 })
    expect(scanSpy).toHaveBeenCalledTimes(1)

    expect(tools.get('yggit_open_workdesk_task')!.execute({ action: 'open', cardId: 'sync-default-branches', itemId: 'item-1' })).toMatchObject({ ok: true })
    expect(openTask).toHaveBeenCalledWith('sync-default-branches', 'item-1')

    expect(tools.get('yggit_manage_workdesk_card')!.execute({ action: 'move_lane', cardId: 'sync-default-branches', laneId: 'review' })).toMatchObject({
      ok: true,
      laneId: 'review',
    })
    expect(moveCardLane).toHaveBeenCalledWith('sync-default-branches', 'review')

    expect(tools.get('yggit_manage_workdesk_card')!.execute({ action: 'open_evidence_repo', itemId: 'item-1' })).toMatchObject({ ok: true })
    expect(navigateGitRepo).toHaveBeenCalledTimes(1)

    // Custom tasks & presets WebMCP actions
    const openCustomTasksSettings = jest.fn()
    const createAgentTask = jest.fn().mockResolvedValue({
      id: 'agent_task_webmcp_1',
      source: 'agent',
      origin: 'preset',
      title: 'Sensitive Path Guard',
      description: 'desc',
      instruction: 'inst',
      category: 'review',
      presetId: 'preset_sensitive_paths',
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
    })
    const customCtx: WorkdeskToolContext = {
      ...ctx,
      agentTasks: [],
      openCustomTasksSettings,
      createAgentTask,
    }
    const customTools = new Map(buildWorkdeskTools(() => customCtx).map((tool) => [tool.name, tool]))
    const listPresetsRes = customTools.get('yggit_list_workdesk_presets_and_tasks')!.execute({}) as { ok: boolean; presets: Array<{ presetId: string }> }
    expect(listPresetsRes.ok).toBe(true)
    expect(Array.isArray(listPresetsRes.presets)).toBe(true)

    expect(await customTools.get('yggit_manage_workdesk_custom_task')!.execute({ action: 'open_settings' })).toMatchObject({ ok: true, action: 'open_settings' })
    expect(openCustomTasksSettings).toHaveBeenCalledWith(null)

    expect(
      await customTools.get('yggit_manage_workdesk_custom_task')!.execute({
        action: 'create',
        title: 'Custom Checkout Watch',
        instruction: 'Watch checkout code semantically.',
      })
    ).toMatchObject({ ok: true, action: 'create' })
    expect(createAgentTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Custom Checkout Watch',
        instruction: 'Watch checkout code semantically.',
      })
    )

    scanSpy.mockRestore()
  })
})
