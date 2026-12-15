'use client'

import { useEffect, useState } from 'react'

import { getGitDriver } from '@/lib/git/driver'
import { type GitShareViewMode, makeShareUrl } from '@/lib/git/resolver'
import { driverModeFromPathname } from '@/lib/git/route-mode'
import type { GitProjectView } from '@/lib/git/types'

let cachedProjects: GitProjectView[] | null = null
let cachedProjectsAt = 0
let inFlightProjects: Promise<GitProjectView[]> | null = null
const PROJECTS_CACHE_TTL_MS = 30_000

async function loadCatalogProjects(): Promise<GitProjectView[]> {
  const now = Date.now()
  if (cachedProjects && now - cachedProjectsAt < PROJECTS_CACHE_TTL_MS) {
    return cachedProjects
  }
  if (!inFlightProjects) {
    inFlightProjects = getGitDriver()
      .getProjects()
      .then((res) => {
        cachedProjects = Array.isArray(res?.projects) ? res.projects : []
        cachedProjectsAt = Date.now()
        return cachedProjects
      })
      .catch(() => cachedProjects || [])
      .finally(() => {
        inFlightProjects = null
      })
  }
  return inFlightProjects
}

if (typeof window !== 'undefined') {
  window.addEventListener('yggit:projects_updated', () => {
    cachedProjectsAt = 0
  })
}

function findMatchingProject(projects: GitProjectView[] | null, repoId?: string): GitProjectView | undefined {
  if (!projects || !repoId) return undefined
  const target = repoId.trim()
  if (!target) return undefined
  const normalizedTarget = target.replace(/[\\/]+$/, '').toLowerCase()
  return projects.find((project) => {
    const localNorm = project.localPath ? project.localPath.replace(/[\\/]+$/, '').toLowerCase() : ''
    return (
      project.id === target ||
      (localNorm && localNorm === normalizedTarget) ||
      (project.httpsUrl && project.httpsUrl.toLowerCase() === normalizedTarget) ||
      project.name.toLowerCase() === normalizedTarget
    )
  })
}

/**
 * Resolves the saved GitProjectView for a Workdesk finding `repoId` without duplicate network fetches.
 */
export function useWorkdeskProjectLookup(repoId?: string): GitProjectView | undefined {
  const [projects, setProjects] = useState<GitProjectView[] | null>(cachedProjects)

  useEffect(() => {
    let active = true
    if (!repoId) return
    void loadCatalogProjects().then((next) => {
      if (active) setProjects(next)
    })
    const onUpdated = () => {
      cachedProjectsAt = 0
      void loadCatalogProjects().then((next) => {
        if (active) setProjects(next)
      })
    }
    window.addEventListener('yggit:projects_updated', onUpdated)
    return () => {
      active = false
      window.removeEventListener('yggit:projects_updated', onUpdated)
    }
  }, [repoId])

  return findMatchingProject(projects, repoId)
}

function isLocalFilesystemPath(value: string): boolean {
  return value.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(value)
}

function isRemoteLikeUrl(value: string): boolean {
  return value.startsWith('http://') || value.startsWith('https://') || value.startsWith('git@')
}

/**
 * Builds canonical `/git/...` or `/local/git/...` navigation URLs for Workdesk project, branch, commit, and file links.
 * Avoids ugly/unresolved encoded filesystem path slugs (`%2FUsers%2F...`) by resolving saved project remotes or `l_` keys via `makeShareUrl`.
 */
export function buildWorkdeskGitHref(params: {
  repoId: string
  project?: GitProjectView
  branch?: string
  commit?: string
  file?: string
  view?: GitShareViewMode
  modeHref: (path: string) => string
}): string {
  const { repoId, project, branch, commit, file, view, modeHref } = params
  const remoteUrl = project?.httpsUrl?.trim() || undefined

  if (remoteUrl || isLocalFilesystemPath(repoId) || isRemoteLikeUrl(repoId)) {
    const mode = driverModeFromPathname(modeHref('/git'))
    const baseShare = makeShareUrl(repoId, {
      remoteUrl,
      hash: commit,
      file,
      view,
      mode,
    })

    if (!commit && branch) {
      const qIdx = baseShare.indexOf('?')
      const pathname = qIdx >= 0 ? baseShare.slice(0, qIdx) : baseShare
      const query = qIdx >= 0 ? baseShare.slice(qIdx) : ''
      return `${pathname}/branch/${encodeURIComponent(branch)}${query}`
    }
    return baseShare
  }

  const encodedRepo = encodeURIComponent(repoId)
  if (commit) {
    const base = `/git/${encodedRepo}/commit/${encodeURIComponent(commit)}`
    if (file) {
      const query = new URLSearchParams({ file })
      if (view) query.set('view', view)
      return modeHref(`${base}?${query.toString()}`)
    }
    return modeHref(base)
  }
  if (branch) {
    return modeHref(`/git/${encodedRepo}/branch/${encodeURIComponent(branch)}`)
  }
  return modeHref(`/git/${encodedRepo}`)
}
