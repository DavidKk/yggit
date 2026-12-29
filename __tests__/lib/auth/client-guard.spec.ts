/** @jest-environment jsdom */
import { classifyAuthErrorResponse, installAuthFetchInterceptor } from '@/lib/auth/client-guard'

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function mockJsonResponse(status: number, body: unknown): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
    },
    clone: () => mockJsonResponse(status, body),
    json: async () => body,
  } as unknown as Response
}

describe('Auth 401 (login required) vs 403 (permission denied) distinction', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('classifies standard defineApiRoute and git-proxy JSON envelopes accurately', () => {
    expect(classifyAuthErrorResponse(401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } })).toEqual({
      kind: 'login_required',
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    })

    expect(classifyAuthErrorResponse(401, { ok: false, error: 'Authentication required', code: 'UNAUTHORIZED' })).toEqual({
      kind: 'login_required',
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    })

    expect(classifyAuthErrorResponse(401, { ok: false, error: { code: 'TEAM_AUTH_REQUIRED', message: 'Expired' } })).toEqual({
      kind: 'login_required',
      code: 'TEAM_AUTH_REQUIRED',
      message: 'Expired',
    })

    expect(
      classifyAuthErrorResponse(403, {
        ok: false,
        error: { code: 'FORBIDDEN', message: 'Permission "repo:write" is required', details: { requiredPermission: 'repo:write' } },
      })
    ).toEqual({
      kind: 'permission_denied',
      code: 'FORBIDDEN',
      message: 'Permission "repo:write" is required',
      requiredPermission: 'repo:write',
    })

    expect(classifyAuthErrorResponse(403, { ok: false, error: 'Permission "proxy:use" is required', code: 'FORBIDDEN' })).toEqual({
      kind: 'permission_denied',
      code: 'FORBIDDEN',
      message: 'Permission "proxy:use" is required',
      requiredPermission: 'proxy:use',
    })

    expect(classifyAuthErrorResponse(403, { ok: false, error: { code: 'USER_DISABLED', message: 'Disabled' } })).toEqual({
      kind: 'account_disabled',
      code: 'USER_DISABLED',
      message: 'Disabled',
    })
  })

  it('ignores non-session 401/403 payloads such as invalid login credentials and upstream Git proxy denials', () => {
    expect(classifyAuthErrorResponse(401, { ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Wrong password' } })).toBeNull()
    expect(classifyAuthErrorResponse(403, { ok: false, error: 'Host not allowed' })).toBeNull()
    expect(classifyAuthErrorResponse(401, { error: 'Remote GitLab 401' })).toBeNull()
    expect(classifyAuthErrorResponse(500, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Bad' } })).toBeNull()
  })

  it('triggers debounced login redirect on 401 UNAUTHORIZED and only permission toast on 403 FORBIDDEN', async () => {
    window.history.replaceState(null, '', '/local/git?repo=demo')
    const mockFetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/git/projects')) {
        return mockJsonResponse(401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } })
      }
      if (url.includes('/api/git/commit')) {
        return mockJsonResponse(403, { ok: false, error: { code: 'FORBIDDEN', message: 'Permission "repo:write" is required' } })
      }
      return mockJsonResponse(401, { ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid' } })
    })
    window.fetch = mockFetch as unknown as typeof window.fetch

    const onLoginRequired = jest.fn()
    const onPermissionDenied = jest.fn()
    const onAccountDisabled = jest.fn()
    const uninstall = installAuthFetchInterceptor({ onLoginRequired, onPermissionDenied, onAccountDisabled })

    try {
      // Parallel 401s debounce to a single login redirect
      const [r1, r2] = await Promise.all([window.fetch('/api/git/projects'), window.fetch('/api/git/projects')])
      // Caller can still read body cleanly because interceptor uses response.clone()
      expect((await r1.json()).ok).toBe(false)
      expect((await r2.json()).ok).toBe(false)
      await flushMicrotasks()
      expect(onLoginRequired).toHaveBeenCalledTimes(1)
      expect(onLoginRequired).toHaveBeenCalledWith({
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
        nextPath: '/local/git?repo=demo',
      })

      // 403 FORBIDDEN never redirects to login
      await window.fetch('/api/git/commit')
      await flushMicrotasks()
      expect(onLoginRequired).toHaveBeenCalledTimes(1)
      expect(onPermissionDenied).toHaveBeenCalledWith({
        code: 'FORBIDDEN',
        message: 'Permission "repo:write" is required',
        requiredPermission: 'repo:write',
      })

      // /api/auth/login invalid credentials are ignored
      await window.fetch('/api/auth/login', { method: 'POST' })
      await flushMicrotasks()
      expect(onLoginRequired).toHaveBeenCalledTimes(1)
      expect(onAccountDisabled).not.toHaveBeenCalled()
    } finally {
      uninstall()
    }

    expect(window.fetch).toBe(mockFetch)
  })
})
