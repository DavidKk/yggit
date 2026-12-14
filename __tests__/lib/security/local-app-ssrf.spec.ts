import { POST as mcpOAuthPost } from '@/app/api/mcp/oauth/token/route'
import { buildPinnedLookup, sanitizeOutboundHeaders } from '@/lib/security/outbound-http'
import { assertSameOriginApiRequest } from '@/lib/security/same-origin'
import { assertSafeGitRemoteUrl, assertSafeOutboundUrl } from '@/lib/security/ssrf'

describe('SSRF & anti-zombie hardening for local server and desktop app modes', () => {
  const prevService = process.env.YGGIT_SERVICE
  const prevVercel = process.env.VERCEL
  const prevAllowLan = process.env.YGGIT_ALLOW_PRIVATE_NETWORK
  const prevAllowLoopback = process.env.YGGIT_ALLOW_LOOPBACK
  const prevAllowedHosts = process.env.YGGIT_OUTBOUND_ALLOWED_HOSTS
  const prevApiLan = process.env.YGGIT_API_LAN

  afterEach(() => {
    if (prevService === undefined) delete process.env.YGGIT_SERVICE
    else process.env.YGGIT_SERVICE = prevService
    if (prevVercel === undefined) delete process.env.VERCEL
    else process.env.VERCEL = prevVercel
    if (prevAllowLan === undefined) delete process.env.YGGIT_ALLOW_PRIVATE_NETWORK
    else process.env.YGGIT_ALLOW_PRIVATE_NETWORK = prevAllowLan
    if (prevAllowLoopback === undefined) delete process.env.YGGIT_ALLOW_LOOPBACK
    else process.env.YGGIT_ALLOW_LOOPBACK = prevAllowLoopback
    if (prevAllowedHosts === undefined) delete process.env.YGGIT_OUTBOUND_ALLOWED_HOSTS
    else process.env.YGGIT_OUTBOUND_ALLOWED_HOSTS = prevAllowedHosts
    if (prevApiLan === undefined) delete process.env.YGGIT_API_LAN
    else process.env.YGGIT_API_LAN = prevApiLan
  })

  it.each(['local', 'app'] as const)('blocks private LAN, non-Ollama loopback ports, and self-targets by default in %s mode', async (mode) => {
    delete process.env.VERCEL
    delete process.env.YGGIT_ALLOW_PRIVATE_NETWORK
    delete process.env.YGGIT_ALLOW_LOOPBACK
    delete process.env.YGGIT_OUTBOUND_ALLOWED_HOSTS
    process.env.YGGIT_SERVICE = mode

    await expect(assertSafeOutboundUrl('http://192.168.1.50/admin')).rejects.toThrow(/private or reserved/)
    await expect(assertSafeOutboundUrl('http://10.0.0.12:8080/internal')).rejects.toThrow(/private or reserved/)
    await expect(assertSafeOutboundUrl('http://127.0.0.1:6379/')).rejects.toThrow(/private or reserved/)
    await expect(assertSafeOutboundUrl('http://localhost:3927/api/git/log')).rejects.toThrow(/blocked/)
    await expect(assertSafeOutboundUrl('http://127.0.0.1:3927/api/auth/users', { incomingHost: '127.0.0.1:3927', allowLoopback: true })).rejects.toThrow(
      /target the application server itself/
    )

    // Narrow local LLM port (11434) remains accessible unless YGGIT_ALLOW_LOCAL_LLM=0
    await expect(assertSafeOutboundUrl('http://localhost:11434/api/tags')).resolves.toMatchObject({ hostname: 'localhost' })

    // Explicit host opt-in grants access strictly to that internal host
    process.env.YGGIT_OUTBOUND_ALLOWED_HOSTS = '192.168.1.50:8443,127.0.0.1:3425'
    await expect(assertSafeOutboundUrl('https://192.168.1.50:8443/v1')).resolves.toMatchObject({ hostname: '192.168.1.50' })
    await expect(assertSafeOutboundUrl('http://127.0.0.1:3425/v1/codex/models')).resolves.toMatchObject({ hostname: '127.0.0.1' })
    await expect(assertSafeOutboundUrl('http://192.168.1.51/admin')).rejects.toThrow(/private or reserved/)
    await expect(buildPinnedLookup(new URL('http://127.0.0.1:3425/v1/codex/models'))).resolves.toEqual(expect.any(Function))
    await expect(buildPinnedLookup(new URL('http://192.168.1.51/admin'))).rejects.toThrow(/private or reserved/)
  })

  it('rejects dangerous Git remote transports (ext::, fd::, flag injection, metadata SSRF)', async () => {
    process.env.YGGIT_SERVICE = 'app'
    await expect(assertSafeGitRemoteUrl('ext::sh -c touch%20/tmp/pwn')).rejects.toThrow(/Dangerous Git transport/)
    await expect(assertSafeGitRemoteUrl('fd::4')).rejects.toThrow(/Dangerous Git transport/)
    await expect(assertSafeGitRemoteUrl('--upload-pack=touch /tmp/pwn')).rejects.toThrow(/start with "-"/)
    await expect(assertSafeGitRemoteUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/metadata/)
    await expect(assertSafeGitRemoteUrl('http://127.0.0.1:6379/repo.git')).rejects.toThrow(/private or reserved/)
    await expect(assertSafeGitRemoteUrl('https://github.com/org/repo.git')).resolves.toBe('https://github.com/org/repo.git')

    process.env.YGGIT_OUTBOUND_ALLOWED_HOSTS = '10.89.71.7'
    await expect(assertSafeGitRemoteUrl('https://10.89.71.7/group/repo.git')).resolves.toBe('https://10.89.71.7/group/repo.git')
    await expect(assertSafeGitRemoteUrl('https://10.89.71.8/group/repo.git')).rejects.toThrow(/private or reserved/)
  })

  it('enforces loopback Host pinning in Electron app mode and rejects cross-site mutations', () => {
    process.env.YGGIT_SERVICE = 'app'
    delete process.env.YGGIT_API_LAN

    const dnsRebindReq = new Request('http://127.0.0.1:3927/api/git/remote', {
      method: 'POST',
      headers: { host: 'evil.example:3927', origin: 'http://evil.example:3927', 'sec-fetch-site': 'same-origin' },
    })
    expect(assertSameOriginApiRequest(dnsRebindReq)?.status).toBe(403)

    const crossSiteCsrf = new Request('http://127.0.0.1:3927/api/git/remote', {
      method: 'POST',
      headers: { host: '127.0.0.1:3927', origin: 'https://attacker.example', 'sec-fetch-site': 'cross-site' },
    })
    expect(assertSameOriginApiRequest(crossSiteCsrf)?.status).toBe(403)

    const validAppMutation = new Request('http://127.0.0.1:3927/api/git/remote', {
      method: 'POST',
      headers: { host: '127.0.0.1:3927', origin: 'http://127.0.0.1:3927', 'sec-fetch-site': 'same-origin' },
    })
    expect(assertSameOriginApiRequest(validAppMutation)).toBeNull()
  })

  it('protects /api/mcp/oauth/token against SSRF, cross-site CSRF, and strips hop headers', async () => {
    process.env.YGGIT_SERVICE = 'local'
    const cleanHeaders = sanitizeOutboundHeaders({
      Host: 'evil.internal',
      Cookie: 'yggit_session=secret',
      'X-Forwarded-For': '127.0.0.1',
      Authorization: 'Bearer ok',
    })
    expect(cleanHeaders).toEqual({ authorization: 'Bearer ok' })

    const ssrfReq = new Request('http://localhost:3001/api/mcp/oauth/token', {
      method: 'POST',
      headers: { host: 'localhost:3001', origin: 'http://localhost:3001', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ targetUrl: 'http://192.168.0.1/oauth/token', method: 'POST' }),
    })
    const res = await mcpOAuthPost(ssrfReq, {} as never)
    expect(res.status).toBe(403)

    const crossSiteReq = new Request('http://localhost:3001/api/mcp/oauth/token', {
      method: 'POST',
      headers: { host: 'localhost:3001', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      body: JSON.stringify({ targetUrl: 'https://oauth.example.com/token', method: 'POST' }),
    })
    const csrfRes = await mcpOAuthPost(crossSiteReq, {} as never)
    expect(csrfRes.status).toBe(403)
  })
})
