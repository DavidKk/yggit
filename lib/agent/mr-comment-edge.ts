import type { ToolExecutionResponse } from '@/lib/agent/client-tool-handlers'
import { MR_APPROVE_TOOL_NAME, MR_LIST_TOOL_NAME, parseApproveMrArgs, parseListMergeRequestsArgs } from '@/lib/agent/mr-approval-tools'
import {
  buildCreateMrCommentInput,
  filterAndShapeMrComments,
  MR_COMMENT_POST_TOOL_NAME,
  MR_COMMENT_READ_TOOL_NAME,
  parsePostMrCommentArgs,
  parseReadMrCommentsArgs,
} from '@/lib/agent/mr-comment-tools'
import { buildRemoteRepoDiagnosisSummary, parseInspectRemoteRepoArgs, REMOTE_REPO_INSPECT_TOOL_NAME } from '@/lib/agent/remote-repo-tools'
import { getGitDriver } from '@/lib/git/driver'
import { clearEdgeGitCredential, getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import {
  approvePlatformMergeRequest,
  createPlatformMrComment,
  getPlatformMergeRequestDetail,
  getPlatformRemoteRepoMetadata,
  listPlatformMergeRequests,
  listPlatformMrComments,
  resolvePlatformRepoTarget,
} from '@/lib/git/platform-api'
import { projectOpenTarget, remoteIdentity } from '@/lib/git/project-access'

async function resolveEdgeRemoteUrl(repoArg?: string): Promise<string> {
  if (repoArg && /^https?:\/\//i.test(repoArg)) return repoArg

  const driver = getGitDriver()
  const catalog = await driver.getProjects()
  const projects = catalog.projects || []

  if (repoArg) {
    const reqIdentity = remoteIdentity(repoArg)
    const match = projects.find(
      (p) =>
        p.id === repoArg ||
        p.localPath === repoArg ||
        p.httpsUrl === repoArg ||
        p.name === repoArg ||
        projectOpenTarget(p) === repoArg ||
        (reqIdentity && remoteIdentity(p.httpsUrl) === reqIdentity)
    )
    if (match?.httpsUrl) return match.httpsUrl
  }

  if (typeof window !== 'undefined') {
    const queryRemote = new URLSearchParams(window.location.search).get('remote')
    if (queryRemote) return queryRemote
  }

  const remoteProj = projects.find((p) => Boolean(p.httpsUrl))
  return remoteProj?.httpsUrl || ''
}

/**
 * Execute yggit_read_mr_comments / yggit_post_mr_comment in Edge browser mode against stored remote credentials.
 */
export async function executeEdgeMrCommentTool(toolName: string, args: Record<string, unknown>): Promise<ToolExecutionResponse> {
  const repoArg = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined
  if (toolName === MR_APPROVE_TOOL_NAME) {
    const parsed = parseApproveMrArgs(args, repoArg)
    if (!parsed.ok) {
      return { ok: false, result: { error: parsed.error } }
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
      try {
        const itemRemoteUrl = item.remoteUrl || (await resolveEdgeRemoteUrl(item.repo))
        const itemTarget = resolvePlatformRepoTarget({ remoteUrl: itemRemoteUrl })
        if (!itemTarget) throw new Error('No supported GitLab/GitHub remote repository found.')
        const itemCred = await getStoredEdgeGitCredential(itemTarget.origin)
        const itemToken = itemCred?.password
        if (!itemToken) throw new Error('Platform authorization is required before approving MR/PR.')
        let resolvedNumber = item.number
        let headSha: string | undefined
        if (!resolvedNumber) {
          const driver = getGitDriver()
          const log = await driver.readLog({ repo: item.repo || itemRemoteUrl, take: 1 }).catch(() => null)
          const branch = log?.branches?.find((b) => b.current)?.name
          const { detail } = await getPlatformMergeRequestDetail({
            remoteUrl: itemRemoteUrl,
            token: itemToken,
            branch,
            onUnauthorized: () => void clearEdgeGitCredential(itemTarget.origin),
          })
          resolvedNumber = detail?.number
          headSha = detail?.headSha
          if (!resolvedNumber) {
            throw new Error('No open Merge Request / Pull Request found for the current branch. Specify number explicitly.')
          }
        }
        const approvedRes = await approvePlatformMergeRequest({
          remoteUrl: itemRemoteUrl,
          token: itemToken,
          number: resolvedNumber,
          sha: headSha,
          body: item.body,
          unapprove: item.unapprove,
          onUnauthorized: () => void clearEdgeGitCredential(itemTarget.origin),
        })
        results.push({
          ok: true,
          repo: item.repo,
          number: resolvedNumber,
          approved: approvedRes.approved,
          unapprove: item.unapprove,
          approvals: approvedRes.approvals,
        })
      } catch (err) {
        results.push({
          ok: false,
          repo: item.repo,
          number: item.number,
          unapprove: item.unapprove,
          error: err instanceof Error ? err.message : 'Failed to approve merge request',
        })
      }
    }

    clearMrClientCache()
    if (typeof window !== 'undefined' && results.some((r) => r.ok)) {
      window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
    }

    if (results.length === 1) {
      return { ok: results[0].ok, result: results[0] }
    }
    const succeeded = results.filter((r) => r.ok).length
    return {
      ok: succeeded > 0,
      result: {
        total: results.length,
        succeeded,
        failed: results.length - succeeded,
        results,
      },
    }
  }

  const remoteUrl = await resolveEdgeRemoteUrl(repoArg)
  const target = resolvePlatformRepoTarget({ remoteUrl })
  if (!target) {
    return {
      ok: false,
      result: { error: 'No supported GitLab/GitHub remote repository is currently active.' },
    }
  }

  const cred = await getStoredEdgeGitCredential(target.origin)
  const token = cred?.password
  const onUnauthorized = () => void clearEdgeGitCredential(target.origin)

  const resolveDetail = async (mrNumber?: number) => {
    let branch: string | undefined
    if (!mrNumber) {
      const driver = getGitDriver()
      const log = await driver.readLog({ repo: repoArg || remoteUrl, take: 1 }).catch(() => null)
      branch = log?.branches?.find((b) => b.current)?.name
    }
    const { detail } = await getPlatformMergeRequestDetail({
      remoteUrl,
      token,
      number: mrNumber,
      branch,
      onUnauthorized,
    })
    return detail
  }

  if (toolName === MR_LIST_TOOL_NAME) {
    const parsed = parseListMergeRequestsArgs(args)
    try {
      let branch: string | undefined
      if (parsed.scope === 'current') {
        const driver = getGitDriver()
        const log = await driver.readLog({ repo: parsed.repo || remoteUrl, take: 1 }).catch(() => null)
        branch = log?.branches?.find((b) => b.current)?.name
      }
      const { items } = await listPlatformMergeRequests({
        remoteUrl: parsed.remoteUrl || remoteUrl,
        token,
        scope: parsed.scope,
        branch,
        query: parsed.query,
        username: cred?.username,
        forceRefresh: parsed.forceRefresh,
        onUnauthorized,
      })
      return {
        ok: true,
        result: {
          scope: parsed.scope,
          totalCount: items.length,
          items,
        },
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : 'Failed to list merge requests' } }
    }
  }

  if (toolName === MR_COMMENT_READ_TOOL_NAME) {
    const parsed = parseReadMrCommentsArgs(args)
    try {
      const detail = await resolveDetail(parsed.number)
      const mrNumber = parsed.number ?? detail?.number
      if (!mrNumber) {
        return {
          ok: false,
          result: { error: 'No open Merge Request / Pull Request found for the current branch. Specify number explicitly.' },
        }
      }
      const { collection } = await listPlatformMrComments({
        remoteUrl,
        token,
        number: mrNumber,
        forceRefresh: parsed.forceRefresh,
        onUnauthorized,
      })
      return {
        ok: true,
        result: filterAndShapeMrComments({
          mr: detail,
          number: mrNumber,
          collection,
          filePath: parsed.filePath,
          state: parsed.state,
        }),
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : 'Failed to read MR comments' } }
    }
  }

  if (toolName === MR_COMMENT_POST_TOOL_NAME) {
    const parsed = parsePostMrCommentArgs(args)
    if (!parsed.ok) {
      return { ok: false, result: { error: parsed.error } }
    }
    if (!token) {
      return { ok: false, result: { error: 'Platform authorization is required before posting MR comments.' } }
    }
    try {
      const detail = await resolveDetail(parsed.value.number)
      const mrNumber = parsed.value.number ?? detail?.number
      if (!mrNumber) {
        return {
          ok: false,
          result: { error: 'No open Merge Request / Pull Request found for the current branch. Specify number explicitly.' },
        }
      }
      const input = buildCreateMrCommentInput(parsed.value, detail?.diffRefs)
      const result = await createPlatformMrComment({
        remoteUrl,
        token,
        number: mrNumber,
        input,
        onUnauthorized,
      })
      clearMrClientCache()
      return {
        ok: true,
        result: {
          mrNumber,
          thread: result.thread,
          note: result.note,
        },
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : 'Failed to post MR comment' } }
    }
  }

  if (toolName === REMOTE_REPO_INSPECT_TOOL_NAME) {
    const parsed = parseInspectRemoteRepoArgs(args)
    const items = await Promise.all(
      parsed.targets.map(async (targetArg) => {
        const targetRepo = targetArg || repoArg
        try {
          const itemRemoteUrl = parsed.remoteUrl || (await resolveEdgeRemoteUrl(targetRepo))
          const itemTarget = resolvePlatformRepoTarget({ remoteUrl: itemRemoteUrl })
          if (!itemTarget) {
            return {
              repo: targetRepo,
              remoteUrl: itemRemoteUrl,
              diagnosisSummary: itemRemoteUrl ? 'Remote host is not recognized as GitHub or GitLab.' : 'Repository has no configured HTTPS remote.',
            }
          }
          const itemCred = await getStoredEdgeGitCredential(itemTarget.origin)
          const res = await getPlatformRemoteRepoMetadata({
            remoteUrl: itemRemoteUrl,
            token: itemCred?.password,
            forceRefresh: parsed.forceRefresh,
            onUnauthorized: () => void clearEdgeGitCredential(itemTarget.origin),
          })
          return {
            repo: targetRepo,
            remoteUrl: itemRemoteUrl,
            ...res.metadata,
            diagnosisSummary: buildRemoteRepoDiagnosisSummary({ metadata: res.metadata }),
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          return {
            repo: targetRepo,
            errorMessage: msg,
            diagnosisSummary: msg,
          }
        }
      })
    )
    return {
      ok: true,
      result: items.length === 1 ? items[0] : { count: items.length, items },
    }
  }

  return { ok: false, result: { error: `Unsupported MR comment tool: ${toolName}` } }
}
