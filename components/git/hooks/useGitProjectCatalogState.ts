'use client'

import { useCallback, useRef, useState } from 'react'

import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import type { GitProjectView } from '@/lib/git/types'

export function useGitProjectCatalogState() {
  const [projects, setProjects] = useState<GitProjectView[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const projectsRef = useRef<GitProjectView[]>(projects)
  projectsRef.current = projects
  const foldersRef = useRef<string[]>(folders)
  foldersRef.current = folders

  const applyCatalog = useCallback((body: { projects?: GitProjectView[]; folders?: string[] }) => {
    if (Array.isArray(body.projects)) setProjects(body.projects)
    if (Array.isArray(body.folders)) setFolders(body.folders)
  }, [])

  const refreshProjects = useCallback(async () => {
    try {
      const driver = getGitDriver()
      const catalog = await driver.getProjects()
      applyCatalog(catalog)
    } catch {
      if (getDriverMode() === 'local') {
        const response = await fetch('/api/git/projects')
        const body = (await response.json()) as { ok?: boolean; projects?: GitProjectView[]; folders?: string[] }
        if (response.ok && body.ok !== false) applyCatalog(body)
      }
    }
  }, [applyCatalog])

  return { projects, folders, projectsRef, foldersRef, applyCatalog, refreshProjects }
}
