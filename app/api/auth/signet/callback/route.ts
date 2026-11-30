import { NextResponse } from 'next/server'

import { defineApiRoute } from '@/initializer/controller'
import { AuthHttpError, completeSignetLogin } from '@/lib/auth/service'
import { parseCookieValue } from '@/lib/auth/session-cookie'
import { clearSignetStateCookieHeader, decodeSignedSignetState, parseSignetCallbackQuery, SIGNET_STATE_COOKIE_NAME, verifySignetTokenAtCenter } from '@/lib/auth/signet'
import { getAuthRuntimeConfig } from '@/lib/auth/sqlite-store'

export const runtime = 'nodejs'

export const GET = defineApiRoute('public:auth-signet-callback', async ({ request }) => {
  const reqUrl = new URL(request.url)
  const rawStateCookie = parseCookieValue(request.headers.get('cookie'), SIGNET_STATE_COOKIE_NAME)
  const statePayload = decodeSignedSignetState(rawStateCookie)

  if (!statePayload) {
    const response = NextResponse.redirect(new URL('/login?error=signet_state', reqUrl.origin))
    response.headers.append('Set-Cookie', clearSignetStateCookieHeader())
    return response
  }

  const { token, state } = parseSignetCallbackQuery(request.url)
  if (!token || !state || state !== statePayload.state) {
    const response = NextResponse.redirect(new URL('/login?error=signet_state', reqUrl.origin))
    response.headers.append('Set-Cookie', clearSignetStateCookieHeader())
    return response
  }

  const config = getAuthRuntimeConfig()
  if (!config.signetEnabled) {
    const response = NextResponse.redirect(new URL('/login?error=signet_disabled', reqUrl.origin))
    response.headers.append('Set-Cookie', clearSignetStateCookieHeader())
    return response
  }

  try {
    const identity = await verifySignetTokenAtCenter({
      signetOrigin: config.signetOrigin,
      token,
      audience: config.signetAudience,
    })
    const { cookieHeader } = await completeSignetLogin(identity, request, statePayload.rememberMe)
    const response = NextResponse.redirect(new URL(statePayload.returnTo, reqUrl.origin))
    response.headers.append('Set-Cookie', cookieHeader)
    response.headers.append('Set-Cookie', clearSignetStateCookieHeader())
    return response
  } catch (err) {
    const code = err instanceof AuthHttpError && err.code === 'USER_DISABLED' ? 'user_disabled' : 'signet_verify'
    const response = NextResponse.redirect(new URL(`/login?error=${code}`, reqUrl.origin))
    response.headers.append('Set-Cookie', clearSignetStateCookieHeader())
    return response
  }
})
