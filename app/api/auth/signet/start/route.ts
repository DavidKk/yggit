import { randomUUID } from 'node:crypto'

import { NextResponse } from 'next/server'

import { defineApiRoute } from '@/initializer/controller'
import { checkRequestAuthRateLimit } from '@/lib/auth/rate-limit'
import { buildSignetAuthorizeUrl, createSignetStateCookieHeader, sanitizeLocalRedirect } from '@/lib/auth/signet'
import { getAuthRuntimeConfig } from '@/lib/auth/sqlite-store'

export const runtime = 'nodejs'

export const GET = defineApiRoute('public:auth-signet-start', async ({ request }) => {
  const config = getAuthRuntimeConfig()
  const reqUrl = new URL(request.url)

  const rate = checkRequestAuthRateLimit(request, 'signet-start')
  if (!rate.allowed) {
    return NextResponse.redirect(new URL('/login?error=rate_limited', reqUrl.origin))
  }

  if (!config.signetEnabled) {
    return NextResponse.redirect(new URL('/login?error=signet_disabled', reqUrl.origin))
  }

  const returnTo = sanitizeLocalRedirect(reqUrl.searchParams.get('redirectUrl'))
  const rememberMe = reqUrl.searchParams.get('rememberMe') !== '0'
  const state = randomUUID()
  const callbackUrl = new URL('/api/auth/signet/callback', reqUrl.origin).toString()

  try {
    const signetLoginUrl = await buildSignetAuthorizeUrl({
      signetOrigin: config.signetOrigin,
      callbackUrl,
      state,
    })
    const isHttps = (request.headers.get('x-forwarded-proto') || reqUrl.protocol).startsWith('https')
    const response = NextResponse.redirect(signetLoginUrl)
    response.headers.append('Set-Cookie', createSignetStateCookieHeader({ state, returnTo, rememberMe }, isHttps))
    return response
  } catch {
    return NextResponse.redirect(new URL('/login?error=signet_origin', reqUrl.origin))
  }
})
