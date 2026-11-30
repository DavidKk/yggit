import { type NextRequest, NextResponse } from 'next/server'

import { AUTH_COOKIE_NAME } from '@/lib/auth/session-cookie'

const PUBLIC_AUTH_PATHS = new Set(['/login', '/setup'])

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  if (process.env.YGGIT_AUTH_REQUIRED === '1' && !PUBLIC_AUTH_PATHS.has(pathname)) {
    const authMode = process.env.YGGIT_AUTH_MODE?.trim()
    const hasSessionCookie = Boolean(request.cookies.get(AUTH_COOKIE_NAME)?.value)
    const hasTrustedHeader = authMode === 'external-headers' && Boolean(request.headers.get(process.env.YGGIT_AUTH_HEADER_USER?.trim() || 'x-auth-user'))
    if (!hasSessionCookie && !hasTrustedHeader && authMode !== 'external-webhook') {
      const loginUrl = request.nextUrl.clone()
      loginUrl.pathname = '/login'
      if (pathname !== '/' && pathname !== '/login') {
        loginUrl.searchParams.set('next', pathname + request.nextUrl.search)
      }
      return NextResponse.redirect(loginUrl)
    }
  }

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-yggit-pathname', pathname)
  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  })
}

export const config = { matcher: ['/((?!api(?:/|$)|_next/|favicon.ico).*)'] }
