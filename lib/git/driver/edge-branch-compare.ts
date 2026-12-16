import { createTwoFilesPatch } from 'diff'
import git from 'isomorphic-git'

import { detectCaseIssuesInFileChanges } from '@/lib/git/case-sensitivity'
import { GIT_WORKTREE_HASH, type GitCommitChanges, type GitFileChange } from '@/lib/git/types'

import type { createDirectoryHandleFs } from './handle-fs'
import type { ReadCommitDiffOptions } from './types'

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const CONTENT_LIMIT = 2 * 1024 * 1024
const OID_PATTERN = /^[0-9a-f]{40}$/i

export interface EdgePreviewReaderAccess {
  fs: ReturnType<typeof createDirectoryHandleFs>
  cache: Record<string, unknown>
  head: () => Promise<string | undefined>
  findMergeBases: (first: string, second: string) => Promise<string[]>
  blob: (hash: string, path: string) => Promise<Uint8Array | null>
  diskBlob: (path: string) => Promise<Uint8Array | null>
  worktreeFiles: () => Promise<GitFileChange[]>
}

export function blobsEqual(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === b) return true
  if (!a || !b || a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function normalizeEdgeCaseRenames(raw: GitFileChange[]): GitFileChange[] {
  const issues = detectCaseIssuesInFileChanges(raw)
  if (issues.length === 0) return raw

  const next = raw.map((item) => ({ ...item }))
  for (const issue of issues) {
    if (issue.kind === 'rename') {
      const delIdx = next.findIndex((f) => f.path === issue.oldPath && f.status === 'D')
      const addIdx = next.findIndex((f) => f.path === issue.newPath)
      if (delIdx >= 0 && addIdx >= 0) {
        const delEntry = next[delIdx]
        const addEntry = next[addIdx]
        next[addIdx] = {
          ...addEntry,
          status: 'R',
          oldPath: delEntry.path,
          staged: Boolean(delEntry.staged && addEntry.staged),
          unstaged: Boolean(delEntry.unstaged || addEntry.unstaged),
          caseIssue: 'rename',
        }
        next.splice(delIdx, 1)
      } else if (addIdx >= 0) {
        next[addIdx] = { ...next[addIdx], oldPath: next[addIdx].oldPath || issue.oldPath, caseIssue: 'rename' }
      }
    } else if (issue.kind === 'collision') {
      for (const p of issue.paths) {
        const idx = next.findIndex((f) => f.path === p)
        if (idx >= 0) {
          next[idx] = { ...next[idx], caseIssue: 'collision' }
        }
      }
    }
  }
  return next
}

export async function diffEdgeChangedPaths(
  fs: ReturnType<typeof createDirectoryHandleFs>,
  cache: Record<string, unknown>,
  leftRef: string,
  rightRef: string
): Promise<Set<string>> {
  const changed = new Set<string>()
  await git.walk({
    fs,
    dir: '/',
    cache,
    trees: [git.TREE({ ref: leftRef }), git.TREE({ ref: rightRef })],
    map: async (path, [before, after]) => {
      const [beforeOid, afterOid] = await Promise.all([before?.oid(), after?.oid()])
      if (beforeOid === afterOid) return null
      const [beforeType, afterType] = await Promise.all([before?.type(), after?.type()])
      if (beforeType === 'tree' || afterType === 'tree' || beforeType === 'commit' || afterType === 'commit') return
      changed.add(path)
    },
  })
  return changed
}

async function resolveCommitOid(fs: ReturnType<typeof createDirectoryHandleFs>, rawRef: string): Promise<string> {
  const trimmed = rawRef.trim()
  if (OID_PATTERN.test(trimmed)) return trimmed
  return git.resolveRef({ fs, dir: '/', ref: trimmed })
}

/**
 * Compute three-dot (`merge-base -> target`) or two-dot (`base -> target`) net changes in Web Edge mode,
 * supporting optional live working-tree overlay (`previewHead === GIT_WORKTREE_HASH`).
 */
export async function loadEdgePreviewChanges(ctx: EdgePreviewReaderAccess, options: ReadCommitDiffOptions): Promise<GitCommitChanges> {
  const { hash, file, all } = options
  const perspective = options.perspective || 'source-intent'
  const rawBase = options.previewBase?.trim() || ''
  const rawHead = options.previewHead?.trim() || ''
  if (!rawBase || !rawHead) {
    throw new Error('Missing previewBase or previewHead for Edge branch comparison')
  }

  const isWorktreePreview = rawHead === GIT_WORKTREE_HASH
  const [leftOid, rightCommitOid] = await Promise.all([resolveCommitOid(ctx.fs, rawBase), isWorktreePreview ? ctx.head() : resolveCommitOid(ctx.fs, rawHead)])
  if (!rightCommitOid) {
    throw new Error('Unable to resolve target branch commit in Edge mode')
  }

  const bases = await ctx.findMergeBases(leftOid, rightCommitOid).catch(() => [])
  const mergeBaseHash = bases[0]
  const fromRef = perspective === 'source-intent' ? mergeBaseHash || leftOid : perspective === 'target-concurrent' ? mergeBaseHash || rightCommitOid : leftOid
  const toCommitRef = perspective === 'target-concurrent' ? leftOid : rightCommitOid
  const useWorktreeTarget = isWorktreePreview && perspective !== 'target-concurrent'

  if (file) {
    const [before, after] = await Promise.all([fromRef ? ctx.blob(fromRef, file) : Promise.resolve(null), useWorktreeTarget ? ctx.diskBlob(file) : ctx.blob(toCommitRef, file)])
    if (!before && !after && !useWorktreeTarget) {
      throw new Error(`File not found in branch comparison: ${file}`)
    }
    const binary = [before, after].some((blob) => blob?.subarray(0, 8000).includes(0))
    const contentTruncated = Boolean(after && after.byteLength > CONTENT_LIMIT)
    const oversized = contentTruncated || Boolean(before && before.byteLength > CONTENT_LIMIT)
    const content = after && !binary ? new TextDecoder().decode(after.subarray(0, CONTENT_LIMIT)) : undefined
    const patch =
      binary || oversized || (!before && !after) || blobsEqual(before, after)
        ? ''
        : createTwoFilesPatch(before ? `a/${file}` : '/dev/null', after ? `b/${file}` : '/dev/null', new TextDecoder().decode(before || new Uint8Array()), content || '', '', '', {
            context: 3,
            timeout: 1000,
            maxEditLength: 100000,
          })

    return {
      hash,
      files: [],
      patch: patch?.slice(0, CONTENT_LIMIT) || '',
      truncated: oversized || patch === undefined || Boolean(patch && patch.length > CONTENT_LIMIT),
      content,
      contentBinary: binary,
      contentMissing: !after,
      contentTruncated,
      perspective,
      ...(mergeBaseHash ? { mergeBaseHash } : {}),
    }
  }

  if (useWorktreeTarget) {
    const [committedChanged, worktreeDirty, leftChanged] = await Promise.all([
      diffEdgeChangedPaths(ctx.fs, ctx.cache, fromRef || EMPTY_TREE, rightCommitOid),
      ctx.worktreeFiles(),
      mergeBaseHash ? diffEdgeChangedPaths(ctx.fs, ctx.cache, mergeBaseHash, leftOid) : Promise.resolve(new Set<string>()),
    ])

    const candidatePaths = new Set<string>(committedChanged)
    for (const dirty of worktreeDirty) {
      candidatePaths.add(dirty.path)
      if (dirty.oldPath) candidatePaths.add(dirty.oldPath)
    }

    const rawFiles: GitFileChange[] = []
    await Promise.all(
      [...candidatePaths].map(async (candidatePath) => {
        const [before, after] = await Promise.all([fromRef ? ctx.blob(fromRef, candidatePath) : Promise.resolve(null), ctx.diskBlob(candidatePath)])
        if (!before && !after) return
        if (!all && blobsEqual(before, after)) return
        const status = !before ? 'A' : !after ? 'D' : !blobsEqual(before, after) ? 'M' : ''
        rawFiles.push({ path: candidatePath, status, oldPath: '' })
      })
    )

    const files = normalizeEdgeCaseRenames(rawFiles.sort((a, b) => a.path.localeCompare(b.path)))
    const bothTouchedFiles = files
      .map((f) => f.path)
      .filter((p) => leftChanged.has(p))
      .sort()
    const caseIssues = detectCaseIssuesInFileChanges(files)

    return {
      hash,
      files,
      patch: '',
      truncated: false,
      perspective,
      ...(mergeBaseHash ? { mergeBaseHash } : {}),
      ...(bothTouchedFiles.length > 0 ? { bothTouchedFiles } : {}),
      ...(caseIssues.length > 0 ? { caseIssues } : {}),
    }
  }

  const [leftChanged, rightChanged] = mergeBaseHash
    ? await Promise.all([diffEdgeChangedPaths(ctx.fs, ctx.cache, mergeBaseHash, leftOid), diffEdgeChangedPaths(ctx.fs, ctx.cache, mergeBaseHash, rightCommitOid)])
    : [new Set<string>(), new Set<string>()]

  const rawFiles: GitFileChange[] = []
  await git.walk({
    fs: ctx.fs,
    dir: '/',
    cache: ctx.cache,
    trees: [git.TREE({ ref: fromRef || EMPTY_TREE }), git.TREE({ ref: toCommitRef })],
    map: async (path, [before, after]) => {
      const [beforeOid, afterOid] = await Promise.all([before?.oid(), after?.oid()])
      if (!all && beforeOid === afterOid) return null
      const [beforeType, afterType] = await Promise.all([before?.type(), after?.type()])
      if (beforeType === 'tree' || afterType === 'tree' || beforeType === 'commit' || afterType === 'commit') return
      const status = !before ? 'A' : !after ? 'D' : beforeOid !== afterOid ? 'M' : ''
      rawFiles.push({ path, status, oldPath: '' })
    },
  })

  const files = normalizeEdgeCaseRenames(rawFiles.sort((a, b) => a.path.localeCompare(b.path)))
  const bothTouchedFiles = [...rightChanged].filter((p) => leftChanged.has(p)).sort()

  return {
    hash,
    files,
    patch: '',
    truncated: false,
    perspective,
    ...(mergeBaseHash ? { mergeBaseHash } : {}),
    ...(bothTouchedFiles.length > 0 ? { bothTouchedFiles } : {}),
  }
}
