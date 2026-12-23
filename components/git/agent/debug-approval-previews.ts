import type { AgentPersistedApprovalCard } from '@/lib/agent/types'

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
