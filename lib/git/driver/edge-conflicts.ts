import { diffArrays, structuredPatch } from 'diff'
import git, { TREE } from 'isomorphic-git'

import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { analyzeRemergePatch, buildStructuralConflictSummary, containsConflictMarkers } from '@/lib/git/conflict-regions'
import { CONFLICT_ANALYSIS_VERSION, type ConflictSummaryCounts, mergeConflictSummaries } from '@/lib/git/conflict-types'

import type { EdgeRepositoryReader } from './edge-repository-reader'

interface HunkRange {
  /** 0-indexed boundary before the first touched line (equals `oldStart` for pure insertions). */
  left: number
  /** 0-indexed boundary after the last touched line (equals `left` for pure insertions). */
  right: number
  added: string[]
}

function textLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

function findCommonRegion(base: string[], target: string[]) {
  const positions = new Map<string, number[]>()
  for (const [index, line] of base.entries()) {
    const matches = positions.get(line) ?? []
    if (matches.length <= 64) matches.push(index)
    positions.set(line, matches)
  }

  let best = { left: 0, right: 0, length: 0, frequency: 64 }
  for (let index = 0; index < target.length;) {
    const matches = positions.get(target[index])
    let next = index + 1
    if (matches && matches.length <= best.frequency) {
      for (const position of matches) {
        let left = position
        let right = index
        let length = 1
        let frequency = matches.length
        while (left > 0 && right > 0 && base[left - 1] === target[right - 1]) {
          left--
          right--
          length++
          frequency = Math.min(frequency, positions.get(base[left])!.length)
        }
        while (left + length < base.length && right + length < target.length && base[left + length] === target[right + length]) {
          frequency = Math.min(frequency, positions.get(base[left + length])!.length)
          length++
        }
        if (length > best.length || frequency < best.frequency) best = { left, right, length, frequency }
        next = Math.max(next, right + length)
      }
    }
    index = next
  }
  return best
}

function extractHunkRanges(baseLines: string[], targetLines: string[]): HunkRange[] {
  const hunks: HunkRange[] = []
  function collect(base: string[], target: string[], offset: number, depth: number) {
    if (!base.length || !target.length) {
      if (base.length || target.length) hunks.push({ left: offset, right: offset + base.length, added: target })
      return
    }
    const region = depth < 32 && findCommonRegion(base, target)
    if (region && region.length) {
      collect(base.slice(0, region.left), target.slice(0, region.right), offset, depth + 1)
      const next = region.left + region.length
      collect(base.slice(next), target.slice(region.right + region.length), offset + next, depth + 1)
      return
    }
    let cursor = offset
    let pending: HunkRange | undefined
    for (const change of diffArrays(base, target)) {
      if (change.added || change.removed) {
        if (!pending) {
          pending = { left: cursor, right: cursor, added: [] }
          hunks.push(pending)
        }
        if (change.added) pending.added = change.value
        else pending.right = cursor + change.count
      } else {
        pending = undefined
      }
      if (!change.added) cursor += change.count
    }
  }
  collect(baseLines, targetLines, 0, 0)
  return hunks
}

function buildConflictBlockLines(oursLabel: string, oursLines: string[], theirsLabel: string, theirsLines: string[]): string[] {
  const terminated = (lines: string[]) => lines.map((line) => (line.endsWith('\n') ? line : `${line}\n`))
  return [`<<<<<<< ${oursLabel}\n`, ...terminated(oursLines), '=======\n', ...terminated(theirsLines), `>>>>>>> ${theirsLabel}\n`]
}

/**
 * Perform pure-JS 3-way conflict detection and return both conflict blocks and
 * merged output (used for recursive virtual merge bases).
 */
function mergeThreeWayText(
  baseText: string,
  oursText: string,
  theirsText: string,
  oursLabel = 'ours',
  theirsLabel = 'theirs'
): { count: number; conflictBlocks: string[]; mergedText: string } {
  if (oursText === theirsText || theirsText === baseText) return { count: 0, conflictBlocks: [], mergedText: oursText }
  if (oursText === baseText) return { count: 0, conflictBlocks: [], mergedText: theirsText }

  const baseLines = textLines(baseText)
  const changes = [
    ...extractHunkRanges(baseLines, textLines(oursText)).map((hunk) => ({ ...hunk, side: 'ours' as const })),
    ...extractHunkRanges(baseLines, textLines(theirsText)).map((hunk) => ({ ...hunk, side: 'theirs' as const })),
  ].sort((first, second) => first.left - second.left || first.right - second.right)

  const conflictBlocks: string[] = []
  const mergedLines: string[] = []
  let cursor = 0
  for (let index = 0; index < changes.length;) {
    const first = changes[index]
    const { left } = first
    let right = first.right
    let end = index + 1
    while (end < changes.length && changes[end].left <= right) {
      right = Math.max(right, changes[end].right)
      end++
    }
    const group = changes.slice(index, end)
    const ours = group.filter((hunk) => hunk.side === 'ours')
    const theirs = group.filter((hunk) => hunk.side === 'theirs')
    mergedLines.push(...baseLines.slice(cursor, left))
    if (ours.length && theirs.length) {
      const oursDisplay = applyHunksToSlice(baseLines, left, right, ours)
      const theirsDisplay = applyHunksToSlice(baseLines, left, right, theirs)
      const parts = diffArrays(oursDisplay, theirsDisplay)
      let oursConflict: string[] = []
      let theirsConflict: string[] = []
      const flushConflict = () => {
        if (!oursConflict.length && !theirsConflict.length) return
        const markerLines = buildConflictBlockLines(oursLabel, oursConflict, theirsLabel, theirsConflict)
        mergedLines.push(...markerLines)
        conflictBlocks.push(
          [`@@ -${left + 1},${Math.max(1, right - left)} +${left + 1},${markerLines.length} @@`, ...markerLines.map((line) => `-${line.slice(0, -1)}`)].join('\n')
        )
        oursConflict = []
        theirsConflict = []
      }
      for (const [partIndex, part] of parts.entries()) {
        if (part.removed) oursConflict.push(...part.value)
        else if (part.added) theirsConflict.push(...part.value)
        else if (partIndex > 0 && partIndex < parts.length - 1 && part.count <= 3) {
          oursConflict.push(...part.value)
          theirsConflict.push(...part.value)
        } else {
          flushConflict()
          mergedLines.push(...part.value)
        }
      }
      flushConflict()
    } else {
      mergedLines.push(...applyHunksToSlice(baseLines, left, right, group))
    }
    index = end
    cursor = right
  }
  mergedLines.push(...baseLines.slice(cursor))

  return {
    count: conflictBlocks.length,
    conflictBlocks,
    mergedText: mergedLines.join(''),
  }
}

function applyHunksToSlice(baseLines: string[], sliceLeft: number, sliceRight: number, hunks: HunkRange[]): string[] {
  const sorted = hunks.slice().sort((a, b) => a.left - b.left || a.right - b.right)
  const out: string[] = []
  let cursor = sliceLeft
  for (const hunk of sorted) {
    const start = Math.max(cursor, hunk.left)
    if (start > cursor) {
      out.push(...baseLines.slice(cursor, start))
    }
    out.push(...hunk.added)
    cursor = Math.max(cursor, Math.min(sliceRight, hunk.right))
  }
  if (cursor < sliceRight) {
    out.push(...baseLines.slice(cursor, sliceRight))
  }
  return out
}

/**
 * Perform pure-JS 3-way conflict detection and generate conflict-marked regions.
 */
export function detectThreeWayConflicts(
  baseText: string,
  oursText: string,
  theirsText: string,
  oursLabel = 'ours',
  theirsLabel = 'theirs'
): { count: number; conflictBlocks: string[]; mergedText: string } {
  return mergeThreeWayText(baseText, oursText, theirsText, oursLabel, theirsLabel)
}

function buildRemergeFileDiff(filepath: string, preimageText: string, postimageText: string, fallbackBlocks: string[]): string {
  const patch = structuredPatch(`a/${filepath}`, `b/${filepath}`, preimageText, postimageText, '', '', { context: 3 })
  if (patch.hunks.length > 0) {
    const hunkText = patch.hunks.map((h) => `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join('\n')}`).join('\n')
    return `diff --git a/${filepath} b/${filepath}\n--- a/${filepath}\n+++ b/${filepath}\n${hunkText}`
  }
  if (fallbackBlocks.length > 0) {
    return `diff --git a/${filepath} b/${filepath}\n--- a/${filepath}\n+++ b/${filepath}\n${fallbackBlocks.join('\n')}`
  }
  return ''
}

type ConflictBlob = { oid?: string; text: string; binary: boolean }

function decodeConflictBlob(oid: string, blob: Uint8Array): ConflictBlob {
  const binary = blob.subarray(0, 8000).includes(0)
  return { oid, text: binary ? '' : new TextDecoder().decode(blob), binary }
}

function createConflictReads(reader: EdgeRepositoryReader) {
  const { fs, cache } = reader
  return {
    findBases(first: string, second: string) {
      return reader.findMergeBases(first, second)
    },
    async readBlob(oid: string | null): Promise<ConflictBlob | null> {
      if (!oid) return null
      const { blob } = await git.readBlob({ fs, dir: '/', oid, cache })
      return decodeConflictBlob(oid, blob)
    },
    async readBlobAtCommit(commit: string, filepath: string): Promise<ConflictBlob | null> {
      const result = await reader.readCommitBlob(commit, filepath)
      return result && decodeConflictBlob(result.oid, result.blob)
    },
  }
}

type ConflictReads = ReturnType<typeof createConflictReads>

function sameConflictBlob(first: ConflictBlob | null, second: ConflictBlob | null): boolean {
  if (!first || !second) return first === second
  if (first.oid && first.oid === second.oid) return true
  return !first.binary && !second.binary && first.text === second.text
}

/**
 * Recursively synthesize a virtual base file text across multiple criss-cross merge bases,
 * matching Git ORT / recursive merge behavior when `git.findMergeBase` returns >1 LCAs.
 */
async function resolveVirtualBaseText(reads: ConflictReads, filepath: string, baseCommits: string[], bases: Array<ConflictBlob | null>, depth = 0): Promise<ConflictBlob | null> {
  let accCommit = baseCommits[0]
  let accBlob = bases[0] ?? null

  for (let i = 1; i < baseCommits.length; i++) {
    const nextCommit = baseCommits[i]
    const nextBlob = bases[i]
    if (sameConflictBlob(accBlob, nextBlob)) {
      accCommit = nextCommit
      continue
    }

    let ancestor: ConflictBlob | null = null
    if (depth < 2) {
      const subBases = (await reads.findBases(accCommit, nextCommit)).slice(0, 3)
      const subBlobs = await Promise.all(subBases.map((base) => reads.readBlobAtCommit(base, filepath)))
      ancestor = await resolveVirtualBaseText(reads, filepath, subBases, subBlobs, depth + 1)
    }

    if (sameConflictBlob(accBlob, ancestor)) {
      accBlob = nextBlob
    } else if (!sameConflictBlob(nextBlob, ancestor)) {
      if (!accBlob || !nextBlob) {
        accBlob = accBlob ?? nextBlob
      } else if (ancestor?.binary || accBlob.binary || nextBlob.binary) {
        accBlob = { text: '', binary: true }
      } else {
        const merged = mergeThreeWayText(ancestor?.text ?? '', accBlob.text, nextBlob.text, accCommit.slice(0, 7), nextCommit.slice(0, 7))
        accBlob = { text: merged.mergedText, binary: false }
      }
    }

    accCommit = nextCommit
  }

  return accBlob
}

interface CandidateConflictFile {
  path: string
  baseCommits: string[]
  baseOids: Array<string | null>
  oursOid: string | null
  theirsOid: string | null
  mergedOid: string | null
  structuralConflict?: boolean
}

async function findSinglePathConflictCandidates(
  reader: EdgeRepositoryReader,
  hash: string,
  p1: string,
  p2: string,
  baseCommits: string[],
  targetPath: string
): Promise<CandidateConflictFile[] | null> {
  const [oursEntry, theirsEntry, mergedEntry, ...baseEntries] = await Promise.all([
    reader.readCommitEntry(p1, targetPath),
    reader.readCommitEntry(p2, targetPath),
    reader.readCommitEntry(hash, targetPath),
    ...baseCommits.map((b) => reader.readCommitEntry(b, targetPath)),
  ])

  const oursBlocked = oursEntry?.blockedAt
  const theirsBlocked = theirsEntry?.blockedAt
  if (oursBlocked && theirsEntry && !theirsBlocked) {
    return [{ path: oursBlocked.path, baseCommits, baseOids: [], oursOid: oursBlocked.type, theirsOid: 'tree', mergedOid: null, structuralConflict: true }]
  }
  if (theirsBlocked && oursEntry && !oursBlocked) {
    return [{ path: theirsBlocked.path, baseCommits, baseOids: [], oursOid: 'tree', theirsOid: theirsBlocked.type, mergedOid: null, structuralConflict: true }]
  }

  const oursType = oursEntry && !oursEntry.blockedAt ? oursEntry.type : null
  const theirsType = theirsEntry && !theirsEntry.blockedAt ? theirsEntry.type : null
  const mergedType = mergedEntry && !mergedEntry.blockedAt ? mergedEntry.type : null

  const isTreeMismatch = (oursType === 'tree' && (theirsType === 'blob' || theirsType === 'commit')) || (theirsType === 'tree' && (oursType === 'blob' || oursType === 'commit'))
  if (isTreeMismatch) {
    return [{ path: targetPath, baseCommits, baseOids: [], oursOid: oursType, theirsOid: theirsType, mergedOid: mergedType, structuralConflict: true }]
  }

  if (oursType === 'tree' || theirsType === 'tree' || mergedType === 'tree') return null

  if (oursType === 'commit' || theirsType === 'commit') {
    const oursSubOid = oursType === 'commit' && oursEntry ? oursEntry.oid : null
    const theirsSubOid = theirsType === 'commit' && theirsEntry ? theirsEntry.oid : null
    if (oursSubOid === theirsSubOid) return []
    const baseSubOids = baseEntries.map((entry) => (entry && !entry.blockedAt && entry.type === 'commit' ? entry.oid : null))
    const uniqueBases = new Set(baseSubOids)
    if (baseSubOids.length > 0 && uniqueBases.size === 1 && baseSubOids[0] && (oursSubOid === baseSubOids[0] || theirsSubOid === baseSubOids[0])) return []
    return [
      {
        path: targetPath,
        baseCommits,
        baseOids: baseSubOids,
        oursOid: oursSubOid,
        theirsOid: theirsSubOid,
        mergedOid: mergedType === 'commit' && mergedEntry ? mergedEntry.oid : null,
        structuralConflict: true,
      },
    ]
  }

  const oursSha = oursType === 'blob' && oursEntry ? oursEntry.oid : null
  const theirsSha = theirsType === 'blob' && theirsEntry ? theirsEntry.oid : null
  const mergedSha = mergedType === 'blob' && mergedEntry ? mergedEntry.oid : null
  const baseShas = baseEntries.map((entry) => (entry && !entry.blockedAt && entry.type === 'blob' ? entry.oid : null))
  const uniqueBases = new Set(baseShas)
  const singleBase = baseShas.length > 0 && uniqueBases.size === 1 ? baseShas[0] : null

  if (!oursSha && !theirsSha) return singleBase ? null : []
  if (oursSha === theirsSha) return []
  if (baseShas.length > 0 && uniqueBases.size === 1) {
    if (singleBase && (oursSha === singleBase || theirsSha === singleBase)) return []
    if (!singleBase && (!oursSha || !theirsSha)) return []
  } else if (baseShas.length === 0 && (!oursSha || !theirsSha)) {
    return []
  }

  return [{ path: targetPath, baseCommits, baseOids: baseShas, oursOid: oursSha, theirsOid: theirsSha, mergedOid: mergedSha }]
}

async function findCandidateConflictFiles(
  reader: EdgeRepositoryReader,
  hash: string,
  p1: string,
  p2: string,
  baseCommits: string[],
  path?: string
): Promise<CandidateConflictFile[]> {
  if (path) {
    const fast = await findSinglePathConflictCandidates(reader, hash, p1, p2, baseCommits, path)
    if (fast !== null) return fast
  }
  const trees = [TREE({ ref: p1 }), TREE({ ref: p2 }), TREE({ ref: hash }), ...baseCommits.map((b) => TREE({ ref: b }))]
  const candidates: CandidateConflictFile[] = []
  const deletedInBoth: Array<{ path: string; baseOid: string; mergedOid: string | null }> = []
  const addedOids = new Set<string>()

  await git.walk({
    fs: reader.fs,
    dir: '/',
    trees,
    cache: reader.cache,
    map: async (filepath, entries) => {
      if (filepath === '.') return undefined
      if (path && filepath !== path && !path.startsWith(`${filepath}/`)) return null
      const [oursEntry, theirsEntry, mergedEntry, ...baseEntries] = entries || []
      const [oursType, theirsType, mergedType, ...baseTypes] = await Promise.all([
        oursEntry?.type().catch(() => null),
        theirsEntry?.type().catch(() => null),
        mergedEntry?.type().catch(() => null),
        ...baseEntries.map((entry) => entry?.type().catch(() => null)),
      ])

      const isTreeMismatch =
        (oursType === 'tree' && (theirsType === 'blob' || theirsType === 'commit')) || (theirsType === 'tree' && (oursType === 'blob' || oursType === 'commit'))

      if (isTreeMismatch) {
        candidates.push({
          path: filepath,
          baseCommits,
          baseOids: [],
          oursOid: oursType || null,
          theirsOid: theirsType || null,
          mergedOid: mergedType || null,
          structuralConflict: true,
        })
        return null
      }

      if (oursType === 'tree' || theirsType === 'tree' || mergedType === 'tree' || baseTypes.some((t) => t === 'tree')) {
        if (oursType === 'tree' && theirsType === 'tree') {
          const [oursTreeOid, theirsTreeOid] = await Promise.all([oursEntry?.oid().catch(() => null), theirsEntry?.oid().catch(() => null)])
          if (oursTreeOid && oursTreeOid === theirsTreeOid) {
            return null
          }
          if (baseEntries.length === 1 && baseTypes[0] === 'tree') {
            const baseTreeOid = await baseEntries[0]?.oid().catch(() => null)
            if (baseTreeOid && (oursTreeOid === baseTreeOid || theirsTreeOid === baseTreeOid)) {
              return null
            }
          }
        }
        return undefined
      }

      if (oursType === 'commit' || theirsType === 'commit') {
        const [oursSubOid, theirsSubOid, mergedSubOid, ...baseSubOids] = await Promise.all([
          oursType === 'commit' ? oursEntry?.oid().catch(() => null) : null,
          theirsType === 'commit' ? theirsEntry?.oid().catch(() => null) : null,
          mergedType === 'commit' ? mergedEntry?.oid().catch(() => null) : null,
          ...baseEntries.map((entry, idx) => (baseTypes[idx] === 'commit' ? entry?.oid().catch(() => null) : null)),
        ])
        if (oursSubOid === theirsSubOid) return undefined
        const uniqueBases = new Set(baseSubOids.map((x) => x || null))
        if (baseSubOids.length > 0 && uniqueBases.size === 1) {
          const singleBase = baseSubOids[0] || null
          if (singleBase && (oursSubOid === singleBase || theirsSubOid === singleBase)) return undefined
        }
        candidates.push({
          path: filepath,
          baseCommits,
          baseOids: baseSubOids.map((x) => x || null),
          oursOid: oursSubOid || null,
          theirsOid: theirsSubOid || null,
          mergedOid: mergedSubOid || null,
          structuralConflict: true,
        })
        return undefined
      }

      const [oursSha, theirsSha, mergedSha, ...baseShas] = await Promise.all([
        oursType === 'blob' ? oursEntry?.oid().catch(() => null) : null,
        theirsType === 'blob' ? theirsEntry?.oid().catch(() => null) : null,
        mergedType === 'blob' ? mergedEntry?.oid().catch(() => null) : null,
        ...baseEntries.map((entry, idx) => (baseTypes[idx] === 'blob' ? entry?.oid().catch(() => null) : null)),
      ])

      const normalizedBaseShas = baseShas.map((sha) => sha || null)
      const uniqueBases = new Set(normalizedBaseShas)
      const singleBase = normalizedBaseShas.length > 0 && uniqueBases.size === 1 ? normalizedBaseShas[0] : null

      if (!oursSha && !theirsSha) {
        if (singleBase) {
          deletedInBoth.push({ path: filepath, baseOid: singleBase, mergedOid: mergedSha || null })
        }
        return undefined
      }

      if (oursSha === theirsSha) return undefined

      if (normalizedBaseShas.length > 0 && uniqueBases.size === 1) {
        if (singleBase && (oursSha === singleBase || theirsSha === singleBase)) {
          return undefined
        }
        if (!singleBase && (!oursSha || !theirsSha)) {
          const addedSha = oursSha || theirsSha
          if (addedSha) addedOids.add(addedSha)
          return undefined
        }
      } else if (normalizedBaseShas.length === 0 && (!oursSha || !theirsSha)) {
        const addedSha = oursSha || theirsSha
        if (addedSha) addedOids.add(addedSha)
        return undefined
      }

      candidates.push({
        path: filepath,
        baseCommits,
        baseOids: normalizedBaseShas,
        oursOid: oursSha || null,
        theirsOid: theirsSha || null,
        mergedOid: mergedSha || null,
      })
      return undefined
    },
  })

  for (const deleted of deletedInBoth) {
    if (addedOids.has(deleted.baseOid)) {
      candidates.push({
        path: deleted.path,
        baseCommits,
        baseOids: [deleted.baseOid],
        oursOid: null,
        theirsOid: null,
        mergedOid: deleted.mergedOid,
        structuralConflict: true,
      })
    }
  }

  return candidates
}

async function analyzeEdgeConflictCandidates(
  reader: EdgeRepositoryReader,
  hash: string,
  p1: string,
  p2: string,
  includeDiff: boolean,
  path?: string
): Promise<{ diff: string; record: MergeConflictRecord }> {
  const reads = createConflictReads(reader)
  const bases = (await reads.findBases(p1, p2)).slice(0, 4)
  const candidates = await findCandidateConflictFiles(reader, hash, p1, p2, bases, path)
  const conflictFiles: string[] = []
  const conflictFileCounts: Record<string, number | null> = {}
  const fileResolutions: Record<string, ConflictSummaryCounts> = {}
  const unresolvedFiles: string[] = []
  const diffParts: string[] = []

  for (const item of candidates) {
    if (item.structuralConflict) {
      conflictFiles.push(item.path)
      conflictFileCounts[item.path] = 1
      fileResolutions[item.path] = buildStructuralConflictSummary(false)
      continue
    }

    const baseOids = new Set(item.baseOids)
    const [baseResolved, oursBlob, theirsBlob, mergedBlob] = await Promise.all([
      baseOids.size <= 1
        ? reads.readBlob(item.baseOids[0] ?? null)
        : Promise.all(item.baseOids.map(reads.readBlob)).then((blobs) => resolveVirtualBaseText(reads, item.path, item.baseCommits, blobs)),
      reads.readBlob(item.oursOid),
      reads.readBlob(item.theirsOid),
      reads.readBlob(item.mergedOid),
    ])
    const mergedText = mergedBlob?.text ?? ''
    const hasUnresolvedMarkers = containsConflictMarkers(mergedText)

    if (hasUnresolvedMarkers) {
      unresolvedFiles.push(item.path)
    }

    if (sameConflictBlob(oursBlob, baseResolved) || sameConflictBlob(theirsBlob, baseResolved)) continue

    if (baseResolved?.binary || oursBlob?.binary || theirsBlob?.binary || !oursBlob || !theirsBlob) {
      conflictFiles.push(item.path)
      conflictFileCounts[item.path] = 1
      fileResolutions[item.path] = buildStructuralConflictSummary(hasUnresolvedMarkers)
      continue
    }

    if (!baseResolved && (!oursBlob.text || !theirsBlob.text)) {
      const canClassifyText = mergedText.length <= 250_000
      let fileDiff = ''
      if (includeDiff || canClassifyText) {
        const markerLines = buildConflictBlockLines(p1.slice(0, 7), textLines(oursBlob.text), p2.slice(0, 7), textLines(theirsBlob.text))
        const fallback = [`@@ -1,${markerLines.length} +1,1 @@`, ...markerLines.map((line) => `-${line.slice(0, -1)}`)].join('\n')
        fileDiff = buildRemergeFileDiff(item.path, markerLines.join(''), mergedText, [fallback])
        if (includeDiff && fileDiff) diffParts.push(fileDiff)
      }
      conflictFiles.push(item.path)
      conflictFileCounts[item.path] = 1
      fileResolutions[item.path] = canClassifyText
        ? analyzeRemergePatch(fileDiff, [oursBlob.text, theirsBlob.text], { filePath: item.path, resultContent: mergedText }).summary
        : buildStructuralConflictSummary(hasUnresolvedMarkers)
      continue
    }

    const { count, conflictBlocks, mergedText: preimageText } = detectThreeWayConflicts(baseResolved?.text ?? '', oursBlob.text, theirsBlob.text, p1.slice(0, 7), p2.slice(0, 7))
    if (count > 0) {
      conflictFiles.push(item.path)
      conflictFileCounts[item.path] = count
      const canClassifyText = mergedText.length <= 250_000
      const fileDiff = includeDiff || canClassifyText ? buildRemergeFileDiff(item.path, preimageText, mergedText, conflictBlocks) : ''
      if (includeDiff && fileDiff) {
        diffParts.push(fileDiff)
      }
      if (canClassifyText) {
        const summary = analyzeRemergePatch(fileDiff, [oursBlob.text, theirsBlob.text], { filePath: item.path, resultContent: mergedText }).summary
        fileResolutions[item.path] = summary.highestSeverity ? summary : buildStructuralConflictSummary(hasUnresolvedMarkers)
      } else {
        fileResolutions[item.path] = buildStructuralConflictSummary(hasUnresolvedMarkers)
      }
    }
  }

  const hasConflict = conflictFiles.length > 0
  return {
    diff: diffParts.join('\n'),
    record: {
      hash,
      hasConflict,
      conflictFiles,
      conflictCount: conflictFiles.length,
      conflictFileCounts,
      unresolvedConflictFiles: unresolvedFiles,
      resolutionSummary: hasConflict ? mergeConflictSummaries(Object.values(fileResolutions)) : undefined,
      fileResolutions: hasConflict ? fileResolutions : undefined,
      analysisVersion: CONFLICT_ANALYSIS_VERSION,
      parent1: p1,
      parent2: p2,
      status: hasConflict ? 'conflicted' : 'clean',
      analyzedAt: Date.now(),
    },
  }
}

/**
 * Pure-browser merge conflict detector for Edge directory handles.
 */
export async function detectEdgeMergeConflict(reader: EdgeRepositoryReader, hash: string, parents: string[]): Promise<MergeConflictRecord> {
  if (!parents || parents.length < 2) {
    return { hash, hasConflict: false, status: 'clean', analyzedAt: Date.now() }
  }

  const [p1, p2] = parents
  try {
    const { record } = await analyzeEdgeConflictCandidates(reader, hash, p1, p2, false)
    return record
  } catch {
    return { hash, hasConflict: false, status: 'error', analyzedAt: Date.now() }
  }
}

/**
 * Build a pure-browser remerge diff with conflict markers for Edge directory handles.
 */
export async function buildEdgeRemergeDiff(
  reader: EdgeRepositoryReader,
  hash: string,
  path?: string
): Promise<{ diff: string; files: string[]; record: MergeConflictRecord | null }> {
  try {
    const { commit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: hash, cache: reader.cache })
    const parents = commit.parent || []
    if (parents.length < 2) return { diff: '', files: [], record: null }

    const [p1, p2] = parents
    const { diff, record } = await analyzeEdgeConflictCandidates(reader, hash, p1, p2, true, path)
    return { diff, files: record.conflictFiles || [], record }
  } catch {
    return { diff: '', files: [], record: null }
  }
}
