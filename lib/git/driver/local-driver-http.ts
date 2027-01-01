import { mimeTypeFromPath } from '@/components/git/fileKind'
import { DEFAULT_CONTENT_SEGMENT_LINES, type GitBlobSegment } from '@/lib/git/content-segments'
import { buildLocalDriverError } from '@/lib/git/recovery-types'
import type { GitProjectCatalog, GitProjectView } from '@/lib/git/types'

import type { ReadBlobBytesResult, ReadBlobOptions, ReadBlobSegmentOptions } from './types'

export async function postLocalCommitAction(payload: Record<string, unknown>, fallbackError: string, fallbackSuccess: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/git/commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: unknown }
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, data.message || fallbackError)
  }
  return { ok: true, message: data.message || fallbackSuccess }
}

export async function postLocalSyncAction(payload: Record<string, unknown>, fallbackError: string, fallbackSuccess: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/git/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: unknown }
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, fallbackError)
  }
  return { ok: true, message: data.message || fallbackSuccess }
}

export async function postLocalCatalogAction(payload: Record<string, unknown>, fallbackError: string): Promise<GitProjectCatalog> {
  const res = await fetch('/api/git/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json()) as { ok?: boolean; message?: string; error?: string; projects?: GitProjectView[]; folders?: string[] }
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, fallbackError)
  }
  return {
    projects: data.projects || [],
    folders: data.folders || [],
  }
}

export async function postLocalWorktreeAction<T extends Record<string, unknown> = Record<string, never>>(
  payload: Record<string, unknown>,
  fallbackError: string,
  fallbackSuccess: string
): Promise<{ ok: boolean; message: string } & Partial<T>> {
  const res = await fetch('/api/git/worktree', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string } & Partial<T>
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, data.message || fallbackError)
  }
  return {
    ...data,
    ok: true,
    message: data.message || fallbackSuccess,
  }
}

export async function fetchLocalBlob(options: ReadBlobOptions): Promise<{ content: string; binary: boolean }> {
  const params = new URLSearchParams()
  if (options.repo) params.set('repo', options.repo)
  if (options.hash) params.set('hash', options.hash)
  if (options.path) params.set('path', options.path)
  if (options.scope) params.set('scope', options.scope)

  const url = `/api/git/blob?${params.toString()}`
  const res = options.signal ? await fetch(url, { signal: options.signal }) : await fetch(url)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to read blob (${res.status})`)
  }

  const binaryHeader = res.headers?.get('x-git-binary')
  const contentType = res.headers?.get('content-type') || ''
  const isBinary =
    binaryHeader === '1'
      ? true
      : binaryHeader === '0'
        ? false
        : Boolean(contentType) && !contentType.startsWith('text/') && !contentType.includes('json') && !contentType.includes('javascript') && !contentType.includes('xml')
  const text = await res.text()
  return {
    content: text,
    binary: isBinary,
  }
}

export async function fetchLocalBlobBytes(options: ReadBlobOptions): Promise<ReadBlobBytesResult> {
  const params = new URLSearchParams()
  if (options.repo) params.set('repo', options.repo)
  if (options.hash) params.set('hash', options.hash)
  if (options.path) params.set('path', options.path)
  if (options.scope) params.set('scope', options.scope)

  const url = `/api/git/blob?${params.toString()}`
  const res = options.signal ? await fetch(url, { signal: options.signal }) : await fetch(url)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to read blob (${res.status})`)
  }
  const buffer = await res.arrayBuffer()
  const fallbackMime = mimeTypeFromPath(options.path)
  const headerMime = (res.headers?.get('content-type') || '').split(';')[0]?.trim()
  const mimeType = fallbackMime !== 'application/octet-stream' ? fallbackMime : headerMime || fallbackMime
  return {
    bytes: new Uint8Array(buffer),
    mimeType,
  }
}

export async function fetchLocalBlobSegment(options: ReadBlobSegmentOptions): Promise<GitBlobSegment> {
  const params = new URLSearchParams()
  if (options.repo) params.set('repo', options.repo)
  if (options.hash) params.set('hash', options.hash)
  if (options.path) params.set('path', options.path)
  params.set('startLine', String(Math.max(1, options.startLine)))
  params.set('maxLines', String(options.maxLines ?? DEFAULT_CONTENT_SEGMENT_LINES))

  const res = await fetch(`/api/git/blob?${params.toString()}`)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to read blob segment (${res.status})`)
  }
  return (await res.json()) as GitBlobSegment
}
