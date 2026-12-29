import { type NextRequest, NextResponse } from 'next/server'

import { AUTH_COOKIE_NAME } from '@/lib/auth/session-cookie'
import { DRIVER_MODE_COOKIE_MAX_AGE, DRIVER_MODE_COOKIE_NAME, resolveDriverModeProxyAction, type RouteDriverMode } from '@/lib/git/route-mode'
import { canUseDisk } from '@/lib/service-mode/mode'

const PUBLIC_AUTH_PATHS = new Set(['/login', '/setup'])

function applyDriverModeCookie(response: NextResponse, mode?: RouteDriverMode): void {
  if (!mode) return
  response.cookies.set(DRIVER_MODE_COOKIE_NAME, mode, {
    path: '/',
    maxAge: DRIVER_MODE_COOKIE_MAX_AGE,
    sameSite: 'lax',
  })
}

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  if (process.env.YGGIT_AUTH_REQUIRED === '1' && !PUBLIC_AUTH_PATHS.has(pathname)) {
    const authMode = process.env.YGGIT_AUTH_MODE?.trim()
    const hasSessionCookie = Boolean(request.cookies.get(AUTH_COOKIE_NAME)?.value)
    const hasTrustedHeader = authMode === 'external-headers' && Boolean(request.headers.get(process.env.YGGIT_AUTH_HEADER_USER?.trim() || 'x-auth-user'))
    if (!hasSessionCookie && !hasTrustedHeader && authMode !== 'external-webhook') {
      const originalSearch = request.nextUrl.search
      const loginUrl = request.nextUrl.clone()
      loginUrl.pathname = '/login'
      loginUrl.search = ''
      if (pathname !== '/' && pathname !== '/login') {
        loginUrl.searchParams.set('next', pathname + originalSearch)
      }
      return NextResponse.redirect(loginUrl)
    }
  }

  const modeDecision = resolveDriverModeProxyAction({
    pathname,
    cookieMode: request.cookies.get(DRIVER_MODE_COOKIE_NAME)?.value,
    localAllowed: canUseDisk(),
  })

  if (modeDecision.action === 'redirect') {
    const redirectUrl = request.nextUrl.clone()
    redirectUrl.pathname = modeDecision.pathname
    const response = NextResponse.redirect(redirectUrl)
    // Prevent browsers from caching mode-lock redirects across explicit mode switches.
    response.headers.set('Cache-Control', 'no-store')
    applyDriverModeCookie(response, modeDecision.setCookieMode)
    return response
  }

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-yggit-pathname', pathname)
  if (request.nextUrl.search) {
    requestHeaders.set('x-yggit-search', request.nextUrl.search)
  }
  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  })
  applyDriverModeCookie(response, modeDecision.setCookieMode)
  return response
}

export const config = { matcher: ['/((?!api(?:/|$)|_next/|favicon.ico).*)'] }
