import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { collectWorkdeskItemEvidence } from '@/services/git/workdesk-item-evidence'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/workdesk/item-evidence', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    repoId?: unknown
    cardId?: unknown
    branch?: unknown
    targetBranch?: unknown
    commit?: unknown
    paths?: unknown
    codeSnippet?: unknown
    caseOldPath?: unknown
    caseNewPath?: unknown
    isAgentWatchItem?: unknown
  } | null

  const repoId = typeof body?.repoId === 'string' ? body.repoId.trim() : ''
  const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : ''
  if (!repoId || !cardId) {
    return apiBadRequest('Missing repoId or cardId')
  }

  const evidence = await collectWorkdeskItemEvidence({
    repoId,
    cardId,
    branch: typeof body?.branch === 'string' ? body.branch : '',
    targetBranch: typeof body?.targetBranch === 'string' ? body.targetBranch : undefined,
    commit: typeof body?.commit === 'string' && body.commit.trim() ? body.commit.trim() : undefined,
    paths: Array.isArray(body?.paths) ? body.paths.map(String).filter(Boolean) : undefined,
    codeSnippet: typeof body?.codeSnippet === 'string' ? body.codeSnippet : undefined,
    caseOldPath: typeof body?.caseOldPath === 'string' ? body.caseOldPath : undefined,
    caseNewPath: typeof body?.caseNewPath === 'string' ? body.caseNewPath : undefined,
    isAgentWatchItem: body?.isAgentWatchItem === true,
  })

  return apiOk({ ...evidence })
})
