import { BRANCH_AUDIT_CAPABILITY } from '@/lib/agent/branch-audit-capability'
import {
  BRANCH_CLEANUP_SELECTION,
  BRANCH_FILTER_INPUT_PROPERTIES,
  branchAuditFilters,
  type BranchCleanupArgs,
  branchCleanupCandidateId,
  branchCleanupKind,
  type BranchFilterCriteria,
  buildBranchSidebarAnnotations,
  describeBranchFilterCriteria,
  evaluateAndFilterBranches,
  parseBranchAuditCriteria,
  parseBranchFilterCriteria,
  summarizeAvailableBranchPrefixes,
} from '@/lib/agent/branch-audit-helper'
import { executeAgentTool } from '@/lib/agent/tools'
import { getGitDriver } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'
import { readGitUiPref, repoPrefKey } from '@/lib/git/ui-prefs'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'
import type { readBranchAuditRefs } from '@/services/git/branch-audit'

import type { SidebarToolSource } from './webmcp-tools'

export interface BranchAuditToolContext {
  view: GitLogView
  confirmCleanupBranches: (params: {
    repo: string
    kind: 'local' | 'remote' | 'all'
    count: number
    filterDesc: string
    previewNames: string[]
    approved: boolean
  }) => Promise<boolean>
  refreshAfterBranchAction: (isActive: () => boolean) => Promise<void>
}

async function readMergeFilteredRefs(source: SidebarToolSource, view: GitLogView, criteria: BranchFilterCriteria, refreshLocalRefs = false) {
  if (!refreshLocalRefs && !criteria.onlyMerged && !criteria.notMergedInto && !criteria.containsBranch) return { view }
  if (source === 'edge-mounted') {
    const edgeDriver = getGitDriver('edge') as {
      readBranchAuditRefs?: (opts: { repo: string; view: GitLogView; criteria: BranchFilterCriteria }) => Promise<{
        branches: GitLogView['branches']
        remotes: GitLogView['remotes']
        mergedIntoRef?: string
        notMergedIntoRef?: string
        containsBranchRef?: string
      } | null>
    }
    if (typeof edgeDriver.readBranchAuditRefs !== 'function') return null
    const refs = await edgeDriver.readBranchAuditRefs({ repo: view.repo, view, criteria }).catch(() => null)
    if (!refs || !Array.isArray(refs.branches) || !Array.isArray(refs.remotes)) return null
    return {
      view: { ...view, branches: refs.branches, remotes: refs.remotes },
      mergedIntoRef: refs.mergedIntoRef,
      notMergedIntoRef: refs.notMergedIntoRef,
      containsBranchRef: refs.containsBranchRef,
    }
  }
  if (source !== 'local') return null
  const res = await executeAgentTool(
    'yggit_read_branch_audit_refs',
    {
      kind: criteria.kind,
      mergedInto: criteria.onlyMerged ? criteria.mergedInto : undefined,
      notMergedInto: criteria.notMergedInto,
      ...(criteria.containsBranch ? { containsBranch: criteria.containsBranch } : {}),
    },
    view.repo
  )
  const refs = res.result as (Awaited<ReturnType<typeof readBranchAuditRefs>> & { code?: string; error?: string }) | null
  if (!res.ok || !Array.isArray(refs?.branches) || !Array.isArray(refs.remotes)) {
    if (refs && typeof refs === 'object' && (refs.code === 'target_branch_not_found' || refs.code === 'source_branch_not_found')) {
      return { errorResult: refs as Record<string, unknown> }
    }
    return null
  }
  return {
    view: { ...view, branches: refs.branches, remotes: refs.remotes },
    mergedIntoRef: refs.mergedIntoRef,
    notMergedIntoRef: refs.notMergedIntoRef,
    containsBranchRef: refs.containsBranchRef,
  }
}

/**
 * WebMCP + Agent tools for auditing and batch-cleaning local & remote branches in the sidebar.
 */
export function buildGitBranchAuditTools(source: SidebarToolSource, getContext: () => BranchAuditToolContext | null, writable = source === 'local'): WebMcpToolDefinition[] {
  if (source === 'github-remote') return []

  const auditBranches: WebMcpToolDefinition = {
    name: BRANCH_AUDIT_CAPABILITY.name,
    description: BRANCH_AUDIT_CAPABILITY.description,
    annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
    inputSchema: BRANCH_AUDIT_CAPABILITY.inputSchema,
    async execute(input: Record<string, unknown>) {
      if (input.reusePreviousFilters === true) {
        return webMcpError('previous_audit_unavailable', 'Provide a valid scope and repeat the full audit filters when no previous audit can be reused.')
      }
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (input.kind != null && input.kind !== 'local' && input.kind !== 'remote' && input.kind !== 'all') {
        return webMcpError('invalid_input', 'Branch scope must be local, remote, or all.')
      }
      for (const key of ['mergedInto', 'notMergedInto', 'containsBranch'] as const) {
        const value = input[key]
        if (value != null && (typeof value !== 'string' || !value.trim() || value.length > 256)) {
          return webMcpError('invalid_input', 'Merge targets must be non-empty ref names.')
        }
      }
      if (input.onlyMerged === true && (typeof input.mergedInto !== 'string' || !input.mergedInto.trim())) {
        return webMcpError('invalid_input', 'Specify mergedInto when onlyMerged=true instead of relying on an implicit target branch.')
      }
      const criteria = parseBranchAuditCriteria(input)
      const offset = typeof input?.offset === 'number' && Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0
      const limit = typeof input?.limit === 'number' && Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 100
      const hiddenBranches = readGitUiPref(repoPrefKey(context.view.repo, 'hiddenBranches'), Array.isArray) ?? []

      const refs = await readMergeFilteredRefs(source, context.view, criteria)
      if (!refs) return webMcpError('merge_lookup_failed', 'Could not verify the requested merge targets.')
      if ('errorResult' in refs && refs.errorResult) {
        return { ok: false, ...refs.errorResult }
      }
      if (!('view' in refs) || !refs.view) return webMcpError('merge_lookup_failed', 'Could not verify the requested merge targets.')
      if (getContext()?.view.repo !== context.view.repo) return webMcpError('context_stale', 'The active Git repository has changed.')

      const filtered = evaluateAndFilterBranches({
        view: refs.view,
        criteria: { ...criteria, onlyMerged: false },
        hiddenBranches,
      }).map((item) => (criteria.onlyMerged ? { ...item, mergedIntoTarget: true } : item))

      const pageItems = filtered.slice(offset, offset + limit)
      const nextOffset = offset + limit < filtered.length ? offset + limit : null
      const sidebarSpotlightTargets = buildBranchSidebarAnnotations(filtered)

      let zeroMatchDiagnostic:
        | {
            suggestedPrefixes: ReturnType<typeof summarizeAvailableBranchPrefixes>
            hint: string
          }
        | undefined
      if (filtered.length === 0) {
        const prefixPool = [
          ...context.view.branches.map((b) => ({ name: b.name, kind: 'local' as const })),
          ...context.view.remotes.map((r) => ({ name: r.name, kind: 'remote' as const, remote: r.remote })),
        ]
        const suggestedPrefixes = summarizeAvailableBranchPrefixes(prefixPool, 10)
        let hint = 'No branches matched the filters. Try broadening patterns (e.g. ["feat/*", "feature/*"] or ["*hotfix*"]), query, or pick from suggestedPrefixes.'
        if (criteria.kind !== 'all') {
          const otherCount =
            !criteria.onlyMerged && !criteria.notMergedInto && !criteria.containsBranch
              ? evaluateAndFilterBranches({
                  view: refs.view,
                  criteria: { ...criteria, kind: 'all', onlyMerged: false },
                  hiddenBranches,
                }).length
              : 0
          const remoteNameMatchCount =
            otherCount === 0 && criteria.kind === 'local'
              ? evaluateAndFilterBranches({
                  view: context.view,
                  criteria: { ...criteria, kind: 'remote', onlyMerged: false, notMergedInto: null, containsBranch: null },
                  hiddenBranches,
                }).length
              : 0
          if (otherCount > 0) {
            hint = `No matching branches in kind="${criteria.kind}", but found ${otherCount} match(es) across all scopes. Retry with kind="all".`
          } else if (remoteNameMatchCount > 0) {
            hint = `No matching local branches found, but ${remoteNameMatchCount} remote branch(es) match by name. Retry with kind="all" or kind="remote".`
          } else if (criteria.kind === 'local' && context.view.remotes.length > 0) {
            hint = 'No matching local branches found. Consider retrying with kind="all" or broadening patterns / checking suggestedPrefixes.'
          }
        }
        zeroMatchDiagnostic = { suggestedPrefixes, hint }
      }

      return {
        ok: true,
        kind: criteria.kind,
        filters: branchAuditFilters(criteria),
        totalLocal: context.view.branches.length,
        totalRemote: context.view.remotes.length,
        matching: filtered.length,
        matchingLocal: filtered.filter((item) => item.kind === 'local').length,
        matchingRemote: filtered.filter((item) => item.kind === 'remote').length,
        mergedIntoRef: refs.mergedIntoRef,
        notMergedIntoRef: refs.notMergedIntoRef,
        containsBranchRef: refs.containsBranchRef,
        offset,
        returned: pageItems.length,
        nextOffset,
        items: pageItems,
        sidebarSpotlightTargets,
        ...(zeroMatchDiagnostic ?? {}),
      }
    },
  }

  const cleanupBranches: WebMcpToolDefinition = {
    name: 'yggit_cleanup_branches',
    description:
      'DESTRUCTIVE: Delete multiple matching local or remote branches. Invoke ONLY when the user explicitly requests deleting or cleaning up branches (NEVER use for read-only queries or merely asking whether to clean up). Filter by kind (local/remote/all), onlyMerged+mergedInto, minAgeDays/maxAgeDays, prefix, patterns (multi-glob OR like ["feat/*","feature/*"]), query, or explicit names=[...]. Always skips the currently checked-out branch.',
    annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
    inputSchema: {
      type: 'object',
      properties: BRANCH_FILTER_INPUT_PROPERTIES,
      required: [],
      additionalProperties: false,
    },
    async execute(input: BranchCleanupArgs) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (input.invalidArguments) return webMcpError('invalid_input', 'Provide a valid branch cleanup argument object.')
      if (input.kind !== undefined && input.kind !== 'local' && input.kind !== 'remote' && input.kind !== 'all') {
        return webMcpError('invalid_input', 'Branch scope must be local, remote, or all.')
      }
      if (input.names !== undefined && (!Array.isArray(input.names) || !input.names.length || input.names.some((name) => typeof name !== 'string' || !name.trim()))) {
        return webMcpError('invalid_input', 'Provide a non-empty list of branch names.')
      }
      for (const key of ['mergedInto', 'notMergedInto', 'containsBranch'] as const) {
        const value = input[key]
        if (value !== undefined && (typeof value !== 'string' || !value.trim() || value.length > 256)) {
          return webMcpError('invalid_input', 'Merge targets must be non-empty ref names.')
        }
      }

      const criteria = parseBranchFilterCriteria({ ...input, kind: branchCleanupKind(input), ...(input.mergedInto ? { onlyMerged: true } : {}) })
      if (!criteria.hasFilter && criteria.kind === 'local') {
        return webMcpError('invalid_input', 'Provide at least one branch filter or a list of branch names.')
      }
      if (source !== 'local' && criteria.kind === 'remote') return webMcpError('unsupported_scope', 'Remote branch deletion requires Local mode.')
      const selection = input[BRANCH_CLEANUP_SELECTION]
      const { repo, displayPath } = context.view
      const refs = await readMergeFilteredRefs(source, context.view, criteria, source === 'local' && selection !== undefined)
      if (!refs || !('view' in refs) || !refs.view) return webMcpError('merge_lookup_failed', 'Could not verify the requested merge targets.')
      if (getContext()?.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
      const currentBranch = context.view.branches.find((b) => b.current)?.name || context.view.head || context.view.branch || ''
      const skippedCurrentBranch = Boolean(criteria.names && currentBranch && criteria.names.has(currentBranch)) ? currentBranch : null

      const candidates = evaluateAndFilterBranches({
        view: refs.view,
        criteria: { ...criteria, onlyMerged: false, excludeCurrent: true },
        forDestructiveCleanup: true,
      }).filter((branch) => source === 'local' || branch.kind === 'local')
      if (selection === 'preview') {
        return { ok: true, items: candidates.map((branch) => ({ ...branch, id: branchCleanupCandidateId(branch) })) }
      }
      const approvedById = selection ? new Map(selection.map((target) => [target.id, target.latestCommitHash])) : null
      const matched = approvedById
        ? candidates.filter((branch) => {
            const id = branchCleanupCandidateId(branch)
            return approvedById.has(id) && branch.latestCommitHash === approvedById.get(id)
          })
        : candidates
      if (approvedById && matched.length !== approvedById.size) return webMcpError('branch_preview_stale', 'The selected branches changed. Request a new deletion preview.')

      if (matched.length === 0) {
        return {
          ok: true,
          filter: describeBranchFilterCriteria(criteria),
          kind: criteria.kind,
          matchedCount: 0,
          deletedCount: 0,
          deletedNames: [],
          ...(skippedCurrentBranch ? { skippedCurrentBranch } : {}),
        }
      }

      const filterDesc = describeBranchFilterCriteria(criteria)
      const confirmed = await context.confirmCleanupBranches({
        repo: displayPath || repo,
        kind: criteria.kind,
        count: matched.length,
        filterDesc,
        previewNames: matched.slice(0, 6).map((m) => m.name),
        approved: approvedById !== null,
      })

      const active = getContext()
      if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (!confirmed) {
        return {
          ok: true,
          status: 'cancelled',
          filter: filterDesc,
          kind: criteria.kind,
          matchedCount: matched.length,
          deletedCount: 0,
          deletedNames: [],
          sidebarSpotlightTargets: buildBranchSidebarAnnotations(matched),
        }
      }

      const force = input.force === true
      const driver = getGitDriver()
      const deletedNames: string[] = []
      const failed: Array<{ name: string; kind: 'local' | 'remote'; error: string }> = []
      const failedItems: typeof matched = []

      try {
        for (const item of matched) {
          try {
            const res = await driver.deleteBranch(
              repo,
              item.name,
              force || Boolean(criteria.onlyMerged),
              item.kind === 'remote' ? { isRemote: true, remote: item.remote } : undefined
            )
            if (res.ok === false) {
              failed.push({ name: item.name, kind: item.kind, error: res.message || 'Delete branch failed' })
              failedItems.push(item)
            } else {
              deletedNames.push(item.name)
            }
          } catch (err) {
            failed.push({ name: item.name, kind: item.kind, error: err instanceof Error ? err.message : String(err) })
            failedItems.push(item)
          }
        }

        return {
          ok: failed.length === 0,
          filter: filterDesc,
          kind: criteria.kind,
          matchedCount: matched.length,
          deletedCount: deletedNames.length,
          deletedNames,
          sidebarSpotlightTargets: failedItems.length > 0 ? buildBranchSidebarAnnotations(failedItems) : [],
          ...(skippedCurrentBranch ? { skippedCurrentBranch } : {}),
          ...(failed.length > 0 ? { failed } : {}),
        }
      } finally {
        await active.refreshAfterBranchAction(() => getContext()?.view.repo === repo)
      }
    },
  }

  return source === 'local' || writable ? [auditBranches, cleanupBranches] : [auditBranches]
}
