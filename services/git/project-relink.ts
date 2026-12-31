import path from 'node:path'

import { normalizeRemote, projectId } from '@/lib/git/identity'
import type { GitProjectCatalog, GitProjectView } from '@/lib/git/types'

import { cleanupRemovedProjectsData } from './cleanup'
import { canonicalRepoPathKey, consolidateWorktreeProjects, resolveMainWorktreePath } from './discover'
import { throwIfLocalPermissionError } from './local-permission'
import {
  execFileAsync,
  folderName,
  getProjectRemotes,
  originUrl,
  readCatalog,
  readFolders,
  readLastOpenedRepo,
  type StoredProject,
  toView,
  UNGROUPED_FOLDER,
  writeCatalog,
  writeLastOpenedRepo,
} from './project-catalog-store'

async function verifyAndResolveGitWorktreeRoot(rawPath: string): Promise<string> {
  const candidate = path.resolve(rawPath.trim())
  try {
    const { stdout } = await execFileAsync('git', ['-C', candidate, 'rev-parse', '--show-toplevel'], {
      timeout: 8000,
      encoding: 'utf8',
    })
    const topLevel = stdout.trim()
    if (!topLevel) {
      throw new Error(`所选目录不是有效的 Git 仓库: ${candidate}`)
    }
    return resolveMainWorktreePath(path.resolve(topLevel))
  } catch (error) {
    throwIfLocalPermissionError(error, { targetPath: candidate, defaultScope: 'files_and_folders', allowManualPathInput: true })
    throw new Error(`所选目录不是有效的 Git 仓库: ${candidate}`)
  }
}

function findMatchingStoredProject(projects: StoredProject[], input: { id?: string; oldPath?: string; remoteKey?: string }): StoredProject | undefined {
  const trimmedId = input.id?.trim() || ''
  if (trimmedId) {
    const byId = projects.find((item) => item.id === trimmedId)
    if (byId) return byId
  }

  const trimmedOld = input.oldPath?.trim() || ''
  if (trimmedOld) {
    const oldCanon = canonicalRepoPathKey(trimmedOld)
    const byOldPath = projects.find((item) => Boolean(item.localPath) && (item.localPath === trimmedOld || canonicalRepoPathKey(item.localPath) === oldCanon))
    if (byOldPath) return byOldPath
  }

  if (input.remoteKey) {
    const byRemote = projects.find((item) => item.remoteKey === input.remoteKey)
    if (byRemote) return byRemote
  }

  return undefined
}

/**
 * Re-authorize and re-bind an existing tracked project's `localPath` to a newly picked/entered directory,
 * preserving its ID, folder group, custom alias label, and host credentials.
 */
export async function relinkGitProject(
  input: {
    id?: string
    oldPath?: string
    newPath: string
  },
  getCatalog: () => GitProjectCatalog
): Promise<{ project: GitProjectView; catalog: GitProjectCatalog }> {
  const rawNew = input.newPath.trim()
  if (!rawNew) {
    throw new Error('请选择有效的 Git 仓库目录')
  }

  const resolvedPath = await verifyAndResolveGitWorktreeRoot(rawNew)
  const origin = await originUrl(resolvedPath)
  const remote = normalizeRemote(origin)
  const remotesList = await getProjectRemotes(resolvedPath)
  const nextName = folderName(resolvedPath)

  const consolidated = consolidateWorktreeProjects(readCatalog())
  const projects = consolidated.projects
  const target = findMatchingStoredProject(projects, {
    id: input.id,
    oldPath: input.oldPath,
    remoteKey: remote?.key,
  })

  if (!target) {
    const folders = readFolders()
    const home = folders[0] || UNGROUPED_FOLDER
    const created: StoredProject = {
      id: projectId(`local:${resolvedPath}`),
      name: nextName,
      group: home,
      host: remote?.kind || 'local',
      remoteKey: remote?.key || '',
      httpsUrl: remote?.httpsUrl || '',
      localPath: resolvedPath,
      credentialId: '',
      remotes: remotesList.length > 0 ? remotesList : undefined,
    }
    projects.push(created)
    writeCatalog(projects, folders.length > 0 ? folders : [home])
    return { project: toView(created), catalog: getCatalog() }
  }

  const previousPath = target.localPath
  target.localPath = resolvedPath
  target.name = nextName
  if (remote) {
    target.remoteKey = remote.key
    target.httpsUrl = remote.httpsUrl
    target.host = remote.kind
  }
  if (remotesList.length > 0) {
    target.remotes = remotesList
  }

  // Merge and drop any duplicate row already pointing at the same resolved canonical path.
  const resolvedCanon = canonicalRepoPathKey(resolvedPath)
  const deduped = projects.filter((item) => {
    if (item.id === target.id) return true
    if (item.localPath && canonicalRepoPathKey(item.localPath) === resolvedCanon) {
      if (!target.label && item.label) target.label = item.label
      if (!target.credentialId && item.credentialId) target.credentialId = item.credentialId
      return false
    }
    return true
  })

  writeCatalog(deduped)

  const lastOpened = readLastOpenedRepo()
  if (lastOpened && (lastOpened === previousPath || (input.oldPath && lastOpened === input.oldPath.trim()))) {
    writeLastOpenedRepo(resolvedPath)
  }

  return { project: toView(target), catalog: getCatalog() }
}

/**
 * Unlink a missing/stale `localPath` from a tracked project:
 * - If the project also tracks a remote URL, keeps the project as remote-only in its folder;
 * - If the project is purely local with no remote URL, removes the dead catalog entry cleanly.
 */
export function unlinkGitProjectLocalPath(
  input: {
    id?: string
    oldPath?: string
  },
  getCatalog: () => GitProjectCatalog
): GitProjectCatalog {
  const projects = readCatalog()
  const target = findMatchingStoredProject(projects, { id: input.id, oldPath: input.oldPath })
  if (!target) {
    return getCatalog()
  }

  const hasRemote = Boolean(target.httpsUrl) || Boolean(target.remotes && target.remotes.length > 0)
  if (hasRemote) {
    target.localPath = ''
    if (!target.name && target.remoteKey) {
      target.name = folderName(target.remoteKey)
    }
    writeCatalog(projects)
    return getCatalog()
  }

  const next = projects.filter((item) => item.id !== target.id)
  writeCatalog(next)
  cleanupRemovedProjectsData([target])
  return getCatalog()
}
