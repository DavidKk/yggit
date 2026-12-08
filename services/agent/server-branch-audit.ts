import { sanitizeBranchAuditInput, validBranchAuditInput } from '@/lib/agent/branch-audit-capability'
import { branchAuditFilters, evaluateAndFilterBranches, parseBranchAuditCriteria, summarizeAvailableBranchPrefixes } from '@/lib/agent/branch-audit-helper'
import type { GitLogView } from '@/lib/git/types'
import { readBranchAuditRefs } from '@/services/git/branch-audit'

/** Execute headless server-side branch audit queries when no browser sidebar WebMCP tool is mounted. */
export async function executeServerBranchAudit(
  repo: string | undefined,
  rawArgs: Record<string, unknown>
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
  const input = sanitizeBranchAuditInput(rawArgs)
  if (!validBranchAuditInput(input)) {
    return { ok: false, error: 'Invalid yggit_audit_branches arguments.' }
  }
  if (input.reusePreviousFilters === true) {
    return { ok: false, error: 'Provide a valid scope and repeat the full audit filters when no previous audit can be reused.' }
  }
  if (input.onlyMerged === true && (typeof input.mergedInto !== 'string' || !input.mergedInto.trim())) {
    return { ok: false, error: 'Specify mergedInto when onlyMerged=true instead of relying on an implicit target branch.' }
  }

  const criteria = parseBranchAuditCriteria(input)
  const offset = typeof input.offset === 'number' && Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0
  const limit = typeof input.limit === 'number' && Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 100

  const refs = await readBranchAuditRefs({
    repo,
    kind: criteria.kind,
    mergedInto: criteria.onlyMerged ? criteria.mergedInto : undefined,
    notMergedInto: criteria.notMergedInto ?? undefined,
    containsBranch: criteria.containsBranch ?? undefined,
  })

  const emptyView: GitLogView = {
    repo: repo || '',
    branch: '',
    displayPath: '',
    head: '',
    commits: [],
    stashes: [],
    tags: [],
    submodules: [],
    worktrees: [],
    worktree: null,
    hasMore: false,
    marks: {},
    branches: refs.branches,
    remotes: refs.remotes,
  }

  const filtered = evaluateAndFilterBranches({
    view: emptyView,
    criteria: { ...criteria, onlyMerged: false },
    hiddenBranches: [],
  }).map((item) => (criteria.onlyMerged ? { ...item, mergedIntoTarget: true } : item))

  const pageItems = filtered.slice(offset, offset + limit)
  const nextOffset = offset + limit < filtered.length ? offset + limit : null

  let zeroMatchDiagnostic:
    | {
        suggestedPrefixes: ReturnType<typeof summarizeAvailableBranchPrefixes>
        hint: string
      }
    | undefined
  let totalLocal = refs.branches.length
  let totalRemote = refs.remotes.length

  if (filtered.length === 0) {
    const allRefs =
      criteria.onlyMerged || criteria.notMergedInto || criteria.containsBranch || criteria.kind !== 'all'
        ? await readBranchAuditRefs({ repo, kind: 'all' }).catch(() => refs)
        : refs
    totalLocal = allRefs.branches.length
    totalRemote = allRefs.remotes.length
    const prefixPool = [
      ...allRefs.branches.map((b) => ({ name: b.name, kind: 'local' as const })),
      ...allRefs.remotes.map((r) => ({ name: r.name, kind: 'remote' as const, remote: r.remote })),
    ]
    const suggestedPrefixes = summarizeAvailableBranchPrefixes(prefixPool, 10)
    let hint = 'No branches matched the filters. Try broadening patterns (e.g. ["feat/*", "feature/*"] or ["*hotfix*"]), query, or pick from suggestedPrefixes.'
    if (criteria.kind !== 'all') {
      const allView: GitLogView = { ...emptyView, branches: allRefs.branches, remotes: allRefs.remotes }
      const otherCount =
        !criteria.onlyMerged && !criteria.notMergedInto && !criteria.containsBranch
          ? evaluateAndFilterBranches({
              view: allView,
              criteria: { ...criteria, kind: 'all', onlyMerged: false },
              hiddenBranches: [],
            }).length
          : 0
      const remoteNameMatchCount =
        otherCount === 0 && criteria.kind === 'local'
          ? evaluateAndFilterBranches({
              view: allView,
              criteria: { ...criteria, kind: 'remote', onlyMerged: false, notMergedInto: null, containsBranch: null },
              hiddenBranches: [],
            }).length
          : 0
      if (otherCount > 0) {
        hint = `No matching branches in kind="${criteria.kind}", but found ${otherCount} match(es) across all scopes. Retry with kind="all".`
      } else if (remoteNameMatchCount > 0) {
        hint = `No matching local branches found, but ${remoteNameMatchCount} remote branch(es) match by name. Retry with kind="all" or kind="remote".`
      } else if (criteria.kind === 'local' && totalRemote > 0) {
        hint = 'No matching local branches found. Consider retrying with kind="all" or broadening patterns / checking suggestedPrefixes.'
      }
    }
    zeroMatchDiagnostic = { suggestedPrefixes, hint }
  }

  return {
    ok: true,
    data: {
      ok: true,
      kind: criteria.kind,
      filters: branchAuditFilters(criteria),
      totalLocal,
      totalRemote,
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
      ...(zeroMatchDiagnostic ?? {}),
    },
  }
}
