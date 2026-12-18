'use client'

import { useEffect, useState } from 'react'

import { useGitDriver } from '@/lib/git/driver'
import type { YggitRepoManifest } from '@/lib/team/repo-manifest'

const manifestCache = new Map<string, { manifest: YggitRepoManifest | null; fetchedAt: number }>()
const CACHE_TTL_MS = 30_000

export function resetRepoManifestClientCache(): void {
  manifestCache.clear()
}

/**
 * Loads the optional `<repoRoot>/.yggit.json` repository SOP manifest in Local / Desktop mode.
 */
export function useRepoManifest(repo?: string): { manifest: YggitRepoManifest | null; loading: boolean } {
  const driver = useGitDriver()
  const mode = driver.mode
  const trimmedRepo = (repo || '').trim()
  const [manifest, setManifest] = useState<YggitRepoManifest | null>(() => {
    if (!trimmedRepo) return null
    return manifestCache.get(trimmedRepo)?.manifest ?? null
  })
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!trimmedRepo || mode === 'edge' || typeof fetch !== 'function') {
      setManifest(null)
      setLoading(false)
      return
    }

    const cached = manifestCache.get(trimmedRepo)
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      setManifest(cached.manifest)
      return
    }

    let cancelled = false
    setLoading(true)
    fetch(`/api/git/repo-manifest?repo=${encodeURIComponent(trimmedRepo)}`)
      .then((res) => res.json().catch(() => null))
      .then((body: { ok?: boolean; data?: { manifest?: YggitRepoManifest | null } } | null) => {
        if (cancelled) return
        const nextManifest = body?.ok ? (body.data?.manifest ?? null) : null
        manifestCache.set(trimmedRepo, { manifest: nextManifest, fetchedAt: Date.now() })
        setManifest(nextManifest)
      })
      .catch(() => {
        if (!cancelled) setManifest(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [mode, trimmedRepo])

  return { manifest, loading }
}
