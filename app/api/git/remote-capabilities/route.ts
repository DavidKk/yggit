import { NextRequest, NextResponse } from 'next/server'

import { isGitHostAllowed, isGitProxyEnabled } from '@/lib/git/cors-proxy'
import { inferRemoteGitProvider } from '@/services/git/remote-gitlab-provider'

export const runtime = 'nodejs'

/**
 * Non-sensitive capability probe answering whether a specific Git host is permitted
 * for allowlisted online read-only viewing (without exposing the full allowlist).
 */
export async function GET(req: NextRequest) {
  const rawHost = (req.nextUrl.searchParams.get('host') || '').trim().toLowerCase()
  if (!rawHost) {
    return NextResponse.json({ allowed: false, provider: 'gitlab' }, { status: 400 })
  }
  const cleanHost =
    rawHost
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      ?.replace(/:\d+$/, '') || ''
  if (!cleanHost || !isGitProxyEnabled()) {
    return NextResponse.json({ allowed: false, provider: inferRemoteGitProvider(cleanHost) })
  }
  return NextResponse.json({
    allowed: isGitHostAllowed(cleanHost),
    provider: inferRemoteGitProvider(cleanHost),
  })
}
