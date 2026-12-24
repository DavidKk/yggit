import type { AgentChatMessage, AgentPersistedApprovalCard } from '@/lib/agent/types'

export type DebugApprovalPreviewKind = 'none' | 'grouping' | 'files' | 'worktrees' | 'tags'

/** Build dev-only mock approval cards for previewing multi-item confirmation checklists in the Debug orb. */
export function buildDebugApprovalPreviewCard(kind: DebugApprovalPreviewKind): AgentPersistedApprovalCard | null {
  if (kind === 'none') return null
  const now = 0

  if (kind === 'grouping') {
    return {
      status: 'pending',
      calls: [{ toolName: 'apply_project_grouping', parsedArgs: {} }],
      approval: {
        id: '__debug_approval_grouping__',
        tool: 'apply_project_grouping',
        args: {
          groupsToCreate: ['项目 / sdk', '后端微服务', '插件与扩展组件'],
          moves: [
            { projectId: 'dbg_p1', targetGroup: '项目 / sdk' },
            { projectId: 'dbg_p2', targetGroup: '后端微服务' },
            { projectId: 'dbg_p3', targetGroup: '后端微服务' },
            { projectId: 'dbg_p4', targetGroup: '插件与扩展组件' },
          ],
        },
        commandPreview: '',
        risk: 'write',
        scope: 'local',
        category: 'branch_create_rename',
        summary: 'Apply project grouping (4 projects -> 3 groups)',
        groupingPreview: {
          totalProjects: 4,
          items: [
            {
              projectId: 'dbg_p1',
              projectName: 'layout-engine',
              currentGroup: '个人项目',
              targetGroup: '项目 / sdk',
              originalTargetGroup: '项目 / sdk',
              originalIndex: 0,
              excluded: false,
            },
            {
              projectId: 'dbg_p2',
              projectName: 'internal',
              currentGroup: '个人项目',
              targetGroup: '后端微服务',
              originalTargetGroup: '后端微服务',
              originalIndex: 1,
              excluded: false,
            },
            {
              projectId: 'dbg_p3',
              projectName: 'front',
              currentGroup: '个人项目',
              targetGroup: '后端微服务',
              originalTargetGroup: '后端微服务',
              originalIndex: 2,
              excluded: false,
            },
            {
              projectId: 'dbg_p4',
              projectName: 'website-sdk',
              currentGroup: '个人项目',
              targetGroup: '插件与扩展组件',
              originalTargetGroup: '插件与扩展组件',
              originalIndex: 3,
              excluded: false,
            },
          ],
        },
        createdAt: now,
      },
    }
  }

  if (kind === 'files') {
    return {
      status: 'pending',
      calls: [
        {
          toolName: 'yggit_stage_git_files',
          parsedArgs: { paths: ['components/git/agent/AgentApprovalBanner.tsx', 'lib/agent/approval-item-candidates.ts', 'components/git/agent/ApprovalItemChecklist.tsx'] },
        },
      ],
      approval: {
        id: '__debug_approval_files__',
        tool: 'yggit_stage_git_files',
        args: { paths: ['components/git/agent/AgentApprovalBanner.tsx', 'lib/agent/approval-item-candidates.ts', 'components/git/agent/ApprovalItemChecklist.tsx'] },
        commandPreview: '',
        risk: 'write',
        scope: 'local',
        category: 'stage_unstage',
        summary: 'Stage 3 file(s)',
        itemCandidates: [
          {
            id: 'components/git/agent/AgentApprovalBanner.tsx',
            kind: 'file',
            label: 'AgentApprovalBanner.tsx',
            subtitle: 'components/git/agent/AgentApprovalBanner.tsx',
            badge: 'stage',
            scope: 'local',
          },
          {
            id: 'lib/agent/approval-item-candidates.ts',
            kind: 'file',
            label: 'approval-item-candidates.ts',
            subtitle: 'lib/agent/approval-item-candidates.ts',
            badge: 'stage',
            scope: 'local',
          },
          {
            id: 'components/git/agent/ApprovalItemChecklist.tsx',
            kind: 'file',
            label: 'ApprovalItemChecklist.tsx',
            subtitle: 'components/git/agent/ApprovalItemChecklist.tsx',
            badge: 'stage',
            scope: 'local',
          },
        ],
        createdAt: now,
      },
    }
  }

  if (kind === 'worktrees') {
    return {
      status: 'pending',
      calls: [{ toolName: 'yggit_prune_worktrees', parsedArgs: { ids: ['/Users/dev/worktrees/feat-auth', '/Users/dev/worktrees/hotfix-rtl'] } }],
      approval: {
        id: '__debug_approval_worktrees__',
        tool: 'yggit_prune_worktrees',
        args: { ids: ['/Users/dev/worktrees/feat-auth', '/Users/dev/worktrees/hotfix-rtl'] },
        commandPreview: '',
        risk: 'destructive',
        scope: 'local',
        category: 'worktree_remove',
        summary: 'Prune 2 stale worktrees',
        itemCandidates: [
          { id: '/Users/dev/worktrees/feat-auth', kind: 'worktree', label: 'feat-auth', subtitle: '/Users/dev/worktrees/feat-auth', scope: 'local' },
          { id: '/Users/dev/worktrees/hotfix-rtl', kind: 'worktree', label: 'hotfix-rtl', subtitle: '/Users/dev/worktrees/hotfix-rtl', scope: 'local' },
        ],
        createdAt: now,
      },
    }
  }

  return {
    status: 'pending',
    calls: [
      { toolName: 'yggit_delete_tag', parsedArgs: { name: 'v1.4.0-rc.1' } },
      { toolName: 'yggit_delete_tag', parsedArgs: { name: 'v1.3.0-beta.2', remote: 'origin' } },
    ],
    approval: {
      id: '__debug_approval_tags__',
      tool: 'yggit_delete_tag',
      args: { name: 'v1.4.0-rc.1' },
      commandPreview: '',
      risk: 'destructive',
      scope: 'remote',
      category: 'tag_delete',
      summary: 'Delete 2 tags (local / remote)',
      itemCandidates: [
        { id: 'v1.4.0-rc.1', kind: 'tag', label: 'v1.4.0-rc.1', scope: 'local' },
        { id: 'origin:v1.3.0-beta.2', kind: 'tag', label: 'v1.3.0-beta.2', subtitle: 'origin', scope: 'remote' },
      ],
      createdAt: now,
    },
  }
}

/** Build a dev-only mock Workdesk automated execution message + solid-blue receipt card. */
export function buildDebugAutoTaskPreviewMessage(): AgentChatMessage {
  return {
    id: 'auto_clean-merged-branches_debug',
    role: 'assistant',
    messageSource: 'workdesk_auto',
    content: '工作台自动化任务【清理已合并本地分支】已执行：成功 1 项，跳过/待人工 1 项。',
    createdAt: 0,
    approvalCard: {
      approval: {
        id: 'auto_app_clean-merged-branches_debug',
        tool: 'execute_workdesk_batch',
        args: { taskId: 'clean-merged-branches', itemIds: ['dbg_ok', 'dbg_skip'] },
        commandPreview: '',
        risk: 'write',
        scope: 'local',
        summary: '自动执行 · 清理已合并本地分支',
        projectCandidates: [
          {
            id: 'dbg_skip',
            repoId: '/tmp/front-sdk',
            name: 'front-sdk',
            branch: 'fix/2.4.0_user_company_info',
            status: 'failed',
            reasonMessage: "分支 'fix/2.4.0_user_company_info' 尚未完全合并，已安全跳过。",
          },
        ],
        createdAt: 0,
      },
      calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'clean-merged-branches' } }],
      status: 'approved',
      resolvedAt: 0,
      selectedIds: ['dbg_skip'],
      projectResults: [
        {
          id: 'dbg_skip',
          repoId: '/tmp/front-sdk',
          name: 'front-sdk',
          branch: 'fix/2.4.0_user_company_info',
          status: 'failed',
          reasonMessage: "分支 'fix/2.4.0_user_company_info' 尚未完全合并，已安全跳过。",
        },
      ],
      resultSummary:
        '已通过安全队列完成任务【clean-merged-branches】：成功 1 个，未完成（失败/跳过） 1 个：\n- ❌ `front-sdk` (`fix/2.4.0_user_company_info`) · **清理失败**：分支尚未完全合并，请检查仓库分支状态后重试',
      batchProgress: {
        phase: 'done',
        completed: 2,
        total: 2,
        succeeded: 1,
        unresolved: 1,
      },
    },
  }
}

/** Build a dev-only mock sequence demonstrating exclusive single-card quote vs single-message quote across an intervening automated task. */
export function buildDebugCompletedCardReplySequence(): AgentChatMessage[] {
  const sourceTitle = '建议调整 4 个项目的分组，归入 3 个分组'
  const actionLabel = '应用分组 (4)'
  const yesterdayTs = Date.now() - 86_400_000
  const cardQuote: NonNullable<AgentChatMessage['quotedMessage']> = {
    id: '__debug_quote_src_card__',
    quoteKind: 'card',
    cardId: '__debug_sug_grouping_src__',
    role: 'assistant',
    title: sourceTitle,
    actionLabel,
    sourceCreatedAt: yesterdayTs,
    content: sourceTitle,
  }
  return [
    {
      id: '__debug_quote_src_card__',
      role: 'assistant',
      content: '已分析仓库目录结构，按职责与托管平台生成分组方案（仅调整目录元数据，不移动磁盘文件）：',
      createdAt: yesterdayTs,
      suggestionCard: {
        id: '__debug_sug_grouping_src__',
        title: sourceTitle,
        reason: '支持勾选需要纳入分组的项目，确认后锁定卡片。',
        projectGroupingPlan: {
          totalProjects: 4,
          items: [
            { projectId: 'dbg_q1', projectName: 'api', currentGroup: '项目 / sl-backend', targetGroup: '后端微服务', originalTargetGroup: '后端微服务', excluded: false },
            { projectId: 'dbg_q2', projectName: 'eva', currentGroup: '项目 / sl-backend', targetGroup: '后端微服务', originalTargetGroup: '后端微服务', excluded: false },
            {
              projectId: 'dbg_q3',
              projectName: 'yggdrasil',
              currentGroup: '个人项目',
              targetGroup: 'GitHub / 个人项目',
              originalTargetGroup: 'GitHub / 个人项目',
              excluded: false,
            },
            { projectId: 'dbg_q4', projectName: 'front-sdk', currentGroup: '项目 / sdk', targetGroup: '前端与 SDK', originalTargetGroup: '前端与 SDK', excluded: false },
          ],
        },
        actions: [{ id: 'apply-grouping', label: actionLabel, tone: 'primary', kind: 'invoke_tool', toolName: 'apply_project_grouping' }],
        status: 'triggered',
        triggeredActionId: 'apply-grouping',
        createdAt: yesterdayTs,
      },
    },
    {
      id: 'auto_sync-default-branches_debug',
      role: 'assistant',
      messageSource: 'workdesk_auto',
      content: '工作台自动化任务【同步默认主干分支】已执行：成功 2 项，跳过/待人工 0 项。',
      createdAt: 0,
      approvalCard: {
        approval: {
          id: 'auto_app_sync-default-branches_debug',
          tool: 'execute_workdesk_batch',
          args: { taskId: 'sync-default-branches' },
          commandPreview: '',
          risk: 'write',
          scope: 'local',
          summary: '自动执行 · 同步默认主干分支',
          createdAt: 0,
        },
        calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'sync-default-branches' } }],
        status: 'approved',
        resolvedAt: 0,
        resultSummary: '已通过安全队列完成任务【sync-default-branches】：共成功处理 2/2 个仓库（并发 3，耗时 0.4s）。',
        batchProgress: { phase: 'done', completed: 2, total: 2, succeeded: 2, unresolved: 0 },
      },
    },
    {
      id: '__debug_quote_done_card__',
      role: 'assistant',
      content: '已更新 4 个项目的分组归属（仅修改目录元数据，不移动磁盘文件）。',
      quotedMessage: cardQuote,
      createdAt: 0,
      suggestionCard: {
        id: '__debug_nav_done__',
        title: '任务已完成 · 快捷跳转',
        reason: '已更新 4 个项目的分组归属（仅修改目录元数据，不移动磁盘文件）。',
        sourceQuote: cardQuote,
        navigationLinks: [
          { id: 'dbg-nav-projects', label: '前往项目列表查看分组', href: '/git', icon: 'repo', primary: true },
          { id: 'dbg-nav-workdesk', label: '打开工作台看板', href: '/workdesk', icon: 'workdesk' },
        ],
        actions: [],
        status: 'active',
        createdAt: 0,
      },
    },
    {
      id: '__debug_quote_user_followup__',
      role: 'user',
      content: '另外没有纳入这次分组的其余仓库，目前是保持在原来的分组里不动吗？',
      quotedMessage: {
        id: '__debug_quote_src_card__',
        quoteKind: 'message',
        role: 'assistant',
        content: '已分析仓库目录结构，按职责与托管平台生成分组方案（仅调整目录元数据，不移动磁盘文件）：',
      },
      createdAt: 0,
    },
  ]
}
