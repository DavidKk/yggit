import dns from 'node:dns/promises'

import {
  assertSameOriginProxyRequest,
  assertValidGitSmartHttpTarget,
  buildGitProxyTargetUrl,
  clearGitProxyPublicRepoCache,
  forwardGitProxyRequest,
  GitProxyValidationError,
  pickProxyRequestHeaders,
  pickProxyResponseHeaders,
  readBoundedBody,
  resolveGitCorsProxyPrefix,
  validateGitProxyTarget,
} from '@/lib/git/cors-proxy'
import { isDisallowedOutboundIp, resolveAndValidateOutboundIps } from '@/lib/security/ssrf'

describe('Git Smart HTTP CORS proxy & SSRF hardening', () => {
  const prevService = process.env.YGGIT_SERVICE
  const prevAllowedHosts = process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS
  const prevAllowPrivate = process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE
  const prevProxyEnabled = process.env.YGGIT_GIT_PROXY_ENABLED

  afterEach(() => {
    jest.restoreAllMocks()
    clearGitProxyPublicRepoCache()
    if (prevService === undefined) delete process.env.YGGIT_SERVICE
    else process.env.YGGIT_SERVICE = prevService
    if (prevAllowedHosts === undefined) delete process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS
    else process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS = prevAllowedHosts
    if (prevAllowPrivate === undefined) delete process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE
    else process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE = prevAllowPrivate
    if (prevProxyEnabled === undefined) delete process.env.YGGIT_GIT_PROXY_ENABLED
    else process.env.YGGIT_GIT_PROXY_ENABLED = prevProxyEnabled
  })

  it('builds corsProxy scheme prefixes and rejects traversal segments', () => {
    expect(resolveGitCorsProxyPrefix('https://github.com/org/repo.git')).toBe('/api/git-proxy/https')
    expect(resolveGitCorsProxyPrefix('http://git.example.com/org/repo.git')).toBe('/api/git-proxy/http')
    expect(resolveGitCorsProxyPrefix('git@github.com:org/repo.git')).toBeUndefined()

    expect(buildGitProxyTargetUrl(['https', 'github.com', 'org', 'repo.git', 'info', 'refs'], '?service=git-receive-pack')).toBe(
      'https://github.com/org/repo.git/info/refs?service=git-receive-pack'
    )
    expect(buildGitProxyTargetUrl(['http', 'git.example.com', 'repo.git', 'git-upload-pack'])).toBe('http://git.example.com/repo.git/git-upload-pack')
    expect(buildGitProxyTargetUrl(['github.com', 'org', 'repo.git', 'info', 'refs'], '?service=git-upload-pack')).toBe(
      'https://github.com/org/repo.git/info/refs?service=git-upload-pack'
    )
    expect(() => buildGitProxyTargetUrl(['https'])).toThrow(GitProxyValidationError)
    expect(() => buildGitProxyTargetUrl(['https', 'github.com', '..', 'evil', 'info', 'refs'])).toThrow(/Invalid path segment/)
  })

  it('enforces default public Git allowlist in both remote and local modes, custom allowlists, ports, and self-SSRF checks', () => {
    process.env.YGGIT_SERVICE = 'remote'
    delete process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS

    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/info/refs?service=git-receive-pack'), 'GET')).not.toThrow()
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com:443/org/repo.git/git-receive-pack'), 'POST', 'application/x-git-receive-pack-request')).not.toThrow()

    expect(() => assertValidGitSmartHttpTarget(new URL('https://arbitrary.example/org/repo.git/info/refs?service=git-upload-pack'), 'GET')).toThrow(/YGGIT_GIT_PROXY_ALLOWED_HOSTS/)

    process.env.YGGIT_SERVICE = 'local'
    expect(() => assertValidGitSmartHttpTarget(new URL('https://arbitrary.example/org/repo.git/info/refs?service=git-upload-pack'), 'GET')).toThrow(/YGGIT_GIT_PROXY_ALLOWED_HOSTS/)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/info/refs?service=git-upload-pack'), 'GET', null, 'github.com')).toThrow(/itself/)

    process.env.YGGIT_SERVICE = 'remote'
    expect(() => assertValidGitSmartHttpTarget(new URL('http://github.com/org/repo.git/info/refs?service=git-upload-pack'), 'GET')).toThrow(/HTTPS/i)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com:6379/org/repo.git/info/refs?service=git-upload-pack'), 'GET')).toThrow(/port/i)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/git-receive-pack'), 'POST', 'application/json')).toThrow(/Content-Type/)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/README.md'), 'GET')).toThrow(/info\/refs/)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/info/refs?service=evil'), 'GET')).toThrow(/service/)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/info/refs?service=git-receive-pack'), 'DELETE')).toThrow(/not allowed/)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/git-receive-pack#frag'), 'POST')).toThrow(/fragments/)

    process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS = 'github.com,gitlab.com'
    expect(() => assertValidGitSmartHttpTarget(new URL('https://evil.example/org/repo.git/info/refs?service=git-upload-pack'), 'GET')).toThrow(/YGGIT_GIT_PROXY_ALLOWED_HOSTS/)
    expect(() => assertValidGitSmartHttpTarget(new URL('https://gitlab.com/org/repo.git/info/refs?service=git-upload-pack'), 'GET')).not.toThrow()

    process.env.YGGIT_GIT_PROXY_ENABLED = '0'
    expect(() => assertValidGitSmartHttpTarget(new URL('https://github.com/org/repo.git/info/refs?service=git-upload-pack'), 'GET')).toThrow(/disabled/)
  })

  it('blocks trailing-dot SSRF, IPv6 transition ranges, loopback in local mode, and permits LAN only for explicit custom hosts', async () => {
    process.env.YGGIT_SERVICE = 'local'
    process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS = '192.168.1.50,127.0.0.1'
    await expect(validateGitProxyTarget('https://192.168.1.50/org/repo.git/info/refs?service=git-upload-pack', 'GET')).resolves.toBeInstanceOf(URL)
    await expect(validateGitProxyTarget('https://127.0.0.1/org/repo.git/info/refs?service=git-upload-pack', 'GET')).rejects.toThrow(GitProxyValidationError)

    process.env.YGGIT_SERVICE = 'remote'
    delete process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS

    expect(isDisallowedOutboundIp('0:0:0:0:0:0:0:1', false)).toBe(true)
    expect(isDisallowedOutboundIp('::ffff:7f00:1', false)).toBe(true)
    expect(isDisallowedOutboundIp('64:ff9b::127.0.0.1', false)).toBe(true)
    expect(isDisallowedOutboundIp('2002:7f00:0001::', false)).toBe(true)
    expect(isDisallowedOutboundIp('224.0.0.1', false)).toBe(true)
    expect(isDisallowedOutboundIp('140.82.121.4', false)).toBe(false)

    await expect(validateGitProxyTarget('https://localhost./org/repo.git/info/refs?service=git-upload-pack', 'GET')).rejects.toThrow(GitProxyValidationError)
    await expect(validateGitProxyTarget('https://metadata.google.internal./org/repo.git/info/refs?service=git-upload-pack', 'GET')).rejects.toThrow(GitProxyValidationError)
    await expect(validateGitProxyTarget('https://[0:0:0:0:0:0:0:1]/org/repo.git/info/refs?service=git-upload-pack', 'GET')).rejects.toThrow(GitProxyValidationError)
    await expect(validateGitProxyTarget('https://[::ffff:169.254.169.254]/latest/info/refs?service=git-upload-pack', 'GET')).rejects.toThrow(GitProxyValidationError)
    await expect(validateGitProxyTarget('https://user:secret@github.com/org/repo.git/git-receive-pack', 'POST')).rejects.toThrow(GitProxyValidationError)
  })

  it('enforces public-repo-only gate in remote demo mode and strips auth headers on upload discovery', async () => {
    process.env.YGGIT_SERVICE = 'remote'
    delete process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE

    const seenHeaders: Array<{ url: string; auth: string | null }> = []
    const mockPrivateFetch: typeof fetch = async (input, init) => {
      const h = new Headers(init?.headers)
      seenHeaders.push({ url: String(input), auth: h.get('authorization') })
      return new Response('Auth required', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitHub"' } })
    }

    // 1. upload-pack discovery strips incoming Authorization in public-only mode
    await forwardGitProxyRequest({
      targetUrl: 'https://github.com/private/repo.git/info/refs?service=git-upload-pack',
      method: 'GET',
      headers: new Headers({ Authorization: 'Basic dXNlcjpwYXQ=' }),
      fetchImpl: mockPrivateFetch,
    })
    expect(seenHeaders[0].auth).toBeNull()

    // 2. git-receive-pack against a private repo is rejected with 403
    await expect(
      forwardGitProxyRequest({
        targetUrl: 'https://github.com/private/repo.git/info/refs?service=git-receive-pack',
        method: 'GET',
        headers: new Headers({ Authorization: 'Basic dXNlcjpwYXQ=' }),
        fetchImpl: mockPrivateFetch,
      })
    ).rejects.toThrow(/public open-source repositories/i)

    // 3. git-receive-pack against a confirmed public repo succeeds
    const mockPublicFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.includes('service=git-upload-pack')) {
        return new Response('001e# service=git-upload-pack\n0000', {
          status: 200,
          headers: { 'content-type': 'application/x-git-upload-pack-advertisement' },
        })
      }
      return new Response('001f# service=git-receive-pack\n0000', {
        status: 200,
        headers: { 'content-type': 'application/x-git-receive-pack-advertisement' },
      })
    }
    const pubRes = await forwardGitProxyRequest({
      targetUrl: 'https://github.com/public/repo.git/info/refs?service=git-receive-pack',
      method: 'GET',
      headers: new Headers({ Authorization: 'Basic dXNlcjpwYXQ=' }),
      fetchImpl: mockPublicFetch,
    })
    expect(pubRes.status).toBe(200)

    // 4. YGGIT_GIT_PROXY_ALLOW_PRIVATE=1 skips public-repo gate when self-hosting remote mode
    process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE = '1'
    const allowPrivRes = await forwardGitProxyRequest({
      targetUrl: 'https://github.com/private/repo.git/info/refs?service=git-receive-pack',
      method: 'GET',
      headers: new Headers({ Authorization: 'Basic dXNlcjpwYXQ=' }),
      fetchImpl: mockPrivateFetch,
    })
    expect(allowPrivRes.status).toBe(401)
  })

  it('enforces same-origin CSRF headers and bounded POST payload size', async () => {
    expect(() => assertSameOriginProxyRequest(new Headers({ 'sec-fetch-site': 'same-origin', host: 'localhost:3001' }))).not.toThrow()
    expect(() => assertSameOriginProxyRequest(new Headers({ 'sec-fetch-site': 'cross-site', host: 'localhost:3001' }))).toThrow(/Cross-site/)
    expect(() => assertSameOriginProxyRequest(new Headers({ origin: 'https://evil.example', host: 'localhost:3001' }))).toThrow(/Cross-origin/)

    const hugeReq = new Request('http://localhost/api/git-proxy/https/github.com/a/b.git/git-receive-pack', {
      method: 'POST',
      headers: { 'content-length': '999999999' },
      body: 'abc',
    })
    await expect(readBoundedBody(hugeReq, 1024)).rejects.toThrow(/exceeds limit/)
  })

  it('fails closed on DNS resolution errors and validates redirects + resolved IPs', async () => {
    const lookupSpy = jest.spyOn(dns, 'lookup').mockRejectedValueOnce(new Error('NXDOMAIN') as never)
    await expect(resolveAndValidateOutboundIps('missing.invalid', { failClosed: true })).rejects.toThrow(/DNS resolution failed/)
    expect(lookupSpy).toHaveBeenCalled()

    lookupSpy.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never)
    await expect(resolveAndValidateOutboundIps('rebind.example', { failClosed: true })).rejects.toThrow(/private or reserved/)

    process.env.YGGIT_SERVICE = 'remote'
    process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE = '1'
    const incoming = new Headers({
      Accept: 'application/x-git-receive-pack-result',
      'Content-Type': 'application/x-git-receive-pack-request',
      Authorization: 'Basic dXNlcjpwYXQ=',
      Cookie: 'session=should-strip',
    })
    const safeReq = pickProxyRequestHeaders(incoming)
    expect(safeReq.get('authorization')).toBe('Basic dXNlcjpwYXQ=')
    expect(safeReq.get('cookie')).toBeNull()
    expect(safeReq.get('user-agent')).toBe('git/isomorphic-git')

    const safeRes = pickProxyResponseHeaders(
      new Headers({
        'Content-Type': 'application/x-git-receive-pack-advertisement',
        'WWW-Authenticate': 'Basic realm="GitHub"',
        'Content-Encoding': 'gzip',
        'Set-Cookie': 'evil=1',
      })
    )
    expect(safeRes.get('www-authenticate')).toBe('Basic realm="GitHub"')
    expect(safeRes.get('content-encoding')).toBeNull()
    expect(safeRes.get('set-cookie')).toBeNull()

    const mockFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://169.254.169.254/org/repo.git/info/refs?service=git-upload-pack' },
      })

    await expect(
      forwardGitProxyRequest({
        targetUrl: 'https://github.com/org/repo.git/info/refs?service=git-upload-pack',
        method: 'GET',
        headers: safeReq,
        fetchImpl: mockFetch,
      })
    ).rejects.toThrow(GitProxyValidationError)
  })
})
