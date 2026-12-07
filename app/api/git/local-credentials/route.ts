import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest } from '@/initializer/response'
import { saveLocalGitCredential } from '@/services/git/local-auth'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/local-credentials', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    protocol?: unknown
    host?: unknown
    path?: unknown
    username?: unknown
    password?: unknown
    remember?: unknown
  } | null

  const protocol = body?.protocol === 'http' ? 'http' : body?.protocol === 'https' || !body?.protocol ? 'https' : ''
  if (!protocol) {
    return apiBadRequest('Invalid credential protocol')
  }
  const host = typeof body?.host === 'string' ? body.host.trim() : ''
  if (!host) {
    return apiBadRequest('Remote host is required')
  }
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!password) {
    return apiBadRequest('Password or Personal Access Token is required')
  }

  try {
    const result = await saveLocalGitCredential({
      protocol,
      host,
      path: typeof body?.path === 'string' ? body.path : undefined,
      username: typeof body?.username === 'string' ? body.username : '',
      password,
      remember: body?.remember !== false,
    })
    return { ...result }
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to store local Git credential')
  }
})
