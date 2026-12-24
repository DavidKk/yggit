import { buildMcpToolDefinitions, executeClientOrMcpTool, type ToolExecutionResponse } from '@/lib/agent/client-tool-handlers'
import { CROSS_SCOPE_AGENT_TOOLS } from '@/lib/agent/cross-scope-tools'
import { DELTA_SNAPSHOT_TOOL_DEFINITION } from '@/lib/agent/delta-snapshot-tool'
import { MR_APPROVAL_AGENT_TOOLS } from '@/lib/agent/mr-approval-tools'
import { MR_COMMENT_AGENT_TOOLS } from '@/lib/agent/mr-comment-tools'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig } from '@/lib/agent/permissions'
import { QUICK_MR_AGENT_TOOLS, QUICK_MR_UPSERT_TOOL } from '@/lib/agent/quick-mr-tools'
import { REMOTE_REPO_AGENT_TOOLS } from '@/lib/agent/remote-repo-tools'
import { ROLLBACK_AGENT_TOOLS } from '@/lib/agent/rollback-tools'
import type { AgentSidebarAnnotation } from '@/lib/agent/spotlight-context'
import { executeClientDiscoverTools, TOOL_DISCOVER_DEFINITION, TOOL_DISCOVER_NAME } from '@/lib/agent/tool-discovery'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { WORKDESK_AGENT_TOOLS } from '@/lib/agent/workdesk-agent-tools'
import { WORKSPACE_CONTRACT_AGENT_TOOLS } from '@/lib/agent/workspace-contract-tools'
import { getDriverMode } from '@/lib/git/driver'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import type { WorkdeskBatchExecutionReport, WorkdeskBatchProgressSnapshot } from '@/lib/workdesk/batch-queue-types'
import type { SpotlightTarget } from '@/services/git/agent-impact'

import { GET_BRANCHES_TOOL_PROPERTIES } from './branch-pattern-matcher'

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
          repo: {
            type: 'string',
            description: 'Optional target repository ID/path (used when syncing across multiple repositories in a queue); defaults to active project.',
          },
        },
        required: ['branch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_repo_operability',
      description:
        'Read-only pre-flight operability check before switching branches or mutating a repository. Verifies whether the repository is resolving conflicts (MERGE_HEAD/REBASE_HEAD/CHERRY_PICK_HEAD/unmerged files), has .git/index.lock, or has unsafe dirty changes, so blocked repositories are skipped without destructive reset or checkout -- commands.',
      parameters: {
        type: 'object',
        properties: {
          repo: {
            type: 'string',
            description: 'Optional target repository ID/path; defaults to active project.',
          },
          targetBranch: {
            type: 'string',
            description: 'Optional target branch involved in checkout/sync.',
          },
          remote: {
            type: 'string',
            description: 'Optional remote name.',
          },
          requiresCheckout: {
            type: 'boolean',
            description: 'Set true when planning to checkout/switch branches.',
          },
        },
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
        'Navigate across Yggdrasil application views, Workdesk boards/task details/items, settings pages, or open a repository sidebar panel (e.g. "跳转到工作台", "打开工作台某项", "打开设置页", "打开冲突处理"). Keeps the current Agent conversation continuous across jumps.',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: [
              'workdesk',
              'workdesk_task',
              'workdesk_item',
              'settings_models_new',
              'settings_models',
              'settings_prompts',
              'settings_skills',
              'settings_mcp',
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
              'Destination view or panel: "workdesk" (工作台首页), "workdesk_task" (工作台任务详情页，配 taskId), "workdesk_item" (工作台具体排查项详情页，配 taskId 和 itemId), "settings_models_new", "settings_models", "settings_prompts", "settings_skills", "settings_mcp", "settings_privacy", "settings_permissions", "settings_general", "settings_menus", "panel_commit", "panel_conflicts", "panel_worktree", "panel_branches", "panel_stash", "panel_tags", "git_home".',
          },
          taskId: {
            type: 'string',
            description: 'Optional Workdesk card/task ID when navigating to "workdesk_task" or "workdesk_item".',
          },
          itemId: {
            type: 'string',
            description: 'Optional Workdesk finding/item ID when navigating to "workdesk_item".',
          },
          reason: {
            type: 'string',
            description: 'Brief reason or explanation for navigating, e.g. "跳转到工作台任务详情页"',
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
        'List all registered repositories/projects in Yggdrasil in a compact non-truncating inventory (`id`, `name`, `group`, `host`, `remote`, `dir`, plus `groupCounts` and `hostCounts`). Call this tool when listing projects or inspecting catalog metadata before proposing project grouping.',
      parameters: {
        type: 'object',
        properties: {
          group: {
            type: 'string',
            description: 'Optional group name filter (case-insensitive substring or exact group name).',
          },
          host: {
            type: 'string',
            description: 'Optional remote host or namespace filter.',
          },
        },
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
      description:
        'Read-only project grouping proposal tool (never mutates catalog directly; renders the interactive Checkbox + drag-and-drop grouping confirmation card below your reply). Pass `proposedMoves` computed from `list_projects` for any user-specified grouping rule, or omit `proposedMoves` for baseline catalog grouping.',
      parameters: {
        type: 'object',
        properties: {
          sourceGroup: {
            type: 'string',
            description: 'Optional group name to analyze (e.g. "个人项目"). If omitted, analyzes all projects.',
          },
          proposedMoves: {
            type: 'array',
            description:
              'Optional custom grouping proposal moves computed from `list_projects` to present directly in the interactive Checkbox confirmation card without mutating yet.',
            items: {
              type: 'object',
              properties: {
                projectId: { type: 'string', description: 'Exact project `id` from `list_projects`.' },
                targetGroup: { type: 'string', description: 'Destination group folder name.' },
                reason: { type: 'string', description: 'Short explanation for this group assignment.' },
              },
              required: ['projectId', 'targetGroup'],
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_project_grouping',
      description:
        'Apply the approved project grouping plan by updating Yggdrasil catalog group metadata only (creates target folders and reassigns project groups; NEVER moves or renames physical directories on disk).',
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
  DELTA_SNAPSHOT_TOOL_DEFINITION,
  ...MR_APPROVAL_AGENT_TOOLS,
  ...MR_COMMENT_AGENT_TOOLS,
  ...QUICK_MR_AGENT_TOOLS,
  ...REMOTE_REPO_AGENT_TOOLS,
  ...ROLLBACK_AGENT_TOOLS,
  ...WORKDESK_AGENT_TOOLS,
  ...CROSS_SCOPE_AGENT_TOOLS,
  ...WORKSPACE_CONTRACT_AGENT_TOOLS,
  TOOL_DISCOVER_DEFINITION,
]

export { buildMcpToolDefinitions, type ToolExecutionResponse }

/**
 * Executes a tool called by the LLM.
 */
export async function executeAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  repo?: string,
  traceId?: string,
  options?: {
    permissionMode?: AgentPermissionMode
    permissionConfig?: AgentRuntimePermissionConfig
    approved?: boolean
    signal?: AbortSignal
    onBatchProgress?: (progress: WorkdeskBatchProgressSnapshot) => void
  }
): Promise<ToolExecutionResponse> {
  const clientHandled = await executeClientOrMcpTool(toolName, args, traceId)
  if (clientHandled) {
    return clientHandled
  }
  if (toolName === TOOL_DISCOVER_NAME) {
    return executeClientDiscoverTools(args, AGENT_GIT_TOOLS, buildMcpToolDefinitions, repo)
  }

  if (getDriverMode() !== 'local') return { ok: false, result: 'This Git tool requires the local runtime.' }

  if (toolName === 'execute_workdesk_batch' && args.dryRun !== true && options?.approved === true && options.onBatchProgress) {
    try {
      const res = await fetch('/api/git/workdesk/batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(traceId ? { 'X-Trace-Id': traceId } : {}),
        },
        signal: options.signal,
        body: JSON.stringify({ ...args, stream: true }),
      })
      if (res.ok && res.body) {
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''
        let finalReport: WorkdeskBatchExecutionReport | null = null
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const lines = buf.split('\n')
          buf = lines.pop() ?? ''
          for (const line of lines) {
            const clean = line.trim()
            if (!clean) continue
            try {
              const evt = JSON.parse(clean) as { type?: string; progress?: WorkdeskBatchProgressSnapshot; report?: WorkdeskBatchExecutionReport; error?: string }
              if (evt.type === 'progress' && evt.progress) options.onBatchProgress(evt.progress)
              else if (evt.type === 'done' && evt.report) finalReport = evt.report
              else if (evt.type === 'error' && evt.error) return { ok: false, result: evt.error }
            } catch {
              // Ignore partial NDJSON frame
            }
          }
        }
        if (finalReport) {
          const { workdeskEngine } = await import('@/lib/workdesk/engine')
          const scenarioId =
            finalReport.operation === 'clean_merged_branch' || args.taskId === 'clean-merged-branches'
              ? 'clean-merged-branch'
              : finalReport.operation === 'clean_stale_stash' || args.taskId === 'clean-stale-stashes'
                ? 'clean-stale-stash'
                : 'default-branch-sync'
          const resolvedItems = finalReport.succeededItems.filter((it) => Boolean(it.repoId)).map((it) => ({ repoId: it.repoId, branch: it.branch }))
          if (resolvedItems.length > 0) workdeskEngine.markBatchItemsResolved(scenarioId, resolvedItems)
          const autoIgnoredItems = (finalReport.unresolvedItems ?? []).filter((it) => it.autoIgnored === true && Boolean(it.repoId))
          if (autoIgnoredItems.length > 0) {
            const { addIgnoredWorkdeskTargets } = await import('@/lib/workdesk/ignored-targets')
            addIgnoredWorkdeskTargets(
              autoIgnoredItems.map((it) => ({
                taskId: finalReport.taskId || String(args.taskId || 'sync-default-branches'),
                repoId: it.repoId,
                repoAlias: it.repoAlias,
                markState: 'invalid' as const,
                markedBy: 'program' as const,
                reason: it.reasonMessage,
                auto: true,
              }))
            )
            workdeskEngine.markBatchItemsIgnored(
              scenarioId,
              autoIgnoredItems.map((it) => ({ repoId: it.repoId, branch: it.branch }))
            )
          }
          return { ok: true, result: finalReport }
        }
      }
    } catch (err) {
      if (options.signal?.aborted) {
        return { ok: false, result: '批处理任务已被手动取消' }
      }
      const msg = err instanceof Error ? err.message : 'Batch execution error'
      return { ok: false, result: msg }
    }
  }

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
    if (typeof window !== 'undefined' && (toolName === 'yggit_approve_merge_request' || toolName === 'yggit_post_mr_comment' || toolName === QUICK_MR_UPSERT_TOOL)) {
      clearMrClientCache(repo)
      window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
    }
    if (typeof window !== 'undefined' && toolName === 'execute_workdesk_batch' && data?.dryRun !== true && Array.isArray(data?.succeededItems)) {
      const { workdeskEngine } = await import('@/lib/workdesk/engine')
      const scenarioId =
        data?.operation === 'clean_merged_branch' || args.taskId === 'clean-merged-branches'
          ? 'clean-merged-branch'
          : data?.operation === 'clean_stale_stash' || args.taskId === 'clean-stale-stashes'
            ? 'clean-stale-stash'
            : 'default-branch-sync'
      const resolvedItems = (data.succeededItems as Array<{ repoId?: unknown; branch?: unknown }>)
        .filter((item): item is { repoId: string; branch?: unknown } => typeof item?.repoId === 'string' && Boolean(item.repoId))
        .map((item) => ({ repoId: item.repoId, branch: typeof item.branch === 'string' ? item.branch : undefined }))
      workdeskEngine.markBatchItemsResolved(scenarioId, resolvedItems)
    }
    if (typeof window !== 'undefined' && toolName === 'yggit_mark_workdesk_project_state' && Array.isArray(data?.updatedRepos)) {
      const { workdeskEngine } = await import('@/lib/workdesk/engine')
      const state = data.state === 'active' || data.state === 'invalid' || data.state === 'ignored' ? data.state : 'ignored'
      const taskId = typeof data.taskId === 'string' ? data.taskId : String(args.taskId || '')
      const reason = typeof data.reason === 'string' ? data.reason : undefined
      for (const repoEntry of data.updatedRepos as Array<{ repoId?: unknown; repoAlias?: unknown }>) {
        if (typeof repoEntry?.repoId !== 'string' || !repoEntry.repoId) continue
        await workdeskEngine.setProjectMark({
          taskId,
          repoId: repoEntry.repoId,
          repoAlias: typeof repoEntry.repoAlias === 'string' ? repoEntry.repoAlias : undefined,
          state,
          markedBy: 'agent',
          reason,
        })
      }
    }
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
