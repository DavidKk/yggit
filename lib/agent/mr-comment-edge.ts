import type { ToolExecutionResponse } from '@/lib/agent/client-tool-handlers'
import {
  buildCreateMrCommentInput,
  filterAndShapeMrComments,
  MR_COMMENT_POST_TOOL_NAME,
  MR_COMMENT_READ_TOOL_NAME,
  parsePostMrCommentArgs,
  parseReadMrCommentsArgs,
} from '@/lib/agent/mr-comment-tools'
import { getGitDriver } from '@/lib/git/driver'
import { clearEdgeGitCredential, getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { createPlatformMrComment, getPlatformMergeRequestDetail, listPlatformMrComments, resolvePlatformRepoTarget } from '@/lib/git/platform-api'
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

  return { ok: false, result: { error: `Unsupported MR comment tool: ${toolName}` } }
}
