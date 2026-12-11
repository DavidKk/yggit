import { getActiveAgentProject } from '@/lib/git/active-agent-project'
import { getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import { makeShareUrl } from '@/lib/git/resolver'
import { driverModeFromPathname, extractRepoSlugFromPathname, persistDriverModeCookie, withDriverModePath } from '@/lib/git/route-mode'
import { tNow } from '@/lib/i18n/current'

import { extractSpotlightSnapshotFromToolResult } from './agent-message-spotlight'
import { BRANCH_AUDIT_CAPABILITY, BRANCH_AUDIT_TOOL_NAME, requiresLocalBranchAudit, validBranchAuditInput } from './branch-audit-capability'
import { readBranchAuditReport } from './branch-audit-report'
import type { AgentApprovalDecision, ClientServerPendingApproval } from './local-server-sync'
import { branchAuditProjectValue, branchAuditRepoKey, registeredBranchAuditCheckout } from './page-capabilities'
import { assessTransactionBatch, normalizeRuntimePermissionConfig, readAgentPermissionConfig } from './permissions'
import { executeTurnToolWithApproval } from './turn-tool-executor'
import type { AgentCapabilityProject, AgentChatMessage, AgentPersistedSuggestionCard } from './types'

function gitProjectPath(target: AgentCapabilityProject) {
  if (target.route) return target.route
  const slug = target.mode === 'local' ? `l_${target.id}` : target.id
  return withDriverModePath(`/git/${encodeURIComponent(slug)}`, target.mode)
}

function normalizeRemoteKey(url: string | undefined): string {
  if (!url) return ''
  return url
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

export async function waitForBranchAuditTool(target: AgentCapabilityProject, remoteUrl: string, navigate: (path: string) => void, timeoutMs = 20_000) {
  const source = window.location.pathname
  const sourceProject = getActiveAgentProject()
  const destination = gitProjectPath(target)
  const deadline = Date.now() + timeoutMs
  let arrived = false
  const destinationSlug = extractRepoSlugFromPathname(destination.split('?')[0])
  const expectedSlug = (url?: string) => extractRepoSlugFromPathname(makeShareUrl(target.checkout || url || target.name, { mode: target.mode, remoteUrl: url }).split('?')[0])
  const canonicalSlug = expectedSlug(remoteUrl || target.remoteUrl || undefined)
  let observedDestinationSlug = ''
  const targetRemoteKey = normalizeRemoteKey(remoteUrl || target.remoteUrl)
  navigate(destination)
  while (Date.now() < deadline) {
    const active = getActiveAgentProject()
    const path = window.location.pathname
    const matchesProject = Boolean(
      active &&
      active.mode === target.mode &&
      (target.checkout
        ? active.repo === target.checkout
        : Boolean(active.repo) && (!targetRemoteKey || !active.remoteUrl || normalizeRemoteKey(active.remoteUrl) === targetRemoteKey))
    )
    const slug = extractRepoSlugFromPathname(path)
    const atDestination =
      driverModeFromPathname(path) === target.mode &&
      (!destinationSlug ||
        slug === destinationSlug ||
        slug === canonicalSlug ||
        Boolean(observedDestinationSlug && slug === observedDestinationSlug) ||
        (matchesProject && slug === expectedSlug(active?.remoteUrl)))
    if (atDestination) {
      arrived = true
      if (active && !matchesProject && (active.repo !== sourceProject?.repo || active.mode !== sourceProject?.mode)) return null
      if (matchesProject && active) {
        observedDestinationSlug = slug
        const resolvedCheckout = active.repo
        const tool = active.tools.find((candidate) => candidate.name === BRANCH_AUDIT_TOOL_NAME && candidate.annotations?.readOnlyHint === true)
        if (tool && active.isActive()) {
          return {
            tool,
            repo: resolvedCheckout,
            isCurrent: () => {
              const current = getActiveAgentProject()
              const currentPath = window.location.pathname
              const currentSlug = extractRepoSlugFromPathname(currentPath)
              return (
                active.isActive() &&
                current?.repo === resolvedCheckout &&
                current.mode === target.mode &&
                current.tools.includes(tool) &&
                driverModeFromPathname(currentPath) === target.mode &&
                (!destinationSlug || [destinationSlug, canonicalSlug, observedDestinationSlug, expectedSlug(current.remoteUrl)].includes(currentSlug))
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
    const sourceMode = driverModeFromPathname(window.location.pathname)
    const canSwitchEdgeToLocal = action.allowModeSwitch === true && target.mode === 'local' && sourceMode === 'edge' && requiresLocalBranchAudit(args)
    if (
      (target.mode !== 'local' && target.mode !== 'edge') ||
      (!canSwitchEdgeToLocal && sourceMode !== target.mode) ||
      !validBranchAuditInput(args) ||
      args.reusePreviousFilters === true ||
      (requiresLocalBranchAudit(args) && target.mode !== 'local') ||
      driverModeFromPathname(gitProjectPath(target)) !== target.mode
    ) {
      fail(tNow('gitAgent.branchAudit.failed'))
      return
    }
    const source = window.location.href
    let project = !canSwitchEdgeToLocal
      ? (await getGitDriver(target.mode).getProjects()).projects.find((item) => item.id === target.id && registeredBranchAuditCheckout(target.mode, item) === target.checkout)
      : undefined
    if (!canSwitchEdgeToLocal && !project) {
      fail(tNow('gitAgent.branchAudit.projectUnavailable'))
      return
    }
    if (canSwitchEdgeToLocal && window.location.href === source) {
      persistDriverModeCookie(target.mode)
    }
    const destination = window.location.href === source ? await waitForBranchAuditTool(target, project?.httpsUrl || target.remoteUrl || '', navigate) : null
    if (!destination) {
      if (canSwitchEdgeToLocal && driverModeFromPathname(window.location.pathname) === sourceMode) {
        persistDriverModeCookie(sourceMode)
      }
      fail(tNow('gitAgent.branchAudit.navigationFailed'))
      return
    }
    if (canSwitchEdgeToLocal) {
      const catalog = await getGitDriver(target.mode).getProjects()
      project = catalog.projects.find((item) => {
        const checkout = registeredBranchAuditCheckout(target.mode, item)
        if (!checkout) return false
        return target.checkout ? item.id === target.id && checkout === target.checkout : checkout === destination.repo
      })
      if (!project) {
        fail(tNow('gitAgent.branchAudit.projectUnavailable'))
        return
      }
    }
    const resolvedProject = project!
    const resolvedCheckout = registeredBranchAuditCheckout(target.mode, resolvedProject) || target.checkout || destination.repo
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
    const snapshot = result.ok ? extractSpotlightSnapshotFromToolResult({ result: result.result }) : {}
    updateMessage((original) => ({
      ...original,
      content: `${tNow('gitAgent.branchAudit.resultProject', { project: resolvedProject.name })}\n\n${report.content}`,
      branchAuditFilters: report.filters,
      branchAuditRepo: branchAuditRepoKey(target.mode, resolvedCheckout),
      ...(snapshot.spotlightTargets ? { spotlightTargets: snapshot.spotlightTargets } : {}),
      ...(snapshot.sidebarSpotlightTargets ? { sidebarSpotlightTargets: snapshot.sidebarSpotlightTargets } : {}),
      ...((snapshot.spotlightTargets || snapshot.sidebarSpotlightTargets) && resolvedCheckout ? { spotlightRepo: resolvedCheckout } : {}),
      suggestionCard: { ...card, status: 'triggered', triggeredActionId: actionId, reason: undefined },
    }))
    notify.success(tNow('gitAgent.branchAudit.resultSaved'))
  } catch {
    fail(tNow('gitAgent.branchAudit.failed'))
  } finally {
    running.delete(card.id)
  }
}
