import {
  BRANCH_FILTER_INPUT_PROPERTIES,
  buildBranchSidebarAnnotations,
  describeBranchFilterCriteria,
  evaluateAndFilterBranches,
  parseBranchFilterCriteria,
} from '@/lib/agent/branch-audit-helper'
import { executeAgentTool } from '@/lib/agent/tools'
import { getGitDriver } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'
import { readGitUiPref, repoPrefKey } from '@/lib/git/ui-prefs'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

import type { SidebarToolSource } from './webmcp-tools'

export interface BranchAuditToolContext {
  view: GitLogView
  confirmCleanupBranches: (params: { repo: string; kind: 'local' | 'remote' | 'all'; count: number; filterDesc: string; previewNames: string[] }) => Promise<boolean>
  refreshAfterBranchAction: (isActive: () => boolean) => Promise<void>
}

async function resolveMergedBranchSet(repo: string, targetBranch: string, includeRemote: boolean): Promise<Set<string> | null> {
  try {
    const res = await executeAgentTool('get_merged_branches', { targetBranch, includeRemote, limit: 200 }, repo)
    if (!res.ok || !res.result || typeof res.result !== 'object') return null
    const mergedList = (res.result as { mergedBranches?: Array<{ name?: string }> }).mergedBranches
    if (!Array.isArray(mergedList)) return null
    return new Set(mergedList.map((b) => (typeof b?.name === 'string' ? b.name : '')).filter(Boolean))
  } catch {
    return null
  }
}

/**
 * WebMCP + Agent tools for auditing and batch-cleaning local & remote branches in the sidebar.
 */
export function buildGitBranchAuditTools(source: SidebarToolSource, getContext: () => BranchAuditToolContext | null, writable = source === 'local'): WebMcpToolDefinition[] {
  if (source === 'github-remote') return []

  const auditBranches: WebMcpToolDefinition = {
    name: 'yggit_audit_branches',
    description:
      'Audit local and/or remote branches with age, latest commit date, upstream, merge status, and hidden state. Supports pagination (offset/limit) and filtering by kind (local/remote/all), prefix, query, minAgeDays/maxAgeDays, onlyMerged+mergedInto, or names=[...]. Also highlights matching rows in the sidebar.',
    annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...BRANCH_FILTER_INPUT_PROPERTIES,
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: [],
      additionalProperties: false,
    },
    async execute(input: Record<string, unknown>) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      const criteria = parseBranchFilterCriteria(input || {})
      const offset = typeof input?.offset === 'number' && Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0
      const limit = typeof input?.limit === 'number' && Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 100
      const hiddenBranches = readGitUiPref(repoPrefKey(context.view.repo, 'hiddenBranches'), Array.isArray) ?? []

      const mergedSet = criteria.onlyMerged && source === 'local' ? await resolveMergedBranchSet(context.view.repo, criteria.mergedInto, criteria.kind !== 'local') : null

      const filtered = evaluateAndFilterBranches({
        view: context.view,
        criteria,
        mergedSet,
        hiddenBranches,
      })

      const pageItems = filtered.slice(offset, offset + limit)
      const nextOffset = offset + limit < filtered.length ? offset + limit : null
      const sidebarSpotlightTargets = buildBranchSidebarAnnotations(filtered)

      return {
        ok: true,
        kind: criteria.kind,
        totalLocal: context.view.branches.length,
        totalRemote: context.view.remotes.length,
        matching: filtered.length,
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
      if (!criteria.hasFilter && criteria.kind === 'local' && !criteria.names && !criteria.onlyMerged && criteria.minAgeDays === 0 && !criteria.prefix && !criteria.query) {
        return webMcpError('invalid_input', 'Provide at least one filter (onlyMerged=true, minAgeDays, maxAgeDays, prefix, query, or explicit names=[...]).')
      }

      const { repo, displayPath } = context.view
      const mergedSet = criteria.onlyMerged && source === 'local' ? await resolveMergedBranchSet(repo, criteria.mergedInto, criteria.kind !== 'local') : null
      const currentBranch = context.view.branches.find((b) => b.current)?.name || context.view.head || context.view.branch || ''
      const skippedCurrentBranch = Boolean(criteria.names && currentBranch && criteria.names.has(currentBranch)) ? currentBranch : null

      const matched = evaluateAndFilterBranches({
        view: context.view,
        criteria: { ...criteria, excludeCurrent: true },
        mergedSet,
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
