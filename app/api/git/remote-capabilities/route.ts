import { NextRequest, NextResponse } from 'next/server'

import { isGitHostAllowed, isGitProxyEnabled } from '@/lib/git/cors-proxy'
import { hasRequestUserPlatformCredential } from '@/services/auth/user-platform-credentials'
import { inferRemoteGitProvider } from '@/services/git/remote-gitlab-provider'

export const runtime = 'nodejs'

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }

/**
 * Non-sensitive capability probe answering whether a specific Git host is permitted
 * for allowlisted online read-only viewing (and whether the signed-in Team user already has a bound token).
 */
export async function GET(req: NextRequest) {
  const rawHost = (req.nextUrl.searchParams.get('host') || '').trim().toLowerCase()
  if (!rawHost) {
    return NextResponse.json({ allowed: false, provider: 'gitlab', hasSessionToken: false }, { status: 400, headers: NO_STORE_HEADERS })
  }
  const cleanHost =
    rawHost
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      ?.replace(/:\d+$/, '') || ''
  if (!cleanHost || !isGitProxyEnabled()) {
    return NextResponse.json({ allowed: false, provider: inferRemoteGitProvider(cleanHost), hasSessionToken: false }, { headers: NO_STORE_HEADERS })
  }
  const allowed = isGitHostAllowed(cleanHost)
  const hasSessionToken = allowed ? await hasRequestUserPlatformCredential(req, `https://${cleanHost}`) : false
  return NextResponse.json(
    {
      allowed,
      provider: inferRemoteGitProvider(cleanHost),
      hasSessionToken,
    },
    { headers: NO_STORE_HEADERS }
  )
}
