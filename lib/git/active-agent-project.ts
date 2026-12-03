import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

import { type AgentProject, localGitDirectory } from './agent-project-tools'

type ActiveProject = {
  getProject: () => AgentProject | null
  tools: WebMcpToolDefinition[]
}

let active: ActiveProject | null = null

export function publishAgentProject(project: ActiveProject) {
  active = project
  return () => {
    if (active === project) active = null
  }
}

export function getActiveAgentProject() {
  const session = active
  const project = session?.getProject()
  if (!session || !project) return null
  return {
    repo: project.view.repo,
    remoteUrl: project.view.remoteUrl,
    remoteKey: project.view.remoteKey,
    mode: project.mode,
    cwd: localGitDirectory(project),
    tools: session.tools,
    refresh: project.refresh,
    isActive: () => active === session && Boolean(session.getProject()),
  }
}
