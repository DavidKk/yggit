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
})
