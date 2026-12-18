import { GET as getAuthSession } from '@/app/api/auth/session/route'
import { GET as getAgentProfiles } from '@/app/api/git/agent/profiles/route'
import { POST as postGitBranch } from '@/app/api/git/branch/route'
import { GET as getGitLog } from '@/app/api/git/log/route'
import { GET as getGitProjects } from '@/app/api/git/projects/route'
import { GET as getGitWatch } from '@/app/api/git/watch/route'
import { resolveApiAccessScope } from '@/lib/auth/policy'
import { assertApiAccessAllowed } from '@/lib/security/same-origin'

describe('Unified Edge vs Local API mode access guard', () => {
  const prevService = process.env.YGGIT_SERVICE
  const prevDevTarget = process.env.YGGIT_DEV_TARGET

  afterEach(() => {
    if (prevService === undefined) delete process.env.YGGIT_SERVICE
    else process.env.YGGIT_SERVICE = prevService
    if (prevDevTarget === undefined) delete process.env.YGGIT_DEV_TARGET
    else process.env.YGGIT_DEV_TARGET = prevDevTarget
  })

  it('classifies shared policies explicitly and fails closed for unlisted APIs', () => {
    expect(resolveApiAccessScope('proxy:git')).toBe('shared')
    expect(resolveApiAccessScope('public:auth-session')).toBe('shared')
    expect(resolveApiAccessScope('get:/api/auth/users')).toBe('shared')
    expect(resolveApiAccessScope('post:/api/mcp/oauth/token')).toBe('shared')

    expect(resolveApiAccessScope('get:/api/git/log')).toBe('local-only')
    expect(resolveApiAccessScope('post:/api/git/branch')).toBe('local-only')
    expect(resolveApiAccessScope('get:/api/git/watch')).toBe('local-only')
    expect(resolveApiAccessScope('post:/api/git/local-credentials')).toBe('local-only')
    expect(resolveApiAccessScope('post:/api/host/privacy-settings')).toBe('local-only')
    expect(resolveApiAccessScope('post:/api/git/agent/models')).toBe('local-only')
    expect(resolveApiAccessScope('get:/api/git/agent/profiles')).toBe('local-only')
    expect(resolveApiAccessScope('get:/api/brand-new-endpoint')).toBe('local-only')
  })

  it.each([
    'get:/api/git/log',
    'post:/api/git/branch',
    'get:/api/git/projects',
    'get:/api/git/watch',
    'post:/api/pick',
    'post:/api/reveal',
    'post:/api/git/local-credentials',
    'post:/api/host/privacy-settings',
    'get:/api/git/agent/profiles',
    'post:/api/git/agent/models',
    'get:/api/unlisted',
  ])('blocks %s from Edge-mode Referer, missing Referer, and cloud service mode', (policyId) => {
    const method = policyId.startsWith('get:') ? 'GET' : 'POST'

    const edgeReq = new Request('http://localhost:3001/api/test', {
      method,
      headers: {
        host: 'localhost:3001',
        origin: 'http://localhost:3001',
        referer: 'http://localhost:3001/git/owner/repo',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(assertApiAccessAllowed(edgeReq, policyId)?.status).toBe(403)

    const missingRefReq = new Request('http://localhost:3001/api/test', {
      method,
      headers: {
        host: 'localhost:3001',
        origin: 'http://localhost:3001',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(assertApiAccessAllowed(missingRefReq, policyId)?.status).toBe(403)

    const localReq = new Request('http://localhost:3001/api/test', {
      method,
      headers: {
        host: 'localhost:3001',
        origin: 'http://localhost:3001',
        referer: 'http://localhost:3001/local/git/owner/repo',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(assertApiAccessAllowed(localReq, policyId)).toBeNull()

    process.env.YGGIT_SERVICE = 'remote'
    expect(assertApiAccessAllowed(localReq, policyId)?.status).toBe(403)
    delete process.env.YGGIT_SERVICE
  })

  it('allows HEAD safe-read checks from /local/* without Origin header', () => {
    const headReq = new Request('http://localhost:3001/api/git/projects', {
      method: 'HEAD',
      headers: {
        host: 'localhost:3001',
        referer: 'http://localhost:3001/local/git',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(assertApiAccessAllowed(headReq, 'get:/api/git/projects')).toBeNull()
  })

  it('allows local-only Team proxy requests from /admin when disk runtime is enabled, and blocks in cloud mode', () => {
    const adminReq = new Request('http://localhost:3001/api/team/proxy/admin/models', {
      method: 'GET',
      headers: {
        host: 'localhost:3001',
        referer: 'http://localhost:3001/admin/models',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(assertApiAccessAllowed(adminReq, 'get:/api/team/proxy')).toBeNull()

    process.env.YGGIT_SERVICE = 'remote'
    expect(assertApiAccessAllowed(adminReq, 'get:/api/team/proxy')?.status).toBe(403)
    delete process.env.YGGIT_SERVICE
  })

  it('allows /login and /setup referers for /api/team/client while keeping Git routes blocked on /login', () => {
    const loginTeamReq = new Request('http://localhost:3001/api/team/client', {
      method: 'POST',
      headers: {
        host: 'localhost:3001',
        origin: 'http://localhost:3001',
        referer: 'http://localhost:3001/login?next=%2Flocal%2Fsettings%2Fusers',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(assertApiAccessAllowed(loginTeamReq, 'post:/api/team/client')).toBeNull()

    const loginGitReq = new Request('http://localhost:3001/api/git/projects', {
      method: 'GET',
      headers: {
        host: 'localhost:3001',
        referer: 'http://localhost:3001/login',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(assertApiAccessAllowed(loginGitReq, 'get:/api/git/projects')?.status).toBe(403)
  })

  it('rejects real Edge-mode requests at Git, Watch, and Agent Profile route handlers with 403', async () => {
    const edgeGetHeaders = {
      host: 'localhost:3001',
      referer: 'http://localhost:3001/git/owner/repo',
      'sec-fetch-site': 'same-origin',
    }
    const edgePostHeaders = {
      ...edgeGetHeaders,
      origin: 'http://localhost:3001',
      'content-type': 'application/json',
    }

    expect((await getGitLog(new Request('http://localhost:3001/api/git/log?repo=/tmp/r', { method: 'GET', headers: edgeGetHeaders }), {} as never)).status).toBe(403)
    expect((await getGitProjects(new Request('http://localhost:3001/api/git/projects', { method: 'GET', headers: edgeGetHeaders }), {} as never)).status).toBe(403)
    expect((await getGitWatch(new Request('http://localhost:3001/api/git/watch?repo=/tmp/r', { method: 'GET', headers: edgeGetHeaders }), {} as never)).status).toBe(403)
    expect((await getAgentProfiles(new Request('http://localhost:3001/api/git/agent/profiles', { method: 'GET', headers: edgeGetHeaders }), {} as never)).status).toBe(403)
    expect(
      (
        await postGitBranch(
          new Request('http://localhost:3001/api/git/branch', {
            method: 'POST',
            headers: edgePostHeaders,
            body: JSON.stringify({ repo: '/tmp/r', action: 'checkout', branch: 'main' }),
          }),
          {} as never
        )
      ).status
    ).toBe(403)

    // Shared auth session route remains accessible from Edge mode
    const sessionRes = await getAuthSession(new Request('http://localhost:3001/api/auth/session', { method: 'GET', headers: edgeGetHeaders }), {} as never)
    expect(sessionRes.status).toBe(200)
  })
})
