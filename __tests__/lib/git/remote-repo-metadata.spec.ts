/** @jest-environment jsdom */

import { assessAgentToolCall } from '@/lib/agent/permissions'
import { buildRemoteRepoDiagnosisSummary, REMOTE_REPO_INSPECT_TOOL_NAME } from '@/lib/agent/remote-repo-tools'
import { clearPlatformApiCache, getPlatformBranchGovernance, getPlatformRemoteRepoMetadata } from '@/lib/git/platform-api'

function mockResponse(payload: unknown, status = 200): Response {
  const textBody = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => textBody,
    json: async () => payload,
  } as unknown as Response
}

describe('Remote OpenAPI repository archived & read-only metadata', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    clearPlatformApiCache()
    jest.restoreAllMocks()
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it('extracts archived & readOnly status from GitLab OpenAPI /projects/:id and shares cache with governance', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url.endsWith('/api/v4/projects/shopline%2Fbackend%2Fbrowserless-runner-go')) {
        return mockResponse({
          default_branch: 'master',
          archived: true,
          visibility: 'private',
          repository_access_level: 'enabled',
          web_url: 'https://git.inshopline.com/shopline/backend/browserless-runner-go',
          permissions: {
            project_access: null,
            group_access: { access_level: 30 },
          },
        })
      }
      if (url.includes('/protected_branches')) {
        return mockResponse([{ name: 'master', allow_force_push: false }])
      }
      return mockResponse({}, 404)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const metaRes = await getPlatformRemoteRepoMetadata({
      remoteUrl: 'https://git.inshopline.com/shopline/backend/browserless-runner-go.git',
      token: 'glpat-test-token',
    })

    expect(metaRes.metadata).toMatchObject({
      provider: 'gitlab',
      archived: true,
      readOnly: true,
      readOnlyReason: 'archived',
      canPush: false,
      defaultBranch: 'master',
      visibility: 'private',
    })
    expect(buildRemoteRepoDiagnosisSummary({ metadata: metaRes.metadata })).toContain('archived on gitlab (read-only)')

    const govRes = await getPlatformBranchGovernance({
      remoteUrl: 'https://git.inshopline.com/shopline/backend/browserless-runner-go.git',
      token: 'glpat-test-token',
    })
    expect(govRes.governance).toMatchObject({
      provider: 'gitlab',
      defaultBranch: 'master',
      archived: true,
      readOnly: true,
      protectedBranches: ['master'],
    })
    // Project metadata request hits cache on the subsequent governance call
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('detects disabled repository_access_level on GitLab and read-only permissions on GitHub', async () => {
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/api/v4/projects/')) {
        return mockResponse({
          default_branch: 'main',
          archived: false,
          visibility: 'private',
          repository_access_level: 'disabled',
        })
      }
      if (url.includes('/repos/octocat/readonly-repo')) {
        return mockResponse({
          default_branch: 'main',
          archived: false,
          disabled: false,
          visibility: 'private',
          permissions: { pull: true, push: false, admin: false },
        })
      }
      return mockResponse({}, 404)
    }) as unknown as typeof fetch

    const gitlabDisabled = await getPlatformRemoteRepoMetadata({
      remoteUrl: 'https://gitlab.example.com/team/disabled-repo.git',
      token: 'glpat-1',
    })
    expect(gitlabDisabled.metadata).toMatchObject({
      archived: false,
      readOnly: true,
      readOnlyReason: 'repository_disabled',
      canPull: false,
      canPush: false,
    })

    const githubReadonly = await getPlatformRemoteRepoMetadata({
      remoteUrl: 'https://github.com/octocat/readonly-repo.git',
      token: 'ghp-1',
    })
    expect(githubReadonly.metadata).toMatchObject({
      archived: false,
      readOnly: true,
      readOnlyReason: 'access_read_only',
      canPull: true,
      canPush: false,
    })
  })

  it('registers yggit_inspect_remote_repo as readonly and summarizes OpenAPI error states cleanly', () => {
    const assessment = assessAgentToolCall(REMOTE_REPO_INSPECT_TOOL_NAME, { repos: ['browserless-runner-go'] })
    expect(assessment.risk).toBe('readonly')
    expect(buildRemoteRepoDiagnosisSummary({ metadata: null, errorCode: 'UNAUTHENTICATED' })).toContain('authorization')
    expect(buildRemoteRepoDiagnosisSummary({ metadata: null, errorCode: 'NOT_FOUND' })).toContain('404 Not Found')
  })
})
