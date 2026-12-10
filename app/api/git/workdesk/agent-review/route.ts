import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { reviewWorkdeskItemWithAgent } from '@/services/git/workdesk-agent-review'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/workdesk/agent-review', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    repoId?: unknown
    cardId?: unknown
    itemId?: unknown
    branch?: unknown
    summary?: unknown
    commit?: unknown
    paths?: unknown
    secretScope?: unknown
  } | null

  const repoId = typeof body?.repoId === 'string' ? body.repoId.trim() : ''
  const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : ''
  const itemId = typeof body?.itemId === 'string' ? body.itemId.trim() : ''
  if (!repoId || !cardId || !itemId) {
    return apiBadRequest('缺少复核目标信息 (repoId / cardId / itemId)')
  }

  const res = await reviewWorkdeskItemWithAgent({
    repoId,
    cardId,
    itemId,
    branch: typeof body?.branch === 'string' ? body.branch : '',
    summary: typeof body?.summary === 'string' ? body.summary : '',
    commit: typeof body?.commit === 'string' && body.commit.trim() ? body.commit.trim() : undefined,
    paths: Array.isArray(body?.paths) ? body.paths.map(String).filter(Boolean) : undefined,
    secretScope: typeof body?.secretScope === 'string' ? body.secretScope : undefined,
  })

  return apiOk({ ...res })
})
