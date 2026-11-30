import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import { AuthHttpError, setupInitialAdministrator } from '@/lib/auth/service'
import { isAuthStorageAvailable } from '@/lib/auth/sqlite-store'

export const runtime = 'nodejs'

export const POST = defineApiRoute('public:auth-setup', async ({ request }) => {
  if (!isAuthStorageAvailable()) {
    return apiError(403, 'STORAGE_UNAVAILABLE', 'Built-in administrator setup requires self-hosted disk storage')
  }

  let body: { username?: unknown; displayName?: unknown; password?: unknown; enableAuth?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return apiBadRequest('Invalid JSON payload')
  }

  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const enableAuth = body.enableAuth !== false

  if (!username || !password) {
    return apiBadRequest('Username and password are required')
  }

  try {
    const res = await setupInitialAdministrator({ username, displayName, password, enableAuth }, request)
    return apiOk({ user: res.user, config: res.config }, { headers: { 'Set-Cookie': res.cookieHeader } })
  } catch (err) {
    if (err instanceof AuthHttpError) {
      return apiError(err.status, err.code, err.message)
    }
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to initialize administrator')
  }
})
