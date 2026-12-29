import dns from 'node:dns/promises'

import { enforceAuthRateLimit, resetAuthRateLimitForTests } from '@/lib/auth/rate-limit'
import {
  assertAuthorizedRequest,
  AuthHttpError,
  completeSignetLogin,
  createBuiltinUser,
  deleteBuiltinUser,
  getAuthSessionStatus,
  loginWithBuiltinCredentials,
  logoutFromRequest,
  setupInitialAdministrator,
  updateBuiltinUser,
  updateManagedAuthConfig,
} from '@/lib/auth/service'
import { AUTH_COOKIE_NAME } from '@/lib/auth/session-cookie'
import { buildSignetAuthorizeUrl, decodeSignedSignetState, encodeSignedSignetState, sanitizeLocalRedirect, verifySignetTokenAtCenter } from '@/lib/auth/signet'
import { resetAuthDbForTests } from '@/lib/auth/sqlite-store'

describe('Toggleable Auth, Built-in SQLite RBAC, and External Adapters', () => {
  const prevDbPath = process.env.YGGIT_AUTH_DB_PATH
  const prevRequired = process.env.YGGIT_AUTH_REQUIRED
  const prevSecret = process.env.YGGIT_AUTH_TRUSTED_SECRET
  const prevService = process.env.YGGIT_SERVICE
  const prevAdminUsers = process.env.YGGIT_ADMIN_USERS
  const prevAdminUser = process.env.YGGIT_ADMIN_USERNAME
  const prevAdminPass = process.env.YGGIT_ADMIN_PASSWORD
  const prevAccessUser = process.env.ACCESS_USERNAME
  const prevAccessEmail = process.env.ACCESS_EMAIL
  const prevAccessPass = process.env.ACCESS_PASSWORD

  beforeEach(() => {
    resetAuthDbForTests()
    process.env.YGGIT_AUTH_DB_PATH = ':memory:'
    delete process.env.YGGIT_AUTH_REQUIRED
    delete process.env.YGGIT_AUTH_TRUSTED_SECRET
    delete process.env.YGGIT_ADMIN_USERS
    delete process.env.YGGIT_ADMIN_USERNAME
    delete process.env.YGGIT_ADMIN_PASSWORD
    delete process.env.ACCESS_USERNAME
    delete process.env.ACCESS_EMAIL
    delete process.env.ACCESS_PASSWORD
    process.env.YGGIT_SERVICE = 'local'
  })

  afterEach(() => {
    resetAuthDbForTests()
    jest.restoreAllMocks()
    if (prevDbPath === undefined) delete process.env.YGGIT_AUTH_DB_PATH
    else process.env.YGGIT_AUTH_DB_PATH = prevDbPath
    if (prevRequired === undefined) delete process.env.YGGIT_AUTH_REQUIRED
    else process.env.YGGIT_AUTH_REQUIRED = prevRequired
    if (prevSecret === undefined) delete process.env.YGGIT_AUTH_TRUSTED_SECRET
    else process.env.YGGIT_AUTH_TRUSTED_SECRET = prevSecret
    if (prevAdminUsers === undefined) delete process.env.YGGIT_ADMIN_USERS
    else process.env.YGGIT_ADMIN_USERS = prevAdminUsers
    if (prevAdminUser === undefined) delete process.env.YGGIT_ADMIN_USERNAME
    else process.env.YGGIT_ADMIN_USERNAME = prevAdminUser
    if (prevAdminPass === undefined) delete process.env.YGGIT_ADMIN_PASSWORD
    else process.env.YGGIT_ADMIN_PASSWORD = prevAdminPass
    if (prevAccessUser === undefined) delete process.env.ACCESS_USERNAME
    else process.env.ACCESS_USERNAME = prevAccessUser
    if (prevAccessEmail === undefined) delete process.env.ACCESS_EMAIL
    else process.env.ACCESS_EMAIL = prevAccessEmail
    if (prevAccessPass === undefined) delete process.env.ACCESS_PASSWORD
    else process.env.ACCESS_PASSWORD = prevAccessPass
    if (prevService === undefined) delete process.env.YGGIT_SERVICE
    else process.env.YGGIT_SERVICE = prevService
  })

  it('defaults to authEnabled=false until enabled and allows unauthenticated access when off', async () => {
    const req = new Request('http://localhost/api/git/log')
    const status = await getAuthSessionStatus(req)
    expect(status.authEnabled).toBe(false)
    expect(status.needsSetup).toBe(true)
    expect(status.user).toBeNull()

    await expect(assertAuthorizedRequest(req, 'get:/api/git/log')).resolves.toBeNull()
    await expect(assertAuthorizedRequest(req, 'post:/api/git/commit')).resolves.toBeNull()
  })

  it('enforces full setup -> login -> RBAC -> logout -> toggle flow with built-in SQLite store', async () => {
    const setupRes = await setupInitialAdministrator({
      username: 'rootadmin',
      displayName: 'Root Admin',
      password: 'strong-password-1',
      enableAuth: true,
    })
    expect(setupRes.user.role).toBe('admin')
    expect(setupRes.config.authEnabled).toBe(true)

    await expect(setupInitialAdministrator({ username: 'second', password: 'password-2' })).rejects.toThrow(AuthHttpError)

    const viewer = createBuiltinUser({ username: 'alice', displayName: 'Alice', password: 'alice-password', role: 'viewer' })
    const dev = createBuiltinUser({ username: 'bob', displayName: 'Bob', password: 'bob-password', role: 'developer' })

    // Personal Local and unconnected Edge never require login when YGGIT_AUTH_REQUIRED is unset and no Team Server is bound,
    // while still resolving signed-in user identity and protecting /api/auth/* management routes.
    const localUnauthReq = new Request('http://localhost/api/pick', { headers: { referer: 'http://localhost:9009/local/git' } })
    await expect(assertAuthorizedRequest(localUnauthReq, 'post:/api/pick')).resolves.toBeNull()
    const edgeProxyReq = new Request('http://localhost/api/git-proxy/github.com/org/repo.git/info/refs', {
      headers: { referer: 'http://localhost:9009/git' },
    })
    await expect(assertAuthorizedRequest(edgeProxyReq, 'proxy:git')).resolves.toBeNull()
    const localStatus = await getAuthSessionStatus(localUnauthReq)
    expect(localStatus.authEnabled).toBe(false)
    expect(localStatus.user).toBeNull()

    const aliceLogin = await loginWithBuiltinCredentials('alice', 'alice-password')
    const aliceCookie = aliceLogin.cookieHeader.split(';')[0]
    const aliceLocalReq = new Request('http://localhost/api/git/log', {
      headers: { cookie: aliceCookie, referer: 'http://localhost:9009/local/git' },
    })
    await expect(assertAuthorizedRequest(aliceLocalReq, 'get:/api/git/log')).resolves.toMatchObject({ username: 'alice' })
    await expect(assertAuthorizedRequest(new Request('http://localhost/api/auth/users'), 'post:/api/auth/users')).rejects.toThrow(/Authentication required/)

    // Explicit YGGIT_AUTH_REQUIRED=1 enforces full RBAC across all routes.
    process.env.YGGIT_AUTH_REQUIRED = '1'
    const unauthReq = new Request('http://localhost/api/git/log')
    await expect(assertAuthorizedRequest(unauthReq, 'get:/api/git/log')).rejects.toThrow(/Authentication required/)

    const aliceReq = new Request('http://localhost/api/git/log', { headers: { cookie: aliceCookie } })

    await expect(assertAuthorizedRequest(aliceReq, 'get:/api/git/log')).resolves.toMatchObject({ username: 'alice' })
    await expect(assertAuthorizedRequest(aliceReq, 'post:/api/git/commit')).rejects.toThrow(/Permission "repo:write"/)
    await expect(assertAuthorizedRequest(aliceReq, 'proxy:git')).rejects.toThrow(/Permission "proxy:use"/)
    await expect(assertAuthorizedRequest(aliceReq, 'post:/api/auth/users')).rejects.toThrow(/Permission "users:manage"/)

    const bobLogin = await loginWithBuiltinCredentials('bob', 'bob-password')
    const bobCookie = bobLogin.cookieHeader.split(';')[0]
    const bobReq = new Request('http://localhost/api/git/commit', { headers: { cookie: bobCookie } })

    await expect(assertAuthorizedRequest(bobReq, 'post:/api/git/commit')).resolves.toMatchObject({ username: 'bob' })
    await expect(assertAuthorizedRequest(bobReq, 'proxy:git')).resolves.toMatchObject({ username: 'bob' })
    await expect(assertAuthorizedRequest(bobReq, 'post:/api/auth/users')).rejects.toThrow(/Permission "users:manage"/)

    const adminCookie = setupRes.cookieHeader.split(';')[0]
    const adminReq = new Request('http://localhost/api/auth/users', { headers: { cookie: adminCookie } })
    await expect(assertAuthorizedRequest(adminReq, 'post:/api/auth/users')).resolves.toMatchObject({ username: 'rootadmin' })

    // Logout immediately invalidates server session
    await logoutFromRequest(bobReq)
    await expect(assertAuthorizedRequest(bobReq, 'get:/api/git/log')).rejects.toThrow(/Authentication required/)

    // Unsetting YGGIT_AUTH_REQUIRED restores zero-login bypass for Edge routes
    delete process.env.YGGIT_AUTH_REQUIRED
    await expect(assertAuthorizedRequest(edgeProxyReq, 'proxy:git')).resolves.toBeNull()

    // Protect last active admin
    expect(() => deleteBuiltinUser(setupRes.user.id)).toThrow(/last active administrator/)
    expect(() => updateBuiltinUser(setupRes.user.id, { disabled: true })).toThrow(/last active administrator/)

    // Viewer can be updated/disabled/deleted
    updateBuiltinUser(viewer.id, { role: 'developer' })
    const aliceRelogin = await loginWithBuiltinCredentials('alice', 'alice-password')
    expect(aliceRelogin.user.permissions).toContain('repo:write')
    deleteBuiltinUser(dev.id)

    // Toggle auth off cleanly
    const toggledOff = updateManagedAuthConfig({ authEnabled: false })
    expect(toggledOff.authEnabled).toBe(false)
    await expect(assertAuthorizedRequest(unauthReq, 'post:/api/git/commit')).resolves.toBeNull()
  })

  it('supports external trusted-headers and introspect-webhook auth adapters with SSRF protection', async () => {
    process.env.YGGIT_AUTH_REQUIRED = '1'
    process.env.YGGIT_AUTH_TRUSTED_SECRET = 'shared-gateway-secret-xyz'
    updateManagedAuthConfig({ authMode: 'external-headers' })

    const invalidSecretReq = new Request('http://localhost/api/git/log', {
      headers: {
        'x-auth-user': 'corp-dev',
        'x-auth-roles': 'developer',
        'x-yggit-proxy-secret': 'wrong',
      },
    })
    await expect(assertAuthorizedRequest(invalidSecretReq, 'get:/api/git/log')).rejects.toThrow(/Authentication required/)

    const validHeaderReq = new Request('http://localhost/api/git/log', {
      headers: {
        'x-auth-user': 'corp-viewer',
        'x-auth-name': 'Corp Viewer',
        'x-auth-roles': 'viewer',
        'x-yggit-proxy-secret': 'shared-gateway-secret-xyz',
      },
    })
    const viewerUser = await assertAuthorizedRequest(validHeaderReq, 'get:/api/git/log')
    expect(viewerUser?.username).toBe('corp-viewer')
    expect(viewerUser?.source).toBe('external')
    await expect(assertAuthorizedRequest(validHeaderReq, 'post:/api/git/commit')).rejects.toThrow(/Permission "repo:write"/)

    // Webhook mode rejects unsafe metadata endpoints and resolves valid SSO JSON
    updateManagedAuthConfig({
      authMode: 'external-webhook',
      externalWebhookUrl: 'https://sso.example.com/verify',
    })
    jest.spyOn(dns, 'lookup').mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }] as never)
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          id: 'sso-99',
          username: 'ext-admin',
          displayName: 'External Admin',
          role: 'admin',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    )
    const webhookReq = new Request('http://localhost/api/auth/users', {
      headers: { cookie: `${AUTH_COOKIE_NAME}=external-sso-token` },
    })
    const extAdmin = await assertAuthorizedRequest(webhookReq, 'post:/api/auth/users')
    expect(extAdmin?.username).toBe('ext-admin')
    expect(extAdmin?.permissions).toContain('users:manage')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('supports Signet (vercel-2fa) OAuth state verification, token verification, and federated RBAC mapping', async () => {
    process.env.YGGIT_AUTH_REQUIRED = '1'

    expect(sanitizeLocalRedirect('https://evil.example/steal')).toBe('/git')
    expect(sanitizeLocalRedirect('//evil.example/steal')).toBe('/git')
    expect(sanitizeLocalRedirect('/workdesk?tab=1')).toBe('/workdesk?tab=1')

    const signedState = encodeSignedSignetState({ state: 'st-123', returnTo: '/workdesk', rememberMe: true })
    expect(decodeSignedSignetState(signedState)).toMatchObject({ state: 'st-123', returnTo: '/workdesk', rememberMe: true })
    expect(decodeSignedSignetState(`${signedState}tampered`)).toBeNull()

    const loginUrl = await buildSignetAuthorizeUrl({
      signetOrigin: 'https://vercel-2fa.vercel.app/',
      callbackUrl: 'https://yggit.example.com/api/auth/signet/callback',
      state: 'st-123',
    })
    expect(loginUrl).toBe('https://vercel-2fa.vercel.app/login?redirectUrl=https%3A%2F%2Fyggit.example.com%2Fapi%2Fauth%2Fsignet%2Fcallback&state=st-123')

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          code: 0,
          message: 'ok',
          data: {
            access_token: 'jwt_access',
            user: { sub: 'sub-42', preferred_username: 'David.Jones', authenticated: true },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    const verified = await verifySignetTokenAtCenter({
      signetOrigin: 'https://vercel-2fa.vercel.app',
      token: 'short-lived-token',
      audience: 'yggit',
      fetchImpl: mockFetch,
    })
    expect(verified).toMatchObject({ sub: 'sub-42', username: 'david.jones', displayName: 'David.Jones' })

    updateManagedAuthConfig({ signetEnabled: true, signetDefaultRole: 'viewer' })
    const signetLogin = await completeSignetLogin(verified)
    expect(signetLogin.user.role).toBe('viewer')
    expect(signetLogin.user.source).toBe('signet')

    const signetCookie = signetLogin.cookieHeader.split(';')[0]
    const signetReq = new Request('http://localhost/api/git/log', { headers: { cookie: signetCookie } })
    await expect(assertAuthorizedRequest(signetReq, 'get:/api/git/log')).resolves.toMatchObject({ username: 'david.jones' })
    await expect(assertAuthorizedRequest(signetReq, 'post:/api/git/commit')).rejects.toThrow(/Permission "repo:write"/)

    // Admin promotes the Signet user in SQLite -> takes effect immediately on existing cookie
    updateBuiltinUser(signetLogin.user.id, { role: 'developer' })
    await expect(assertAuthorizedRequest(signetReq, 'post:/api/git/commit')).resolves.toMatchObject({ username: 'david.jones' })
  })

  it('skips setup in Edge (remote) mode and confirms administrators directly via environment variables', async () => {
    delete process.env.YGGIT_AUTH_DB_PATH
    process.env.YGGIT_SERVICE = 'remote'
    process.env.YGGIT_AUTH_REQUIRED = '1'

    // Without env password or admin list, Edge never requires /setup and defaults to Signet only
    const bareStatus = await getAuthSessionStatus()
    expect(bareStatus.storageAvailable).toBe(false)
    expect(bareStatus.needsSetup).toBe(false)
    expect(bareStatus.passwordLoginAvailable).toBe(false)
    expect(bareStatus.envAdminConfigured).toBe(false)

    // Configuring ACCESS_USERNAME/ACCESS_PASSWORD (or YGGIT_ADMIN_*) unlocks stateless env admin login
    process.env.ACCESS_USERNAME = 'DavidJones'
    process.env.ACCESS_PASSWORD = 'edge-secret-password'

    const envConfiguredStatus = await getAuthSessionStatus()
    expect(envConfiguredStatus.needsSetup).toBe(false)
    expect(envConfiguredStatus.passwordLoginAvailable).toBe(true)
    expect(envConfiguredStatus.envAdminConfigured).toBe(true)

    await expect(loginWithBuiltinCredentials('davidjones', 'wrong-password')).rejects.toThrow(/Invalid username or password/)
    const envLogin = await loginWithBuiltinCredentials('DavidJones', 'edge-secret-password')
    expect(envLogin.user.role).toBe('admin')
    expect(envLogin.user.source).toBe('env')

    const envCookie = envLogin.cookieHeader.split(';')[0]
    const envAdminReq = new Request('http://localhost/api/auth/users', { headers: { cookie: envCookie } })
    await expect(assertAuthorizedRequest(envAdminReq, 'post:/api/auth/users')).resolves.toMatchObject({
      username: 'davidjones',
      role: 'admin',
      source: 'env',
    })

    // Removing the env password immediately invalidates stateless env sessions
    delete process.env.ACCESS_PASSWORD
    await expect(assertAuthorizedRequest(envAdminReq, 'post:/api/auth/users')).rejects.toThrow(/Authentication required/)

    // Signet user matching YGGIT_ADMIN_USERS / ACCESS_USERNAME / ACCESS_EMAIL becomes admin on Edge
    process.env.YGGIT_ADMIN_USERS = 'ops-owner@example.com'
    const adminSignet = await completeSignetLogin({
      sub: 'sub-admin',
      username: 'ops.owner',
      displayName: 'Ops Owner',
      email: 'ops-owner@example.com',
    })
    expect(adminSignet.user.role).toBe('admin')
    const adminSignetCookie = adminSignet.cookieHeader.split(';')[0]
    await expect(
      assertAuthorizedRequest(new Request('http://localhost/api/auth/users', { headers: { cookie: adminSignetCookie } }), 'post:/api/auth/users')
    ).resolves.toMatchObject({
      role: 'admin',
    })

    // Non-listed Signet user keeps default developer role without users:manage permission
    const devSignet = await completeSignetLogin({
      sub: 'sub-dev',
      username: 'regular.dev',
      displayName: 'Regular Dev',
      email: 'dev@example.com',
    })
    expect(devSignet.user.role).toBe('developer')
    const devSignetCookie = devSignet.cookieHeader.split(';')[0]
    await expect(assertAuthorizedRequest(new Request('http://localhost/api/auth/users', { headers: { cookie: devSignetCookie } }), 'post:/api/auth/users')).rejects.toThrow(
      /Permission "users:manage"/
    )
  })

  it('throttles rapid login calls under 1 second to prevent risk-control triggers', () => {
    resetAuthRateLimitForTests()
    const key = 'login:203.0.113.10'
    expect(enforceAuthRateLimit(key, { now: 10_000 })).toEqual({ allowed: true, retryAfterSeconds: 0 })
    expect(enforceAuthRateLimit(key, { now: 10_400 })).toEqual({ allowed: false, retryAfterSeconds: 1 })
    expect(enforceAuthRateLimit(key, { now: 11_100 })).toEqual({ allowed: true, retryAfterSeconds: 0 })
  })
})
