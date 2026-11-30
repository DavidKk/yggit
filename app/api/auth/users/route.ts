import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import { AuthHttpError, createBuiltinUser, deleteBuiltinUser, getManagedAuthOverview, updateBuiltinUser } from '@/lib/auth/service'
import { ALL_AUTH_PERMISSIONS, type AuthPermission, normalizeAuthRole } from '@/lib/auth/types'
import { canUseDisk } from '@/lib/service-mode'

export const runtime = 'nodejs'

function sanitizePermissions(input: unknown): AuthPermission[] | undefined {
  if (!Array.isArray(input)) return undefined
  const valid = input.filter((p): p is AuthPermission => typeof p === 'string' && (ALL_AUTH_PERMISSIONS as readonly string[]).includes(p))
  return valid.length > 0 ? valid : undefined
}

export const GET = defineApiRoute('get:/api/auth/users', async () => {
  const overview = getManagedAuthOverview()
  return apiOk(overview)
})

export const POST = defineApiRoute('post:/api/auth/users', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'STORAGE_UNAVAILABLE', 'User management requires self-hosted disk storage')
  }

  let body: { username?: unknown; displayName?: unknown; password?: unknown; role?: unknown; customPermissions?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return apiBadRequest('Invalid JSON payload')
  }

  const username = typeof body.username === 'string' ? body.username : ''
  const displayName = typeof body.displayName === 'string' ? body.displayName : undefined
  const password = typeof body.password === 'string' ? body.password : ''
  const role = normalizeAuthRole(body.role)
  const customPermissions = sanitizePermissions(body.customPermissions)

  try {
    const user = createBuiltinUser({ username, displayName, password, role, customPermissions })
    return apiOk({ user })
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to create user')
  }
})

export const PATCH = defineApiRoute('patch:/api/auth/users', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'STORAGE_UNAVAILABLE', 'User management requires self-hosted disk storage')
  }

  let body: {
    id?: unknown
    displayName?: unknown
    password?: unknown
    role?: unknown
    customPermissions?: unknown
    disabled?: unknown
  }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return apiBadRequest('Invalid JSON payload')
  }

  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (!id) return apiBadRequest('User id is required')

  try {
    const user = updateBuiltinUser(id, {
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      password: typeof body.password === 'string' ? body.password : undefined,
      role: typeof body.role === 'string' ? normalizeAuthRole(body.role) : undefined,
      customPermissions: body.customPermissions === null ? null : sanitizePermissions(body.customPermissions),
      disabled: typeof body.disabled === 'boolean' ? body.disabled : undefined,
    })
    return apiOk({ user })
  } catch (err) {
    if (err instanceof AuthHttpError) return apiError(err.status, err.code, err.message)
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to update user')
  }
})

export const DELETE = defineApiRoute('delete:/api/auth/users', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'STORAGE_UNAVAILABLE', 'User management requires self-hosted disk storage')
  }

  const id = new URL(request.url).searchParams.get('id')?.trim() || ''
  if (!id) return apiBadRequest('User id is required')

  try {
    deleteBuiltinUser(id)
    return apiOk()
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to delete user')
  }
})
