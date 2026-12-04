import {
  BRANCH_FILTER_INPUT_PROPERTIES,
  type BranchFilterCriteria,
  buildBranchSidebarAnnotations,
  describeBranchFilterCriteria,
  evaluateAndFilterBranches,
  parseBranchFilterCriteria,
} from '@/lib/agent/branch-audit-helper'
import { BRANCH_AUDIT_MODEL_GUIDANCE, BRANCH_AUDIT_TOOL_NAME } from '@/lib/agent/branch-audit-report'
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
  confirmCleanupBranches: (params: { repo: string; kind: 'local' | 'remote' | 'all'; count: number; filterDesc: string; previewNames: string[] }) => Promise<boolean>
  refreshAfterBranchAction: (isActive: () => boolean) => Promise<void>
}

async function readMergeFilteredRefs(source: SidebarToolSource, view: GitLogView, criteria: BranchFilterCriteria) {
  if (!criteria.onlyMerged && !criteria.notMergedInto) return { view }
  if (source !== 'local') return null
  const res = await executeAgentTool(
    'yggit_read_branch_audit_refs',
    { kind: criteria.kind, mergedInto: criteria.onlyMerged ? criteria.mergedInto : undefined, notMergedInto: criteria.notMergedInto },
    view.repo
  )
  const refs = res.result as Awaited<ReturnType<typeof readBranchAuditRefs>> | null
  if (!res.ok || !Array.isArray(refs?.branches) || !Array.isArray(refs.remotes)) return null
  return { view: { ...view, branches: refs.branches, remotes: refs.remotes }, mergedIntoRef: refs.mergedIntoRef, notMergedIntoRef: refs.notMergedIntoRef }
}

/**
 * WebMCP + Agent tools for auditing and batch-cleaning local & remote branches in the sidebar.
 */
export function buildGitBranchAuditTools(source: SidebarToolSource, getContext: () => BranchAuditToolContext | null, writable = source === 'local'): WebMcpToolDefinition[] {
  if (source === 'github-remote') return []

  const auditBranches: WebMcpToolDefinition = {
    name: BRANCH_AUDIT_TOOL_NAME,
    description: `Audit local and remote branch refs by kind, author, prefix, age, merge status, or names. Supports pagination and sidebar highlights. ${BRANCH_AUDIT_MODEL_GUIDANCE}`,
    annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...BRANCH_FILTER_INPUT_PROPERTIES,
        reusePreviousFilters: { type: 'boolean', description: 'Reapply the last successful audit filters with the requested kind. Only use for scope-only follow-ups.' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: [],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      if (input.reusePreviousFilters === true) {
        return webMcpError('previous_audit_unavailable', 'Provide a valid scope and repeat the full audit filters when no previous audit can be reused.')
      }
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      if (input.kind != null && input.kind !== 'local' && input.kind !== 'remote' && input.kind !== 'all') {
        return webMcpError('invalid_input', 'Branch scope must be local, remote, or all.')
      }
      for (const key of ['mergedInto', 'notMergedInto'] as const) {
        const value = input[key]
        if (value != null && (typeof value !== 'string' || !value.trim() || value.length > 256)) {
          return webMcpError('invalid_input', 'Merge targets must be non-empty ref names.')
        }
      }
      const criteria = parseBranchFilterCriteria({ excludeCurrent: false, ...input, ...(input.mergedInto ? { onlyMerged: true } : {}) })
      const offset = typeof input?.offset === 'number' && Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0
      const limit = typeof input?.limit === 'number' && Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 100
      const hiddenBranches = readGitUiPref(repoPrefKey(context.view.repo, 'hiddenBranches'), Array.isArray) ?? []

      const refs = await readMergeFilteredRefs(source, context.view, criteria)
      if (!refs) return webMcpError('merge_lookup_failed', 'Could not verify the requested merge targets.')
      if (getContext()?.view.repo !== context.view.repo) return webMcpError('context_stale', 'The active Git repository has changed.')

      const filtered = evaluateAndFilterBranches({
        view: refs.view,
        criteria: { ...criteria, onlyMerged: false },
        hiddenBranches,
      }).map((item) => (criteria.onlyMerged ? { ...item, mergedIntoTarget: true } : item))

      const pageItems = filtered.slice(offset, offset + limit)
      const nextOffset = offset + limit < filtered.length ? offset + limit : null
      const sidebarSpotlightTargets = buildBranchSidebarAnnotations(filtered)

      return {
        ok: true,
        kind: criteria.kind,
        filters: {
          ...(criteria.prefix ? { prefix: criteria.prefix } : {}),
          ...(criteria.author ? { author: criteria.author } : {}),
          ...(criteria.query ? { query: criteria.query } : {}),
          ...(criteria.minAgeDays ? { minAgeDays: criteria.minAgeDays } : {}),
          ...(criteria.maxAgeDays !== null ? { maxAgeDays: criteria.maxAgeDays } : {}),
          ...(criteria.onlyMerged ? { mergedInto: criteria.mergedInto } : {}),
          ...(criteria.notMergedInto ? { notMergedInto: criteria.notMergedInto } : {}),
          ...(criteria.excludeCurrent ? { excludeCurrent: true } : {}),
          ...(criteria.names ? { names: [...criteria.names] } : {}),
        },
        totalLocal: context.view.branches.length,
        totalRemote: context.view.remotes.length,
        matching: filtered.length,
        matchingLocal: filtered.filter((item) => item.kind === 'local').length,
        matchingRemote: filtered.filter((item) => item.kind === 'remote').length,
        mergedIntoRef: refs.mergedIntoRef,
        notMergedIntoRef: refs.notMergedIntoRef,
        offset,
        returned: pageItems.length,
        nextOffset,
        items: pageItems,
        sidebarSpotlightTargets,
      }
    },
  }

  const cleanupBranches: WebMcpToolDefinition = {
    name: 'yggit_cleanup_branches',
    description:
      'DESTRUCTIVE: Delete multiple matching local or remote branches. Invoke ONLY when the user explicitly requests deleting or cleaning up branches (NEVER use for read-only queries or merely asking whether to clean up). Filter by kind (local/remote/all), onlyMerged+mergedInto, minAgeDays/maxAgeDays, prefix, query, or explicit names=[...]. Always skips the currently checked-out branch.',
    annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
    inputSchema: {
      type: 'object',
      properties: BRANCH_FILTER_INPUT_PROPERTIES,
      required: [],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      // Default cleanup kind to 'local' unless explicit 'remote'/'all' or explicit names are passed
      const rawInput = input?.kind === undefined && !Array.isArray(input?.names) ? { ...input, kind: 'local' } : input || {}
      const criteria = parseBranchFilterCriteria(rawInput)
      if (!criteria.hasFilter && criteria.kind === 'local') {
        return webMcpError('invalid_input', 'Provide at least one filter (onlyMerged=true, notMergedInto, minAgeDays, maxAgeDays, prefix, author, query, or explicit names=[...]).')
      }

      const { repo, displayPath } = context.view
      const refs = await readMergeFilteredRefs(source, context.view, criteria)
      if (!refs) return webMcpError('merge_lookup_failed', 'Could not verify the requested merge targets.')
      const currentBranch = context.view.branches.find((b) => b.current)?.name || context.view.head || context.view.branch || ''
      const skippedCurrentBranch = Boolean(criteria.names && currentBranch && criteria.names.has(currentBranch)) ? currentBranch : null

      const matched = evaluateAndFilterBranches({
        view: refs.view,
        criteria: { ...criteria, onlyMerged: false, excludeCurrent: true },
        forDestructiveCleanup: true,
      })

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

      const force = rawInput.force === true
      const driver = getGitDriver()
      const deletedNames: string[] = []
      const failed: Array<{ name: string; kind: 'local' | 'remote'; error: string }> = []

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
            } else {
              deletedNames.push(item.name)
            }
          } catch (err) {
            failed.push({ name: item.name, kind: item.kind, error: err instanceof Error ? err.message : String(err) })
          }
        }

        return {
          ok: failed.length === 0,
          filter: filterDesc,
          kind: criteria.kind,
          matchedCount: matched.length,
          deletedCount: deletedNames.length,
          deletedNames,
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
