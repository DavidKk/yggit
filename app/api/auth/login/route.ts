import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import { checkRequestAuthRateLimit } from '@/lib/auth/rate-limit'
import { AuthHttpError, loginWithBuiltinCredentials } from '@/lib/auth/service'

export const runtime = 'nodejs'

export const POST = defineApiRoute('public:auth-login', async ({ request }) => {
  const rate = checkRequestAuthRateLimit(request, 'login')
  if (!rate.allowed) {
    return apiError(429, 'RATE_LIMITED', 'Too many login attempts. Please wait a moment before trying again.', {
      headers: { 'Retry-After': String(rate.retryAfterSeconds) },
    })
  }
  let body: { username?: unknown; password?: unknown; rememberMe?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return apiBadRequest('Invalid JSON payload')
  }

  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const rememberMe = body.rememberMe !== false
  if (!username || !password) {
    return apiBadRequest('Username and password are required')
  }

  try {
    const { user, cookieHeader } = await loginWithBuiltinCredentials(username, password, request, rememberMe)
    return apiOk({ user }, { headers: { 'Set-Cookie': cookieHeader } })
  } catch (err) {
    if (err instanceof AuthHttpError) {
      return apiError(err.status, err.code, err.message)
    }
    return apiError(401, 'INVALID_CREDENTIALS', 'Authentication failed')
  }
})
