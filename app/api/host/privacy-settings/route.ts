import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { LocalPermissionScope } from '@/lib/git/recovery-types'
import { openSystemPrivacySettings, requireDisk } from '@/services/disk-ops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ALLOWED_SCOPES = new Set<LocalPermissionScope>(['files_and_folders', 'automation', 'filesystem'])

export const POST = defineApiRoute('post:/api/host/privacy-settings', async ({ request }) => {
  const denied = requireDisk()
  if (denied) return denied

  const body = (await request.json().catch(() => ({}))) as { scope?: unknown }
  const rawScope = typeof body?.scope === 'string' ? body.scope.trim() : 'files_and_folders'
  const scope: LocalPermissionScope = ALLOWED_SCOPES.has(rawScope as LocalPermissionScope) ? (rawScope as LocalPermissionScope) : 'files_and_folders'

  try {
    await openSystemPrivacySettings(scope)
    return apiOk({ scope })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Unable to open system privacy settings')
  }
})
