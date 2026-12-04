import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest } from '@/initializer/response'
import { gitAddWorktree } from '@/services/git/operations'
import { gitPruneWorktrees, gitRemoveWorktree, gitRepairWorktree } from '@/services/git/worktree'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/worktree', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    repo?: unknown
    path?: unknown
    paths?: unknown
    newPath?: unknown
    branch?: unknown
    action?: unknown
    allowActive?: unknown
    force?: unknown
  } | null

  const repo = String(body?.repo || '').trim()
  if (!repo) return apiBadRequest('缺少仓库路径')

  const action = typeof body?.action === 'string' && body.action.trim() ? body.action.trim() : 'add'

  try {
    if (action === 'prune') {
      const paths = Array.isArray(body?.paths) ? body.paths.map((item) => String(item || '').trim()).filter(Boolean) : undefined
      return await gitPruneWorktrees(repo, paths)
    }

    if (action === 'remove') {
      const worktreePath = String(body?.path || '').trim()
      if (!worktreePath) return apiBadRequest('缺少 Worktree 目录路径')
      return await gitRemoveWorktree(repo, worktreePath, {
        allowActive: body?.allowActive === true,
        force: body?.force === true,
      })
    }

    if (action === 'repair') {
      const oldPath = String(body?.path || '').trim()
      const newPath = String(body?.newPath || '').trim()
      if (!newPath) return apiBadRequest('缺少新 Worktree 目录路径')
      return await gitRepairWorktree(repo, oldPath, newPath)
    }

    const worktreePath = String(body?.path || '').trim()
    if (!worktreePath) return apiBadRequest('缺少 Worktree 目录路径')

    const branch = typeof body?.branch === 'string' && body.branch.trim() ? body.branch.trim() : undefined
    return await gitAddWorktree(repo, worktreePath, branch)
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Worktree 操作失败' }
  }
})
