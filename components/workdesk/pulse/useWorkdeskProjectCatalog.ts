'use client'

import { useEffect, useMemo, useState } from 'react'

import { useMobileRemoteCatalog } from '@/components/mobile-app/home/useMobileRemoteCatalog'
import { getGitDriver, useGitDriver } from '@/lib/git/driver'
import type { GitProjectView } from '@/lib/git/types'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import { repoSlugFromUrlOrKey } from '@/lib/workdesk/pulse-routes'
import { normalizeSnapshotKey } from '@/lib/workdesk/pulse-snapshots'
import { upsertRepoBriefs } from '@/lib/workdesk/repo-brief-store'

function catalogProjectToItem(p: GitProjectView): MobileRemoteProjectItem | null {
  const url = p.httpsUrl || ''
  if (!url && !p.localPath) return null
  let host = p.host === 'github' ? 'github.com' : p.host === 'gitlab' ? 'gitlab.com' : 'local'
  let origin = ''
  if (url) {
    try {
      const parsed = new URL(url)
      host = parsed.hostname.toLowerCase()
      origin = parsed.origin
    } catch {
      // Keep fallback host
    }
  }
  const repoKey = url ? repoSlugFromUrlOrKey(url) : p.id
  return {
    id: p.id || repoKey,
    name: p.label || p.name,
    ...(p.description ? { description: p.description } : {}),
    fullPath: url ? url.replace(/^https?:\/\//i, '').replace(/\.git$/i, '') : p.localPath || p.name,
    repoKey,
    httpsUrl: url,
    origin,
    host,
    provider: p.host === 'github' ? 'github' : 'gitlab',
  }
}

/**
 * Shared repository catalog hook for Workdesk `overview` and `branches` views.
 * Matches `WorkdeskHeaderSwitcher` / `GitProjectMenu` directly when projects are configured,
 * falling back to remote OAuth discovery only on empty mobile sessions.
 */
export function useWorkdeskProjectCatalog(enabled: boolean) {
  const { mode } = useGitDriver()
  const [trackedProjects, setTrackedProjects] = useState<MobileRemoteProjectItem[]>([])
  const [projectCatalogLoaded, setProjectCatalogLoaded] = useState(false)
  const [projectFolders, setProjectFolders] = useState<string[]>([])
  const [projectGroupByKey, setProjectGroupByKey] = useState<Record<string, string>>({})

  const {
    recentRepos,
    remoteRepos,
    loading: remoteCatalogLoading,
    authorizingId,
    unauthedProvidersWithClient,
    connectOAuth,
  } = useMobileRemoteCatalog({
    enabled: enabled && projectCatalogLoaded && trackedProjects.length === 0,
    perPage: 30,
  })

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const loadCatalog = () => {
      void getGitDriver(mode)
        .getProjects()
        .then((cat) => {
          if (cancelled) return
          const projects = Array.isArray(cat.projects) ? cat.projects : []
          setTrackedProjects(projects.map(catalogProjectToItem).filter((x): x is MobileRemoteProjectItem => Boolean(x)))
          setProjectFolders(Array.isArray(cat.folders) ? cat.folders.map((f) => f.trim()).filter(Boolean) : [])
          const groupMap: Record<string, string> = {}
          for (const p of projects) {
            const g = (p.group || '').trim()
            if (!g) continue
            const urlKey = p.httpsUrl ? normalizeSnapshotKey(p.httpsUrl) : ''
            if (urlKey) groupMap[urlKey] = g
            if (p.id) groupMap[normalizeSnapshotKey(p.id)] = g
          }
          setProjectGroupByKey(groupMap)
        })
        .catch(() => {
          if (!cancelled) {
            setTrackedProjects([])
            setProjectFolders([])
            setProjectGroupByKey({})
          }
        })
        .finally(() => {
          if (!cancelled) setProjectCatalogLoaded(true)
        })
    }
    loadCatalog()
    window.addEventListener('yggit:projects_updated', loadCatalog)
    return () => {
      cancelled = true
      window.removeEventListener('yggit:projects_updated', loadCatalog)
    }
  }, [enabled, mode])

  const repos = useMemo(() => {
    const source = trackedProjects.length > 0 ? trackedProjects : [...recentRepos, ...remoteRepos]
    const seen = new Set<string>()
    const out: MobileRemoteProjectItem[] = []
    for (const item of source) {
      const dedupeKey = normalizeSnapshotKey(item.httpsUrl || item.repoKey || item.fullPath)
      if (!dedupeKey || seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      out.push(item)
    }
    return out
  }, [recentRepos, remoteRepos, trackedProjects])

  useEffect(() => {
    const withDesc = repos.filter((r) => Boolean(r.description))
    if (withDesc.length === 0) return
    upsertRepoBriefs(
      withDesc.map((r) => ({
        repoKey: r.httpsUrl || r.repoKey || r.fullPath,
        repoName: r.name,
        description: r.description,
        source: 'manifest',
      }))
    )
  }, [repos])

  const recentKeySet = useMemo(() => new Set(recentRepos.map((r) => normalizeSnapshotKey(r.httpsUrl || r.repoKey || r.fullPath))), [recentRepos])

  return {
    repos,
    projectFolders,
    projectGroupByKey,
    recentRepos,
    recentKeySet,
    catalogLoading: !projectCatalogLoaded || (trackedProjects.length === 0 && remoteCatalogLoading),
    authorizingId,
    unauthedProvidersWithClient,
    connectOAuth,
  }
}
