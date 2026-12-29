import { assertGitHostAllowed, assertRemoteApiHostAllowed, isGitHostAllowed } from '@/lib/git/cors-proxy'
import { inferRemoteGitProvider, parseGitLabRepoUrl, readGitLabRemoteBlobData, readGitLabRemoteCommitChanges, readGitLabRemoteLog } from '@/services/git/remote-gitlab-provider'

const mockAssertSafeOutboundUrl = jest.fn()

jest.mock('@/lib/security/ssrf', () => ({
  assertSafeOutboundUrl: (...args: unknown[]) => mockAssertSafeOutboundUrl(...args),
  resolveAndValidateOutboundIps: jest.fn(),
}))

describe('Allowlisted remote Git host & GitLab REST v4 read-only provider', () => {
  const originalEnv = process.env
  const originalFetch = global.fetch

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      YGGIT_GIT_PROXY_ENABLED: '1',
      YGGIT_GIT_PROXY_ALLOWED_HOSTS: 'git.inshopline.com,github.com',
      GITLAB_TOKEN: 'server-admin-token-must-never-be-used',
    }
    mockAssertSafeOutboundUrl.mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    process.env = originalEnv
    global.fetch = originalFetch
  })

  it('enforces YGGIT_GIT_PROXY_ALLOWED_HOSTS, enablement flag, port, and self-SSRF checks', () => {
    expect(isGitHostAllowed('git.inshopline.com')).toBe(true)
    expect(isGitHostAllowed('GIT.INSHOPLINE.COM')).toBe(true)
    expect(isGitHostAllowed('evil.example.com')).toBe(false)
    expect(inferRemoteGitProvider('github.com')).toBe('github')
    expect(inferRemoteGitProvider('git.inshopline.com')).toBe('gitlab')

    expect(() => assertGitHostAllowed('evil.example.com')).toThrow(/YGGIT_GIT_PROXY_ALLOWED_HOSTS/)
    expect(() => assertRemoteApiHostAllowed('https://git.inshopline.com:8443/group/repo.git')).toThrow(/Non-standard port/)
    expect(() => assertRemoteApiHostAllowed('https://git.inshopline.com/group/repo.git', 'git.inshopline.com')).toThrow(/application server/)
    expect(() => assertRemoteApiHostAllowed('https://user:pass@git.inshopline.com/group/repo.git')).toThrow(/credentials/)

    process.env.YGGIT_GIT_PROXY_ENABLED = '0'
    expect(isGitHostAllowed('git.inshopline.com')).toBe(false)
  })

  it('parses HTTPS, SSH SCP, and fingerprint GitLab repository URLs with nested groups', () => {
    expect(parseGitLabRepoUrl('https://git.inshopline.com/shopline/center-1/website/backend/admin.git')).toEqual({
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
      projectPath: 'shopline/center-1/website/backend/admin',
    })
    expect(parseGitLabRepoUrl('git@git.inshopline.com:shopline/center-1/website/backend/admin.git')).toEqual({
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
      projectPath: 'shopline/center-1/website/backend/admin',
    })
    expect(parseGitLabRepoUrl('git.inshopline.com/shopline/center-1/website/backend/admin')).toEqual({
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
      projectPath: 'shopline/center-1/website/backend/admin',
    })
    expect(parseGitLabRepoUrl('https://user:secret@git.inshopline.com/a/b.git')).toBeNull()
  })

  it('reads log, diff, and blob using ONLY the caller token and marks GitLogView readOnlyRemote', async () => {
    const seenHeaders: Array<Record<string, string>> = []
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      seenHeaders.push((init?.headers as Record<string, string>) || {})
      if (url.endsWith('/repository/branches?per_page=100')) {
        return new Response(JSON.stringify([{ name: 'master', commit: { id: 'aaa111' }, default: true }]), { status: 200 })
      }
      if (url.endsWith('/repository/tags?per_page=100')) {
        return new Response(JSON.stringify([{ name: 'v1.0.0', commit: { id: 'aaa111' } }]), { status: 200 })
      }
      if (url.includes('/repository/commits?')) {
        return new Response(
          JSON.stringify([
            {
              id: 'aaa111',
              parent_ids: ['bbb222'],
              message: 'feat: hello\n\ndetails',
              author_name: 'Alice',
              author_email: 'alice@example.com',
              authored_date: '2026-12-28T10:00:00Z',
            },
          ]),
          { status: 200 }
        )
      }
      if (url.includes('/repository/commits/aaa111/diff')) {
        return new Response(
          JSON.stringify([
            {
              old_path: 'storespeed/boot.go',
              new_path: 'storespeed/boot.go',
              diff: '@@ -1 +1 @@\n-old\n+new\n',
            },
          ]),
          { status: 200 }
        )
      }
      if (url.includes('/repository/files/')) {
        return new Response('package main\n', { status: 200 })
      }
      return new Response(
        JSON.stringify({
          id: 42,
          name: 'admin',
          path_with_namespace: 'shopline/center-1/website/backend/admin',
          default_branch: 'master',
          http_url_to_repo: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
        }),
        { status: 200 }
      )
    }) as jest.Mock

    const repoUrl = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'
    const log = await readGitLabRemoteLog({ repoUrl, token: 'user-pat-123', authType: 'pat' })
    expect(log.readOnlyRemote).toBe(true)
    expect(log.branch).toBe('master')
    expect(log.commits[0].refs).toEqual(['HEAD -> master', 'tag: v1.0.0'])

    const changes = await readGitLabRemoteCommitChanges({ repoUrl, hash: 'aaa111', token: 'user-oauth-456', authType: 'oauth' })
    expect(changes.files).toEqual([{ status: 'M', path: 'storespeed/boot.go', oldPath: '' }])
    expect(changes.patch).toContain('+new')

    const blob = await readGitLabRemoteBlobData({ repoUrl, hash: 'aaa111', path: 'storespeed/boot.go', token: 'user-pat-123', authType: 'pat' })
    expect(blob).toEqual({ content: 'package main\n', binary: false })

    // Verify caller token was forwarded and server env admin token was never injected
    expect(seenHeaders[0]['PRIVATE-TOKEN']).toBe('user-pat-123')
    expect(seenHeaders.some((h) => h.Authorization === 'Bearer user-oauth-456')).toBe(true)
    expect(seenHeaders.some((h) => Object.values(h).includes('server-admin-token-must-never-be-used'))).toBe(false)
  })

  it('blocks cross-origin redirects and non-allowlisted hosts before making upstream requests', async () => {
    const fetchMock = jest.fn(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example.com/steal' } }))
    global.fetch = fetchMock as unknown as jest.Mock

    await expect(
      readGitLabRemoteLog({
        repoUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
        token: 'user-pat-123',
      })
    ).rejects.toThrow(/Cross-origin redirect/)

    fetchMock.mockClear()
    await expect(
      readGitLabRemoteLog({
        repoUrl: 'https://evil.example.com/org/repo.git',
        token: 'user-pat-123',
      })
    ).rejects.toThrow(/YGGIT_GIT_PROXY_ALLOWED_HOSTS/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('caps streamed remote blob reads at 2MB and cancels the upstream stream', async () => {
    const cancelMock = jest.fn()
    let pulls = 0
    const chunkSize = 512 * 1024
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        controller.enqueue(new Uint8Array(chunkSize).fill(65))
        if (pulls >= 10) controller.close()
      },
      cancel: cancelMock,
    })
    global.fetch = jest.fn(async () => new Response(stream, { status: 200 })) as unknown as jest.Mock

    const blob = await readGitLabRemoteBlobData({
      repoUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
      hash: 'aaa111',
      path: 'large.txt',
      token: 'user-pat-123',
    })

    expect(blob.binary).toBe(false)
    expect(blob.content.length).toBe(2 * 1024 * 1024)
    expect(cancelMock).toHaveBeenCalled()
    expect(pulls).toBeLessThan(10)
  })

  it('sanitizes wildcard branch="*" and fetches target commit window when locate is on a non-default branch', async () => {
    const seenUrls: string[] = []
    const sharedHash = 'b94d86a1e2ede65035f3e7e10d832075ce61c9fe'
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      seenUrls.push(url)
      if (url.endsWith('/repository/branches?per_page=100')) {
        return new Response(JSON.stringify([{ name: 'master', commit: { id: 'aaa111' }, default: true }]), { status: 200 })
      }
      if (url.endsWith('/repository/tags?per_page=100')) {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url.includes(`ref_name=${sharedHash}`)) {
        return new Response(
          JSON.stringify([
            {
              id: sharedHash,
              parent_ids: ['aaa111'],
              message: 'feat(domain): add udb grpc client to boot.go',
              author_name: 'huangji',
              author_email: 'huangji@example.com',
              authored_date: '2026-12-29T08:00:00Z',
            },
          ]),
          { status: 200 }
        )
      }
      if (url.includes('/repository/commits?')) {
        return new Response(
          JSON.stringify([
            {
              id: 'aaa111',
              parent_ids: [],
              message: 'chore: default branch head',
              author_name: 'Alice',
              author_email: 'alice@example.com',
              authored_date: '2026-12-28T10:00:00Z',
            },
          ]),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          id: 42,
          name: 'admin',
          path_with_namespace: 'shopline/center-1/website/backend/admin',
          default_branch: 'master',
          http_url_to_repo: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
        }),
        { status: 200 }
      )
    }) as jest.Mock

    const view = await readGitLabRemoteLog({
      repoUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
      branch: '*',
      locate: sharedHash,
      token: 'user-pat-123',
      authType: 'pat',
    })

    expect(seenUrls.some((u) => u.includes('ref_name=*'))).toBe(false)
    expect(seenUrls.some((u) => u.includes('ref_name=master'))).toBe(true)
    expect(seenUrls.some((u) => u.includes(`ref_name=${sharedHash}`))).toBe(true)
    expect(view.commits.map((c) => c.hash)).toEqual(['aaa111', sharedHash])
  })
})
