'use client'

import { useEffect, useMemo, useState } from 'react'

import { gitBlobUrl, mimeTypeFromPath } from '@/components/git/fileKind'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import type { ReadBlobBytesResult } from '@/lib/git/driver/types'

const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const RELATIVE_MEDIA_TAG_RE = /<(img|video|audio|source)\b([^>]*?)\bsrc=(['"])([^'"]+)\3([^>]*)>/gi

export function toBlobArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export function formatByteSize(bytes: number | undefined): string | null {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}

export function resolveRepoRelativePath(baseFilePath: string, relativeSrc: string): string {
  const cleanSrc = (relativeSrc.split('#')[0]?.split('?')[0] || '').trim()
  if (!cleanSrc) return ''
  const baseParts = baseFilePath.split('/').slice(0, -1)
  for (const seg of cleanSrc.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') baseParts.pop()
    else baseParts.push(seg)
  }
  return baseParts.join('/')
}

function canStreamFromLocalBlobApi(repo: string): boolean {
  return Boolean(repo) && !repo.startsWith('edge_') && getDriverMode() === 'local'
}

async function readDriverBlobBytes(repo: string, hash: string, path: string, scope?: 'unstaged' | 'staged', signal?: AbortSignal): Promise<ReadBlobBytesResult> {
  const mode = repo.startsWith('edge_') ? 'edge' : getDriverMode()
  const driver = getGitDriver(mode)
  if (typeof driver.readBlobBytes === 'function') {
    return driver.readBlobBytes({ repo, hash, path, scope, signal })
  }
  const fallback = await driver.readBlob({ repo, hash, path, scope, signal })
  const content = fallback.content || ''
  const bytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(content) : new Uint8Array(Buffer.from(content, 'utf8'))
  return {
    bytes,
    mimeType: mimeTypeFromPath(path),
  }
}

export interface GitBlobSourceState {
  src: string
  loading: boolean
  failed: boolean
  byteLength?: number
}

/**
 * Resolve a previewable URL for a repository file across Local and Edge drivers.
 * - Local server repositories stream directly via `/api/git/blob` (supporting HTTP range requests for video/audio/PDF).
 * - Edge browser directory handles (`edge_*` / `WORKTREE`), public GitHub remotes, and OAuth remotes read raw bytes via `IGitDriver.readBlobBytes` and manage a revocable `blob:` Object URL.
 */
export function useGitBlobSource({
  repo,
  hash,
  path,
  scope,
  enabled = true,
}: {
  repo: string
  hash: string
  path: string
  scope?: 'unstaged' | 'staged'
  enabled?: boolean
}): GitBlobSourceState {
  const directLocalUrl = useMemo(() => {
    if (!enabled || !repo || !hash || !path) return ''
    return canStreamFromLocalBlobApi(repo) ? gitBlobUrl(repo, hash, path, scope) : ''
  }, [enabled, hash, path, repo, scope])

  const [asyncState, setAsyncState] = useState<{
    key: string
    src: string
    loading: boolean
    failed: boolean
    byteLength?: number
  }>({
    key: '',
    src: '',
    loading: false,
    failed: false,
  })

  const requestKey = enabled && !directLocalUrl && repo && hash && path ? `${repo}::${hash}::${scope || ''}::${path}` : ''

  useEffect(() => {
    if (!requestKey) return

    let cancelled = false
    let createdObjectUrl = ''
    const controller = new AbortController()

    setAsyncState({
      key: requestKey,
      src: '',
      loading: true,
      failed: false,
    })

    void readDriverBlobBytes(repo, hash, path, scope, controller.signal)
      .then((result) => {
        if (cancelled) return
        const fallbackMime = mimeTypeFromPath(path)
        const mimeType = fallbackMime !== 'application/octet-stream' ? fallbackMime : result.mimeType || fallbackMime
        const blob = new Blob([toBlobArrayBuffer(result.bytes)], { type: mimeType })
        createdObjectUrl = URL.createObjectURL(blob)
        setAsyncState({
          key: requestKey,
          src: createdObjectUrl,
          loading: false,
          failed: false,
          byteLength: result.bytes.byteLength,
        })
      })
      .catch(() => {
        if (cancelled) return
        setAsyncState({
          key: requestKey,
          src: '',
          loading: false,
          failed: true,
        })
      })

    return () => {
      cancelled = true
      controller.abort()
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl)
      }
    }
  }, [hash, path, repo, requestKey, scope])

  if (!enabled || !repo || !hash || !path) {
    return { src: '', loading: false, failed: false }
  }

  if (directLocalUrl) {
    return { src: directLocalUrl, loading: false, failed: false }
  }

  if (asyncState.key !== requestKey) {
    return { src: '', loading: true, failed: false }
  }

  return {
    src: asyncState.src,
    loading: asyncState.loading,
    failed: asyncState.failed,
    byteLength: asyncState.byteLength,
  }
}

function isExternalAssetUrl(rawSrc: string): boolean {
  return /^(https?:|data:|blob:|\/|#)/i.test(rawSrc.trim())
}

/**
 * Rewrite relative `<img src="...">` / `<video>` / `<audio>` / `<source>` tags inside rendered Markdown HTML
 * so embedded repository assets display properly in both Local mode and Edge `FileSystemDirectoryHandle` / OAuth mode.
 */
export function useResolvedMarkdownHtml({
  html,
  repo,
  hash,
  filePath,
  scope,
}: {
  html: string
  repo: string
  hash: string
  filePath: string
  scope?: 'unstaged' | 'staged'
}): string {
  const useDirectLocal = canStreamFromLocalBlobApi(repo)

  const relativePaths = useMemo(() => {
    if (useDirectLocal || typeof html !== 'string' || !html || !repo || !hash) return []
    const found = new Set<string>()
    for (const match of html.matchAll(RELATIVE_MEDIA_TAG_RE)) {
      const rawSrc = match[4] || ''
      if (isExternalAssetUrl(rawSrc)) continue
      const resolved = resolveRepoRelativePath(filePath, rawSrc)
      if (resolved) found.add(resolved)
    }
    return [...found]
  }, [filePath, hash, html, repo, useDirectLocal])

  const [edgeUrlMap, setEdgeUrlMap] = useState<Record<string, string>>({})
  const pathsKey = relativePaths.join('\0')

  useEffect(() => {
    if (!pathsKey || !repo || !hash) {
      setEdgeUrlMap({})
      return
    }

    let cancelled = false
    const controller = new AbortController()
    const createdUrls: string[] = []
    const targets = pathsKey.split('\0').filter(Boolean)

    void Promise.allSettled(
      targets.map(async (resolvedPath) => {
        const res = await readDriverBlobBytes(repo, hash, resolvedPath, scope, controller.signal)
        const fallbackMime = mimeTypeFromPath(resolvedPath)
        const mimeType = fallbackMime !== 'application/octet-stream' ? fallbackMime : res.mimeType || fallbackMime
        const url = URL.createObjectURL(new Blob([toBlobArrayBuffer(res.bytes)], { type: mimeType }))
        return { resolvedPath, url }
      })
    ).then((results) => {
      const nextMap: Record<string, string> = {}
      for (const item of results) {
        if (item.status !== 'fulfilled') continue
        if (cancelled) {
          URL.revokeObjectURL(item.value.url)
        } else {
          createdUrls.push(item.value.url)
          nextMap[item.value.resolvedPath] = item.value.url
        }
      }
      if (!cancelled) {
        setEdgeUrlMap(nextMap)
      }
    })

    return () => {
      cancelled = true
      controller.abort()
      for (const url of createdUrls) {
        URL.revokeObjectURL(url)
      }
    }
  }, [hash, pathsKey, repo, scope])

  return useMemo(() => {
    if (typeof html !== 'string' || !html || !repo || !hash) return typeof html === 'string' ? html : ''
    return html.replace(RELATIVE_MEDIA_TAG_RE, (full, tag, before, quote, rawSrc, after) => {
      if (isExternalAssetUrl(rawSrc)) return full
      const resolved = resolveRepoRelativePath(filePath, rawSrc)
      if (!resolved) return full
      if (useDirectLocal) {
        const blobUrl = gitBlobUrl(repo, hash, resolved, scope)
        return `<${tag}${before}src=${quote}${blobUrl}${quote}${after}>`
      }
      const objectUrl = edgeUrlMap[resolved]
      if (objectUrl) {
        return `<${tag}${before}src=${quote}${objectUrl}${quote}${after}>`
      }
      if (String(tag).toLowerCase() === 'img') {
        return `<${tag}${before}src=${quote}${TRANSPARENT_PIXEL}${quote}${after}>`
      }
      return full
    })
  }, [edgeUrlMap, filePath, hash, html, repo, scope, useDirectLocal])
}
