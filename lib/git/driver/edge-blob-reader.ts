import git from 'isomorphic-git'

import { gitFileKind, isMediaBinaryKind, mimeTypeFromPath } from '@/components/git/fileKind'
import { tryFetchAllowlistedRemoteBlob, tryFetchAllowlistedRemoteBlobBytes } from '@/lib/git/remote-readonly-client'
import { GIT_WORKTREE_HASH, type GitFileChange } from '@/lib/git/types'
import { parseGitHubRepo, readRemoteBlobData } from '@/services/git/remote-provider'

import type { EdgeRepositoryReader } from './edge-repository-reader'
import type { createDirectoryHandleFs } from './handle-fs'
import type { ReadBlobBytesResult, ReadBlobOptions } from './types'

type DirectoryHandleFs = ReturnType<typeof createDirectoryHandleFs>

const FULL_OID_RE = /^[0-9a-f]{40}$/i
const SHORT_HEX_RE = /^[0-9a-f]{7,39}$/i

export function isKnownMediaBinaryPath(filePath: string): boolean {
  return isMediaBinaryKind(gitFileKind(filePath))
}

export function setBoundedPromiseCache<T>(cache: Map<string, Promise<T>>, key: string, value: Promise<T>, maxSize: number): Promise<T> {
  cache.set(key, value)
  if (cache.size > maxSize) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  void value.catch(() => {
    if (cache.get(key) === value) cache.delete(key)
  })
  return value
}

export function mapStatusMatrixRows(matrix: Array<[string, number, number, number]>): GitFileChange[] {
  return matrix
    .filter(([, head, disk, stage]) => head !== disk || head !== stage)
    .map(([path, head, disk, stage]) => ({
      path,
      status: (!head ? 'A' : !disk ? 'D' : 'M') as GitFileChange['status'],
      oldPath: '',
      staged: stage !== head,
      unstaged: disk !== stage,
    }))
    .sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * Resolve a commit hash, short SHA, branch ref, `HEAD~1`, or `HEAD` into a 40-char Git commit OID.
 */
export async function resolveEdgeCommitOid(fs: DirectoryHandleFs, cache: Record<string, unknown>, rawHash: string): Promise<string> {
  const trimmed = rawHash.trim()
  if (FULL_OID_RE.test(trimmed)) return trimmed
  if (/^ref:\s*/i.test(trimmed)) {
    return git.resolveRef({ fs, dir: '/', ref: trimmed.replace(/^ref:\s*/i, '').trim() })
  }
  const tildeMatch = /^(.+)~(\d+)$/.exec(trimmed)
  if (tildeMatch?.[1]) {
    let oid = await resolveEdgeCommitOid(fs, cache, tildeMatch[1])
    const steps = Math.min(32, Math.max(0, Number(tildeMatch[2]) || 0))
    for (let i = 0; i < steps; i++) {
      const parent = (await git.readCommit({ fs, dir: '/', oid, cache })).commit.parent[0]
      if (!parent) break
      oid = parent
    }
    return oid
  }
  try {
    return await git.resolveRef({ fs, dir: '/', ref: trimmed })
  } catch {
    if (SHORT_HEX_RE.test(trimmed)) {
      return git.expandOid({ fs, dir: '/', oid: trimmed.toLowerCase(), cache })
    }
    throw new Error(`Unable to resolve commit ref: ${trimmed}`)
  }
}

/**
 * Read a staged file's raw bytes directly from the Git index (`.git/index`) inside an Edge directory handle.
 */
export async function readEdgeStagedBlob(fs: DirectoryHandleFs, cache: Record<string, unknown>, targetPath: string): Promise<Uint8Array | null> {
  const cleanTarget = targetPath.replace(/^\/+/, '')
  if (!cleanTarget) return null

  let stagedOid: string | null = null
  await git.walk({
    fs,
    dir: '/',
    cache,
    trees: [git.STAGE()],
    map: async (filepath, [stage]) => {
      if (filepath === '.') return undefined
      if (filepath === cleanTarget) {
        stagedOid = (await stage?.oid()) || null
        return null
      }
      if (cleanTarget.startsWith(`${filepath}/`)) {
        return undefined
      }
      return null
    },
  })

  if (!stagedOid) return null
  const { blob } = await git.readBlob({ fs, dir: '/', oid: stagedOid, cache })
  return blob
}

/**
 * Read raw bytes for any file at `WORKTREE` (`unstaged` disk or `staged` Git index) or at a commit/branch ref.
 */
export async function readEdgeRawBlob(params: {
  fs: DirectoryHandleFs
  cache: Record<string, unknown>
  hash: string
  path: string
  scope?: 'unstaged' | 'staged'
  diskBlob: (path: string) => Promise<Uint8Array | null>
  commitBlob: (commitOid: string, path: string) => Promise<Uint8Array | null>
}): Promise<Uint8Array> {
  const { fs, cache, hash, path, scope, diskBlob, commitBlob } = params
  let blob: Uint8Array | null = null
  if (hash === GIT_WORKTREE_HASH) {
    if (scope === 'staged') {
      blob = (await readEdgeStagedBlob(fs, cache, path)) ?? (await diskBlob(path))
    } else {
      blob = await diskBlob(path)
    }
  } else {
    const oid = await resolveEdgeCommitOid(fs, cache, hash)
    blob = await commitBlob(oid, path)
  }
  if (!blob) {
    throw new Error(`File not found at commit ${hash}: ${path}`)
  }
  return blob
}

export async function readEdgeDriverBlob(
  resolvedRepo: string,
  options: ReadBlobOptions,
  getRepository: (repo: string) => Promise<EdgeRepositoryReader>
): Promise<{ content: string; binary: boolean }> {
  const { hash, path, scope, signal } = options
  const gh = parseGitHubRepo(resolvedRepo)
  if (gh && !resolvedRepo.startsWith('edge_') && hash !== GIT_WORKTREE_HASH) {
    const blob = await readRemoteBlobData(resolvedRepo, hash, path)
    const binary = blob.bytes.slice(0, 8000).includes(0) || /^(image|audio|video)\//.test(blob.contentType)
    return { content: binary ? '' : new TextDecoder().decode(blob.bytes), binary }
  }
  if (hash !== GIT_WORKTREE_HASH) {
    const remoteBlob = await tryFetchAllowlistedRemoteBlob(resolvedRepo, { hash, path, signal })
    if (remoteBlob) return remoteBlob
  }
  return (await getRepository(resolvedRepo)).readBlob(hash, path, scope)
}

export async function readEdgeDriverBlobBytes(
  resolvedRepo: string,
  options: ReadBlobOptions,
  getRepository: (repo: string) => Promise<EdgeRepositoryReader>
): Promise<ReadBlobBytesResult> {
  const { hash, path, scope, signal } = options
  const fallbackMime = mimeTypeFromPath(path)
  const gh = parseGitHubRepo(resolvedRepo)
  if (gh && !resolvedRepo.startsWith('edge_') && hash !== GIT_WORKTREE_HASH) {
    const blob = await readRemoteBlobData(resolvedRepo, hash, path)
    const mimeType = fallbackMime !== 'application/octet-stream' ? fallbackMime : blob.contentType || fallbackMime
    return { bytes: blob.bytes, mimeType }
  }
  if (hash !== GIT_WORKTREE_HASH) {
    const remoteBytes = await tryFetchAllowlistedRemoteBlobBytes(resolvedRepo, { hash, path, signal })
    if (remoteBytes) return remoteBytes
  }
  const bytes = await (await getRepository(resolvedRepo)).readRawBlob(hash, path, scope)
  return { bytes, mimeType: fallbackMime }
}
