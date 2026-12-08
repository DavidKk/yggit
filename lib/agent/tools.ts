import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { projectOpenTarget } from '@/lib/git/project-access'
import type { GitProjectView } from '@/lib/git/types'
import { callMcpTool } from '@/lib/mcp/client'
import { listMcpServers } from '@/lib/mcp/storage'
import type { McpServerConfig } from '@/lib/mcp/types'
import { workdeskEngine } from '@/lib/workdesk/engine'
import type { SpotlightTarget } from '@/services/git/agent-impact'

import { GET_BRANCHES_TOOL_PROPERTIES } from './branch-pattern-matcher'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig } from './permissions'
import { classifyProjects } from './project-categorizer'
import type { AgentCodeAnnotation, AgentSidebarAnnotation } from './spotlight-context'
import type { AgentToolDefinition } from './types'

/**
 * Tool definitions exposed to the agent LLM.
 */
export const AGENT_GIT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'focus_branch',
      description:
        'Focus and jump the visual Git graph view to a specific branch (e.g. "feat/agent-system", "master", "main"). In Yggdrasil, when a user asks to "跳转到/切换到/定位到/选中某分支", they mean focusing and jumping the visual Git graph to that branch\'s latest commit, NOT running git checkout on the local disk. ALWAYS call this tool for requests like "帮我跳转到 xxx", "切换到 xxx 分支", "定位分支 xxx", etc.',
      parameters: {
        type: 'object',
        properties: {
          branchName: {
            type: 'string',
            description: 'The name of the branch to jump to (e.g. "feat/agent-system", "master", "develop")',
          },
        },
        required: ['branchName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'sync_branch',
      description:
        'Fetch from remote and fast-forward sync a local branch (e.g. "master" or "main") with the latest remote commits, even when another branch is currently checked out. ALWAYS call this tool when the user asks to sync/update/pull a local branch such as master or main from remote ("同步 master", "同步最新远程 master 代码", "更新本地 master 分支").',
      parameters: {
        type: 'object',
        properties: {
          branch: {
            type: 'string',
            description: 'Exact local branch name to sync (e.g. "master", "main"). Required.',
          },
          remote: {
            type: 'string',
            description: 'Remote name (e.g. "origin"). Optional.',
          },
        },
        required: ['branch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_unmerged_branches',
      description:
        'Get all branches that have not been merged into a target base branch (e.g. "master" or "main"). Returns the total unmerged branch count, list of unmerged branches, number of unmerged commits ahead, latest commit details, and graph spotlight targets.',
      parameters: {
        type: 'object',
        properties: {
          targetBranch: {
            type: 'string',
            description: 'Exact target base branch to check against (e.g. "master", "main", "test"). Required.',
          },
          includeRemote: {
            type: 'boolean',
            description: 'Whether to include remote-tracking branches in the unmerged branch check. Set to false when the user asks only about local branches. Defaults to true.',
          },
        },
        required: ['targetBranch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_merged_branches',
      description:
        'Read-only query: list branches and recent merge nodes already merged into a target base branch (e.g. "master", "main", "test"). Supports sortBy="recent" and prefix/author/query filtering. Never invoke yggit_merge_branch or sync_branch for read-only queries.',
      parameters: {
        type: 'object',
        properties: {
          targetBranch: {
            type: 'string',
            description: 'Exact target base branch to check against (e.g. "master", "test", "main"). Required.',
          },
          includeRemote: {
            type: 'boolean',
            description:
              'Whether to include remote-tracking branches in the merged branch check. Set to false when the user asks only about local branches (e.g. "本地有哪些分支"). Defaults to true.',
          },
          limit: {
            type: 'integer',
            description: 'Optional maximum number of merged branches to return (defaults to 50, max 2000).',
          },
          sortBy: {
            type: 'string',
            enum: ['name', 'recent'],
            description: 'Sort order: "recent" (newest-first by merge date and spotlights merge nodes) or "name" (alphabetical).',
          },
          prefix: {
            type: 'string',
            description: 'Optional branch name prefix filter (e.g. "hotfix", "feature/", "merge/").',
          },
          author: {
            type: 'string',
            description: 'Optional author filter (case-insensitive substring).',
          },
          query: {
            type: 'string',
            description: 'Optional keyword filter matching branch name, subject, or author.',
          },
          includeMergeCommits: {
            type: 'boolean',
            description: 'When true, populates graph spotlightTargets with recent merge nodes on targetBranch.',
          },
        },
        required: ['targetBranch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_branches',
      description:
        'List Git branches in the repository, optionally filtered by scope (kind), wildcard/prefix patterns (OR matching, e.g. ["feat/*", "feature/*"]), or keyword query, with suggestedPrefixes when filtered to 0 results.',
      parameters: {
        type: 'object',
        properties: GET_BRANCHES_TOOL_PROPERTIES,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_repo_summary',
      description: 'Get a quick summary of the Git repository: current branch, total commit count, branch count, latest commit info, and working tree cleanliness.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_branch_containment',
      description: 'Verify if commits from a source branch have been merged into a target branch, or check if a feature branch is polluted with commits from an unwanted branch.',
      parameters: {
        type: 'object',
        properties: {
          sourceBranch: {
            type: 'string',
            description: 'The source branch name, e.g. "feature/xyz" or "TEST"',
          },
          targetBranch: {
            type: 'string',
            description: 'The target branch name, e.g. "main" or "master"',
          },
        },
        required: ['sourceBranch', 'targetBranch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_today_merges',
      description:
        'Get merge nodes created recently or today (hash, subject, merged source branch, author, date, spotlightTargets). Pass targetBranch (e.g. "test", "master") to inspect recent merges into that branch.',
      parameters: {
        type: 'object',
        properties: {
          targetBranch: {
            type: 'string',
            description: 'Optional target branch to inspect merges into (e.g. "test", "master", "main"). Also checks origin/<targetBranch> when ahead.',
          },
          since: {
            type: 'string',
            description: 'Optional time string like "midnight", "yesterday", "3 days ago". Defaults to "midnight" when targetBranch is omitted.',
          },
          maxCount: {
            type: 'integer',
            description: 'Maximum merges to return (defaults to 20 when targetBranch is set, else 50).',
          },
          query: {
            type: 'string',
            description: 'Optional keyword filter matching subject or merged branch name.',
          },
          author: {
            type: 'string',
            description: 'Optional author filter.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_commits',
      description: 'Find commits by commit message keyword, author name, or date range.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Keyword to search for in commit messages',
          },
          author: {
            type: 'string',
            description: 'Author name or email pattern',
          },
          since: {
            type: 'string',
            description: 'Time filter, e.g. "3 days ago", "1 week ago"',
          },
          maxCount: {
            type: 'number',
            description: 'Maximum number of commits to return (default 20)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_commit_details',
      description: 'Get details of a specific commit: author, full message, date, and list of changed files.',
      parameters: {
        type: 'object',
        properties: {
          commitHash: {
            type: 'string',
            description: 'Full or abbreviated Git commit hash',
          },
        },
        required: ['commitHash'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'spotlight_commits',
      description: 'Highlight and spotlight specific commits in the Git Graph view, dimming irrelevant commits and focusing the user on relevant nodes.',
      parameters: {
        type: 'object',
        properties: {
          targets: {
            type: 'array',
            description: 'List of commit hashes and reasons to highlight in the graph',
            items: {
              type: 'object',
              properties: {
                hash: { type: 'string', description: 'Commit hash' },
                role: {
                  type: 'string',
                  enum: ['primary', 'related', 'candidate'],
                  description: 'Spotlight role',
                },
                evidenceGrade: {
                  type: 'string',
                  enum: ['Fact', 'Derived', 'Hypothesis'],
                  description: 'Evidence confidence grade',
                },
                reason: { type: 'string', description: 'Reason for highlighting' },
              },
              required: ['hash', 'role', 'reason'],
            },
          },
        },
        required: ['targets'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_code_issue',
      description:
        'Quickly jump to a file and highlight a specific line or code range with an Agent diagnostic review note. Use this to pinpoint code issues, show that a change already exists in another commit, point out bugs or logic flaws directly to the developer in the code diff or file viewer.',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: 'The relative file path to view and highlight (e.g. "w.txt" or "market/internal/domain/market_config_change_event.go")',
          },
          startLine: {
            type: 'number',
            description: 'The 1-based line number to mark',
          },
          endLine: {
            type: 'number',
            description: 'Optional 1-based end line number for multi-line ranges',
          },
          commitHash: {
            type: 'string',
            description: 'Optional commit hash where this change or issue is located',
          },
          title: {
            type: 'string',
            description: 'Short title for the finding (e.g. "改动已存在提示" or "代码重复风险")',
          },
          message: {
            type: 'string',
            description: 'The developer-like diagnostic finding and explanation to show directly on the line',
          },
        },
        required: ['file', 'startLine', 'message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'navigate_ui',
      description:
        'Navigate to an application page or open a specific UI panel when the user asks to open settings, switch views, or inspect a section of Yggdrasil (e.g. "帮我打开设置", "打开设置页", "进入模型设置", "打开隐私脱敏设置", "打开通用设置", "打开右键菜单设置", "打开工作区", "打开提交面板", "打开冲突处理", "查看工作树").',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: [
              'settings_models_new',
              'settings_models',
              'settings_privacy',
              'settings_permissions',
              'settings_general',
              'settings_menus',
              'panel_commit',
              'panel_conflicts',
              'panel_worktree',
              'panel_branches',
              'panel_stash',
              'panel_tags',
              'git_home',
            ],
            description:
              'The page or panel destination: "settings_models_new" (新增模型接入界面，当用户说"接入新模型"、"新增模型"、"接入CHATGPT/OPENAI/CLAUDE模型"时调用此目标), "settings_models" (模型接入与配置设置列表), "settings_privacy" (隐私与脱敏设置), "settings_permissions" (Agent 操作权限设置), "settings_general" (通用设置), "settings_menus" (右键菜单设置), "panel_commit" (工作区/未提交改动/提交面板), "panel_conflicts" (三向合并冲突解决面板), "panel_worktree" (Worktree 工作树管理), "panel_branches" (分支面板), "panel_stash" (Stash 暂存记录), "git_home" (仓库首页). Default is "settings_models" for general settings requests.',
          },
          reason: {
            type: 'string',
            description: 'Brief reason or explanation for navigating, e.g. "打开模型接入设置"',
          },
        },
        required: ['target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_project',
      description:
        'Open or switch to a registered repository/project in Yggdrasil by its name, folder path, or ID (e.g. "test", "admin", "/Users/davidjones/Develop/worktree/test"). ALWAYS call this tool when the user asks "帮我打开 xxx 项目", "切换到 xxx 项目", "打开项目 xxx", "进入 xxx 仓库", etc.',
      parameters: {
        type: 'object',
        properties: {
          nameOrPath: {
            type: 'string',
            description: 'The name, folder path, or ID of the registered project to open (e.g. "test", "admin").',
          },
        },
        required: ['nameOrPath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_projects',
      description:
        'List all registered repositories/projects in Yggdrasil, showing their names, paths, groups, and remote/local status. Call this tool when the user asks "有哪些项目", "列出所有项目", or when finding the exact project name before opening it.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_ui_theme',
      description:
        'Switch application appearance theme between automatic (following system), light mode, or dark mode. Call this tool when the user asks "切换深色模式", "切浅色模式", "切换为系统主题", "暗黑模式", etc.',
      parameters: {
        type: 'object',
        properties: {
          theme: {
            type: 'string',
            enum: ['auto', 'light', 'dark'],
            description: 'Theme preference: "auto" (跟随系统), "light" (浅色模式), "dark" (深色模式)',
          },
        },
        required: ['theme'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_project_groups',
      description: 'Analyze all imported Git projects in the catalog, inspect their paths and remotes, and propose a structured multi-group organization plan.',
      parameters: {
        type: 'object',
        properties: {
          sourceGroup: {
            type: 'string',
            description: 'Optional group name to analyze (e.g. "个人项目"). If omitted, analyzes all projects.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_project_grouping',
      description: 'Apply the approved project grouping plan by creating folders and moving projects into their target groups.',
      parameters: {
        type: 'object',
        properties: {
          groupsToCreate: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of folder names to create',
          },
          moves: {
            type: 'array',
            description: 'List of project moves',
            items: {
              type: 'object',
              properties: {
                projectId: { type: 'string' },
                targetGroup: { type: 'string' },
              },
              required: ['projectId', 'targetGroup'],
            },
          },
        },
        required: ['moves'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_git_command',
      description:
        'LOCAL-only fallback tool to run a git subcommand directly on the active repository when specialized tools do not cover the query or action (e.g. git stash list --format=..., git branch --merged master, git merge-base, git status, or confirmed git mutations). Never include shell syntax; pass an explicit args array without the leading git binary.',
      parameters: {
        type: 'object',
        properties: {
          args: {
            type: 'array',
            items: { type: 'string' },
            description: 'Git CLI argument tokens without leading "git" or "-C", e.g. ["stash", "list", "--date=iso"]',
          },
        },
        required: ['args'],
      },
    },
  },
]

export interface ToolExecutionResponse {
  ok: boolean
  result: unknown
  spotlightTargets?: SpotlightTarget[]
  sidebarSpotlightTargets?: AgentSidebarAnnotation[]
  codeAnnotation?: AgentCodeAnnotation
  uiNavigation?: {
    target: string
    reason?: string
  }
  projectNavigation?: {
    project: GitProjectView
    target: string
    url: string
  }
  uiPreference?: {
    type: 'theme'
    value: string
  }
}

async function getCatalogProjects(): Promise<GitProjectView[]> {
  try {
    if (typeof window === 'undefined') {
      const { listGitCatalog } = await import('@/services/git/projects')
      const catalog = listGitCatalog()
      return catalog.projects || []
    }
    const driver = getGitDriver()
    const catalog = await driver.getProjects()
    return catalog.projects || []
  } catch {
    return []
  }
}

/**
 * Converts enabled tools from connected MCP servers into AgentToolDefinition format.
 */
export function buildMcpToolDefinitions(servers: McpServerConfig[]): AgentToolDefinition[] {
  const definitions: AgentToolDefinition[] = []
  for (const s of servers) {
    if (!s.enabled || !s.tools) continue
    for (const t of s.tools) {
      if (!t.enabled) continue
      definitions.push({
        type: 'function',
        function: {
          name: `mcp__${s.id}__${t.name}`,
          description: `[MCP: ${s.name}] ${t.description || t.name}`,
          parameters: (t.inputSchema as { type: 'object'; properties: Record<string, unknown>; required?: string[] }) || {
            type: 'object',
            properties: {},
          },
        },
      })
    }
  }
  return definitions
}

/**
 * Executes a tool called by the LLM.
 */
export async function executeAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  repo?: string,
  traceId?: string,
  options?: { permissionMode?: AgentPermissionMode; permissionConfig?: AgentRuntimePermissionConfig; approved?: boolean }
): Promise<ToolExecutionResponse> {
  // If the tool is an external MCP tool:
  if (toolName.startsWith('mcp__')) {
    const parts = toolName.split('__')
    const serverId = parts[1]
    const actualToolName = parts.slice(2).join('__')
    try {
      const servers = await listMcpServers()
      const server = servers.find((s) => s.id === serverId)
      if (!server) {
        return { ok: false, result: `MCP server "${serverId}" not found or disabled.` }
      }
      const res = await callMcpTool(server, actualToolName, args, traceId)
      return { ok: res.ok, result: res.ok ? res.result : res.error }
    } catch (err) {
      return { ok: false, result: err instanceof Error ? err.message : String(err) }
    }
  }
  // If the tool is client-side UI navigation:
  if (toolName === 'navigate_ui') {
    const target = String(args.target || 'settings_models')
    const reason = args.reason ? String(args.reason) : '打开对应页面'
    return {
      ok: true,
      result: {
        message: `已为您打开界面: ${target}`,
        target,
        reason,
      },
      uiNavigation: {
        target,
        reason,
      },
    }
  }

  // Open or switch to a project:
  if (toolName === 'open_project') {
    const needle = String(args.nameOrPath || '')
      .trim()
      .toLowerCase()
    if (!needle) {
      return {
        ok: false,
        result: { error: '请提供要打开的项目名称或路径' },
      }
    }
    try {
      const projects = await getCatalogProjects()

      // 1. Exact match by name / id / localPath
      let matched = projects.find((p) => p.name.toLowerCase() === needle || p.id.toLowerCase() === needle || (p.localPath && p.localPath.toLowerCase() === needle))
      // 2. Substring match
      if (!matched) {
        matched = projects.find((p) => p.name.toLowerCase().includes(needle) || (p.localPath && p.localPath.toLowerCase().includes(needle)))
      }

      if (!matched) {
        return {
          ok: false,
          result: {
            error: `未找到匹配 "${args.nameOrPath}" 的项目。当前已注册的项目有: ${projects.map((p) => p.name).join(', ') || '暂无'}`,
            availableProjects: projects.map((p) => ({ id: p.id, name: p.name, localPath: p.localPath })),
          },
        }
      }

      const target = projectOpenTarget(matched) || matched.localPath || matched.httpsUrl || ''
      const url = `/git/l_${matched.id}`

      return {
        ok: true,
        result: {
          message: `已为您打开项目 "${matched.name}"`,
          project: {
            id: matched.id,
            name: matched.name,
            group: matched.group,
            localPath: matched.localPath,
            target,
            url,
          },
        },
        projectNavigation: {
          project: matched,
          target,
          url,
        },
      }
    } catch (err) {
      return {
        ok: false,
        result: { error: err instanceof Error ? err.message : '打开项目失败' },
      }
    }
  }

  // List all registered projects:
  if (toolName === 'list_projects') {
    try {
      const projectsList = await getCatalogProjects()
      const projects = projectsList.map((p) => ({
        id: p.id,
        name: p.name,
        group: p.group || '未分组',
        localPath: p.localPath || '',
        httpsUrl: p.httpsUrl || '',
        isLocal: Boolean(p.localPath),
      }))
      return {
        ok: true,
        result: {
          total: projects.length,
          projects,
        },
      }
    } catch (err) {
      return {
        ok: false,
        result: { error: err instanceof Error ? err.message : '获取项目列表失败' },
      }
    }
  }

  // Switch UI theme:
  if (toolName === 'set_ui_theme') {
    const theme = String(args.theme || 'auto') as 'auto' | 'light' | 'dark'
    return {
      ok: true,
      result: {
        message: `已将应用外观切换为: ${theme === 'auto' ? '自动（跟随系统）' : theme === 'light' ? '浅色模式' : '深色模式'}`,
        theme,
      },
      uiPreference: {
        type: 'theme',
        value: theme,
      },
    }
  }
  // If the tool is client-side code issue annotation:
  if (toolName === 'inspect_code_issue') {
    const annotation: AgentCodeAnnotation = {
      file: String(args.file || ''),
      startLine: Number(args.startLine) || 1,
      endLine: args.endLine ? Number(args.endLine) : undefined,
      commitHash: args.commitHash ? String(args.commitHash) : undefined,
      title: args.title ? String(args.title) : undefined,
      message: String(args.message || ''),
      severity: 'agent',
      author: 'Git Agent',
    }
    return {
      ok: true,
      result: {
        message: `Agent marked line ${annotation.startLine} in ${annotation.file}: ${annotation.message}`,
        annotation,
      },
      codeAnnotation: annotation,
    }
  }

  // If the tool is client-side graph highlighting:
  if (toolName === 'spotlight_commits') {
    const targets = (args.targets as SpotlightTarget[]) || []
    return {
      ok: true,
      result: { message: `Spotlighted ${targets.length} commits in graph`, count: targets.length },
      spotlightTargets: targets,
    }
  }

  // Analyze project catalog and generate grouping plan
  if (toolName === 'analyze_project_groups') {
    try {
      const projects = await getCatalogProjects()
      const sourceGroup = args.sourceGroup ? String(args.sourceGroup) : undefined
      const plan = classifyProjects(projects, sourceGroup)

      const groupedSummary: Record<string, string[]> = {}
      for (const action of plan.actions) {
        if (!groupedSummary[action.targetGroup]) groupedSummary[action.targetGroup] = []
        groupedSummary[action.targetGroup].push(action.projectName)
      }

      return {
        ok: true,
        result: {
          message: `已为您分析 ${plan.totalProjects} 个项目，规划了 ${plan.newGroupsToCreate.length} 个新分组，建议迁移 ${plan.actions.length} 个项目。`,
          plan,
          groupedSummary,
        },
      }
    } catch (err) {
      return {
        ok: false,
        result: { error: err instanceof Error ? err.message : '分析项目分组失败' },
      }
    }
  }

  // Apply project grouping moves
  if (toolName === 'apply_project_grouping') {
    try {
      const driver = getGitDriver()
      const groupsToCreate = Array.isArray(args.groupsToCreate) ? (args.groupsToCreate as string[]) : []
      const moves = Array.isArray(args.moves) ? (args.moves as Array<{ projectId: string; targetGroup: string }>) : []

      // 1. Create folders
      for (const groupName of groupsToCreate) {
        if (groupName && groupName.trim()) {
          await driver.createFolder(groupName.trim()).catch(() => {})
        }
      }

      // 2. Move projects
      let successCount = 0
      for (const move of moves) {
        if (move.projectId && move.targetGroup) {
          await driver.moveProject(move.projectId, move.targetGroup).catch(() => {})
          successCount++
        }
      }

      // 3. Recompute organization hygiene findings without rescanning repositories
      void workdeskEngine.recomputeOrganizationHygiene().catch(() => {})

      return {
        ok: true,
        result: {
          message: `成功创建 ${groupsToCreate.length} 个分组，并已将 ${successCount} 个项目迁移至新分组。`,
          createdGroups: groupsToCreate,
          movedCount: successCount,
        },
      }
    } catch (err) {
      return {
        ok: false,
        result: { error: err instanceof Error ? err.message : '应用项目分组失败' },
      }
    }
  }

  if (getDriverMode() !== 'local') return { ok: false, result: 'This Git tool requires the local runtime.' }

  // Otherwise, call backend tool dispatcher
  try {
    const res = await fetch('/api/git/agent/tools', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(traceId ? { 'X-Trace-Id': traceId } : {}),
      },
      body: JSON.stringify({
        tool: toolName,
        args,
        repo,
        ...(options?.permissionMode ? { permissionMode: options.permissionMode } : {}),
        ...(options?.permissionConfig ? { permissionConfig: options.permissionConfig } : {}),
        ...(options?.approved !== undefined ? { approved: options.approved } : {}),
      }),
    })

    if (!res.ok) {
      const err = await res.json().catch(() => null)
      const message = err?.error?.message || `Tool call failed (${res.status})`
      const details = err?.error?.details && typeof err.error.details === 'object' ? (err.error.details as Record<string, unknown>) : null
      return {
        ok: false,
        result: details ? { error: message, ...details } : message,
      }
    }

    const data = await res.json()
    // If the data returned spotlight targets, include them
    const spotlightTargets = Array.isArray(data.spotlightTargets) ? (data.spotlightTargets as SpotlightTarget[]) : undefined
    const sidebarSpotlightTargets = Array.isArray(data.sidebarSpotlightTargets) ? (data.sidebarSpotlightTargets as AgentSidebarAnnotation[]) : undefined

    return {
      ok: true,
      result: data,
      spotlightTargets,
      sidebarSpotlightTargets,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Tool execution error'
    return {
      ok: false,
      result: msg,
    }
  }
}
