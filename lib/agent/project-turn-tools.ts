import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { getDriverMode, type GitDriverMode } from '@/lib/git/driver'
import { repoLogCacheKey } from '@/lib/git/log-view-cache'
import { remoteIdentity } from '@/lib/git/project-access'
import { getLivePageTools } from '@/lib/mcp/live-page-tools'

import { BRANCH_AUDIT_TOOL_NAME } from './branch-audit-capability'
import { branchAuditCapabilityDefinition } from './page-capabilities'
import { type AgentWorkspaceScope, filterToolsForWorkspaceScope } from './tool-scope'
import { AGENT_GIT_TOOLS, executeAgentTool, type ToolExecutionResponse } from './tools'
import type { AgentToolDefinition } from './types'

const applicationTools = new Set([
  'open_project',
  'list_projects',
  'navigate_ui',
  'set_ui_theme',
  'analyze_project_groups',
  'apply_project_grouping',
  'spotlight_commits',
  'inspect_code_issue',
  'list_workdesk_tasks',
  'get_workdesk_task',
  'get_task_results',
  'execute_workdesk_batch',
  'check_repo_operability',
  'yggit_inspect_remote_repo',
  'yggit_discover_tools',
  'list_recent_episodes',
  'inspect_episode',
])

function matchesRequestedRepo(active: NonNullable<ReturnType<typeof getActiveAgentProject>>, requestedRepo: string): boolean {
  if (!requestedRepo) return true
  if (repoLogCacheKey(active.repo) === repoLogCacheKey(requestedRepo)) return true
  const trimmed = requestedRepo
    .trim()
    .replace(/\.git$/i, '')
    .replace(/^\/+/, '')
  if (active.remoteKey && active.remoteKey === trimmed) return true
  if (active.remoteUrl) {
    const activeIdentity = remoteIdentity(active.remoteUrl)
    const reqIdentity = remoteIdentity(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
    if (activeIdentity && (activeIdentity === reqIdentity || activeIdentity === trimmed)) return true
  }
  return false
}

export function projectTurnTools(mode: GitDriverMode, requestedRepo: string, isCli: boolean, workspaceScope?: AgentWorkspaceScope) {
  const active = getActiveAgentProject()
  const project = active?.mode === mode && matchesRequestedRepo(active, requestedRepo) ? active : null
  const localReads = Boolean(project?.cwd && !isCli)
  const activeTools = new Map(project?.tools.map((tool) => [tool.name, tool]))
  for (const liveTool of getLivePageTools()) {
    if (!activeTools.has(liveTool.name)) {
      activeTools.set(liveTool.name, liveTool)
    }
  }
  const projectTools = activeTools
  const hasBranchAudit = Boolean(project?.tools.some((tool) => tool.name === BRANCH_AUDIT_TOOL_NAME))
  const repo = project?.repo || requestedRepo
  const definitions: AgentToolDefinition[] = AGENT_GIT_TOOLS.filter(({ function: { name } }) => {
    if (name === 'run_git_command') return mode === 'local' && localReads
    return applicationTools.has(name) || (localReads && name !== 'focus_branch')
  })
  for (const tool of projectTools.values()) {
    if (tool.name === BRANCH_AUDIT_TOOL_NAME && !isCli) continue
    if (tool.name === 'yggit_cleanup_branches' && !project?.tools.includes(tool)) continue
    definitions.push({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema as AgentToolDefinition['function']['parameters'],
      },
    })
  }
  if (!isCli && !(workspaceScope === 'workdesk' && !repo)) {
    definitions.push(branchAuditCapabilityDefinition(hasBranchAudit, mode))
  }
  const scopedDefinitions = filterToolsForWorkspaceScope(definitions, { workspaceScope, repo })

  function resolveLiveProject() {
    if (getDriverMode() !== mode) return null
    if (project?.isActive()) return project
    if (!project) return undefined
    const latest = getActiveAgentProject()
    if (latest && latest.mode === mode && matchesRequestedRepo(latest, repo)) {
      return latest
    }
    return null
  }

  function isActive() {
    const live = resolveLiveProject()
    return live !== null
  }

  async function execute(
    name: string,
    args: Record<string, unknown>,
    traceId: string,
    allowed: Set<string>,
    options?: Parameters<typeof executeAgentTool>[4]
  ): Promise<ToolExecutionResponse> {
    if (!allowed.has(name)) return { ok: false, result: 'This tool is unavailable in the current session.' }
    const live = resolveLiveProject()
    if (!applicationTools.has(name) && live === null) return { ok: false, result: 'The active Git project changed. Start a new request in the current project.' }
    const activeTools = new Map((live && live !== project ? live.tools : Array.from(projectTools.values())).map((tool) => [tool.name, tool]))
    for (const liveTool of getLivePageTools()) {
      if (!activeTools.has(liveTool.name)) {
        activeTools.set(liveTool.name, liveTool)
      }
    }
    const pageTool = activeTools.get(name)
    const activeProject = getActiveAgentProject()
    if (
      (name === BRANCH_AUDIT_TOOL_NAME || name === 'yggit_cleanup_branches') &&
      (!live?.tools.some((tool) => tool === pageTool) || !activeProject || !matchesRequestedRepo(activeProject, repo))
    ) {
      return { ok: false, result: 'Open the matching Git project before using this branch tool.' }
    }
    if (!pageTool) {
      const response = await executeAgentTool(name, args, repo, traceId, options)
      const refreshFn = live?.refresh ?? project?.refresh
      if (name === 'sync_branch' && response.ok && refreshFn) {
        await refreshFn(isActive).catch(() => undefined)
      }
      return response
    }
    const result = await pageTool.execute(args)
    return { ok: !(result && typeof result === 'object' && 'ok' in result && result.ok === false), result }
  }

  return { cwd: project?.cwd, definitions: scopedDefinitions, execute, hasBranchAudit, isActive, repo }
}
