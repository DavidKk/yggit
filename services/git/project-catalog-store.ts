import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { DATA_DIR } from '@/constants/paths'
import type { PersonalAuthMethod } from '@/lib/git/platform-auth-registry'
import { isPrivateRemote } from '@/lib/git/project-access'
import type { GitProjectGroup, GitProjectHost, GitProjectView, GitRemoteSource } from '@/lib/git/types'
import { resolveScopedCredentialsFilePath } from '@/services/team/scoped-credentials'

import { canonicalRepoPathKey } from './discover'
import { isEphemeralRepoPath } from './ephemeral'

export const execFileAsync = promisify(execFile)
export const DIR = path.join(DATA_DIR, 'git-projects')
export const CATALOG = path.join(DIR, 'catalog.json')
export const LAST = path.join(DIR, 'last.json')
export const DEFAULT_FOLDERS = ['工作项目', '个人项目'] as const
/** Used when the last folder is deleted but projects still need a home. Never equals a just-deleted name. */
export const UNGROUPED_FOLDER = '未分类'

export type StoredProject = {
  id: string
  name: string
  label?: string
  group: GitProjectGroup
  host: GitProjectHost
  remoteKey: string
  httpsUrl: string
  localPath: string
  credentialId: string
  remotes?: GitRemoteSource[]
}

export type CatalogFile = {
  folders?: string[]
  projects?: StoredProject[]
}

export type StoredCredential = {
  id: string
  host: Exclude<GitProjectHost, 'local'>
  baseUrl: string
  label: string
  username?: string
  token: string
  refreshToken?: string
  expiresAt?: number
  authMethod?: PersonalAuthMethod
  updatedAt?: number
}

export type RemoteProject = {
  name: string
  remoteKey: string
  httpsUrl: string
  group: GitProjectGroup
  host: Exclude<GitProjectHost, 'local'>
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

export function writeJson(file: string, value: unknown) {
  fs.mkdirSync(DIR, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2))
}

export function normalizeFolderName(name: string): string {
  return name.trim().replace(/\s+/g, ' ')
}

export function readCatalogFile(): CatalogFile {
  return readJson<CatalogFile>(CATALOG, {})
}

export function readCatalog(): StoredProject[] {
  const parsed = readCatalogFile()
  return Array.isArray(parsed.projects) ? parsed.projects : []
}

export function readFolders(): string[] {
  const parsed = readCatalogFile()
  const stored = Array.isArray(parsed.folders) ? parsed.folders.map(normalizeFolderName).filter(Boolean) : []
  const hasStoredFolders = Array.isArray(parsed.folders)
  const fromProjects = readCatalog()
    .map((item) => normalizeFolderName(item.group))
    .filter(Boolean)
  const merged: string[] = []
  // Seed defaults only on first run (no folders key yet). After that, respect deletions of 工作项目/个人项目.
  const seed = hasStoredFolders ? stored : [...DEFAULT_FOLDERS]
  for (const name of [...seed, ...fromProjects]) {
    if (name && !merged.includes(name)) merged.push(name)
  }
  return merged
}

export function catalogWasCleared(): boolean {
  const parsed = readCatalogFile()
  return Array.isArray(parsed.folders) && parsed.folders.length === 0 && readCatalog().length === 0
}

export function writeCatalog(projects: StoredProject[], folders = readFolders()) {
  const names: string[] = []
  for (const name of folders.map(normalizeFolderName).filter(Boolean)) {
    if (!names.includes(name)) names.push(name)
  }
  if (projects.length > 0 && names.length === 0) {
    names.push(UNGROUPED_FOLDER)
  }
  for (const project of projects) {
    let group = normalizeFolderName(project.group)
    if (!group) {
      group = names[0] || UNGROUPED_FOLDER
      project.group = group
      continue
    }
    project.group = group
    if (!names.includes(group)) names.push(group)
  }
  writeJson(CATALOG, { folders: names, projects })
}

export function readCredentials(): StoredCredential[] {
  const parsed = readJson<{ credentials?: StoredCredential[] }>(resolveScopedCredentialsFilePath(DIR), {})
  return Array.isArray(parsed.credentials) ? parsed.credentials : []
}

export function writeCredentials(credentials: StoredCredential[]) {
  writeJson(resolveScopedCredentialsFilePath(DIR), { credentials })
}

export function folderName(repo: string): string {
  const parts = repo.split('/').filter(Boolean)
  return parts[parts.length - 1] || repo
}

export function toView(project: StoredProject): GitProjectView {
  return {
    id: project.id,
    // Local checkouts (incl. linked worktrees) show the folder name, not the shared remote repo name.
    name: project.localPath ? folderName(project.localPath) : project.name,
    label: project.label,
    group: project.group,
    host: project.host,
    localPath: project.localPath,
    canonicalLocalPath: project.localPath ? canonicalRepoPathKey(project.localPath) : undefined,
    httpsUrl: project.httpsUrl,
    local: Boolean(project.localPath),
    remote: Boolean(project.httpsUrl) || Boolean(project.remotes && project.remotes.length > 0),
    authorized: Boolean(project.credentialId),
    remotes: project.remotes,
  }
}

export function readLastOpenedRepo(): string {
  const parsed = readJson<{ path?: string }>(LAST, {})
  return typeof parsed.path === 'string' ? parsed.path.trim() : ''
}

export function writeLastOpenedRepo(repo: string) {
  const pathName = repo.trim()
  if (!pathName || isEphemeralRepoPath(pathName)) return
  writeJson(LAST, { path: pathName })
}

export async function originUrl(repo: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { timeout: 8000, encoding: 'utf8' })
    return stdout.trim()
  } catch {
    return ''
  }
}

export async function getProjectRemotes(repo: string): Promise<GitRemoteSource[]> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', repo, 'remote', '-v'], { timeout: 8000, encoding: 'utf8' })
    const map = new Map<string, string>()
    for (const line of stdout.split('\n')) {
      const match = line.trim().match(/^([^\s]+)\s+([^\s]+)\s+\((?:fetch|push)\)$/)
      if (match && match[1] && match[2]) {
        if (!map.has(match[1])) {
          map.set(match[1], match[2])
        }
      }
    }
    return Array.from(map.entries()).map(([name, url]) => ({
      name,
      url,
      isPrivate: isPrivateRemote(url),
    }))
  } catch {
    return []
  }
}
