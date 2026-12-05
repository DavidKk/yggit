import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import { makeShareUrl } from '@/lib/git/resolver'
import { driverModeFromPathname, extractRepoSlugFromPathname, withDriverModePath } from '@/lib/git/route-mode'
import { tNow } from '@/lib/i18n/current'

import { BRANCH_AUDIT_CAPABILITY, BRANCH_AUDIT_TOOL_NAME, requiresLocalBranchAudit, validBranchAuditInput } from './branch-audit-capability'
import { readBranchAuditReport } from './branch-audit-report'
import type { AgentApprovalDecision, ClientServerPendingApproval } from './local-server-sync'
import { branchAuditProjectValue, branchAuditRepoKey, registeredBranchAuditCheckout } from './page-capabilities'
import { assessTransactionBatch, normalizeRuntimePermissionConfig, readAgentPermissionConfig } from './permissions'
import { executeTurnToolWithApproval } from './turn-tool-executor'
import type { AgentCapabilityProject, AgentChatMessage, AgentPersistedSuggestionCard } from './types'

function gitProjectPath(target: AgentCapabilityProject) {
  const slug = target.mode === 'local' ? `l_${target.id}` : target.id
  return withDriverModePath(`/git/${encodeURIComponent(slug)}`, target.mode)
}

export async function waitForBranchAuditTool(target: AgentCapabilityProject, remoteUrl: string, navigate: (path: string) => void, timeoutMs = 20_000) {
  const source = window.location.pathname
  const sourceProject = getActiveAgentProject()
  const destination = gitProjectPath(target)
  const deadline = Date.now() + timeoutMs
  let arrived = false
  const destinationSlug = extractRepoSlugFromPathname(destination)
  const expectedSlug = (url?: string) => extractRepoSlugFromPathname(makeShareUrl(target.checkout, { mode: target.mode, remoteUrl: url }).split('?')[0])
  const canonicalSlug = expectedSlug(remoteUrl || undefined)
  let observedDestinationSlug = ''
  navigate(destination)
  while (Date.now() < deadline) {
    const active = getActiveAgentProject()
    const path = window.location.pathname
    const matchesProject = active?.repo === target.checkout && active.mode === target.mode
    const slug = extractRepoSlugFromPathname(path)
    const atDestination =
      driverModeFromPathname(path) === target.mode &&
      (slug === destinationSlug ||
        slug === canonicalSlug ||
        Boolean(observedDestinationSlug && slug === observedDestinationSlug) ||
        (matchesProject && slug === expectedSlug(active.remoteUrl)))
    if (atDestination) {
      arrived = true
      if (active && !matchesProject && (active.repo !== sourceProject?.repo || active.mode !== sourceProject?.mode)) return null
      if (matchesProject) {
        observedDestinationSlug = slug
        const tool = active.tools.find((candidate) => candidate.name === BRANCH_AUDIT_TOOL_NAME && candidate.annotations?.readOnlyHint === true)
        if (tool && active.isActive()) {
          return {
            tool,
            isCurrent: () => {
              const current = getActiveAgentProject()
              const currentPath = window.location.pathname
              const currentSlug = extractRepoSlugFromPathname(currentPath)
              return (
                active.isActive() &&
                current?.repo === target.checkout &&
                current.mode === target.mode &&
                current.tools.includes(tool) &&
                driverModeFromPathname(currentPath) === target.mode &&
                [destinationSlug, canonicalSlug, observedDestinationSlug, expectedSlug(current.remoteUrl)].includes(currentSlug)
              )
            },
          }
        }
      }
    } else if (arrived || path !== source) {
      return null
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 50))
  }
  return null
}

async function readTargetPermissions(mode: GitDriverMode) {
  if (mode === 'edge') return readAgentPermissionConfig(mode)
  try {
    const response = await fetch('/api/git/agent/permissions', { cache: 'no-store' })
    if (!response.ok) return null
    const payload = await response.json()
    const config = payload?.data?.config ?? payload?.config
    return config ? normalizeRuntimePermissionConfig(config) : null
  } catch {
    return null
  }
}

const running = new Set<string>()

export async function runPageCapabilityAction(params: {
  card: AgentPersistedSuggestionCard
  actionId: string
  projectValue?: string
  navigate: (path: string) => void
  requestApproval: (approval: ClientServerPendingApproval) => Promise<AgentApprovalDecision>
  updateMessage: (update: (message: AgentChatMessage) => AgentChatMessage) => void
  notify: { success: (message: string) => void; error: (message: string) => void }
}) {
  const { card, actionId, projectValue, navigate, requestApproval, updateMessage, notify } = params
  if (card.status !== 'active' || running.has(card.id)) return
  const action = card.actions.find((item) => item.id === actionId && item.kind === 'open_page_capability')?.pageCapability
  if (!action || action.page !== BRANCH_AUDIT_CAPABILITY.page || action.capability !== BRANCH_AUDIT_TOOL_NAME || !Array.isArray(action.projects)) return
  const target = projectValue
    ? action.projects.find((project) => branchAuditProjectValue(project) === projectValue)
    : !action.requiresSelection && action.projects.length === 1
      ? action.projects[0]
      : undefined
  if (!target) return
  const { args } = action
  const fail = (message: string) => {
    updateMessage((original) => ({ ...original, suggestionCard: { ...card, reason: message } }))
    notify.error(message)
  }
  running.add(card.id)
  try {
    if (
      (target.mode !== 'local' && target.mode !== 'edge') ||
      driverModeFromPathname(window.location.pathname) !== target.mode ||
      !validBranchAuditInput(args) ||
      args.reusePreviousFilters === true ||
      (requiresLocalBranchAudit(args) && target.mode !== 'local') ||
      driverModeFromPathname(gitProjectPath(target)) !== target.mode
    ) {
      fail(tNow('gitAgent.branchAudit.failed'))
      return
    }
    const source = window.location.href
    const catalog = await getGitDriver(target.mode).getProjects()
    const project = catalog.projects.find((item) => item.id === target.id && registeredBranchAuditCheckout(target.mode, item) === target.checkout)
    if (!project) {
      fail(tNow('gitAgent.branchAudit.projectUnavailable'))
      return
    }
    const destination = window.location.href === source ? await waitForBranchAuditTool(target, project.httpsUrl, navigate) : null
    if (!destination) {
      fail(tNow('gitAgent.branchAudit.navigationFailed'))
      return
    }
    const permissionConfig = await readTargetPermissions(target.mode)
    if (!destination.isCurrent() || !permissionConfig) {
      fail(tNow(destination.isCurrent() ? 'gitAgent.branchAudit.permissionBlocked' : 'gitAgent.branchAudit.navigationFailed'))
      return
    }
    const call = { toolName: BRANCH_AUDIT_TOOL_NAME, args }
    let failure = tNow('gitAgent.branchAudit.permissionBlocked')
    const result = await executeTurnToolWithApproval({
      toolName: call.toolName,
      parsedArgs: args,
      navigated: false,
      permissionConfig,
      requestApproval,
      executeTool: async () => {
        const currentPolicy = await readTargetPermissions(target.mode)
        if (!destination.isCurrent()) {
          failure = tNow('gitAgent.branchAudit.navigationFailed')
          return { ok: false, result: null }
        }
        if (!currentPolicy) return { ok: false, result: null }
        const latest = assessTransactionBatch([call], currentPolicy)
        const approval = assessTransactionBatch([call], permissionConfig)
        if (latest.hasBlockedOrDenied || (latest.requiresApproval && !approval.requiresApproval)) return { ok: false, result: null }
        failure = tNow('gitAgent.branchAudit.failed')
        if (!validBranchAuditInput(args, destination.tool.inputSchema)) return { ok: false, result: null }
        return { ok: true, result: await destination.tool.execute(args) }
      },
    })
    const report = result.ok ? readBranchAuditReport(result.result, tNow, args) : null
    if (!report) {
      fail(failure)
      return
    }
    updateMessage((original) => ({
      ...original,
      content: `${tNow('gitAgent.branchAudit.resultProject', { project: project.name })}\n\n${report.content}`,
      branchAuditFilters: report.filters,
      branchAuditRepo: branchAuditRepoKey(target.mode, target.checkout),
      suggestionCard: { ...card, status: 'triggered', triggeredActionId: actionId, reason: undefined },
    }))
    notify.success(tNow('gitAgent.branchAudit.resultSaved'))
  } catch {
    fail(tNow('gitAgent.branchAudit.failed'))
  } finally {
    running.delete(card.id)
  }
}
