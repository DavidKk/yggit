import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { getDriverMode, type GitDriverMode } from '@/lib/git/driver'
import { repoLogCacheKey } from '@/lib/git/log-view-cache'

import { AGENT_GIT_TOOLS, executeAgentTool, type ToolExecutionResponse } from './tools'
import type { AgentToolDefinition } from './types'

const applicationTools = new Set(['open_project', 'list_projects', 'navigate_ui', 'set_ui_theme', 'analyze_project_groups', 'spotlight_commits', 'inspect_code_issue'])

export function projectTurnTools(mode: GitDriverMode, requestedRepo: string, isCli: boolean) {
  const active = getActiveAgentProject()
  const project = active?.mode === mode && (!requestedRepo || repoLogCacheKey(active.repo) === repoLogCacheKey(requestedRepo)) ? active : null
  const localReads = Boolean(project?.cwd && !isCli)
  const projectTools = new Map(project?.tools.map((tool) => [tool.name, tool]))
  const repo = project?.repo || requestedRepo
  const definitions: AgentToolDefinition[] = AGENT_GIT_TOOLS.filter(
    ({ function: { name } }) => applicationTools.has(name) || (localReads && name !== 'sync_branch' && name !== 'focus_branch' && name !== 'apply_project_grouping')
  )
  for (const tool of projectTools.values()) {
    definitions.push({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema as AgentToolDefinition['function']['parameters'],
      },
    })
  }

  function isActive() {
    return getDriverMode() === mode && (!project || project.isActive())
  }

  async function execute(name: string, args: Record<string, unknown>, traceId: string, allowed: Set<string>): Promise<ToolExecutionResponse> {
    if (!allowed.has(name)) return { ok: false, result: 'This tool is unavailable in the current session.' }
    if (!isActive()) return { ok: false, result: 'The active Git project changed. Start a new request in the current project.' }
    const pageTool = projectTools.get(name)
    if (!pageTool) return executeAgentTool(name, args, repo, traceId)
    const result = await pageTool.execute(args)
    return { ok: !(result && typeof result === 'object' && 'ok' in result && result.ok === false), result }
  }

  return { cwd: project?.cwd, definitions, execute, isActive, repo }
}
