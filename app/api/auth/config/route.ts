import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import { AuthHttpError, getManagedAuthOverview, updateManagedAuthConfig } from '@/lib/auth/service'
import { type AuthMode, type ExternalHeaderConfig, normalizeAuthRole } from '@/lib/auth/types'
import { canUseDisk } from '@/lib/service-mode'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/auth/config', async () => {
  const { config, needsSetup } = getManagedAuthOverview()
  return apiOk({ config, needsSetup })
})

export const POST = defineApiRoute('post:/api/auth/config', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'STORAGE_UNAVAILABLE', 'Auth configuration requires self-hosted disk storage')
  }

  let body: {
    authEnabled?: unknown
    authMode?: unknown
    signetEnabled?: unknown
    signetOrigin?: unknown
    signetAudience?: unknown
    signetDefaultRole?: unknown
    externalHeaders?: unknown
    externalWebhookUrl?: unknown
  }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return apiBadRequest('Invalid JSON payload')
  }

  const authMode: AuthMode | undefined = body.authMode === 'builtin' || body.authMode === 'external-headers' || body.authMode === 'external-webhook' ? body.authMode : undefined

  const rawHeaders = body.externalHeaders && typeof body.externalHeaders === 'object' ? (body.externalHeaders as Record<string, unknown>) : undefined
  const externalHeaders: Partial<ExternalHeaderConfig> | undefined = rawHeaders
    ? {
        ...(typeof rawHeaders.userHeader === 'string' && rawHeaders.userHeader.trim() ? { userHeader: rawHeaders.userHeader.trim().toLowerCase() } : {}),
        ...(typeof rawHeaders.displayNameHeader === 'string' && rawHeaders.displayNameHeader.trim()
          ? { displayNameHeader: rawHeaders.displayNameHeader.trim().toLowerCase() }
          : {}),
        ...(typeof rawHeaders.rolesHeader === 'string' && rawHeaders.rolesHeader.trim() ? { rolesHeader: rawHeaders.rolesHeader.trim().toLowerCase() } : {}),
        ...(typeof rawHeaders.secretHeader === 'string' && rawHeaders.secretHeader.trim() ? { secretHeader: rawHeaders.secretHeader.trim().toLowerCase() } : {}),
      }
    : undefined

  try {
    const config = updateManagedAuthConfig({
      authEnabled: typeof body.authEnabled === 'boolean' ? body.authEnabled : undefined,
      authMode,
      signetEnabled: typeof body.signetEnabled === 'boolean' ? body.signetEnabled : undefined,
      signetOrigin: typeof body.signetOrigin === 'string' ? body.signetOrigin : undefined,
      signetAudience: typeof body.signetAudience === 'string' ? body.signetAudience : undefined,
      signetDefaultRole: typeof body.signetDefaultRole === 'string' ? normalizeAuthRole(body.signetDefaultRole) : undefined,
      externalHeaders,
      externalWebhookUrl: typeof body.externalWebhookUrl === 'string' ? body.externalWebhookUrl : undefined,
    })
    return apiOk({ config })
  } catch (err) {
    if (err instanceof AuthHttpError) {
      return apiError(err.status, err.code, err.message)
    }
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to update auth config')
  }
})
