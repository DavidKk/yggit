import { diffLines } from 'diff'
import git from 'isomorphic-git'

import { GIT_WORKTREE_HASH } from '@/lib/git/types'

import type { EdgeCommitEntryResult } from './edge-repository-reader'
import type { GitBlameLine } from './types'

const OID_PATTERN = /^[0-9a-f]{40}$/i
const MAX_COMMIT_VISITS = 1500
const MAX_DIFF_OPS = 300

export interface EdgeBlameReader {
  readonly fs: {
    promises: {
      readFile: (path: string) => Promise<Uint8Array | string>
    }
  }
  readonly cache: Record<string, unknown>
  readCommitEntry: (hash: string, path: string) => Promise<EdgeCommitEntryResult | null>
  readCommitBlob: (hash: string, path: string) => Promise<{ oid: string; blob: Uint8Array } | null>
}

interface BlameCommitMeta {
  oid: string
  author: string
  authorMail: string
  date: string
  timestamp: number
  summary: string
  parents: string[]
}

interface BlameState {
  oid: string
  blobOid: string
  text: string
  timestamp: number
  /** Maps each 0-based line index of `text` to the final 1-based line number still needing attribution, or `null` if already attributed. */
  tracked: Array<number | null>
}

function isBinaryBytes(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8000).includes(0)
}

function normalizeBlameText(raw: Uint8Array | string): string {
  const decoded = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
  return decoded.replace(/\r\n/g, '\n')
}

function splitLineArray(text: string): string[] {
  if (!text) return []
  return text.replace(/\n$/, '').split('\n')
}

function blobsEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * Align lines of `parentText` to lines of `childText` using Myers diff (`diffLines`), returning
 * for each 0-based `child` line index the matching 0-based `parent` line index or `null` if added/edited.
 */
function alignParentLines(parentText: string, childText: string, childLineCount: number): Array<number | null> {
  const mapped: Array<number | null> = new Array(childLineCount).fill(null)
  if (!parentText || childLineCount === 0) return mapped

  const chunks = diffLines(parentText, childText, { timeout: 250, maxEditLength: 100000 })
  if (!chunks) {
    // Fallback common-prefix / common-suffix alignment when Myers diff hits limits.
    const parentLines = splitLineArray(parentText)
    const childLines = splitLineArray(childText)
    let prefix = 0
    while (prefix < parentLines.length && prefix < childLines.length && parentLines[prefix] === childLines[prefix]) {
      mapped[prefix] = prefix
      prefix += 1
    }
    let suffix = 0
    while (
      suffix < parentLines.length - prefix &&
      suffix < childLines.length - prefix &&
      parentLines[parentLines.length - 1 - suffix] === childLines[childLines.length - 1 - suffix]
    ) {
      mapped[childLines.length - 1 - suffix] = parentLines.length - 1 - suffix
      suffix += 1
    }
    return mapped
  }

  let parentCursor = 0
  let childCursor = 0
  for (const part of chunks) {
    const count = part.count ?? 0
    if (part.added) {
      childCursor += count
    } else if (part.removed) {
      parentCursor += count
    } else {
      for (let i = 0; i < count && childCursor + i < childLineCount; i += 1) {
        mapped[childCursor + i] = parentCursor + i
      }
      parentCursor += count
      childCursor += count
    }
  }
  return mapped
}

function attributeTrackedLines(result: Record<number, GitBlameLine>, tracked: ReadonlyArray<number | null>, meta: Omit<BlameCommitMeta, 'timestamp' | 'parents'>): void {
  for (const targetLineNo of tracked) {
    if (targetLineNo === null || result[targetLineNo]) continue
    result[targetLineNo] = {
      line: targetLineNo,
      hash: meta.oid,
      author: meta.author,
      authorMail: meta.authorMail,
      date: meta.date,
      summary: meta.summary,
    }
  }
}

function mergeQueuedState(queue: Map<string, BlameState>, incoming: BlameState): void {
  if (!incoming.tracked.some((lineNo) => lineNo !== null)) return
  const existing = queue.get(incoming.oid)
  if (!existing) {
    queue.set(incoming.oid, incoming)
    return
  }
  for (let i = 0; i < existing.tracked.length && i < incoming.tracked.length; i += 1) {
    if (existing.tracked[i] === null && incoming.tracked[i] !== null) {
      existing.tracked[i] = incoming.tracked[i]
    }
  }
}

/**
 * Compute per-line commit attribution (`git blame`) purely via `EdgeRepositoryReader`
 * by walking commit history with tree-OID fast-paths and Myers line diffing.
 */
export async function computeEdgeBlame(reader: EdgeBlameReader, options: { path: string; hash?: string }): Promise<Record<number, GitBlameLine>> {
  const filePath = options.path.trim().replace(/^\/+/, '')
  if (!filePath) return {}

  const rawHash = options.hash?.trim()
  const isWorktree = rawHash === GIT_WORKTREE_HASH
  const startRef = !rawHash || isWorktree ? 'HEAD' : rawHash

  let startOid: string
  try {
    startOid = OID_PATTERN.test(startRef) ? startRef : await git.resolveRef({ fs: reader.fs as never, dir: '/', ref: startRef })
  } catch {
    return {}
  }

  const commitMetaCache = new Map<string, BlameCommitMeta | null>()
  const readMeta = async (oid: string): Promise<BlameCommitMeta | null> => {
    if (commitMetaCache.has(oid)) return commitMetaCache.get(oid) ?? null
    try {
      const { commit } = await git.readCommit({ fs: reader.fs as never, dir: '/', oid, cache: reader.cache })
      const timestamp = commit.author?.timestamp || commit.committer?.timestamp || 0
      const meta: BlameCommitMeta = {
        oid,
        author: commit.author?.name?.trim() || commit.committer?.name?.trim() || 'Unknown',
        authorMail: commit.author?.email?.trim() || commit.committer?.email?.trim() || '',
        date: timestamp > 0 ? new Date(timestamp * 1000).toISOString() : '',
        timestamp,
        summary: (commit.message || '').split('\n')[0]?.trim() || '',
        parents: commit.parent || [],
      }
      commitMetaCache.set(oid, meta)
      return meta
    } catch {
      commitMetaCache.set(oid, null)
      return null
    }
  }

  const startMeta = await readMeta(startOid)
  if (!startMeta) return {}

  const result: Record<number, GitBlameLine> = {}
  let initialState: BlameState

  if (isWorktree) {
    let diskRaw: Uint8Array | string
    try {
      diskRaw = await reader.fs.promises.readFile(`/${filePath}`)
    } catch {
      return {}
    }
    const diskBytes = typeof diskRaw === 'string' ? new TextEncoder().encode(diskRaw) : diskRaw
    if (isBinaryBytes(diskBytes)) return {}
    const diskText = normalizeBlameText(diskBytes)
    const diskLineCount = splitLineArray(diskText).length
    if (diskLineCount === 0) return {}

    const headBlob = await reader.readCommitBlob(startOid, filePath).catch(() => null)
    const initialTracked: Array<number | null> = Array.from({ length: diskLineCount }, (_, idx) => idx + 1)

    if (!headBlob || isBinaryBytes(headBlob.blob)) {
      attributeTrackedLines(result, initialTracked, {
        oid: GIT_WORKTREE_HASH,
        author: 'Uncommitted',
        authorMail: '',
        date: new Date().toISOString(),
        summary: 'Working tree',
      })
      return result
    }

    if (blobsEqual(diskBytes, headBlob.blob)) {
      initialState = {
        oid: startOid,
        blobOid: headBlob.oid,
        text: diskText,
        timestamp: startMeta.timestamp,
        tracked: initialTracked,
      }
    } else {
      const headText = normalizeBlameText(headBlob.blob)
      const headLineCount = splitLineArray(headText).length
      const mapping = alignParentLines(headText, diskText, diskLineCount)
      const headTracked: Array<number | null> = new Array(headLineCount).fill(null)
      const worktreeUnmatched: Array<number | null> = []
      for (let idx = 0; idx < diskLineCount; idx += 1) {
        const parentIdx = mapping[idx]
        if (parentIdx !== null && parentIdx >= 0 && parentIdx < headLineCount) {
          headTracked[parentIdx] = idx + 1
        } else {
          worktreeUnmatched.push(idx + 1)
        }
      }
      attributeTrackedLines(result, worktreeUnmatched, {
        oid: GIT_WORKTREE_HASH,
        author: 'Uncommitted',
        authorMail: '',
        date: new Date().toISOString(),
        summary: 'Working tree',
      })
      if (!headTracked.some((n) => n !== null)) return result
      initialState = {
        oid: startOid,
        blobOid: headBlob.oid,
        text: headText,
        timestamp: startMeta.timestamp,
        tracked: headTracked,
      }
    }
  } else {
    const startBlob = await reader.readCommitBlob(startOid, filePath).catch(() => null)
    if (!startBlob || isBinaryBytes(startBlob.blob)) return {}
    const text = normalizeBlameText(startBlob.blob)
    const lineCount = splitLineArray(text).length
    if (lineCount === 0) return {}
    initialState = {
      oid: startOid,
      blobOid: startBlob.oid,
      text,
      timestamp: startMeta.timestamp,
      tracked: Array.from({ length: lineCount }, (_, idx) => idx + 1),
    }
  }

  const queue = new Map<string, BlameState>([[initialState.oid, initialState]])
  let commitVisits = 0
  let diffOps = 0

  while (queue.size > 0 && commitVisits < MAX_COMMIT_VISITS) {
    // Pick the newest queued commit so diamond merge branches converge before ancestor inspection.
    let current: BlameState | null = null
    for (const candidate of queue.values()) {
      if (!current || candidate.timestamp > current.timestamp) current = candidate
    }
    if (!current) break
    queue.delete(current.oid)
    if (!current.tracked.some((n) => n !== null)) continue

    commitVisits += 1
    if (commitVisits % 50 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }

    const meta = await readMeta(current.oid)
    if (!meta) continue

    if (meta.parents.length === 0) {
      attributeTrackedLines(result, current.tracked, meta)
      continue
    }

    const parentEntries = await Promise.all(
      meta.parents.map(async (parentOid) => ({
        oid: parentOid,
        entry: await reader.readCommitEntry(parentOid, filePath).catch(() => null),
      }))
    )

    // Fast path: if any parent has the exact same blob OID, zero lines changed at this commit.
    const identicalParent = parentEntries.find((item) => item.entry && !item.entry.blockedAt && item.entry.type === 'blob' && item.entry.oid === current!.blobOid)
    if (identicalParent) {
      const parentMeta = await readMeta(identicalParent.oid)
      if (!parentMeta) {
        // Shallow clone boundary: parent commit object is absent, attribute remaining lines to current commit.
        attributeTrackedLines(result, current.tracked, meta)
      } else {
        mergeQueuedState(queue, {
          oid: identicalParent.oid,
          blobOid: current.blobOid,
          text: current.text,
          timestamp: parentMeta.timestamp,
          tracked: current.tracked,
        })
      }
      continue
    }

    if (diffOps >= MAX_DIFF_OPS) {
      attributeTrackedLines(result, current.tracked, meta)
      continue
    }

    const remainingTracked = current.tracked.slice()
    for (const parentInfo of parentEntries) {
      if (!remainingTracked.some((n) => n !== null)) break
      const parentBlob = await reader.readCommitBlob(parentInfo.oid, filePath).catch(() => null)
      if (!parentBlob || isBinaryBytes(parentBlob.blob)) continue
      const parentMeta = await readMeta(parentInfo.oid)
      if (!parentMeta) continue

      diffOps += 1
      const parentText = normalizeBlameText(parentBlob.blob)
      const parentLineCount = splitLineArray(parentText).length
      if (parentLineCount === 0) continue

      const mapping = alignParentLines(parentText, current.text, current.tracked.length)
      const nextTracked: Array<number | null> = new Array(parentLineCount).fill(null)
      for (let childIdx = 0; childIdx < remainingTracked.length; childIdx += 1) {
        const targetLineNo = remainingTracked[childIdx]
        if (targetLineNo === null) continue
        const parentIdx = mapping[childIdx]
        if (parentIdx !== null && parentIdx >= 0 && parentIdx < parentLineCount) {
          nextTracked[parentIdx] = targetLineNo
          remainingTracked[childIdx] = null
        }
      }
      if (nextTracked.some((n) => n !== null)) {
        mergeQueuedState(queue, {
          oid: parentInfo.oid,
          blobOid: parentBlob.oid,
          text: parentText,
          timestamp: parentMeta.timestamp,
          tracked: nextTracked,
        })
      }
    }

    // Any tracked line not inherited from any parent originated in this commit.
    attributeTrackedLines(result, remainingTracked, meta)
  }

  return result
}
