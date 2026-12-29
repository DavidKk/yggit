import { NextRequest, NextResponse } from 'next/server'

import { assertAuthorizedRequest, AuthHttpError } from '@/lib/auth/service'
import {
  assertSameOriginProxyRequest,
  buildGitProxyTargetUrl,
  forwardGitProxyRequest,
  GitProxyValidationError,
  pickProxyRequestHeaders,
  readBoundedBody,
} from '@/lib/git/cors-proxy'
import { logWarn } from '@/lib/logger'

export const runtime = 'nodejs'

async function handleProxy(req: NextRequest, context: { params: Promise<{ target?: string[] }> }) {
  try {
    await assertAuthorizedRequest(req, 'proxy:git')
    assertSameOriginProxyRequest(req.headers)
    const { target = [] } = await context.params
    const targetUrl = buildGitProxyTargetUrl(target, req.nextUrl.search)
    const forwardHeaders = pickProxyRequestHeaders(req.headers)
    const body = req.method === 'POST' ? await readBoundedBody(req) : undefined

    const upstream = await forwardGitProxyRequest({
      targetUrl,
      method: req.method,
      headers: forwardHeaders,
      body,
      incomingHost: req.headers.get('x-forwarded-host') || req.headers.get('host'),
      signal: req.signal,
    })

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: upstream.headers,
    })
  } catch (err) {
    if (err instanceof AuthHttpError) {
      return NextResponse.json({ ok: false, error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) }, { status: err.status })
    }
    if (err instanceof GitProxyValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status })
    }
    logWarn('git', 'Upstream Git Smart HTTP proxy request failed', err instanceof Error ? err.message : String(err))
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : 'Git Smart HTTP proxy failed' }, { status: 502 })
  }
}

export async function GET(req: NextRequest, context: { params: Promise<{ target?: string[] }> }) {
  return handleProxy(req, context)
}

export async function POST(req: NextRequest, context: { params: Promise<{ target?: string[] }> }) {
  return handleProxy(req, context)
}
