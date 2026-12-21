import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown } from '@/initializer/response'
import {
  gitAbortConflict,
  gitCheckout,
  gitCherryPick,
  gitCreateBranch,
  gitDeleteBranch,
  gitInProgressConflict,
  gitMergeBranch,
  gitRebaseBranch,
  gitRenameBranch,
} from '@/services/git/operations'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/branch', async ({ request }) => {
  const { searchParams } = new URL(request.url)
  const repo = String(searchParams.get('repo') || '').trim()
  const action = String(searchParams.get('action') || '').trim()
  if (!repo) return apiBadRequest('Missing repository path')
  if (action === 'in-progress') {
    try {
      return await gitInProgressConflict(repo)
    } catch (error) {
      return apiErrorFromThrown(error, 'Failed to read repository state')
    }
  }
  return apiBadRequest(`Unknown action: ${action}`)
})

export const POST = defineApiRoute('post:/api/git/branch', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    repo?: unknown
    action?: unknown
    branch?: unknown
    hash?: unknown
    oldName?: unknown
    newName?: unknown
    startPoint?: unknown
    create?: unknown
    track?: unknown
    force?: unknown
    isRemote?: unknown
    remote?: unknown
    abort?: unknown
    continue?: unknown
    ephemeralCredentialId?: unknown
  } | null

  const repo = String(body?.repo || '').trim()
  if (!repo) return apiBadRequest('Missing repository path')

  const action = String(body?.action || '').trim()

  try {
    if (action === 'checkout') {
      const branch = String(body?.branch || '').trim()
      if (!branch) return apiBadRequest('缺少分支名称')
      return await gitCheckout(repo, branch, {
        create: Boolean(body?.create),
        startPoint: typeof body?.startPoint === 'string' ? body.startPoint : undefined,
        track: Boolean(body?.track),
      })
    }

    if (action === 'create') {
      const branch = String(body?.branch || '').trim()
      if (!branch) return apiBadRequest('缺少分支名称')
      return await gitCreateBranch(repo, branch, typeof body?.startPoint === 'string' ? body.startPoint : undefined, body?.create !== false)
    }

    if (action === 'delete') {
      const branch = String(body?.branch || '').trim()
      if (!branch) return apiBadRequest('缺少分支名称')
      return await gitDeleteBranch(repo, branch, Boolean(body?.force), {
        isRemote: Boolean(body?.isRemote),
        remote: typeof body?.remote === 'string' ? body.remote : undefined,
        ephemeralCredentialId: typeof body?.ephemeralCredentialId === 'string' ? body.ephemeralCredentialId : undefined,
      })
    }

    if (action === 'rename') {
      const newName = String(body?.newName || '').trim()
      if (!newName) return apiBadRequest('缺少新分支名称')
      return await gitRenameBranch(repo, String(body?.oldName || '').trim(), newName)
    }

    if (action === 'merge') {
      const branch = String(body?.branch || '').trim()
      if (!branch) return apiBadRequest('缺少要合并的分支名称')
      return await gitMergeBranch(repo, branch)
    }

    if (action === 'rebase') {
      const branch = String(body?.branch || '').trim()
      if (!branch && !body?.abort && !body?.continue) return apiBadRequest('缺少变基目标分支名称')
      return await gitRebaseBranch(repo, branch, {
        abort: Boolean(body?.abort),
        continue: Boolean(body?.continue),
      })
    }

    if (action === 'abort-conflict') {
      return await gitAbortConflict(repo)
    }

    if (action === 'cherry-pick') {
      const hash = String(body?.hash || '').trim()
      if (!hash && !body?.abort && !body?.continue) return apiBadRequest('缺少要遴选的提交哈希')
      return await gitCherryPick(repo, hash, {
        abort: Boolean(body?.abort),
        continue: Boolean(body?.continue),
      })
    }

    return apiBadRequest(`未知的分支操作: ${action}`)
  } catch (error) {
    return apiErrorFromThrown(error, '分支操作失败')
  }
})
