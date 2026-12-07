import { getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import { makeShareUrl } from '@/lib/git/resolver'
import { stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'
import type { GitProjectView } from '@/lib/git/types'
import { tNow } from '@/lib/i18n/current'

import { BRANCH_AUDIT_CAPABILITY, BRANCH_AUDIT_TOOL_NAME, requiresLocalBranchAudit, validBranchAuditInput } from './branch-audit-capability'
import { resolveBranchAuditArguments } from './branch-audit-report'
import { coerceBranchFilterKeywordTypos } from './branch-pattern-matcher'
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
          ? 'The current Git repository is available for all filters including merge ancestry (mergedInto / notMergedInto). Omit projectId when querying the active repository. '
          : 'Available on a Git repository page. This page has no mounted branch audit tool. Use this capability for branch queries even with a single filter. ') +
        (mode === 'edge' && !hasLiveTool ? 'Merge ancestry filters require a mounted folder or the Local Git workspace. ' : '') +
        'For a different or unbound repository, call this tool with the full filters to offer a click-to-query card. If the repository is unknown, omit projectId so the user can choose. Do not navigate separately to fulfill a query. An awaiting_project result is a pending action, not branch data.',
      parameters: {
        ...BRANCH_AUDIT_CAPABILITY.inputSchema,
        properties: {
          ...BRANCH_AUDIT_CAPABILITY.inputSchema.properties,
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

function normalizeRepoIdentity(raw: string | undefined): string {
  if (!raw) return ''
  return raw
    .trim()
    .replace(/^remote:/i, '')
    .replace(/^https?:\/\//i, '')
    .replace(/^ssh:\/\//i, '')
    .replace(/^git@/i, '')
    .replace(':', '/')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
    .toLowerCase()
}

function buildDeferredLocalRoute(edgeRepo: string, remoteUrl?: string): string {
  if (typeof window !== 'undefined') {
    const logicalPath = stripLocalPrefix(window.location.pathname)
    if (logicalPath.startsWith('/git/') && !logicalPath.startsWith('/git/edge_')) {
      return withDriverModePath(`${logicalPath}${window.location.search}`, 'local')
    }
  }
  const sourceRef = remoteUrl || edgeRepo
  if (sourceRef && !sourceRef.startsWith('edge_')) {
    return makeShareUrl(sourceRef, { mode: 'local', remoteUrl })
  }
  return '/local/git'
}

async function planEdgeToLocalBranchAudit(params: {
  args: Record<string, unknown>
  projectId?: string
  edgeRepo: string
}): Promise<{ response: ToolExecutionResponse; card: AgentPersistedSuggestionCard } | null> {
  const edgeCatalog = params.edgeRepo
    ? await getGitDriver('edge')
        .getProjects()
        .catch(() => null)
    : null
  const activeEdgeProject = (edgeCatalog?.projects ?? []).find(
    (p) =>
      p.id === params.edgeRepo ||
      p.localPath === params.edgeRepo ||
      p.canonicalLocalPath === params.edgeRepo ||
      p.name === params.edgeRepo ||
      normalizeRepoIdentity(p.httpsUrl) === normalizeRepoIdentity(params.edgeRepo)
  )

  const targetRef = params.projectId?.trim() || ''
  const edgeIdentity = normalizeRepoIdentity(activeEdgeProject?.httpsUrl || params.edgeRepo)
  const edgeName = (activeEdgeProject?.name || params.edgeRepo.split('/').pop() || '').trim()

  const localCatalog = await getGitDriver('local')
    .getProjects()
    .catch(() => null)
  const localEntries = (localCatalog?.projects ?? []).flatMap((project) => {
    const checkout = registeredBranchAuditCheckout('local', project)
    return checkout ? [{ project, capability: { id: project.id, name: project.name, mode: 'local' as const, checkout } }] : []
  })

  let projects: AgentCapabilityProject[] = []
  if (localEntries.length > 0) {
    let matched = targetRef
      ? localEntries.filter(
          ({ project, capability }) => capability.id === targetRef || capability.checkout === targetRef || capability.name === targetRef || project.localPath === targetRef
        )
      : []
    if (matched.length === 0 && edgeIdentity) {
      matched = localEntries.filter(({ project }) => normalizeRepoIdentity(project.httpsUrl) === edgeIdentity)
    }
    if (matched.length === 0 && edgeName) {
      matched = localEntries.filter(({ capability }) => capability.name.toLowerCase() === edgeName.toLowerCase())
    }
    if (matched.length === 0) return null
    projects = matched.map(({ capability }) => capability)
  } else if (activeEdgeProject || params.edgeRepo || targetRef) {
    // Edge runtime isolates `/api/git/projects` behind Local-runtime guard; defer exact Local checkout lookup until after switching to `/local/...`.
    const remoteUrl = activeEdgeProject?.httpsUrl || (/^https?:\/\//i.test(params.edgeRepo) ? params.edgeRepo : undefined)
    const deferredName = edgeName || targetRef || 'Local'
    projects = [
      {
        id: activeEdgeProject?.id || targetRef || 'local-target',
        name: deferredName,
        mode: 'local',
        checkout: '',
        route: buildDeferredLocalRoute(params.edgeRepo, remoteUrl),
        ...(remoteUrl ? { remoteUrl } : {}),
      },
    ]
  } else {
    return null
  }

  const target = projects.length === 1 ? projects[0] : undefined
  const label = target ? tNow('gitAgent.branchAudit.switchToLocalProject', { project: target.name }) : tNow('gitAgent.branchAudit.chooseLocalProject')
  return {
    response: { ok: true, result: { status: 'awaiting_project', page: BRANCH_AUDIT_CAPABILITY.page, projectId: target?.id, targetMode: 'local' } },
    card: {
      id: `branch-audit-${createAgentRunId()}`,
      title: tNow('gitAgent.branchAudit.switchToLocalCardTitle'),
      reason: tNow('gitAgent.branchAudit.switchToLocalCardReason'),
      actions: [
        {
          id: 'open-branch-audit',
          kind: 'open_page_capability',
          label,
          tone: 'primary',
          pageCapability: {
            page: BRANCH_AUDIT_CAPABILITY.page,
            capability: BRANCH_AUDIT_TOOL_NAME,
            args: params.args,
            projects,
            requiresSelection: !target,
            allowModeSwitch: true,
          },
        },
      ],
      status: 'active',
      createdAt: Date.now(),
    },
  }
}

export async function planBranchAudit(params: {
  args: Record<string, unknown>
  mode: GitDriverMode
  repo: string
  history: AgentChatMessage[]
  hasLiveTool?: boolean
}): Promise<{ response: ToolExecutionResponse; card?: AgentPersistedSuggestionCard } | { liveArgs: Record<string, unknown> }> {
  const { projectId, ...rawArgs } = params.args
  const args = coerceBranchFilterKeywordTypos(rawArgs)
  if (!validBranchAuditInput(args) || (projectId !== undefined && (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 256))) {
    return { response: { ok: false, result: { status: 'invalid_arguments' } } }
  }
  const requiresLocal = {
    response: { ok: false, result: { status: 'requires_local_workspace', message: 'Ask the user to switch to the Local workspace to query merge ancestry.' } },
  }
  if (params.mode === 'edge' && !params.hasLiveTool && requiresLocalBranchAudit(args)) {
    if (!params.repo && !projectId) return requiresLocal
    const handoff = await planEdgeToLocalBranchAudit({
      args,
      projectId: typeof projectId === 'string' ? projectId : undefined,
      edgeRepo: params.repo,
    })
    return handoff ?? requiresLocal
  }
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
  if (params.mode === 'edge' && !params.hasLiveTool && requiresLocalBranchAudit(resolved)) {
    if (!params.repo && !projectId) return requiresLocal
    const handoff = await planEdgeToLocalBranchAudit({
      args: resolved,
      projectId: typeof projectId === 'string' ? projectId : undefined,
      edgeRepo: params.repo,
    })
    return handoff ?? requiresLocal
  }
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
