import { NextResponse } from 'next/server'

import { isLoopbackHostname } from '@/lib/security/ssrf'
import { getServiceMode } from '@/lib/service-mode'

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
