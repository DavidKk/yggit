import type { LocateStatusState } from '@/components/git/GitLocateBanner'
import type { sidebarToolSource } from '@/components/git/sidebar/webmcp-tools'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import type { GitHistorySegment } from '@/lib/git/history-segments'
import { makeShareUrl } from '@/lib/git/resolver'
import type { GitHistoryBranch } from '@/lib/git/scope'
import { formatIssueShareCard, makeIssueShareUrl } from '@/lib/git/share-card'
import { analyzeMergeTopology } from '@/lib/git/topology'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView } from '@/lib/git/types'
import { readGitUiPref, repoPrefKey, writeGitUiPref } from '@/lib/git/ui-prefs'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

export interface GitHistoryToolContext {
  mode: GitDriverMode
  source: ReturnType<typeof sidebarToolSource>
  view: GitLogView
  commits: GitCommit[]
  segments: GitHistorySegment[]
  hasMore: boolean
  hasPrev: boolean
  selectedHash: string
  selectedFile: string
  conflictViewActive: boolean
  highlighted: boolean
  lineageHashes: string[]
  conflicts: Record<string, MergeConflictRecord>
  filterBranches: GitHistoryBranch[]
  soloRemote: string | null
  locateStatus: LocateStatusState | null
  selectCommit: (commit: GitCommit) => void
  selectWorktree: () => void
  locateCommit: (hash: string) => void
  jumpToTop: () => void
  highlightLineage: (active: boolean, hashes?: string[]) => void
  openConflictView: (hash?: string, file?: string) => void
  clearBranchFilter: () => Promise<unknown> | unknown
  compareBranchWithWorkdir: (branchName: string, isRemote: boolean) => void
  loadMoreHistory?: () => Promise<void> | void
}

const COMMIT_HASH_PATTERN = '^[a-fA-F0-9]{4,64}$'
const FULL_HASH_PATTERN = '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$'

function readOnlyTool(
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  getContext: () => GitHistoryToolContext | null,
  run: (context: GitHistoryToolContext, input: Record<string, unknown>) => unknown
): WebMcpToolDefinition {
  return {
    name: `yggit_${name}`,
    description,
    annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
    inputSchema,
    execute(input) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      return run(context, input)
    },
  }
}

function navTool(
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  getContext: () => GitHistoryToolContext | null,
  run: (context: GitHistoryToolContext, input: Record<string, unknown>) => unknown
): WebMcpToolDefinition {
  return {
    name: `yggit_${name}`,
    description,
    annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: false },
    inputSchema,
    execute(input) {
      const context = getContext()
      if (!context) return webMcpError('context_stale', 'The active Git repository has changed.')
      return run(context, input)
    },
  }
}

function resolveLoadedCommit(commits: GitCommit[], query: string): GitCommit | undefined {
  const needle = query.trim().toLowerCase()
  return commits.find((commit) => commit.hash.toLowerCase() === needle || commit.hash.toLowerCase().startsWith(needle))
}

function summarizeCommit(commit: GitCommit, conflict?: MergeConflictRecord, segmentIndex?: number) {
  return {
    hash: commit.hash,
    short: commit.short || commit.hash.slice(0, 7),
    subject: commit.subject,
    author: commit.author,
    date: commit.date,
    parents: commit.parents,
    isMerge: commit.parents.length >= 2,
    refs: commit.refs,
    hasConflict: Boolean(conflict?.hasConflict),
    conflictFilesCount: conflict?.conflictFiles?.length ?? 0,
    ...(segmentIndex !== undefined ? { segmentIndex } : {}),
  }
}

function updateBranchListPref(repo: string, key: 'pinnedBranches' | 'hiddenBranches', branch: string, enabled: boolean): string[] {
  const prefKey = repoPrefKey(repo, key)
  const current = (readGitUiPref(prefKey, Array.isArray) ?? []).filter((entry): entry is string => typeof entry === 'string')
  const set = new Set(current)
  if (enabled) set.add(branch)
  else set.delete(branch)
  const next = Array.from(set)
  writeGitUiPref(prefKey, next)
  return next
}

async function hydrateParentCommitSummaries(
  parentHashes: readonly string[],
  commits: GitCommit[],
  mode: GitDriverMode,
  repo: string
): Promise<Array<{ parentIndex: number; role: string; hash: string; short: string; subject?: string; author?: string; date?: string }>> {
  const driver = getGitDriver(mode)
  return Promise.all(
    parentHashes.map(async (pHash, index) => {
      const parentIndex = index + 1
      const role = index === 0 ? 'first_parent_mainline' : 'merged_branch_parent'
      const loadedParent = resolveLoadedCommit(commits, pHash)
      if (loadedParent) {
        return {
          parentIndex,
          role,
          hash: loadedParent.hash,
          short: loadedParent.short || loadedParent.hash.slice(0, 7),
          subject: loadedParent.subject,
          author: loadedParent.author,
          date: loadedParent.date,
        }
      }
      try {
        const single = await driver.readLog({ repo, branch: pHash, take: 1, fast: true })
        const resolved = single.commits[0]
        if (resolved) {
          return {
            parentIndex,
            role,
            hash: resolved.hash,
            short: resolved.short || resolved.hash.slice(0, 7),
            subject: resolved.subject,
            author: resolved.author,
            date: resolved.date,
          }
        }
      } catch {
        // Preserve raw parent hash when offline or shallow
      }
      return { parentIndex, role, hash: pHash, short: pHash.slice(0, 7) }
    })
  )
}

export function buildGitHistoryTools(source: ReturnType<typeof sidebarToolSource>, getContext: () => GitHistoryToolContext | null): WebMcpToolDefinition[] {
  const tools: WebMcpToolDefinition[] = [
    readOnlyTool(
      'get_history_state',
      'Read the active center commit-graph state including the inspected or selected commit (and its previous/parent commits), loaded segments, active filters, lineage highlight, and detected conflicts.',
      {
        type: 'object',
        properties: {
          commitHash: { type: 'string', description: 'Optional commit SHA or prefix to inspect (defaults to currently selected commit).' },
        },
        additionalProperties: false,
      },
      getContext,
      (
        {
          view,
          mode,
          source: ctxSource,
          commits,
          segments,
          hasMore,
          hasPrev,
          selectedHash,
          selectedFile,
          conflictViewActive,
          highlighted,
          lineageHashes,
          conflicts,
          filterBranches,
          soloRemote,
          locateStatus,
        },
        input
      ) => {
        const formatState = (
          selectedEntry: GitCommit | undefined,
          hydratedParents: Array<{ parentIndex: number; role: string; hash: string; short: string; subject?: string; author?: string; date?: string }>,
          requestedHash: string
        ) => {
          const previousCommitSummary =
            hydratedParents.length > 0
              ? hydratedParents.map((p) => `Parent ${p.parentIndex} (${p.role}): ${p.short} (${p.hash})${p.subject ? ` - ${p.subject}` : ''}`).join('; ')
              : 'Root commit (no parent/previous commit)'
          const selectedCommit = selectedEntry
            ? {
                ...summarizeCommit(selectedEntry, conflicts[selectedEntry.hash]),
                previousCommitSummary,
                previousCommits: hydratedParents,
                parentCommits: hydratedParents,
              }
            : null
          return {
            selectedCommit,
            selectedHash: selectedEntry?.hash || selectedHash || null,
            selectedTarget: selectedHash === GIT_WORKTREE_HASH && !requestedHash ? 'worktree' : selectedCommit ? 'commit' : 'none',
            repo: view.displayPath || view.repo,
            mode,
            source: ctxSource,
            currentBranch: view.head || view.branch || undefined,
            headOid: view.headOid || undefined,
            worktreeFiles: view.worktree?.files ?? 0,
            loadedCommitCount: commits.length,
            segments: segments.map((seg, index) => ({
              index,
              id: seg.id,
              startIndex: seg.startIndex,
              count: seg.commits.length,
              hasMore: seg.hasMore,
            })),
            hasMore,
            hasPrev,
            filterBranches,
            soloRemote,
            selectedFile: selectedFile || null,
            conflictViewActive,
            lineageHighlighted: highlighted,
            lineageCommitCount: lineageHashes.length,
            conflictCommitHashes: Object.entries(conflicts)
              .filter(([, record]) => record?.hasConflict)
              .map(([hash]) => hash),
            locateStatus,
          }
        }

        const requestedHash = typeof input?.commitHash === 'string' && input.commitHash.trim() ? input.commitHash.trim() : ''
        const lookupHash = requestedHash || (selectedHash && selectedHash !== GIT_WORKTREE_HASH ? selectedHash : '')
        const loadedEntry = lookupHash ? resolveLoadedCommit(commits, lookupHash) : undefined
        const needsAsyncCommitLookup = Boolean(!loadedEntry && requestedHash && /^[a-f0-9]{4,64}$/i.test(requestedHash))
        const syncParents = loadedEntry && loadedEntry.parents.length > 0 ? loadedEntry.parents.map((pHash) => resolveLoadedCommit(commits, pHash)) : []
        const hasUnloadedParent = Boolean(loadedEntry && syncParents.some((p) => !p))

        if (!needsAsyncCommitLookup && !hasUnloadedParent) {
          const hydratedSync = syncParents.map((loadedParent, index) => ({
            parentIndex: index + 1,
            role: index === 0 ? 'first_parent_mainline' : 'merged_branch_parent',
            hash: loadedParent!.hash,
            short: loadedParent!.short || loadedParent!.hash.slice(0, 7),
            subject: loadedParent!.subject,
            author: loadedParent!.author,
            date: loadedParent!.date,
          }))
          return formatState(loadedEntry, hydratedSync, requestedHash)
        }

        return (async () => {
          let selectedEntry = loadedEntry
          if (!selectedEntry && needsAsyncCommitLookup) {
            try {
              const single = await getGitDriver(mode).readLog({ repo: view.repo, branch: requestedHash, take: 1, fast: true })
              selectedEntry = single.commits[0]
            } catch {
              // Leave undefined if lookup fails
            }
          }
          const hydratedParents = selectedEntry && selectedEntry.parents.length > 0 ? await hydrateParentCommitSummaries(selectedEntry.parents, commits, mode, view.repo) : []
          return formatState(selectedEntry, hydratedParents, requestedHash)
        })()
      }
    ),
    readOnlyTool(
      'list_loaded_commits',
      'List commits currently loaded in the center commit graph with optional filtering for merges or conflict commits.',
      {
        type: 'object',
        properties: {
          offset: { type: 'integer', minimum: 0, default: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
          onlyMerges: { type: 'boolean', default: false },
          onlyConflicts: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
      getContext,
      ({ commits, segments, conflicts, hasMore }, input) => {
        const offset = typeof input?.offset === 'number' && Number.isInteger(input.offset) && input.offset >= 0 ? input.offset : 0
        const limit = typeof input?.limit === 'number' && Number.isInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 30
        const onlyMerges = input?.onlyMerges === true
        const onlyConflicts = input?.onlyConflicts === true

        const segmentIndexByHash = new Map<string, number>()
        segments.forEach((segment, idx) => {
          for (const commit of segment.commits) segmentIndexByHash.set(commit.hash, idx)
        })

        const filtered = commits.filter((commit) => {
          if (onlyMerges && commit.parents.length < 2) return false
          if (onlyConflicts && !conflicts[commit.hash]?.hasConflict) return false
          return true
        })

        return {
          totalLoaded: commits.length,
          totalMatching: filtered.length,
          offset,
          hasMore,
          items: filtered.slice(offset, offset + limit).map((commit) => summarizeCommit(commit, conflicts[commit.hash], segmentIndexByHash.get(commit.hash))),
        }
      }
    ),
    readOnlyTool(
      'search_commits',
      'Search commits by message, author, or hash. Uses deep native Git log search in local mode, and filters loaded commits in Edge/GitHub modes.',
      {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, maxLength: 200 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
        },
        required: ['query'],
        additionalProperties: false,
      },
      getContext,
      async ({ view, mode, source: ctxSource, commits, conflicts, filterBranches }, input) => {
        const query = typeof input?.query === 'string' ? input.query.trim() : ''
        if (!query) return webMcpError('invalid_input', 'Provide a non-empty search query.')
        const limit = typeof input?.limit === 'number' && Number.isInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 30

        if (ctxSource === 'local') {
          const driver = getGitDriver(mode)
          if (driver.searchLog) {
            const branch = filterBranches.length === 1 ? filterBranches[0].name : undefined
            const result = await driver.searchLog({ repo: view.repo, query, branch, limit })
            return {
              scope: 'repository',
              query,
              count: result.commits.length,
              items: result.commits.slice(0, limit).map((commit) => summarizeCommit(commit, conflicts[commit.hash])),
            }
          }
        }

        const needle = query.toLowerCase()
        const matched = commits.filter(
          (commit) =>
            commit.hash.toLowerCase().includes(needle) ||
            commit.subject.toLowerCase().includes(needle) ||
            commit.author.toLowerCase().includes(needle) ||
            commit.refs.some((ref) => ref.toLowerCase().includes(needle))
        )
        const sliced = matched.slice(0, limit)
        const items = await Promise.all(
          sliced.map(async (commit, idx) => {
            const summary = summarizeCommit(commit, conflicts[commit.hash])
            if (idx >= 3 || commit.parents.length === 0) return summary
            const parentCommits = await hydrateParentCommitSummaries(commit.parents, commits, mode, view.repo)
            const previousCommitSummary = parentCommits.map((p) => `Parent ${p.parentIndex} (${p.role}): ${p.short} (${p.hash})${p.subject ? ` - ${p.subject}` : ''}`).join('; ')
            return { ...summary, previousCommitSummary, previousCommits: parentCommits, parentCommits }
          })
        )
        return {
          scope: 'loaded_commits_only',
          query,
          count: matched.length,
          items,
        }
      }
    ),
    readOnlyTool(
      'get_merge_lineage',
      'Inspect a merge commit topology ("who merged into who"), included commits, and recorded or reconstructed conflict files.',
      {
        type: 'object',
        properties: {
          hash: { type: 'string', pattern: COMMIT_HASH_PATTERN },
          includeDiffFiles: { type: 'boolean', default: false },
        },
        required: ['hash'],
        additionalProperties: false,
      },
      getContext,
      async ({ view, mode, source: ctxSource, commits, conflicts }, input) => {
        const hashInput = typeof input?.hash === 'string' ? input.hash.trim() : ''
        if (!hashInput) return webMcpError('invalid_input', 'Provide a merge commit hash.')
        const commit = resolveLoadedCommit(commits, hashInput)
        if (!commit) {
          return webMcpError('commit_not_loaded', 'The commit is not in loaded history. Call yggit_locate_commit first or list loaded commits.')
        }
        if (commit.parents.length < 2) {
          return webMcpError('not_a_merge_commit', `Commit ${commit.short || commit.hash.slice(0, 7)} has fewer than 2 parents.`)
        }
        const topology = analyzeMergeTopology(commit, new Map(commits.map((item) => [item.hash, item])))
        const conflictRecord = conflicts[commit.hash]
        let remergeFiles = conflictRecord?.conflictFiles ?? []
        if (input?.includeDiffFiles === true && ctxSource !== 'github-remote') {
          const driver = getGitDriver(mode)
          if (driver.readRemergeDiff) {
            try {
              const remerge = await driver.readRemergeDiff(view.repo, commit.hash)
              if (remerge.files.length > 0) remergeFiles = remerge.files
            } catch {
              // Ignore remerge reconstruction failure and preserve cached metadata
            }
          }
        }
        return {
          ok: true,
          hash: commit.hash,
          short: commit.short || commit.hash.slice(0, 7),
          subject: commit.subject,
          topology,
          hasConflict: Boolean(conflictRecord?.hasConflict),
          conflictStatus: conflictRecord?.status ?? 'unknown',
          conflictFiles: remergeFiles,
        }
      }
    ),
    readOnlyTool(
      'export_commit_share_card',
      'Generate a share URL and formatted Markdown issue card for a loaded commit or the current selection.',
      {
        type: 'object',
        properties: {
          hash: { type: 'string', pattern: COMMIT_HASH_PATTERN },
          branch: { type: 'string' },
          isRemote: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
      getContext,
      ({ view, commits, selectedHash }, input) => {
        const requestedHash = typeof input?.hash === 'string' ? input.hash.trim() : selectedHash && selectedHash !== GIT_WORKTREE_HASH ? selectedHash : ''
        const commit = requestedHash ? resolveLoadedCommit(commits, requestedHash) : commits[0]
        if (!commit) return webMcpError('commit_not_found', 'Could not find a matching commit in loaded history.')
        const origin = typeof window !== 'undefined' ? window.location.origin : ''
        const sharePath = makeShareUrl(view.repo, {
          hash: commit.hash,
          remoteUrl: view.remoteUrl,
        })
        const issuePath = makeIssueShareUrl({
          repoName: (view.displayPath || view.repo).split(/[/\\]/).pop() || view.repo,
          repoPathOrUrl: view.repo,
          remoteUrl: view.remoteUrl,
          commit,
        })
        const fullShareUrl = origin ? `${origin}${issuePath}` : issuePath
        const card = formatIssueShareCard(
          {
            repoName: (view.displayPath || view.repo).split(/[/\\]/).pop() || view.repo,
            repoPathOrUrl: view.repo,
            remoteUrl: view.remoteUrl,
            commit,
          },
          fullShareUrl
        )
        return {
          ok: true,
          shareUrl: origin ? `${origin}${sharePath}` : sharePath,
          issueShareUrl: fullShareUrl,
          markdown: card.markdown,
        }
      }
    ),
    navTool(
      'select_history_node',
      'Select a loaded commit or the working tree row in the center graph to inspect its files and merge lineage.',
      {
        type: 'object',
        properties: {
          target: { type: 'string', enum: ['commit', 'worktree'] },
          hash: { type: 'string', pattern: COMMIT_HASH_PATTERN },
        },
        required: ['target'],
        additionalProperties: false,
      },
      getContext,
      ({ commits, selectCommit, selectWorktree }, input) => {
        if (input?.target === 'worktree') {
          selectWorktree()
          return { ok: true, target: 'worktree', hash: GIT_WORKTREE_HASH }
        }
        if (input?.target === 'commit') {
          const hash = typeof input?.hash === 'string' ? input.hash.trim() : ''
          if (!hash) return webMcpError('invalid_input', 'Provide a commit hash when target is "commit".')
          const commit = resolveLoadedCommit(commits, hash)
          if (!commit) return webMcpError('commit_not_loaded', 'Commit not found in loaded commits. Locate it first with yggit_locate_commit.')
          selectCommit(commit)
          return { ok: true, target: 'commit', hash: commit.hash, subject: commit.subject }
        }
        return webMcpError('invalid_input', 'Specify target as "commit" or "worktree".')
      }
    ),
    navTool(
      'locate_commit',
      'Locate and scroll to a commit hash in the center graph (including across unloaded segments), jump to the top, or load more history.',
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['locate', 'jump_top', 'load_more'], default: 'locate' },
          hash: { type: 'string', pattern: FULL_HASH_PATTERN },
        },
        additionalProperties: false,
      },
      getContext,
      async ({ locateCommit, jumpToTop, loadMoreHistory, commits }, input) => {
        const action = typeof input?.action === 'string' ? input.action : 'locate'
        if (action === 'jump_top') {
          jumpToTop()
          return { ok: true, action }
        }
        if (action === 'load_more') {
          await loadMoreHistory?.()
          return { ok: true, action }
        }
        const hash = typeof input?.hash === 'string' ? input.hash.trim() : ''
        if (!hash || !new RegExp(FULL_HASH_PATTERN).test(hash)) {
          return webMcpError('invalid_input', 'Provide a full 40- or 64-character commit hash to locate.')
        }
        locateCommit(hash)
        const alreadyLoaded = commits.some((commit) => commit.hash === hash)
        return { ok: true, action: 'locate', hash, alreadyLoaded }
      }
    ),
    navTool(
      'highlight_merge_lineage',
      'Highlight or clear the included commit lineage of a merge commit in the center commit graph.',
      {
        type: 'object',
        properties: {
          active: { type: 'boolean' },
          hash: { type: 'string', pattern: COMMIT_HASH_PATTERN },
        },
        required: ['active'],
        additionalProperties: false,
      },
      getContext,
      ({ commits, selectedHash, highlightLineage }, input) => {
        if (typeof input?.active !== 'boolean') return webMcpError('invalid_input', 'Specify active as a boolean.')
        if (!input.active) {
          highlightLineage(false)
          return { ok: true, active: false }
        }
        const targetHash = typeof input?.hash === 'string' && input.hash.trim() ? input.hash.trim() : selectedHash
        const commit = targetHash ? resolveLoadedCommit(commits, targetHash) : undefined
        if (!commit) return webMcpError('commit_not_loaded', 'Select or provide a loaded merge commit hash to highlight.')
        if (commit.parents.length < 2) return webMcpError('not_a_merge_commit', 'Lineage highlighting applies only to merge commits.')
        const topology = analyzeMergeTopology(commit, new Map(commits.map((item) => [item.hash, item])))
        highlightLineage(true, topology.commitsIncluded)
        return { ok: true, active: true, hash: commit.hash, highlightedCount: topology.commitsIncluded.length }
      }
    ),
    navTool(
      'set_graph_branch_state',
      'Pin, unpin, hide, or unhide a branch in the commit graph/sidebar preferences, or clear active branch history filtering.',
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['pin', 'unpin', 'hide', 'unhide', 'clear_filter'] },
          branch: { type: 'string', minLength: 1 },
        },
        required: ['action'],
        additionalProperties: false,
      },
      getContext,
      async ({ view, clearBranchFilter }, input) => {
        const action = typeof input?.action === 'string' ? input.action : ''
        if (action === 'clear_filter') {
          await clearBranchFilter()
          return { ok: true, action }
        }
        const branch = typeof input?.branch === 'string' ? input.branch.trim() : ''
        if (!branch) return webMcpError('invalid_input', 'Provide a branch name for pin/hide actions.')
        if (action === 'pin' || action === 'unpin') {
          const updated = updateBranchListPref(view.repo, 'pinnedBranches', branch, action === 'pin')
          return { ok: true, action, branch, pinnedCount: updated.length }
        }
        if (action === 'hide' || action === 'unhide') {
          const updated = updateBranchListPref(view.repo, 'hiddenBranches', branch, action === 'hide')
          return { ok: true, action, branch, hiddenCount: updated.length }
        }
        return webMcpError('invalid_input', 'Unsupported branch state action.')
      }
    ),
  ]

  if (source !== 'github-remote') {
    tools.push(
      navTool(
        'open_conflict_view',
        'Open the 3-way conflict comparison or remerge diff view for a merge commit and optional file path.',
        {
          type: 'object',
          properties: {
            hash: { type: 'string', pattern: COMMIT_HASH_PATTERN },
            file: { type: 'string' },
          },
          additionalProperties: false,
        },
        getContext,
        ({ commits, selectedHash, openConflictView }, input) => {
          const targetHash = typeof input?.hash === 'string' && input.hash.trim() ? input.hash.trim() : selectedHash
          const commit = targetHash ? resolveLoadedCommit(commits, targetHash) : undefined
          if (!commit) return webMcpError('commit_not_loaded', 'Select or provide a loaded merge commit hash.')
          if (commit.parents.length < 2) return webMcpError('not_a_merge_commit', 'Conflict view requires a merge commit with at least 2 parents.')
          const file = typeof input?.file === 'string' && input.file.trim() ? input.file.trim() : undefined
          openConflictView(commit.hash, file)
          return { ok: true, hash: commit.hash, file }
        }
      ),
      navTool(
        'compare_with_worktree',
        'Compare a local or remote branch reference against the current working tree.',
        {
          type: 'object',
          properties: {
            branch: { type: 'string', minLength: 1 },
            isRemote: { type: 'boolean', default: false },
          },
          required: ['branch'],
          additionalProperties: false,
        },
        getContext,
        ({ view, compareBranchWithWorkdir }, input) => {
          const branch = typeof input?.branch === 'string' ? input.branch.trim() : ''
          if (!branch) return webMcpError('invalid_input', 'Provide a branch name to compare with the working tree.')
          const isRemote = input?.isRemote === true || (!view.branches.some((b) => b.name === branch) && view.remotes.some((r) => r.name === branch))
          compareBranchWithWorkdir(branch, isRemote)
          return { ok: true, branch, isRemote }
        }
      )
    )
  }

  if (source === 'local') {
    tools.push(
      readOnlyTool(
        'probe_rollback_impact',
        'Inspect downstream colleague commits, predicted dry-run conflicts, erased commits, and Merge re-merge silent-drop warnings before executing a rollback (local mode only).',
        {
          type: 'object',
          properties: {
            hash: { type: 'string', pattern: COMMIT_HASH_PATTERN },
            files: { type: 'array', items: { type: 'string' } },
          },
          required: ['hash'],
          additionalProperties: false,
        },
        getContext,
        async ({ view, mode }, input) => {
          if (mode !== 'local') return webMcpError('unsupported', 'Rollback preflight probe requires local mode.')
          const hash = typeof input?.hash === 'string' ? input.hash.trim() : ''
          if (!hash) return webMcpError('invalid_input', 'Provide a commit hash to analyze rollback impact.')
          const res = await fetch('/api/git/rollback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'probe',
              repo: view.repo,
              hash,
              files: Array.isArray(input?.files) ? input.files : undefined,
            }),
          })
          const body = (await res.json().catch(() => null)) as { ok?: boolean; report?: unknown; error?: { message?: string } } | null
          if (!res.ok || !body?.ok) return webMcpError('git_operation_failed', body?.error?.message || 'Rollback probe failed.')
          return { ok: true, report: body.report }
        }
      ),
      readOnlyTool(
        'check_remerge_loss',
        'Detect whether targetTip previously reverted commits reachable from sourceTip, which causes a normal 3-way merge to silently drop earlier source code (local mode only).',
        {
          type: 'object',
          properties: {
            targetTip: { type: 'string', minLength: 1 },
            sourceTip: { type: 'string', minLength: 1 },
            mergeBaseHash: { type: 'string' },
          },
          required: ['targetTip', 'sourceTip'],
          additionalProperties: false,
        },
        getContext,
        async ({ view, mode }, input) => {
          if (mode !== 'local') return webMcpError('unsupported', 'Re-merge loss detection requires local mode.')
          const targetTip = typeof input?.targetTip === 'string' ? input.targetTip.trim() : ''
          const sourceTip = typeof input?.sourceTip === 'string' ? input.sourceTip.trim() : ''
          if (!targetTip || !sourceTip) return webMcpError('invalid_input', 'Provide targetTip and sourceTip revisions.')
          const res = await fetch('/api/git/rollback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'remerge_check',
              repo: view.repo,
              targetTip,
              sourceTip,
              mergeBaseHash: typeof input?.mergeBaseHash === 'string' ? input.mergeBaseHash.trim() : undefined,
            }),
          })
          const body = (await res.json().catch(() => null)) as { ok?: boolean; warnings?: unknown; error?: { message?: string } } | null
          if (!res.ok || !body?.ok) return webMcpError('git_operation_failed', body?.error?.message || 'Re-merge check failed.')
          return { ok: true, warnings: body.warnings }
        }
      )
    )
  }

  return tools
}
