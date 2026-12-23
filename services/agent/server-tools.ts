import { BRANCH_AUDIT_SERVER_TOOL } from '@/lib/agent/branch-audit-capability'
import { CROSS_SCOPE_TOOL_NAMES, executeCrossScopeRecallTool } from '@/lib/agent/cross-scope-tools'
import { DELTA_SNAPSHOT_TOOL_NAME, parseInspectDeltaArgs } from '@/lib/agent/delta-snapshot-tool'
import { MR_APPROVE_TOOL_NAME, MR_LIST_TOOL_NAME, parseApproveMrArgs, parseListMergeRequestsArgs } from '@/lib/agent/mr-approval-tools'
import {
  buildCreateMrCommentInput,
  filterAndShapeMrComments,
  MR_COMMENT_POST_TOOL_NAME,
  MR_COMMENT_READ_TOOL_NAME,
  parsePostMrCommentArgs,
  parseReadMrCommentsArgs,
} from '@/lib/agent/mr-comment-tools'
import { classifyProjects } from '@/lib/agent/project-categorizer'
import { QUICK_MR_AGENT_TOOL_NAMES } from '@/lib/agent/quick-mr-tools'
import { buildRemoteRepoDiagnosisSummary, parseInspectRemoteRepoArgs, REMOTE_REPO_INSPECT_TOOL_NAME } from '@/lib/agent/remote-repo-tools'
import { ROLLBACK_EXEC_TOOL_NAME, ROLLBACK_PROBE_TOOL_NAME } from '@/lib/agent/rollback-tools'
import { executeDiscoverTools, TOOL_DISCOVER_NAME } from '@/lib/agent/tool-discovery'
import { filterToolsForWorkspaceScope, resolveWorkspaceScope } from '@/lib/agent/tool-scope'
import { AGENT_GIT_TOOLS } from '@/lib/agent/tools'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { WORKDESK_AGENT_TOOL_NAMES } from '@/lib/agent/workdesk-agent-tools'
import { WORKSPACE_CONTRACT_TOOL_NAME } from '@/lib/agent/workspace-contract-tools'
import { projectOpenTarget } from '@/lib/git/project-access'
import type { CherryPickRebuildExportMode, RollbackStrategyId } from '@/lib/git/rollback-types'
import { executeLocalServerQuickMrTool } from '@/services/agent/server-quick-mr-tools'
import { executeLocalServerWorkdeskBatchTool, executeLocalServerWorkdeskTool } from '@/services/agent/server-workdesk-tools'
import { executeAgentFallbackGitCommand } from '@/services/git/agent-git-runner'
import {
  checkBranchContainment,
  CommitNotFoundError,
  findGitCommits,
  focusGitBranch,
  getGitBranches,
  getGitCommitDetails,
  getGitMergedBranches,
  getGitRepoSummary,
  getGitUnmergedBranches,
  getTodayMerges,
  TargetBranchNotFoundError,
} from '@/services/git/agent-impact'
import { readBranchAuditRefs } from '@/services/git/branch-audit'
import { gitSyncBranch } from '@/services/git/operations'
import {
  approveLocalMergeRequest,
  createLocalMrComment,
  getLocalMrDetail,
  getLocalRepoRemoteMetadata,
  listLocalMergeRequests,
  listLocalMrComments,
} from '@/services/git/platform-mr'
import { createGitFolder, deleteGitFolder, listGitCatalog, moveGitProject } from '@/services/git/projects'
import { checkLocalRepoOperability } from '@/services/git/repo-operability'
import { executeRollbackStrategy } from '@/services/git/rollback-exec'
import { probeRollbackImpact } from '@/services/git/rollback-probe'
import { inspectLocalDeltaSnapshot } from '@/services/git/workdesk-delta-store'
import { searchLocalSiblingRepoContracts } from '@/services/team/workspace-contract-search'

import { inspectServerEpisode, listServerEpisodes, listServerPatterns } from './memory-store'
import type { LocalAgentUiEffect } from './run-store'
import { executeServerBranchAudit } from './server-branch-audit'

export interface ServerToolDispatchResult {
  ok: boolean
  data?: Record<string, unknown>
  error?: string
  uiEffect?: Omit<LocalAgentUiEffect, 'id' | 'createdAt'>
}

const SERVER_ONLY_UI_EFFECT_TOOLS = new Set(['spotlight_commits', 'yggit_mark_sidebar_items', 'navigate_ui', 'inspect_code_issue', 'set_ui_theme'])

/** Return tool definitions safe for autonomous server execution in LOCAL mode. */
export function getServerExecutableTools(): AgentToolDefinition[] {
  return [...AGENT_GIT_TOOLS, BRANCH_AUDIT_SERVER_TOOL]
}

/** Execute core server-side Git tools shared by `/api/git/agent/tools` and background runs. */
export async function executeLocalServerGitTool(tool: string, args: Record<string, unknown> = {}, repo?: string): Promise<ServerToolDispatchResult> {
  if (!tool) {
    return { ok: false, error: 'Missing tool name' }
  }

  try {
    if (tool === 'execute_workdesk_batch') {
      return await executeLocalServerWorkdeskBatchTool(args)
    }

    if (CROSS_SCOPE_TOOL_NAMES.has(tool)) {
      const recall = executeCrossScopeRecallTool(tool, args, {
        listEpisodes: (opts) => listServerEpisodes(opts),
        inspectEpisode: (episodeId) => inspectServerEpisode(episodeId),
        listPatterns: (opts) => listServerPatterns(opts),
      })
      return recall.ok ? { ok: true, data: recall.data } : { ok: false, error: recall.error }
    }

    if (WORKDESK_AGENT_TOOL_NAMES.has(tool)) {
      return executeLocalServerWorkdeskTool(tool, args)
    }

    if (QUICK_MR_AGENT_TOOL_NAMES.has(tool)) {
      return await executeLocalServerQuickMrTool(tool, args, repo)
    }

    if (tool === TOOL_DISCOVER_NAME) {
      const scoped = filterToolsForWorkspaceScope(getServerExecutableTools(), { workspaceScope: resolveWorkspaceScope({ repo }), repo })
      const out = executeDiscoverTools(args, scoped)
      return out.ok ? { ok: true, data: out.data } : { ok: false, error: out.error }
    }

    switch (tool) {
      case 'yggit_audit_branches': {
        return await executeServerBranchAudit(repo, args)
      }

      case 'yggit_read_branch_audit_refs': {
        const kind = args.kind === 'local' || args.kind === 'remote' ? args.kind : 'all'
        const mergedInto = typeof args.mergedInto === 'string' ? args.mergedInto : undefined
        const notMergedInto = typeof args.notMergedInto === 'string' ? args.notMergedInto : undefined
        const containsBranch = typeof args.containsBranch === 'string' ? args.containsBranch : undefined
        const data = await readBranchAuditRefs({ repo, kind, mergedInto, notMergedInto, containsBranch })
        return { ok: true, data }
      }

      case 'focus_branch': {
        const branchName = typeof args.branchName === 'string' ? args.branchName : ''
        if (!branchName) return { ok: false, error: 'branchName is required' }
        const data = await focusGitBranch({ repo, branchName })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'get_unmerged_branches': {
        const targetBranch = typeof args.targetBranch === 'string' ? args.targetBranch : undefined
        const includeRemote = typeof args.includeRemote === 'boolean' ? args.includeRemote : undefined
        const data = await getGitUnmergedBranches({ repo, targetBranch, includeRemote })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'get_merged_branches': {
        const targetBranch = typeof args.targetBranch === 'string' ? args.targetBranch : undefined
        const includeRemote = typeof args.includeRemote === 'boolean' ? args.includeRemote : undefined
        const limit = typeof args.limit === 'number' ? args.limit : undefined
        const query = typeof args.query === 'string' ? args.query : undefined
        const prefix = typeof args.prefix === 'string' ? args.prefix : undefined
        const author = typeof args.author === 'string' ? args.author : undefined
        const sortBy = args.sortBy === 'recent' || args.sortBy === 'name' ? args.sortBy : undefined
        const includeMergeCommits = typeof args.includeMergeCommits === 'boolean' ? args.includeMergeCommits : undefined
        const data = await getGitMergedBranches({ repo, targetBranch, includeRemote, limit, query, prefix, author, sortBy, includeMergeCommits })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'get_branches': {
        const kind = args.kind === 'local' || args.kind === 'remote' || args.kind === 'all' ? args.kind : undefined
        const patterns = Array.isArray(args.patterns)
          ? args.patterns.filter((item): item is string => typeof item === 'string')
          : typeof args.patterns === 'string'
            ? args.patterns
            : undefined
        const query = typeof args.query === 'string' ? args.query : undefined
        const limit = typeof args.limit === 'number' ? args.limit : undefined
        const data = await getGitBranches({ repo, kind, patterns, query, limit })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'get_repo_summary': {
        const data = await getGitRepoSummary({ repo })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'check_branch_containment': {
        const sourceBranch = typeof args.sourceBranch === 'string' ? args.sourceBranch : ''
        const targetBranch = typeof args.targetBranch === 'string' ? args.targetBranch : ''
        if (!sourceBranch || !targetBranch) return { ok: false, error: 'sourceBranch and targetBranch are required' }
        const data = await checkBranchContainment({ repo, sourceBranch, targetBranch })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'get_today_merges': {
        const targetBranch = typeof args.targetBranch === 'string' ? args.targetBranch : undefined
        const since = typeof args.since === 'string' ? args.since : undefined
        const maxCount = typeof args.maxCount === 'number' ? args.maxCount : undefined
        const query = typeof args.query === 'string' ? args.query : undefined
        const author = typeof args.author === 'string' ? args.author : undefined
        const data = await getTodayMerges({ repo, targetBranch, since, maxCount, query, author })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'find_commits': {
        const query = typeof args.query === 'string' ? args.query : undefined
        const author = typeof args.author === 'string' ? args.author : undefined
        const since = typeof args.since === 'string' ? args.since : undefined
        const maxCount = typeof args.maxCount === 'number' ? args.maxCount : undefined
        const data = await findGitCommits({ repo, query, author, since, maxCount })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'get_commit_details': {
        const commitHash = typeof args.commitHash === 'string' ? args.commitHash : ''
        if (!commitHash) return { ok: false, error: 'commitHash is required' }
        const data = await getGitCommitDetails({ repo, commitHash })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'check_repo_operability': {
        const targetRepo = (typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : '') || repo || ''
        const targetBranch = typeof args.targetBranch === 'string' ? args.targetBranch.trim() : undefined
        const explicitRemote = typeof args.remote === 'string' ? args.remote.trim() : undefined
        const requiresCheckout = args.requiresCheckout === true
        const data = await checkLocalRepoOperability(targetRepo, {
          targetBranch,
          explicitRemote,
          requiresCheckout,
        })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case 'sync_branch': {
        const branch = typeof args.branch === 'string' ? args.branch.trim() : ''
        if (!branch) return { ok: false, error: 'branch is required for sync_branch' }
        const remote = typeof args.remote === 'string' ? args.remote : undefined
        const targetRepo = (typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : '') || repo || ''
        const data = await gitSyncBranch(targetRepo, { branch, remote })
        return { ok: true, data: data as unknown as Record<string, unknown> }
      }

      case DELTA_SNAPSHOT_TOOL_NAME: {
        const parsed = parseInspectDeltaArgs(args)
        if (!parsed) {
          return { ok: false, error: 'snapshotId and view are required for yggit_inspect_delta_snapshot' }
        }
        const result = inspectLocalDeltaSnapshot(parsed)
        return {
          ok: result.ok,
          data: result as unknown as Record<string, unknown>,
          ...(!result.ok && result.availableSummary ? { error: result.availableSummary } : {}),
        }
      }

      case 'run_git_command': {
        const res = await executeAgentFallbackGitCommand({ repo, args: args.args })
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || 'Git fallback command failed',
            data: res as unknown as Record<string, unknown>,
          }
        }
        return { ok: true, data: res as unknown as Record<string, unknown> }
      }

      case MR_LIST_TOOL_NAME: {
        const parsed = parseListMergeRequestsArgs(args)
        const targetRepo = parsed.repo || repo
        const summary = parsed.scope === 'current' ? await getGitRepoSummary({ repo: targetRepo }).catch(() => null) : null
        const listed = await listLocalMergeRequests({
          repo: targetRepo,
          remoteUrl: parsed.remoteUrl,
          scope: parsed.scope,
          branch: summary?.currentBranch,
          query: parsed.query,
          forceRefresh: parsed.forceRefresh,
        })
        if (listed.status.state !== 'ready') {
          return {
            ok: false,
            error:
              listed.status.state === 'rate_limited'
                ? `Platform rate limit active; retry in ${listed.status.retryAfterSec}s.`
                : listed.status.state === 'unsupported'
                  ? 'Repository has no supported GitLab/GitHub remote.'
                  : 'Platform authorization is required before listing Merge Requests / Pull Requests.',
          }
        }
        return {
          ok: true,
          data: {
            repo: targetRepo,
            scope: parsed.scope,
            totalCount: listed.totalCount,
            items: listed.items.map((item) => ({
              number: item.number,
              provider: item.provider,
              title: item.title,
              state: item.state,
              isDraft: item.isDraft,
              sourceBranch: item.sourceBranch,
              targetBranch: item.targetBranch,
              mergeableStatus: item.mergeableStatus,
              pipelineStatus: item.pipelineStatus,
              approvals: item.approvals,
              author: item.author?.username,
              remoteName: item.remoteName,
              remoteUrl: item.remoteUrl,
              webUrl: item.webUrl,
            })),
          },
        }
      }

      case REMOTE_REPO_INSPECT_TOOL_NAME: {
        const parsed = parseInspectRemoteRepoArgs(args)
        const results = await Promise.all(
          parsed.targets.map(async (targetArg) => {
            const targetRepo = targetArg || repo
            try {
              const info = await getLocalRepoRemoteMetadata({
                repo: targetRepo,
                remoteName: parsed.remoteName,
                remoteUrl: parsed.remoteUrl,
                forceRefresh: parsed.forceRefresh,
              })
              return {
                repo: targetRepo || info.repo,
                resolvedRepoPath: info.repo,
                remoteName: info.remoteName,
                remoteUrl: info.remoteUrl,
                remotes: info.remotes,
                authState: info.authState,
                provider: info.metadata?.provider,
                host: info.metadata?.host,
                repoSlug: info.metadata?.repoSlug,
                webUrl: info.metadata?.webUrl,
                defaultBranch: info.metadata?.defaultBranch,
                archived: info.metadata?.archived ?? null,
                disabled: info.metadata?.disabled ?? null,
                readOnly: info.metadata?.readOnly ?? null,
                readOnlyReason: info.metadata?.readOnlyReason ?? null,
                visibility: info.metadata?.visibility ?? null,
                repositoryAccessLevel: info.metadata?.repositoryAccessLevel ?? null,
                accessLevel: info.metadata?.accessLevel ?? null,
                canPull: info.metadata?.canPull ?? null,
                canPush: info.metadata?.canPush ?? null,
                errorCode: info.errorCode,
                errorMessage: info.errorMessage,
                diagnosisSummary: buildRemoteRepoDiagnosisSummary(info),
              }
            } catch (err) {
              return {
                repo: targetRepo,
                errorCode: 'REPO_RESOLVE_FAILED',
                errorMessage: err instanceof Error ? err.message : String(err),
                diagnosisSummary: err instanceof Error ? err.message : String(err),
              }
            }
          })
        )
        if (results.length === 1) {
          return { ok: !results[0].errorCode || results[0].archived !== null, data: results[0] as unknown as Record<string, unknown> }
        }
        return { ok: true, data: { count: results.length, items: results } as unknown as Record<string, unknown> }
      }

      case MR_APPROVE_TOOL_NAME: {
        const parsed = parseApproveMrArgs(args, repo)
        if (!parsed.ok) {
          return { ok: false, error: parsed.error }
        }
        const results: Array<{
          ok: boolean
          repo?: string
          number?: number
          approved?: boolean
          unapprove?: boolean
          approvals?: { approved: number; required?: number; approvedBy?: string[] }
          error?: string
        }> = []

        for (const item of parsed.targets) {
          const itemRepo = item.repo || repo
          try {
            let resolvedNumber = item.number
            let headSha: string | undefined
            if (!resolvedNumber) {
              const summary = await getGitRepoSummary({ repo: itemRepo }).catch(() => null)
              const detailRes = await getLocalMrDetail({
                repo: itemRepo,
                remoteUrl: item.remoteUrl,
                branch: summary?.currentBranch,
              })
              if (detailRes.status.state !== 'ready') {
                throw new Error(
                  detailRes.status.state === 'rate_limited'
                    ? `Platform rate limit active; retry in ${detailRes.status.retryAfterSec}s.`
                    : detailRes.status.state === 'unsupported'
                      ? 'Repository has no supported GitLab/GitHub remote.'
                      : 'Platform authorization is required before approving MR/PR.'
                )
              }
              resolvedNumber = detailRes.detail?.number
              headSha = detailRes.detail?.headSha
              if (!resolvedNumber) {
                throw new Error('No open Merge Request / Pull Request found for the current branch. Specify number explicitly.')
              }
            }
            const approvedRes = await approveLocalMergeRequest({
              repo: itemRepo,
              remoteUrl: item.remoteUrl,
              number: resolvedNumber,
              sha: headSha,
              body: item.body,
              unapprove: item.unapprove,
            })
            results.push({
              ok: true,
              repo: itemRepo,
              number: resolvedNumber,
              approved: approvedRes.approved,
              unapprove: item.unapprove,
              approvals: approvedRes.approvals,
            })
          } catch (err) {
            results.push({
              ok: false,
              repo: itemRepo,
              number: item.number,
              unapprove: item.unapprove,
              error: err instanceof Error ? err.message : 'Failed to approve merge request',
            })
          }
        }

        if (results.length === 1) {
          const single = results[0]
          return single.ok
            ? { ok: true, data: single as unknown as Record<string, unknown> }
            : { ok: false, error: single.error, data: single as unknown as Record<string, unknown> }
        }

        const succeeded = results.filter((r) => r.ok).length
        const failed = results.length - succeeded
        return {
          ok: succeeded > 0,
          data: {
            total: results.length,
            succeeded,
            failed,
            results,
          },
          ...(succeeded === 0 ? { error: results[0]?.error || 'Batch MR/PR approval failed' } : {}),
        }
      }

      case MR_COMMENT_READ_TOOL_NAME: {
        const parsed = parseReadMrCommentsArgs(args)
        const targetRepo = parsed.repo || repo
        const summary = !parsed.number ? await getGitRepoSummary({ repo: targetRepo }).catch(() => null) : null
        const detailRes = await getLocalMrDetail({
          repo: targetRepo,
          number: parsed.number,
          branch: summary?.currentBranch,
          forceRefresh: parsed.forceRefresh,
        })
        if (detailRes.status.state !== 'ready') {
          return {
            ok: false,
            error:
              detailRes.status.state === 'rate_limited'
                ? `Platform rate limit active; retry in ${detailRes.status.retryAfterSec}s.`
                : detailRes.status.state === 'unsupported'
                  ? 'Repository has no supported GitLab/GitHub remote.'
                  : 'Platform authorization is required before reading MR/PR comments.',
          }
        }
        const mrNumber = parsed.number ?? detailRes.detail?.number
        if (!mrNumber) {
          return { ok: false, error: 'No open Merge Request / Pull Request found for the current branch. Specify number explicitly.' }
        }
        const { collection } = await listLocalMrComments({
          repo: targetRepo,
          number: mrNumber,
          forceRefresh: parsed.forceRefresh,
        })
        return {
          ok: true,
          data: filterAndShapeMrComments({
            mr: detailRes.detail,
            number: mrNumber,
            collection,
            filePath: parsed.filePath,
            state: parsed.state,
          }),
        }
      }

      case MR_COMMENT_POST_TOOL_NAME: {
        const parsed = parsePostMrCommentArgs(args)
        if (!parsed.ok) {
          return { ok: false, error: parsed.error }
        }
        const targetRepo = parsed.value.repo || repo
        const summary = !parsed.value.number ? await getGitRepoSummary({ repo: targetRepo }).catch(() => null) : null
        const detailRes = await getLocalMrDetail({
          repo: targetRepo,
          number: parsed.value.number,
          branch: summary?.currentBranch,
        })
        if (detailRes.status.state !== 'ready') {
          return {
            ok: false,
            error:
              detailRes.status.state === 'rate_limited'
                ? `Platform rate limit active; retry in ${detailRes.status.retryAfterSec}s.`
                : detailRes.status.state === 'unsupported'
                  ? 'Repository has no supported GitLab/GitHub remote.'
                  : 'Platform authorization is required before posting MR/PR comments.',
          }
        }
        const mrNumber = parsed.value.number ?? detailRes.detail?.number
        if (!mrNumber) {
          return { ok: false, error: 'No open Merge Request / Pull Request found for the current branch. Specify number explicitly.' }
        }
        const input = buildCreateMrCommentInput(parsed.value, detailRes.detail?.diffRefs)
        const posted = await createLocalMrComment({
          repo: targetRepo,
          number: mrNumber,
          input,
        })
        return {
          ok: true,
          data: {
            mrNumber,
            thread: posted.thread,
            note: posted.note,
          },
        }
      }

      case ROLLBACK_PROBE_TOOL_NAME: {
        const hash = typeof args.hash === 'string' ? args.hash.trim() : ''
        if (!hash) return { ok: false, error: 'hash is required' }
        const targetRepo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : repo
        const files = Array.isArray(args.files) ? args.files.filter((f): f is string => typeof f === 'string') : undefined
        const report = await probeRollbackImpact({ repo: targetRepo, hash, files })
        return { ok: true, data: report as unknown as Record<string, unknown> }
      }

      case ROLLBACK_EXEC_TOOL_NAME: {
        const targetRepo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : repo
        if (!targetRepo) return { ok: false, error: 'Repository path is required' }
        const action = args.action === 'continue' || args.action === 'abort' ? args.action : 'start'
        const strategy: RollbackStrategyId =
          args.strategy === 'isolated_revert_mr' || args.strategy === 'cherry_pick_rebuild' || args.strategy === 'file_3way_revert' || args.strategy === 'local_reset'
            ? args.strategy
            : 'safe_revert'
        const exportMode: CherryPickRebuildExportMode | undefined = args.exportMode === 'tree_sync_branch' || args.exportMode === 'new_branch' ? args.exportMode : undefined
        const result = await executeRollbackStrategy({
          repo: targetRepo,
          action,
          hash: typeof args.hash === 'string' ? args.hash.trim() : undefined,
          strategy,
          exportMode,
          includeCommits: Array.isArray(args.includeCommits) ? args.includeCommits.filter((h): h is string => typeof h === 'string') : undefined,
          files: Array.isArray(args.files) ? args.files.filter((f): f is string => typeof f === 'string') : undefined,
          resetMode: args.resetMode === 'soft' ? 'soft' : args.resetMode === 'mixed' ? 'mixed' : undefined,
        })
        return { ok: result.ok || Boolean(result.paused), data: result as unknown as Record<string, unknown>, error: !result.ok && !result.paused ? result.message : undefined }
      }

      case WORKSPACE_CONTRACT_TOOL_NAME: {
        const query = typeof args.query === 'string' ? args.query.trim() : ''
        if (!query) return { ok: false, error: '`query` is required' }
        const hits = await searchLocalSiblingRepoContracts({
          query,
          excludeLocalPath: repo,
          groupFilter: typeof args.groupFilter === 'string' ? args.groupFilter : undefined,
          limitPerRepo: typeof args.limitPerRepo === 'number' ? args.limitPerRepo : 4,
        })
        return { ok: true, data: { query, totalMatchedRepos: hits.length, hits } }
      }

      default:
        return { ok: false, error: `Unsupported agent tool: ${tool}` }
    }
  } catch (err) {
    if (err instanceof TargetBranchNotFoundError) {
      return {
        ok: false,
        error: err.message,
        data: {
          code: err.code,
          requestedTarget: err.requestedTarget,
          matchingBranches: err.matchingBranches,
          availableBranches: err.availableBranches,
          suggestedPrefixes: err.suggestedPrefixes,
        },
      }
    }
    if (err instanceof CommitNotFoundError) {
      return {
        ok: false,
        error: err.message,
        data: {
          code: err.code,
          requestedCommit: err.requestedCommit,
          candidateCommits: err.candidateCommits,
          matchingBranches: err.matchingBranches,
        },
      }
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Tool execution failed',
    }
  }
}

/** Execute any tool available during a detached LOCAL background run. */
export async function executeBackgroundRunTool(tool: string, args: Record<string, unknown> = {}, repo?: string): Promise<ServerToolDispatchResult> {
  if (tool === 'list_projects') {
    const catalog = await listGitCatalog()
    const projects = (catalog.projects || []).map((p) => ({
      id: p.id,
      name: p.name,
      group: p.group || '',
      localPath: p.localPath || '',
      httpsUrl: p.httpsUrl || '',
      isLocal: Boolean(p.localPath),
    }))
    return {
      ok: true,
      data: { total: projects.length, projects },
    }
  }

  if (tool === 'analyze_project_groups') {
    const catalog = await listGitCatalog()
    const projects = catalog.projects || []
    const existingGroups = Array.from(new Set(projects.map((p) => (p.group || '').trim()).filter(Boolean)))
    const sourceGroup = typeof args.sourceGroup === 'string' && args.sourceGroup.trim() ? args.sourceGroup.trim() : undefined
    const plan = classifyProjects(projects, sourceGroup)
    const groupedSummary: Record<string, string[]> = {}
    const groupReasons: Record<string, string> = {}
    for (const action of plan.actions) {
      if (!groupedSummary[action.targetGroup]) groupedSummary[action.targetGroup] = []
      groupedSummary[action.targetGroup].push(action.projectName)
      if (!groupReasons[action.targetGroup] && action.reason) {
        groupReasons[action.targetGroup] = action.reason
      }
    }
    const groupStats = Object.entries(groupedSummary).map(([targetGroup, names]) => ({
      targetGroup,
      count: names.length,
      reason: groupReasons[targetGroup] || '',
      sampleProjects: names.slice(0, 6),
    }))
    return {
      ok: true,
      data: {
        message:
          plan.actions.length > 0
            ? `已为您分析 ${plan.totalProjects} 个项目，规划了 ${plan.newGroupsToCreate.length} 个新分组，建议迁移 ${plan.actions.length} 个项目。`
            : `已为您检查 ${plan.totalProjects} 个项目：当前均已归类到对应分组，无需再次迁移；若工作台仍提示某分组堆叠，可在详情页点击「标记此分组已整理」将其完成。`,
        totalProjects: plan.totalProjects,
        newGroupsToCreate: plan.newGroupsToCreate,
        existingGroups,
        groupStats,
        groupedSummary,
        plan,
      },
    }
  }

  if (tool === 'apply_project_grouping') {
    const groupsToCreate = Array.isArray(args.groupsToCreate) ? args.groupsToCreate.filter((g): g is string => typeof g === 'string' && Boolean(g.trim())) : []
    const moves = Array.isArray(args.moves) ? (args.moves as Array<{ projectId?: unknown; targetGroup?: unknown }>) : []
    const beforeCatalog = listGitCatalog()
    const sourceGroupById = new Map(beforeCatalog.projects.map((p) => [p.id, (p.group || '').trim()]))
    const affectedSourceGroups = new Set<string>()
    for (const groupName of groupsToCreate) {
      try {
        createGitFolder(groupName.trim())
      } catch {
        // Ignore already-existing folders
      }
    }
    let successCount = 0
    let failedCount = 0
    const settledByGroup: Record<string, string[]> = {}
    for (const move of moves) {
      const projectId = typeof move?.projectId === 'string' ? move.projectId.trim() : ''
      const targetGroup = typeof move?.targetGroup === 'string' ? move.targetGroup.trim() : ''
      if (!projectId || !targetGroup) continue
      const prevGroup = sourceGroupById.get(projectId)
      try {
        moveGitProject(projectId, targetGroup)
        successCount += 1
        if (prevGroup && prevGroup !== targetGroup) affectedSourceGroups.add(prevGroup)
        if (!settledByGroup[targetGroup]) settledByGroup[targetGroup] = []
        settledByGroup[targetGroup].push(projectId)
      } catch {
        failedCount += 1
      }
    }
    // Safely remove emptied custom source groups so no ghost folders remain (catalog metadata only).
    const protectedFolders = new Set(['个人项目', '工作项目', '未分组'])
    const removedEmptyGroups: string[] = []
    if (affectedSourceGroups.size > 0) {
      const afterCatalog = listGitCatalog()
      const nonEmptyGroups = new Set(afterCatalog.projects.map((p) => (p.group || '').trim()).filter(Boolean))
      for (const sourceGroup of affectedSourceGroups) {
        if (protectedFolders.has(sourceGroup) || nonEmptyGroups.has(sourceGroup)) continue
        try {
          deleteGitFolder(sourceGroup)
          removedEmptyGroups.push(sourceGroup)
        } catch {
          // Ignore folder cleanup failure
        }
      }
    }
    return {
      ok: successCount > 0 || failedCount === 0,
      data: {
        message: `Updated catalog group metadata for ${successCount} project(s) (no physical directories moved on disk)${failedCount > 0 ? `, ${failedCount} failed` : ''}${removedEmptyGroups.length > 0 ? `; removed empty group(s): ${removedEmptyGroups.join(', ')}` : ''}.`,
        successCount,
        failedCount,
        settledByGroup,
        removedEmptyGroups,
      },
      uiEffect: { tool: 'apply_project_grouping', args: { successCount, failedCount, groupsToCreate, removedEmptyGroups } },
    }
  }

  if (tool === 'open_project') {
    const needle = String(args.nameOrPath || '')
      .trim()
      .toLowerCase()
    if (!needle) {
      return { ok: false, error: '请提供要打开的项目名称或路径' }
    }
    const projects = listGitCatalog().projects || []
    let matched = projects.find((p) => p.name.toLowerCase() === needle || p.id.toLowerCase() === needle || (p.localPath && p.localPath.toLowerCase() === needle))
    if (!matched) {
      matched = projects.find((p) => p.name.toLowerCase().includes(needle) || (p.localPath && p.localPath.toLowerCase().includes(needle)))
    }
    if (!matched) {
      return {
        ok: false,
        error: `未找到匹配 "${args.nameOrPath}" 的项目`,
      }
    }
    const target = projectOpenTarget(matched) || matched.localPath || matched.httpsUrl || ''
    const url = `/git/l_${matched.id}`
    return {
      ok: true,
      data: { message: `已为您打开项目 "${matched.name}"`, project: matched, target, url },
      uiEffect: { tool: 'open_project', args: { project: matched, target, url } },
    }
  }

  if (SERVER_ONLY_UI_EFFECT_TOOLS.has(tool)) {
    return {
      ok: true,
      data: { scheduledOnClientUi: true, tool },
      uiEffect: { tool, args },
    }
  }

  const gitResult = await executeLocalServerGitTool(tool, args, repo)
  if (gitResult.ok && gitResult.data && Array.isArray((gitResult.data as { spotlightTargets?: unknown }).spotlightTargets)) {
    return {
      ...gitResult,
      uiEffect: {
        tool: 'spotlight_commits',
        args: { targets: (gitResult.data as { spotlightTargets: unknown[] }).spotlightTargets },
      },
    }
  }
  if (gitResult.ok && gitResult.data && Array.isArray((gitResult.data as { sidebarSpotlightTargets?: unknown }).sidebarSpotlightTargets)) {
    return {
      ...gitResult,
      uiEffect: {
        tool: 'yggit_mark_sidebar_items',
        args: { targets: (gitResult.data as { sidebarSpotlightTargets: unknown[] }).sidebarSpotlightTargets },
      },
    }
  }
  return gitResult
}
