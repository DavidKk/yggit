import { NextRequest, NextResponse } from 'next/server'

import { assertSameOriginProxyRequest, GitProxyValidationError } from '@/lib/git/cors-proxy'
import type { PersonalAuthMethod } from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { deleteRequestUserPlatformCredential, listRequestUserPlatformCredentials, upsertRequestUserPlatformCredential } from '@/services/auth/user-platform-credentials'

export const runtime = 'nodejs'

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest) {
  const credentials = await listRequestUserPlatformCredentials(req)
  return NextResponse.json({ ok: true, credentials }, { headers: NO_STORE_HEADERS })
}

export async function POST(req: NextRequest) {
  try {
    assertSameOriginProxyRequest(req.headers)
    const body = (await req.json().catch(() => null)) as {
      origin?: unknown
      provider?: unknown
      username?: unknown
      authMethod?: unknown
      token?: unknown
    } | null
    const provider: PlatformProvider | null = body?.provider === 'github' || body?.provider === 'gitlab' ? body.provider : null
    const origin = typeof body?.origin === 'string' ? body.origin.trim() : ''
    const token = typeof body?.token === 'string' ? body.token.trim() : ''
    if (!provider || !origin || !token) {
      return NextResponse.json({ ok: false, error: 'provider, origin, and token are required' }, { status: 400, headers: NO_STORE_HEADERS })
    }
    const authMethod: PersonalAuthMethod = body?.authMethod === 'oauth' ? 'oauth' : 'pat'
    const username = typeof body?.username === 'string' ? body.username.trim() : ''
    const synced = await upsertRequestUserPlatformCredential(req, {
      origin,
      provider,
      username,
      authMethod,
      token,
    })
    return NextResponse.json({ ok: true, synced }, { headers: NO_STORE_HEADERS })
  } catch (err) {
    if (err instanceof GitProxyValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status, headers: NO_STORE_HEADERS })
    }
    return NextResponse.json({ ok: false, error: 'Failed to sync user credential' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    assertSameOriginProxyRequest(req.headers)
    const origin = (req.nextUrl.searchParams.get('origin') || '').trim()
    if (!origin) {
      return NextResponse.json({ ok: false, error: 'origin is required' }, { status: 400, headers: NO_STORE_HEADERS })
    }
    const deleted = await deleteRequestUserPlatformCredential(req, origin)
    return NextResponse.json({ ok: true, deleted }, { headers: NO_STORE_HEADERS })
  } catch (err) {
    if (err instanceof GitProxyValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status, headers: NO_STORE_HEADERS })
    }
    return NextResponse.json({ ok: false, error: 'Failed to revoke user credential' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
