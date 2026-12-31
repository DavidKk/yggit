import { defineApiRoute } from '@/initializer/controller'
import { apiErrorFromThrown } from '@/initializer/response'
import type { GitProjectCatalog } from '@/lib/git/types'
import {
  addRemoteProject,
  clearGitFolder,
  createGitFolder,
  deleteGitFolder,
  importLocalProjects,
  listGitCatalog,
  moveGitProject,
  relinkGitProject,
  rememberLocalProject,
  removeGitProject,
  renameGitFolder,
  setProjectLabel,
  unlinkGitProjectLocalPath,
} from '@/services/git/projects'
import { resolveGitRepo } from '@/services/git/read'
import { extractLocalRepoDescription } from '@/services/git/repo-description'

export const runtime = 'nodejs'

function enrichCatalogDescriptions(catalog: GitProjectCatalog): GitProjectCatalog {
  return {
    ...catalog,
    projects: catalog.projects.map((p) => {
      if (p.description || !p.localPath) return p
      const desc = extractLocalRepoDescription(p.localPath, p.name)
      return desc ? { ...p, description: desc } : p
    }),
  }
}

export const GET = defineApiRoute('get:/api/git/projects', async () => {
  return enrichCatalogDescriptions(listGitCatalog())
})

export const POST = defineApiRoute('post:/api/git/projects', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    action?: unknown
    folder?: unknown
    group?: unknown
    id?: unknown
    name?: unknown
    label?: unknown
    beforeId?: unknown
    oldPath?: unknown
    newPath?: unknown
    path?: unknown
    paths?: unknown
    discover?: unknown
    url?: unknown
    token?: unknown
    importGroup?: unknown
    provider?: unknown
    syncAccount?: unknown
  } | null
  try {
    if (body?.action === 'createFolder') {
      return createGitFolder(String(body.folder || ''))
    }
    if (body?.action === 'renameFolder') {
      return renameGitFolder(String(body.folder || ''), String(body.name || ''))
    }
    if (body?.action === 'clearFolder') {
      return clearGitFolder(String(body.folder || ''))
    }
    if (body?.action === 'setProjectLabel') {
      return setProjectLabel(String(body.id || ''), String(body.label || ''))
    }
    if (body?.action === 'deleteFolder') {
      return deleteGitFolder(String(body.folder || ''))
    }
    if (body?.action === 'moveProject') {
      return moveGitProject(String(body.id || ''), String(body.group || ''), typeof body.beforeId === 'string' ? body.beforeId : undefined)
    }
    if (body?.action === 'removeProject') {
      return removeGitProject(String(body.id || ''))
    }
    if (body?.action === 'relinkProject') {
      const result = await relinkGitProject({
        id: typeof body.id === 'string' ? body.id : undefined,
        oldPath: typeof body.oldPath === 'string' ? body.oldPath : undefined,
        newPath: String(body.newPath || body.path || ''),
      })
      const enriched = enrichCatalogDescriptions(result.catalog)
      return {
        project: result.project,
        projects: enriched.projects,
        folders: enriched.folders,
        openPath: result.project.localPath,
      }
    }
    if (body?.action === 'unlinkLocalPath') {
      const catalog = unlinkGitProjectLocalPath({
        id: typeof body.id === 'string' ? body.id : undefined,
        oldPath: typeof body.oldPath === 'string' ? body.oldPath : undefined,
      })
      return enrichCatalogDescriptions(catalog)
    }
    if (typeof body?.url === 'string' && body.url.trim()) {
      const result = await addRemoteProject({
        url: body.url,
        importGroup: body.importGroup === true,
        provider: body.provider === 'github' ? 'github' : body.provider === 'gitlab' ? 'gitlab' : undefined,
        group: typeof body.group === 'string' ? body.group : undefined,
        token: typeof body.token === 'string' ? body.token : undefined,
        syncAccount: body.syncAccount === true,
      })
      return { projects: result.projects, folders: result.folders, projectId: result.projectId }
    }
    const many = Array.isArray(body?.paths)
      ? body.paths.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : typeof body?.path === 'string' && body.path.trim()
        ? [body.path]
        : []
    if (many.length > 0) {
      const result = await importLocalProjects({ paths: many, discover: body?.discover !== false })
      return {
        project: result.imported[result.imported.length - 1],
        imported: result.imported,
        projects: result.projects,
        folders: result.folders,
        openPath: result.openPath,
        count: result.imported.length,
      }
    }
    const repo = await resolveGitRepo(typeof body?.path === 'string' ? body.path : undefined)
    const project = await rememberLocalProject(repo)
    const catalog = listGitCatalog()
    return { project, projects: catalog.projects, folders: catalog.folders, openPath: project.localPath, count: 1 }
  } catch (error) {
    return apiErrorFromThrown(error, '无法添加仓库')
  }
})
