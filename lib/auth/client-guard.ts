export type ClassifiedAuthError =
  | { kind: 'login_required'; code: string; message: string }
  | { kind: 'permission_denied'; code: 'FORBIDDEN'; message: string; requiredPermission?: string }
  | { kind: 'account_disabled'; code: 'USER_DISABLED'; message: string }

const LOGIN_CODES = new Set(['UNAUTHORIZED', 'TEAM_AUTH_REQUIRED'])
const IGNORED_API_PREFIXES = ['/api/auth/login', '/api/auth/setup', '/api/auth/logout', '/api/auth/signet/', '/api/git/remote-read']

function extractRequiredPermission(message: string, details?: Record<string, unknown>): string | undefined {
  if (typeof details?.requiredPermission === 'string' && details.requiredPermission.trim()) {
    return details.requiredPermission.trim()
  }
  const match = /Permission "([^"]+)" is required/i.exec(message)
  return match?.[1] || undefined
}

/**
 * Strictly classify Yggit session authentication (401 -> login required) vs
 * authorization/RBAC (403 -> insufficient permission) JSON error payloads.
 * Returns `null` for upstream Git PAT errors, login credential errors, and non-auth responses.
 */
export function classifyAuthErrorResponse(status: number, body: unknown): ClassifiedAuthError | null {
  if (status !== 401 && status !== 403) return null
  if (!body || typeof body !== 'object') return null

  const record = body as {
    ok?: unknown
    code?: unknown
    error?: unknown
    details?: unknown
  }

  // Only treat explicit Yggit `{ ok: false }` envelopes as session/RBAC errors.
  if (record.ok !== false) return null

  let code = ''
  let message = ''
  let details: Record<string, unknown> | undefined

  if (record.error && typeof record.error === 'object') {
    const nested = record.error as { code?: unknown; message?: unknown; details?: unknown }
    if (typeof nested.code === 'string') code = nested.code
    if (typeof nested.message === 'string') message = nested.message
    if (nested.details && typeof nested.details === 'object') details = nested.details as Record<string, unknown>
  } else {
    if (typeof record.code === 'string') code = record.code
    if (typeof record.error === 'string') message = record.error
    if (record.details && typeof record.details === 'object') details = record.details as Record<string, unknown>
  }

  if (status === 401 && LOGIN_CODES.has(code)) {
    return { kind: 'login_required', code, message: message || 'Authentication required' }
  }
  if (status === 403 && code === 'FORBIDDEN') {
    return {
      kind: 'permission_denied',
      code: 'FORBIDDEN',
      message: message || 'Insufficient permission',
      requiredPermission: extractRequiredPermission(message, details),
    }
  }
  if (status === 403 && code === 'USER_DISABLED') {
    return { kind: 'account_disabled', code: 'USER_DISABLED', message: message || 'User account is disabled' }
  }
  return null
}

function resolveSameOriginApiPathname(input: RequestInfo | URL): string | null {
  if (typeof window === 'undefined') return null
  try {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const parsed = new URL(rawUrl, window.location.origin)
    if (parsed.origin !== window.location.origin) return null
    if (!parsed.pathname.startsWith('/api/')) return null
    if (IGNORED_API_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix))) return null
    return parsed.pathname
  } catch {
    return null
  }
}

export interface AuthFetchInterceptorHandlers {
  onLoginRequired: (info: { code: string; message: string; nextPath: string }) => void
  onPermissionDenied: (info: { code: 'FORBIDDEN'; message: string; requiredPermission?: string }) => void
  onAccountDisabled: (info: { code: 'USER_DISABLED'; message: string }) => void
}

const INTERCEPTOR_SYMBOL = Symbol.for('yggit.authFetchInterceptor')
interface InterceptorState {
  originalFetch: typeof window.fetch
  activeHandlers: Set<AuthFetchInterceptorHandlers>
  lastLoginRedirectAt: number
  lastPermissionToastKey: string
  lastPermissionToastAt: number
}

/**
 * Install a ref-counted global `window.fetch` listener that turns Yggit `401 UNAUTHORIZED`
 * into a single debounced login prompt + redirect, and `403 FORBIDDEN` into a permission error
 * without redirecting. Never consumes caller response bodies and ignores upstream Git PAT challenges.
 */
export function installAuthFetchInterceptor(handlers: AuthFetchInterceptorHandlers): () => void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return () => {}
  }

  const win = window as unknown as Record<symbol, InterceptorState | undefined>
  let state = win[INTERCEPTOR_SYMBOL]
  if (!state) {
    const originalFetch = window.fetch
    state = {
      originalFetch,
      activeHandlers: new Set(),
      lastLoginRedirectAt: 0,
      lastPermissionToastAt: 0,
      lastPermissionToastKey: '',
    }
    win[INTERCEPTOR_SYMBOL] = state

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const response = await state!.originalFetch.call(window, input, init)
      if ((response.status !== 401 && response.status !== 403) || state!.activeHandlers.size === 0) {
        return response
      }

      const apiPath = resolveSameOriginApiPathname(input)
      if (!apiPath) return response

      const contentType = response.headers.get('content-type')?.toLowerCase() || ''
      if (!contentType.includes('application/json')) return response

      void response
        .clone()
        .json()
        .then((body) => {
          const classified = classifyAuthErrorResponse(response.status, body)
          if (!classified) return
          const now = Date.now()

          if (classified.kind === 'login_required') {
            const currentPath = window.location.pathname || '/'
            if (currentPath === '/login' || currentPath === '/setup') return
            if (now - state!.lastLoginRedirectAt < 2000) return
            state!.lastLoginRedirectAt = now
            const nextPath = `${window.location.pathname}${window.location.search}`
            for (const h of state!.activeHandlers) {
              h.onLoginRequired({ code: classified.code, message: classified.message, nextPath })
            }
            return
          }

          const toastKey = `${classified.kind}:${classified.kind === 'permission_denied' ? classified.requiredPermission || classified.message : classified.message}`
          if (toastKey === state!.lastPermissionToastKey && now - state!.lastPermissionToastAt < 1200) return
          state!.lastPermissionToastKey = toastKey
          state!.lastPermissionToastAt = now

          for (const h of state!.activeHandlers) {
            if (classified.kind === 'permission_denied') {
              h.onPermissionDenied({
                code: classified.code,
                message: classified.message,
                requiredPermission: classified.requiredPermission,
              })
            } else {
              h.onAccountDisabled({ code: classified.code, message: classified.message })
            }
          }
        })
        .catch(() => {
          // Ignore malformed error bodies
        })

      return response
    }
  }

  state.activeHandlers.add(handlers)
  return () => {
    const current = win[INTERCEPTOR_SYMBOL]
    if (!current) return
    current.activeHandlers.delete(handlers)
    if (current.activeHandlers.size === 0) {
      window.fetch = current.originalFetch
      delete win[INTERCEPTOR_SYMBOL]
    }
  }
}
