import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { CherryPickRebuildExportMode, RollbackStrategyId } from '@/lib/git/rollback-types'
import { executeRollbackStrategy, getActiveRollbackSession } from '@/services/git/rollback-exec'
import { detectRevertedSourceCommits, probeRollbackImpact } from '@/services/git/rollback-probe'

export const runtime = 'nodejs'

const VALID_STRATEGIES = new Set<RollbackStrategyId>(['safe_revert', 'isolated_revert_mr', 'cherry_pick_rebuild', 'file_3way_revert', 'local_reset'])

export const GET = defineApiRoute('get:/api/git/rollback', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || ''
  const hash = url.searchParams.get('hash') || ''
  const mode = url.searchParams.get('mode') || (hash ? 'probe' : 'status')
  if (!repo) return apiBadRequest('repo is required')

  try {
    if (mode === 'status') {
      const session = await getActiveRollbackSession(repo)
      return apiOk({ session })
    }
    if (!hash) return apiBadRequest('hash is required')
    const filesParam = url.searchParams.get('files')
    const files = filesParam
      ? filesParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined
    const report = await probeRollbackImpact({ repo, hash, files })
    return apiOk({ report })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to inspect rollback impact')
  }
})

export const POST = defineApiRoute('post:/api/git/rollback', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    action?: unknown
    repo?: unknown
    hash?: unknown
    strategy?: unknown
    includeCommits?: unknown
    exportMode?: unknown
    files?: unknown
    resetMode?: unknown
    baseRef?: unknown
    sessionId?: unknown
    targetTip?: unknown
    sourceTip?: unknown
    mergeBaseHash?: unknown
  } | null

  const repo = typeof body?.repo === 'string' ? body.repo.trim() : ''
  if (!repo) return apiBadRequest('repo is required')

  const action = typeof body?.action === 'string' ? body.action.trim() : 'execute'

  try {
    if (action === 'probe') {
      const hash = typeof body?.hash === 'string' ? body.hash.trim() : ''
      if (!hash) return apiBadRequest('hash is required')
      const files = Array.isArray(body?.files) ? body.files.filter((f): f is string => typeof f === 'string') : undefined
      const report = await probeRollbackImpact({ repo, hash, files })
      return apiOk({ report })
    }

    if (action === 'remerge_check') {
      const targetTip = typeof body?.targetTip === 'string' ? body.targetTip.trim() : ''
      const sourceTip = typeof body?.sourceTip === 'string' ? body.sourceTip.trim() : ''
      if (!targetTip || !sourceTip) return apiBadRequest('targetTip and sourceTip are required')
      const mergeBaseHash = typeof body?.mergeBaseHash === 'string' ? body.mergeBaseHash.trim() : undefined
      const warnings = await detectRevertedSourceCommits({ repo, targetTip, sourceTip, mergeBaseHash })
      return apiOk({ warnings })
    }

    if (action === 'continue' || action === 'abort') {
      const result = await executeRollbackStrategy({
        repo,
        action,
        sessionId: typeof body?.sessionId === 'string' ? body.sessionId : undefined,
      })
      return apiOk({ ...result })
    }

    const strategy = typeof body?.strategy === 'string' && VALID_STRATEGIES.has(body.strategy as RollbackStrategyId) ? (body.strategy as RollbackStrategyId) : 'safe_revert'
    const exportMode: CherryPickRebuildExportMode | undefined = body?.exportMode === 'tree_sync_branch' || body?.exportMode === 'new_branch' ? body.exportMode : undefined

    const result = await executeRollbackStrategy({
      repo,
      hash: typeof body?.hash === 'string' ? body.hash : undefined,
      strategy,
      action: 'start',
      includeCommits: Array.isArray(body?.includeCommits) ? body.includeCommits.filter((h): h is string => typeof h === 'string') : undefined,
      exportMode,
      files: Array.isArray(body?.files) ? body.files.filter((f): f is string => typeof f === 'string') : undefined,
      resetMode: body?.resetMode === 'soft' ? 'soft' : body?.resetMode === 'mixed' ? 'mixed' : undefined,
      baseRef: typeof body?.baseRef === 'string' ? body.baseRef : undefined,
    })
    return apiOk({ ...result })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Rollback operation failed')
  }
})
