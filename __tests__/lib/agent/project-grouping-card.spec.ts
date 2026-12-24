import { assessAgentToolCall } from '@/lib/agent/permissions'
import {
  buildApplyProjectGroupingArgs,
  buildProjectGroupingSuggestionCard,
  deriveGroupingCardDataFromCard,
  extractProjectGroupingExistingGroups,
  extractProjectGroupingPlan,
  reorderGroupingItems,
} from '@/lib/agent/project-grouping-card'
import { projectTurnTools } from '@/lib/agent/project-turn-tools'
import { executeTurnBatchWithApproval } from '@/lib/agent/turn-tool-executor'
import { resolveAndBuildCompletedOutcome } from '@/services/agent/run-manager-outcomes'

const mockT = (key: string, params?: Record<string, string | number>) => `${key}:${JSON.stringify(params ?? {})}`

describe('Project grouping card and secondary confirmation', () => {
  it('extracts grouping plan + existingGroups and builds an editable suggestion card', () => {
    const toolResult = {
      existingGroups: ['个人项目', '工作项目'],
      plan: {
        version: 1,
        createdAt: 1,
        sourceGroupName: '个人项目',
        totalProjects: 2,
        newGroupsToCreate: ['后端微服务', '基础架构与运维'],
        actions: [
          { projectId: 'p1', projectName: 'admin', currentGroup: '个人项目', targetGroup: '后端微服务', reason: 'bff' },
          { projectId: 'p2', projectName: 'yggdrasil', currentGroup: '个人项目', targetGroup: '基础架构与运维', reason: 'infra' },
        ],
      },
    }
    const plan = extractProjectGroupingPlan(toolResult)
    const existingGroups = extractProjectGroupingExistingGroups(toolResult)
    expect(plan).not.toBeNull()
    expect(existingGroups).toEqual(['个人项目', '工作项目'])

    const card = buildProjectGroupingSuggestionCard(plan!, mockT as never, { existingGroups })
    expect(card).toMatchObject({
      status: 'active',
      projectGroupingPlan: {
        sourceGroupName: '个人项目',
        totalProjects: 2,
        existingGroups: ['个人项目', '工作项目'],
        items: [
          { projectId: 'p1', projectName: 'admin', currentGroup: '个人项目', targetGroup: '后端微服务', originalTargetGroup: '后端微服务', excluded: false },
          { projectId: 'p2', projectName: 'yggdrasil', currentGroup: '个人项目', targetGroup: '基础架构与运维', originalTargetGroup: '基础架构与运维', excluded: false },
        ],
      },
      actions: [
        {
          id: 'apply_project_grouping',
          kind: 'invoke_tool',
          tone: 'primary',
          toolName: 'apply_project_grouping',
          toolArgs: {
            groupsToCreate: ['后端微服务', '基础架构与运维'],
            moves: [
              { projectId: 'p1', targetGroup: '后端微服务' },
              { projectId: 'p2', targetGroup: '基础架构与运维' },
            ],
          },
        },
      ],
    })
  })

  it('prunes excluded items and emptied groups when building apply args, and supports legacy cards', () => {
    const edited = buildApplyProjectGroupingArgs({
      totalProjects: 2,
      items: [
        { projectId: 'p1', projectName: 'admin', currentGroup: '个人项目', targetGroup: '工作项目', originalTargetGroup: '后端微服务', excluded: false },
        { projectId: 'p2', projectName: 'yggdrasil', currentGroup: '个人项目', targetGroup: '基础架构与运维', originalTargetGroup: '基础架构与运维', excluded: true },
      ],
    })
    expect(edited).toEqual({
      groupsToCreate: ['工作项目'],
      moves: [{ projectId: 'p1', targetGroup: '工作项目' }],
    })

    const legacyDerived = deriveGroupingCardDataFromCard({
      id: 'legacy_card',
      title: 'Apply',
      status: 'active',
      createdAt: 1,
      actions: [
        {
          id: 'apply_project_grouping',
          label: 'Apply (1)',
          kind: 'invoke_tool',
          toolName: 'apply_project_grouping',
          toolArgs: {
            groupsToCreate: ['后端微服务'],
            moves: [{ projectId: 'abc123', targetGroup: '后端微服务' }],
          },
        },
      ],
    })
    expect(legacyDerived?.items).toEqual([
      {
        projectId: 'abc123',
        projectName: 'abc123',
        currentGroup: '',
        targetGroup: '后端微服务',
        originalTargetGroup: '后端微服务',
        originalIndex: 0,
        excluded: false,
      },
    ])

    const reordered = reorderGroupingItems(
      [
        { projectId: 'p1', projectName: 'a', currentGroup: '个人项目', targetGroup: '后端微服务', originalTargetGroup: '后端微服务', originalIndex: 0 },
        { projectId: 'p2', projectName: 'b', currentGroup: '个人项目', targetGroup: '后端微服务', originalTargetGroup: '后端微服务', originalIndex: 1 },
        { projectId: 'p3', projectName: 'c', currentGroup: '个人项目', targetGroup: '基础架构与运维', originalTargetGroup: '基础架构与运维', originalIndex: 2 },
      ],
      'p3',
      '后端微服务',
      'p1'
    )
    expect(buildApplyProjectGroupingArgs({ totalProjects: 3, items: reordered })).toEqual({
      groupsToCreate: ['后端微服务'],
      moves: [
        { projectId: 'p3', targetGroup: '后端微服务' },
        { projectId: 'p1', targetGroup: '后端微服务' },
        { projectId: 'p2', targetGroup: '后端微服务' },
      ],
    })
  })

  it('keeps apply_project_grouping available in global Workdesk sessions and requires secondary confirmation', async () => {
    const session = projectTurnTools('local', '', false)
    expect(session.definitions.some((d) => d.function.name === 'apply_project_grouping')).toBe(true)

    const assessment = assessAgentToolCall('apply_project_grouping', {
      groupsToCreate: ['后端微服务', '基础架构与运维'],
      moves: [{ projectId: 'p1', targetGroup: '后端微服务' }],
    })
    expect(assessment.risk).toBe('write')
    expect(assessment.summary).toContain('1 projects -> 2 groups')

    const mixedZhAssessment = assessAgentToolCall('apply_project_grouping', {
      locale: 'zh',
      groupsToCreate: ['项目 / sdk', '项目 / sl-backend'],
      moves: [
        { projectId: 'p1', targetGroup: '项目 / sl-themes' },
        { projectId: 'p2', targetGroup: '后端微服务' },
      ],
    })
    expect(mixedZhAssessment.summary).toBe('应用项目分组方案（2 个项目 → 4 个分组）')

    const executeCall = jest.fn(async () => ({ ok: true, result: { message: 'done' } }))
    let deferred: unknown = null
    const res = await executeTurnBatchWithApproval({
      calls: [
        {
          toolName: 'apply_project_grouping',
          parsedArgs: { groupsToCreate: ['后端微服务'], moves: [{ projectId: 'p1', targetGroup: '后端微服务' }] },
        },
      ],
      navigated: false,
      permissionConfig: { mode: 'skip_all', rules: {} as never },
      onDeferApproval: (payload) => {
        deferred = payload
      },
      executeCall,
    })

    expect(deferred).not.toBeNull()
    expect(executeCall).not.toHaveBeenCalled()
    expect(res[0]?.ok).toBe(true)
  })

  it('attaches the interactive ProjectGroupingBoard card when background_detached runs analyze_project_groups', async () => {
    const outcome = await resolveAndBuildCompletedOutcome({
      cleaned: 'Analysis complete. Review the interactive grouping card below.',
      stalled: false,
      rawContent: 'Analysis complete. Review the interactive grouping card below.',
      latestSuggestionCard: null,
      prompt: '帮我整理一下项目',
      history: [],
      branchToolRecords: [
        {
          toolName: 'analyze_project_groups',
          args: {},
          ok: true,
          result: {
            existingGroups: ['个人项目', '后端微服务'],
            plan: {
              totalProjects: 2,
              newGroupsToCreate: ['后端微服务', '项目 / sdk'],
              actions: [
                { projectId: 'p1', projectName: 'internal', currentGroup: '个人项目', targetGroup: '后端微服务', reason: 'backend' },
                { projectId: 'p2', projectName: 'layout-engine', currentGroup: '个人项目', targetGroup: '项目 / sdk', reason: 'sdk' },
              ],
            },
          },
        },
      ],
      toolExecutions: [{ name: 'analyze_project_groups', ok: true, outputPreview: '{}' }],
      allowedToolNames: new Set(['analyze_project_groups', 'apply_project_grouping']),
      sessionId: 'sess_test',
      runId: 'run_test',
      assistantMsgId: 'msg_test',
      activeAssistantId: 'msg_test',
      t: mockT,
    })

    expect(outcome.latestSuggestionCard).not.toBeNull()
    expect(outcome.latestSuggestionCard?.projectGroupingPlan?.items).toHaveLength(2)
    expect(outcome.latestSuggestionCard?.actions[0]?.toolName).toBe('apply_project_grouping')
    expect(outcome.latestSuggestionCard?.actions[0]?.toolArgs).toMatchObject({
      groupsToCreate: ['后端微服务', '项目 / sdk'],
    })
  })

  it('keeps 130+ projects compact without truncation, supports custom proposedMoves, separates GitHub vs GitLab, and records analyze_project_groups', () => {
    const { recordBranchToolResult } = jest.requireActual('@/lib/agent/branch-cleanup-card') as typeof import('@/lib/agent/branch-cleanup-card')
    const { compactToolResultForModel } = jest.requireActual('@/lib/agent/context-compaction') as typeof import('@/lib/agent/context-compaction')
    const { buildProjectGroupingAnalysisPayload, classifyProjects, formatCompactProjectInventory } = jest.requireActual(
      '@/lib/agent/project-categorizer'
    ) as typeof import('@/lib/agent/project-categorizer')

    const bulkProjects = Array.from({ length: 130 }, (_, idx) => ({
      id: `p_${idx}`,
      name: idx < 14 ? `gh-tool-${idx}` : idx < 18 ? `sl-svc-${idx}` : `repo-${idx}`,
      group: idx < 14 ? '基础架构与运维' : idx < 18 ? '后端微服务' : '项目 / sl',
      localPath: idx < 14 ? `/Users/dev/Develop/ops/cloud-services/gh-tool-${idx}` : idx < 18 ? `/Users/dev/Develop/sl-backend/sl-svc-${idx}` : `/Users/dev/Develop/sl/repo-${idx}`,
      httpsUrl: idx < 14 ? `https://github.com/DavidKk/gh-tool-${idx}.git` : `https://git.inshopline.com/shopline/center-1/website/repo-${idx}.git`,
    }))

    const inventory = formatCompactProjectInventory(bulkProjects)
    expect(inventory.total).toBe(130)
    expect(inventory.hostCounts['github.com']).toBe(14)
    expect(inventory.hostCounts['git.inshopline.com']).toBe(116)
    const compacted = compactToolResultForModel(inventory, 14_000)
    expect(JSON.parse(compacted).projects).toHaveLength(130)

    // Baseline classifyProjects separates GitHub repos and does NOT revert curated 后端微服务 repos back to 项目 / sl-backend
    const baseline = classifyProjects(bulkProjects)
    expect(baseline.actions.filter((a) => a.targetGroup === 'GitHub / 个人项目')).toHaveLength(14)
    expect(baseline.actions.some((a) => a.targetGroup === '项目 / sl-backend')).toBe(false)

    // Custom proposedMoves builds a clean plan directly for the interactive Checkbox grouping card
    const customAnalysis = buildProjectGroupingAnalysisPayload(bulkProjects, {
      proposedMoves: [{ projectId: 'p_0', targetGroup: '个人 GitHub 云服务', reason: '独立拆分 GitHub 项目' }],
    })
    const customPlan = extractProjectGroupingPlan(customAnalysis)
    expect(customPlan?.actions).toEqual([
      {
        projectId: 'p_0',
        projectName: 'gh-tool-0',
        currentGroup: '基础架构与运维',
        targetGroup: '个人 GitHub 云服务',
        reason: '独立拆分 GitHub 项目',
      },
    ])

    // recordBranchToolResult records analyze_project_groups so background_detached runs attach the card
    const records: Array<{ toolName: string; args: Record<string, unknown>; ok: boolean; result: unknown }> = []
    recordBranchToolResult(records, 'analyze_project_groups', {}, true, customAnalysis)
    expect(records).toHaveLength(1)
  })
})
