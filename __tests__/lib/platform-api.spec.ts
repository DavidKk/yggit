import {
  clearPlatformApiCache,
  getPlatformMergeRequestDetail,
  listPlatformMergeRequests,
  PlatformApiError,
  resolvePlatformRepoTarget,
  scrubPlatformSecrets,
} from '@/lib/git/platform-api'
import { guardedPlatformGet } from '@/lib/git/platform-api/rate-limit-guard'
import { completePlatformOAuthCallback, startPlatformOAuth } from '@/services/git/platform-oauth'

describe('platform-api client & endpoint resolver', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    clearPlatformApiCache()
    jest.restoreAllMocks()
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it('resolves GitHub HTTPS/SSH and GitLab subgroup/enterprise hosts accurately', () => {
    expect(resolvePlatformRepoTarget({ remoteUrl: 'git@github.com:octocat/hello-world.git' })).toEqual({
      provider: 'github',
      host: 'github.com',
      origin: 'https://github.com',
      apiBaseUrl: 'https://api.github.com',
      repoSlug: 'octocat/hello-world',
      owner: 'octocat',
      repo: 'hello-world',
    })

    expect(resolvePlatformRepoTarget({ remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/ai/yggit.git' })).toEqual({
      provider: 'gitlab',
      host: 'git.inshopline.com',
      origin: 'https://git.inshopline.com',
      apiBaseUrl: 'https://git.inshopline.com/api/v4',
      repoSlug: 'shopline/center-1/website/ai/yggit',
    })

    expect(resolvePlatformRepoTarget({ remoteUrl: '/Users/dev/local-bare.git' })).toBeNull()
  })

  it('reuses cached data on 304 Not Modified with ETag and respects TTL cache', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, v: 1 }), {
          status: 200,
          headers: { etag: '"v1"' },
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 304,
          headers: { etag: '"v1"' },
        })
      )
    global.fetch = fetchMock as unknown as typeof fetch

    const first = await guardedPlatformGet<{ ok: boolean; v: number }>({
      origin: 'https://api.github.com',
      url: 'https://api.github.com/repos/o/r/pulls',
      cacheKey: 'k1',
    })
    expect(first).toEqual({ ok: true, v: 1 })

    const second = await guardedPlatformGet<{ ok: boolean; v: number }>({
      origin: 'https://api.github.com',
      url: 'https://api.github.com/repos/o/r/pulls',
      cacheKey: 'k1',
      forceRefresh: true,
    })
    expect(second).toEqual({ ok: true, v: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((fetchMock.mock.calls[1][1] as RequestInit).headers).toMatchObject({ 'If-None-Match': '"v1"' })
  })

  it('trips cooldown circuit breaker on 429 Retry-After without hammering API', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(
      new Response('rate limit', {
        status: 429,
        headers: { 'retry-after': '45' },
      })
    )
    global.fetch = fetchMock as unknown as typeof fetch

    await expect(
      guardedPlatformGet({
        origin: 'https://git.example.com',
        url: 'https://git.example.com/api/v4/projects/1/merge_requests',
        cacheKey: 'gl-rl',
      })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterSec: 45 })

    // Subsequent call during cooldown fails locally without hitting fetch
    await expect(
      guardedPlatformGet({
        origin: 'https://git.example.com',
        url: 'https://git.example.com/api/v4/projects/1/merge_requests',
        cacheKey: 'gl-rl-2',
      })
    ).rejects.toBeInstanceOf(PlatformApiError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('triggers onUnauthorized on 401 and scrubs secret tokens from errors', async () => {
    const onUnauthorized = jest.fn()
    global.fetch = jest.fn().mockResolvedValueOnce(new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch

    await expect(
      guardedPlatformGet({
        origin: 'https://gitlab.com',
        url: 'https://gitlab.com/api/v4/user',
        cacheKey: 'gl-401',
        headers: { 'PRIVATE-TOKEN': 'glpat-super-secret-xyz' },
        secretsToScrub: ['glpat-super-secret-xyz'],
        onUnauthorized,
      })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 })

    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(scrubPlatformSecrets('Authorization: Bearer ghp_12345 failed glpat-super-secret-xyz', ['glpat-super-secret-xyz'])).toBe(
      'Authorization: Bearer [REDACTED] failed [REDACTED]'
    )
  })

  it('maps GitLab subgroup MRs and GitHub PR commit detail cleanly', async () => {
    const fetchMock = jest
      .fn()
      // listPlatformMergeRequests (GitLab)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              iid: 128,
              title: 'feat: unify conflict diff',
              state: 'opened',
              draft: false,
              source_branch: 'feat/conflict-ui',
              target_branch: 'master',
              has_conflicts: true,
              detailed_merge_status: 'conflict',
              diff_refs: { head_sha: 'abc1234', base_sha: 'base111' },
              head_pipeline: { status: 'failed', web_url: 'https://git.example.com/p/1' },
              author: { username: 'alice', name: 'Alice' },
              web_url: 'https://git.example.com/org/sub/repo/-/merge_requests/128',
              updated_at: '2026-12-11T08:00:00Z',
            },
          ]),
          { status: 200 }
        )
      )
      // getPlatformMergeRequestDetail (GitHub commit -> pulls -> detail -> reviews -> checks)
      .mockResolvedValueOnce(new Response(JSON.stringify([{ number: 42 }]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            number: 42,
            title: 'fix: parser guard',
            body: 'Resolves edge case',
            state: 'closed',
            merged_at: '2026-12-11T09:00:00Z',
            merge_commit_sha: 'm123456',
            head: { ref: 'fix/guard', sha: 'h999999' },
            base: { ref: 'main', sha: 'b000000' },
            user: { login: 'bob' },
            merged_by: { login: 'carol' },
            html_url: 'https://github.com/org/repo/pull/42',
            updated_at: '2026-12-11T09:00:00Z',
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify([{ state: 'APPROVED', user: { login: 'carol' } }]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ check_runs: [{ name: 'test', status: 'completed', conclusion: 'success', html_url: 'https://github.com/run/1' }] }), { status: 200 })
      )

    global.fetch = fetchMock as unknown as typeof fetch

    const glRes = await listPlatformMergeRequests({
      remoteUrl: 'https://git.example.com/org/sub/repo.git',
      token: 'gl-tok',
      scope: 'open',
      branch: 'feat/unrelated-branch',
    })
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('source_branch=')
    expect(glRes.target?.provider).toBe('gitlab')
    expect(glRes.items).toHaveLength(1)
    expect(glRes.items[0]).toMatchObject({
      number: 128,
      mergeableStatus: 'conflicting',
      pipelineStatus: 'failed',
      headSha: 'abc1234',
    })

    const ghDetail = await getPlatformMergeRequestDetail({
      remoteUrl: 'https://github.com/org/repo.git',
      token: 'gh-tok',
      commitHash: 'm123456',
    })
    expect(ghDetail.detail).toMatchObject({
      number: 42,
      state: 'merged',
      approvals: { approved: 1 },
      pipelineStatus: 'success',
      mergedBy: 'carol',
    })
  })

  it('generates PKCE OAuth URLs, rejects metadata hosts, and handles single-use callbacks safely', async () => {
    expect(() =>
      startPlatformOAuth({
        provider: 'gitlab',
        origin: 'http://169.254.169.254',
        host: '169.254.169.254',
        mode: 'local',
        requestOrigin: 'http://localhost:9009',
        clientId: 'cid-1',
      })
    ).toThrow(/Metadata host/)

    const started = startPlatformOAuth({
      provider: 'gitlab',
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
      mode: 'edge',
      requestOrigin: 'http://localhost:9009',
      clientId: 'cid-gl-1',
    })
    const authUrl = new URL(started.authorizeUrl)
    expect(authUrl.origin).toBe('https://git.inshopline.com')
    expect(authUrl.pathname).toBe('/oauth/authorize')
    expect(authUrl.searchParams.get('client_id')).toBe('cid-gl-1')
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')
    expect(authUrl.searchParams.get('scope')).toBe('read_api')

    global.fetch = jest.fn().mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'oauth-token-123' }), { status: 200 })) as unknown as typeof fetch

    const done = await completePlatformOAuthCallback({ code: 'auth-code-1', state: started.state })
    expect(done).toMatchObject({
      ok: true,
      mode: 'edge',
      provider: 'gitlab',
      accessToken: 'oauth-token-123',
    })

    // Replaying the same state must be rejected
    const replay = await completePlatformOAuthCallback({ code: 'auth-code-1', state: started.state })
    expect(replay.ok).toBe(false)
  })
})
