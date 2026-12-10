import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown } from '@/initializer/response'
import { gitFetch, gitPull, gitPush } from '@/services/git/operations'
import { runSyncTriggeredWatchTasks } from '@/services/git/workdesk-skill-watch-runner'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/sync', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    repo?: unknown
    action?: unknown
    remote?: unknown
    branch?: unknown
    setUpstream?: unknown
    force?: unknown
    all?: unknown
    rebase?: unknown
    ffOnly?: unknown
    prune?: unknown
    ephemeralCredentialId?: unknown
  } | null

  const repo = String(body?.repo || '').trim()
  if (!repo) return apiBadRequest('缺少仓库路径')

  const action = String(body?.action || 'push').trim()
  const ephemeralCredentialId = typeof body?.ephemeralCredentialId === 'string' && body.ephemeralCredentialId.trim() ? body.ephemeralCredentialId.trim() : undefined

  try {
    if (action === 'push') {
      return await gitPush(repo, {
        remote: typeof body?.remote === 'string' ? body.remote : undefined,
        branch: typeof body?.branch === 'string' ? body.branch : undefined,
        setUpstream: Boolean(body?.setUpstream),
        force: Boolean(body?.force),
        ephemeralCredentialId,
      })
    }

    if (action === 'pull') {
      const result = await gitPull(repo, {
        remote: typeof body?.remote === 'string' ? body.remote : undefined,
        branch: typeof body?.branch === 'string' ? body.branch : undefined,
        rebase: Boolean(body?.rebase),
        ffOnly: Boolean(body?.ffOnly),
        ephemeralCredentialId,
      })
      if (process.env.NODE_ENV !== 'test') {
        void runSyncTriggeredWatchTasks(repo).catch(() => {})
      }
      return result
    }

    if (action === 'fetch') {
      const remote = typeof body?.remote === 'string' && body.remote.trim() ? body.remote.trim() : undefined
      const result = await gitFetch(repo, {
        remote,
        all: remote ? Boolean(body?.all) : body?.all !== false,
        prune: body?.prune !== false,
        ephemeralCredentialId,
      })
      if (process.env.NODE_ENV !== 'test') {
        void runSyncTriggeredWatchTasks(repo).catch(() => {})
      }
      return result
    }

    return apiBadRequest(`未知的同步操作: ${action}`)
  } catch (error) {
    return apiErrorFromThrown(error, '同步操作失败')
  }
})
