import { getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import type { GitProjectView } from '@/lib/git/types'
import { tNow } from '@/lib/i18n/current'

import { BRANCH_AUDIT_CAPABILITY, BRANCH_AUDIT_TOOL_NAME, requiresLocalBranchAudit, validBranchAuditInput } from './branch-audit-capability'
import { resolveBranchAuditArguments } from './branch-audit-report'
import { createAgentRunId } from './chat-storage'
import type { ToolExecutionResponse } from './tools'
import type { AgentCapabilityProject, AgentChatMessage, AgentPersistedSuggestionCard, AgentToolDefinition } from './types'

const projectIdSchema = {
  type: 'string',
  minLength: 1,
  maxLength: 256,
  description: 'Optional registered project ID from list_projects or exact project name when the user names it. Omit if the repository is unknown.',
}

export function branchAuditCapabilityDefinition(hasLiveTool: boolean, mode: GitDriverMode): AgentToolDefinition {
  return {
    type: 'function',
    function: {
      name: BRANCH_AUDIT_CAPABILITY.name,
      description:
        `${BRANCH_AUDIT_CAPABILITY.description} ` +
        (hasLiveTool
          ? `The current Git repository is available${mode === 'edge' ? ' for filters that do not require merge ancestry' : ''}. Omit projectId when querying the active repository. `
          : 'Available on a Git repository page. This page has no mounted branch audit tool. Use this capability for branch queries even with a single filter. ') +
        (mode === 'edge' ? 'Merge ancestry filters require the Local Git workspace. ' : '') +
        'For a different or unbound repository, call this tool with the full filters to offer a click-to-query card. If the repository is unknown, omit projectId so the user can choose. Do not navigate separately to fulfill a query. An awaiting_project result is a pending action, not branch data.',
      parameters: {
        ...BRANCH_AUDIT_CAPABILITY.inputSchema,
        properties: {
          ...BRANCH_AUDIT_CAPABILITY.inputSchema.properties,
          prefix: { ...BRANCH_AUDIT_CAPABILITY.inputSchema.properties.prefix, description: 'Literal branch prefix, e.g. "merge/" for branches under merge/.' },
          projectId: projectIdSchema,
        },
      },
    },
  }
}

export function branchAuditRepoKey(mode: GitDriverMode, repo: string): string {
  return `${mode}:${repo}`
}

export function registeredBranchAuditCheckout(mode: GitDriverMode, project: GitProjectView): string | undefined {
  if (!project.id || !project.localPath || (mode === 'edge' && !project.authorized)) return undefined
  return mode === 'local' ? project.canonicalLocalPath || project.localPath : project.localPath
}

export async function listBranchAuditProjects(mode: GitDriverMode): Promise<AgentCapabilityProject[]> {
  const catalog = await getGitDriver(mode)
    .getProjects()
    .catch(() => null)
  return (catalog?.projects ?? []).flatMap((project) => {
    const checkout = registeredBranchAuditCheckout(mode, project)
    return checkout ? [{ id: project.id, name: project.name, mode, checkout }] : []
  })
}

export function branchAuditProjectValue(project: AgentCapabilityProject): string {
  return `${project.mode}:${project.id}`
}

export async function planBranchAudit(params: {
  args: Record<string, unknown>
  mode: GitDriverMode
  repo: string
  history: AgentChatMessage[]
  hasLiveTool?: boolean
}): Promise<{ response: ToolExecutionResponse; card?: AgentPersistedSuggestionCard } | { liveArgs: Record<string, unknown> }> {
  const { projectId, ...args } = params.args
  if (!validBranchAuditInput(args) || (projectId !== undefined && (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 256))) {
    return { response: { ok: false, result: { status: 'invalid_arguments' } } }
  }
  const requiresLocal = {
    response: { ok: false, result: { status: 'requires_local_workspace', message: 'Ask the user to switch to the Local workspace to query merge ancestry.' } },
  }
  if (params.mode === 'edge' && requiresLocalBranchAudit(args)) return requiresLocal
  const projects = await listBranchAuditProjects(params.mode)
  const previous =
    args.reusePreviousFilters === true && !projectId && !params.repo ? [...params.history].reverse().find((message) => message.branchAuditRepo)?.branchAuditRepo : undefined
  const reference = projectId ?? params.repo
  const exactIds = reference ? projects.filter((project) => project.id === reference || project.checkout === reference) : []
  const matches = previous
    ? projects.filter((project) => branchAuditRepoKey(project.mode, project.checkout) === previous)
    : exactIds.length || !reference
      ? exactIds
      : projects.filter((project) => project.name === reference)
  const target = matches.length === 1 ? matches[0] : undefined
  const resolved = target ? resolveBranchAuditArguments(args, params.history, branchAuditRepoKey(target.mode, target.checkout)) : args
  if (resolved.reusePreviousFilters === true) return { response: { ok: false, result: { status: 'previous_audit_unavailable', message: 'Provide the full audit filters.' } } }
  if (params.mode === 'edge' && requiresLocalBranchAudit(resolved)) return requiresLocal
  const candidates = reference || previous ? matches : projects
  if (!candidates.length) {
    return {
      response: {
        ok: false,
        result: {
          status: reference ? 'project_unavailable' : 'no_eligible_projects',
          message: 'An accessible, registered Git checkout is required. Use list_projects to verify an explicit project ID.',
        },
      },
    }
  }
  if (target && params.hasLiveTool && target.checkout === params.repo) {
    return { liveArgs: resolved }
  }
  const label = target ? tNow('gitAgent.branchAudit.openProject', { project: target.name }) : tNow('gitAgent.branchAudit.chooseProject')
  return {
    response: { ok: true, result: { status: 'awaiting_project', page: BRANCH_AUDIT_CAPABILITY.page, projectId: target?.id } },
    card: {
      id: `branch-audit-${createAgentRunId()}`,
      title: tNow('gitAgent.branchAudit.cardTitle'),
      actions: [
        {
          id: 'open-branch-audit',
          kind: 'open_page_capability',
          label,
          pageCapability: { page: BRANCH_AUDIT_CAPABILITY.page, capability: BRANCH_AUDIT_TOOL_NAME, args: resolved, projects: candidates, requiresSelection: !target },
        },
      ],
      status: 'active',
      createdAt: Date.now(),
    },
  }
}
