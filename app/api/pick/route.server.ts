import { defineApiRoute } from '@/initializer/controller'
import { apiCancelled, apiError, apiOk } from '@/initializer/response'
import { type PickKind, pickPath, requireDisk } from '@/services/disk-ops'
import { buildLocalPermissionDetails, detectLocalPermissionScope } from '@/services/git/local-permission'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = defineApiRoute('post:/api/pick', async ({ request }) => {
  const denied = requireDisk()
  if (denied) return denied

  const body = (await request.json().catch(() => ({}))) as {
    kind?: PickKind
    prompt?: string
    multiple?: boolean
  }
  const kind: PickKind = body.kind === 'app' ? 'app' : body.kind === 'game' ? 'game' : 'folder'
  const result = await pickPath(kind, body.prompt, { multiple: body.multiple === true })

  if (result.ok) {
    return apiOk({ path: result.path, paths: result.paths })
  }
  if ('cancelled' in result && result.cancelled) {
    return apiCancelled()
  }
  const errMsg = 'error' in result && result.error ? result.error : 'Selection failed'
  const permScope = detectLocalPermissionScope(new Error(errMsg), 'automation')
  if (permScope) {
    return apiError(403, 'LOCAL_PERMISSION_REQUIRED', errMsg, {
      details: { ...buildLocalPermissionDetails({ scope: permScope, allowManualPathInput: true }) },
    })
  }
  return apiError(500, 'PICK_FAILED', errMsg)
})
