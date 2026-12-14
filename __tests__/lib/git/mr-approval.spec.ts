import { MR_APPROVE_TOOL_NAME, MR_LIST_TOOL_NAME, parseApproveMrArgs, parseListMergeRequestsArgs } from '@/lib/agent/mr-approval-tools'
import { assessAgentToolCall } from '@/lib/agent/permissions'
import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import { approveGitHubPullRequest } from '@/lib/git/platform-api/github-adapter'
import { approveGitLabMergeRequest } from '@/lib/git/platform-api/gitlab-adapter'
import { clearPlatformApiCache } from '@/lib/git/platform-api/rate-limit-guard'
import type { PlatformRepoTarget } from '@/lib/git/platform-mr-types'
import { executeLocalServerGitTool } from '@/services/agent/server-tools'
import * as platformMrService from '@/services/git/platform-mr'

describe('MR/PR approval platform adapters, API policy, and Agent tools', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    clearPlatformApiCache()
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('registers post:/api/git/mr/approve as local-only repo:write and classifies Agent MR tools cleanly', () => {
    expect(resolveApiAccessScope('post:/api/git/mr/approve')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('post:/api/git/mr/approve')).toBe('repo:write')

    const listAssessment = assessAgentToolCall(MR_LIST_TOOL_NAME, { scope: 'open' })
    expect(listAssessment.risk).toBe('readonly')
    expect(listAssessment.category).toBe('read_status_log')

    const singleApprove = assessAgentToolCall(MR_APPROVE_TOOL_NAME, { number: 1937 })
    expect(singleApprove.risk).toBe('write')
    expect(singleApprove.category).toBe('remote_push')
    expect(singleApprove.summary).toBe('Approve #1937')

    const batchApprove = assessAgentToolCall(MR_APPROVE_TOOL_NAME, { numbers: [1937, 1938] })
    expect(batchApprove.risk).toBe('write')
    expect(batchApprove.summary).toBe('Approve 2 MR/PR items')
  })

  it('approves and unapproves GitLab MRs via REST endpoints', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ approvals_required: 1, approved_by: [{ user: { username: 'alice' } }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ approvals_required: 1, approved_by: [] }),
      })
    global.fetch = fetchMock as unknown as typeof fetch

    const target: PlatformRepoTarget = {
      provider: 'gitlab',
      host: 'git.inshopline.com',
      origin: 'https://git.inshopline.com',
      apiBaseUrl: 'https://git.inshopline.com/api/v4',
      repoSlug: 'shopline/center-1/website/frontend/sline-theme-editor',
    }

    const approved = await approveGitLabMergeRequest({ target, number: 1937, token: 'gl-tok', sha: 'deadbeef' })
    expect(approved).toEqual({
      approved: true,
      approvals: { approved: 1, required: 1, approvedBy: ['alice'] },
    })
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://git.inshopline.com/api/v4/projects/shopline%2Fcenter-1%2Fwebsite%2Ffrontend%2Fsline-theme-editor/merge_requests/1937/approve'
    )
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: 'POST', body: JSON.stringify({ sha: 'deadbeef' }) }))

    const unapproved = await approveGitLabMergeRequest({ target, number: 1937, token: 'gl-tok', unapprove: true })
    expect(unapproved).toEqual({
      approved: false,
      approvals: { approved: 0, required: 1, approvedBy: [] },
    })
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://git.inshopline.com/api/v4/projects/shopline%2Fcenter-1%2Fwebsite%2Ffrontend%2Fsline-theme-editor/merge_requests/1937/unapprove'
    )
  })

  it('approves GitHub PRs by submitting an APPROVE review event', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 99, state: 'APPROVED' }),
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const target: PlatformRepoTarget = {
      provider: 'github',
      host: 'github.com',
      origin: 'https://github.com',
      apiBaseUrl: 'https://api.github.com',
      repoSlug: 'octocat/repo',
      owner: 'octocat',
      repo: 'repo',
    }

    const res = await approveGitHubPullRequest({ target, number: 42, token: 'gh-tok', body: 'LGTM' })
    expect(res).toEqual({ approved: true })
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.github.com/repos/octocat/repo/pulls/42/reviews')
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: 'POST', body: JSON.stringify({ event: 'APPROVE', body: 'LGTM' }) }))
  })

  it('parses single, numbers[], and cross-repo items[] batch MR approval payloads with deduplication', () => {
    expect(parseListMergeRequestsArgs({ scope: 'mine', query: 'sline', forceRefresh: true })).toEqual({
      repo: undefined,
      remoteUrl: undefined,
      scope: 'mine',
      query: 'sline',
      forceRefresh: true,
    })

    const single = parseApproveMrArgs({ number: '!1937' }, '/repos/a')
    expect(single).toEqual({
      ok: true,
      targets: [{ repo: '/repos/a', remoteUrl: undefined, number: 1937, body: undefined, unapprove: false }],
    })

    const batchNums = parseApproveMrArgs({ numbers: [101, '#102', 101], body: 'LGTM' }, '/repos/a')
    expect(batchNums).toEqual({
      ok: true,
      targets: [
        { repo: '/repos/a', remoteUrl: undefined, number: 101, body: 'LGTM', unapprove: false },
        { repo: '/repos/a', remoteUrl: undefined, number: 102, body: 'LGTM', unapprove: false },
      ],
    })

    const crossRepo = parseApproveMrArgs({
      items: [
        { repo: '/repos/a', number: 10 },
        { repo: '/repos/b', number: 20, unapprove: true },
      ],
    })
    expect(crossRepo).toEqual({
      ok: true,
      targets: [
        { repo: '/repos/a', remoteUrl: undefined, number: 10, body: undefined, unapprove: false },
        { repo: '/repos/b', remoteUrl: undefined, number: 20, body: undefined, unapprove: true },
      ],
    })
  })

  it('executes single and resilient batch MR approval through server tools', async () => {
    const approveSpy = jest
      .spyOn(platformMrService, 'approveLocalMergeRequest')
      .mockResolvedValueOnce({
        status: { state: 'ready', provider: 'gitlab', host: 'git.inshopline.com', apiBaseUrl: '', repoSlug: 'org/repo' },
        approved: true,
        approvals: { approved: 1, approvedBy: ['david'] },
      })
      .mockRejectedValueOnce(new Error('422 Cannot approve own pull request'))

    const batchRes = await executeLocalServerGitTool(MR_APPROVE_TOOL_NAME, { numbers: [10, 11] }, '/repos/demo')

    expect(approveSpy).toHaveBeenCalledTimes(2)
    expect(batchRes.ok).toBe(true)
    expect(batchRes.data).toMatchObject({
      total: 2,
      succeeded: 1,
      failed: 1,
      results: [
        { ok: true, repo: '/repos/demo', number: 10, approved: true },
        { ok: false, repo: '/repos/demo', number: 11, error: '422 Cannot approve own pull request' },
      ],
    })
  })
})
