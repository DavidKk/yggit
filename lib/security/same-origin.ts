import { NextResponse } from 'next/server'

import { resolveApiAccessScope } from '@/lib/auth/policy'
import { driverModeFromPathname } from '@/lib/git/route-mode'
import { isLoopbackHostname } from '@/lib/security/ssrf'
import { canUseDisk, getServiceMode } from '@/lib/service-mode'

function forbiddenJson(message: string): NextResponse {
  return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message } }, { status: 403 })
}

export function resolveExpectedOrigin(request: Request): string {
  const url = new URL(request.url)
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const host = forwardedHost || request.headers.get('host')?.trim()
  if (!host) return url.origin
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const proto = forwardedProto || url.protocol.replace(/:$/, '') || 'http'
  return `${proto}://${host}`
}

function resolveIncomingHost(request: Request): string {
  return (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0]?.trim().toLowerCase() || ''
}

function extractHostname(hostHeader: string): string {
  if (!hostHeader) return ''
  if (hostHeader.startsWith('[')) {
    const end = hostHeader.indexOf(']')
    return end === -1 ? hostHeader : hostHeader.slice(1, end)
  }
  const colonIdx = hostHeader.lastIndexOf(':')
  return colonIdx === -1 ? hostHeader : hostHeader.slice(0, colonIdx)
}

function resolveExpectedHost(request: Request): string {
  const fromHeaders = resolveIncomingHost(request)
  if (fromHeaders) return fromHeaders
  try {
    return new URL(request.url).host.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * Enforce Host loopback pinning in Electron desktop (`app`) mode and block cross-site CSRF on API mutations.
 * Prevents malicious browser tabs or DNS-rebinding domains from pivoting through local/desktop endpoints.
 */
export function assertSameOriginApiRequest(request: Request): NextResponse | null {
  const hostHeader = resolveIncomingHost(request)
  if (getServiceMode() === 'app' && process.env.YGGIT_API_LAN !== '1' && hostHeader) {
    const hostname = extractHostname(hostHeader)
    if (!isLoopbackHostname(hostname)) {
      return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Invalid Host header for desktop runtime' } }, { status: 403 })
    }
  }

  const method = request.method.toUpperCase()
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'

  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase()
  if (secFetchSite && isMutation && secFetchSite !== 'same-origin') {
    return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: `Cross-site request blocked (${secFetchSite})` } }, { status: 403 })
  }

  const originHeader = request.headers.get('origin')?.trim()
  if (originHeader && isMutation) {
    let originHost: string
    try {
      originHost = new URL(originHeader).host.toLowerCase()
    } catch {
      return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Invalid Origin header' } }, { status: 403 })
    }
    const expectedHost = resolveExpectedHost(request)
    if (expectedHost && originHost !== expectedHost) {
      return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Cross-origin request rejected' } }, { status: 403 })
    }
  }

  return null
}

/**
 * Shared fail-closed guard enforcing same-origin headers, trusted Referer origin,
 * optional workspace path allowlist, and strict local-runtime isolation.
 */
export function assertStrictSameOriginWorkspaceRequest(
  request: Request,
  options: {
    label: string
    requireLocalMode: boolean
    allowTeamAuthPages?: boolean
    checkAllowedPath?: (pathname: string) => string | null
  }
): NextResponse | null {
  const baseDenied = assertSameOriginApiRequest(request)
  if (baseDenied) return baseDenied

  const expectedOrigin = resolveExpectedOrigin(request)

  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin') {
    return forbiddenJson(`Cross-origin or non-same-origin ${options.label} rejected`)
  }

  const method = request.method.toUpperCase()
  const isSafeRead = method === 'GET' || method === 'HEAD'
  const originHeader = request.headers.get('origin')?.trim()
  if (originHeader) {
    if (originHeader !== expectedOrigin) {
      return forbiddenJson(`Origin mismatch on ${options.label}`)
    }
  } else if (!isSafeRead) {
    return forbiddenJson(`Missing Origin header on ${options.label}`)
  }

  const refererHeader = request.headers.get('referer')?.trim()
  if (!refererHeader) {
    return forbiddenJson(`Missing Referer header on ${options.label}`)
  }

  let refererUrl: URL
  try {
    refererUrl = new URL(refererHeader)
  } catch {
    return forbiddenJson(`Invalid Referer header on ${options.label}`)
  }

  if (refererUrl.origin !== expectedOrigin) {
    return forbiddenJson(`Referer origin mismatch on ${options.label}`)
  }

  if (options.checkAllowedPath) {
    const pathError = options.checkAllowedPath(refererUrl.pathname)
    if (pathError) return forbiddenJson(pathError)
  }

  if (options.requireLocalMode) {
    if (!canUseDisk()) {
      return forbiddenJson(`This ${options.label} is disabled in cloud or edge runtime`)
    }
    const isAdminRoute = refererUrl.pathname === '/admin' || refererUrl.pathname.startsWith('/admin/')
    const isTeamAuthRoute = Boolean(options.allowTeamAuthPages && (refererUrl.pathname === '/login' || refererUrl.pathname === '/setup'))
    if (driverModeFromPathname(refererUrl.pathname) !== 'local' && !isAdminRoute && !isTeamAuthRoute) {
      return forbiddenJson(`This ${options.label} requires the local runtime; Edge mode access is forbidden`)
    }
  }

  return null
}

/**
 * Unified entry guard invoked by `defineApiRoute` for every API route.
 * Explicitly allowlisted `'shared'` policies undergo loopback & mutation CSRF checks,
 * while all `'local-only'` policies reject Edge-mode or cloud-runtime invocations.
 */
export function assertApiAccessAllowed(request: Request, policyId: string): NextResponse | null {
  if (resolveApiAccessScope(policyId) === 'shared') {
    return assertSameOriginApiRequest(request)
  }
  return assertStrictSameOriginWorkspaceRequest(request, {
    label: 'local API request',
    requireLocalMode: true,
    allowTeamAuthPages: policyId.endsWith(':/api/team/client'),
  })
}
