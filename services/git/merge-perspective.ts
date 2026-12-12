import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { looksBinaryBuffer } from '@/lib/git/binary'
import { DEFAULT_CONTENT_SEGMENT_BYTES } from '@/lib/git/content-segments'
import type { MergeComparisonPerspective } from '@/lib/git/platform-mr-types'
import type { GitCommitChanges, GitFileChange } from '@/lib/git/types'

const execFileAsync = promisify(execFile)
const LOCAL_MAX_BUFFER = 32 * 1024 * 1024
const PATCH_LIMIT = DEFAULT_CONTENT_SEGMENT_BYTES
const STATUS = new Set(['A', 'M', 'D', 'R', 'C', 'T', 'U'])
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i

export function sanitizeRevisionArg(input: string): string {
  const rev = input.trim()
  if (!rev || rev.startsWith('-') || rev.includes('..') || rev.includes('\0') || !/^[0-9A-Za-z._/@+-]+$/.test(rev)) {
    throw new Error('Invalid git revision')
  }
  return rev
}

export function parseGitNameStatus(text: string): GitFileChange[] {
  const files: GitFileChange[] = []
  for (const line of text.split('\n')) {
    if (!line.includes('\t')) continue
    const parts = line.split('\t')
    const code = parts[0]?.[0] || ''
    if (!STATUS.has(code) || !parts[1]) continue
    if ((code === 'R' || code === 'C') && parts[2]) files.push({ status: code, path: parts[2], oldPath: parts[1] })
    else files.push({ status: code, path: parts[1], oldPath: '' })
  }
  return files
}

async function runGitText(repo: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repo, ...args], {
    maxBuffer: LOCAL_MAX_BUFFER,
    timeout: 20000,
    encoding: 'utf8',
  })
  return stdout
}

async function runGitBuffer(repo: string, args: string[]): Promise<Buffer> {
  const { stdout } = await execFileAsync('git', ['-C', repo, ...args], {
    maxBuffer: LOCAL_MAX_BUFFER,
    timeout: 20000,
    encoding: 'buffer',
  })
  return stdout as Buffer
}

export async function inspectMergeEndpoints(params: {
  repo: string
  revision: string
  previewBase?: string
  previewHead?: string
}): Promise<{ leftTip: string; rightTip: string; mergeBaseHash?: string; isPreview: boolean } | null> {
  const { repo, revision, previewBase, previewHead } = params
  let leftTip = ''
  let rightTip = ''
  let isPreview = false

  if (previewBase && previewHead) {
    leftTip = sanitizeRevisionArg(previewBase)
    rightTip = sanitizeRevisionArg(previewHead)
    isPreview = true
  } else {
    const parentsLine = (await runGitText(repo, ['rev-list', '--parents', '-n', '1', revision]).catch(() => '')).trim()
    const parts = parentsLine.split(/\s+/).filter(Boolean)
    if (parts.length < 3) return null
    leftTip = parts[1]
    rightTip = parts[2]
  }

  const mergeBaseHash = (await runGitText(repo, ['merge-base', leftTip, rightTip]).catch(() => '')).trim() || undefined
  return { leftTip, rightTip, mergeBaseHash, isPreview }
}

/**
 * Resolve the first valid commit hash among candidate refs (local branch, remote tracking, or raw SHA).
 */
export async function resolveFirstValidGitRef(repo: string, candidates: string[]): Promise<string | undefined> {
  for (const raw of candidates) {
    if (!raw?.trim()) continue
    try {
      const rev = sanitizeRevisionArg(raw)
      const oid = (await runGitText(repo, ['rev-parse', '--verify', `${rev}^{commit}`]).catch(() => '')).trim()
      if (oid) return oid
    } catch {
      // Skip unsafe or invalid candidate ref
    }
  }
  return undefined
}

export interface VirtualMergeTreeResult {
  conflictFiles: string[]
  conflictFileCounts: Record<string, number | null>
  treeHash?: string
  mergeBaseHash?: string
}

async function runVirtualMergeTree(repo: string, targetRef: string, sourceRef: string): Promise<VirtualMergeTreeResult> {
  const target = sanitizeRevisionArg(targetRef)
  const source = sanitizeRevisionArg(sourceRef)
  const mergeBaseHash = (await runGitText(repo, ['merge-base', target, source]).catch(() => '')).trim() || undefined
  try {
    const stdout = await execFileAsync('git', ['-C', repo, '-c', 'core.quotePath=false', 'merge-tree', '--write-tree', target, source], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 10_000,
      encoding: 'utf8',
    }).then((res) => res.stdout.trim())
    const treeHash = /^[a-f0-9]{40,64}$/.test(stdout.split('\n')[0]?.trim() || '') ? stdout.split('\n')[0].trim() : undefined
    return { conflictFiles: [], conflictFileCounts: {}, treeHash, mergeBaseHash }
  } catch (error: unknown) {
    const err = error as { stdout?: string; stderr?: string }
    const stdout = String(err?.stdout || '')
    const combined = `${stdout}\n${String(err?.stderr || '')}`
    const files = new Set<string>()
    for (const line of combined.split('\n')) {
      const tabParts = line.split('\t')
      if (tabParts.length >= 2 && /^\d{6}\s/.test(tabParts[0].trim())) {
        files.add(tabParts[1].trim())
      } else if (line.includes('CONFLICT (')) {
        const match = line.match(/in (.*?)$/)
        if (match?.[1]) files.add(match[1].trim())
      }
    }
    const rawConflictFiles = [...files].filter(Boolean).sort()
    const firstLine = stdout.split('\n')[0]?.trim() || ''
    const treeHash = /^[a-f0-9]{40,64}$/.test(firstLine) ? firstLine : undefined
    const conflictFileCounts: Record<string, number | null> = {}
    const markerCounts: Record<string, number> = {}
    for (const file of rawConflictFiles) {
      conflictFileCounts[file] = null
      markerCounts[file] = 0
      if (!treeHash) continue
      const content = await runGitText(repo, ['show', `${treeHash}:${file}`]).catch(() => null)
      if (typeof content === 'string') {
        const markerCount = content.match(/^<{7,} /gm)?.length ?? 0
        markerCounts[file] = markerCount
        conflictFileCounts[file] = Math.max(1, markerCount)
      }
    }
    // Prioritize files with inline Git conflict markers (`<<<<<<<`) first when selecting a default file.
    const conflictFiles = [...rawConflictFiles].sort((a, b) => Number(markerCounts[b] > 0) - Number(markerCounts[a] > 0))
    return { conflictFiles, conflictFileCounts, treeHash, mergeBaseHash }
  }
}

/**
 * Run read-only in-memory `git merge-tree --write-tree` to preview conflict files and counts between two commits/refs.
 */
export async function previewVirtualMergeConflicts(
  repo: string,
  targetRef: string,
  sourceRef: string
): Promise<{ conflictFiles: string[]; conflictFileCounts: Record<string, number | null>; mergeBaseHash?: string }> {
  const { conflictFiles, conflictFileCounts, mergeBaseHash } = await runVirtualMergeTree(repo, targetRef, sourceRef)
  return { conflictFiles, conflictFileCounts, mergeBaseHash }
}

/**
 * Resolve virtual 3-way conflict file contents (`git show <treeHash>:<file>`) and unified diff against merge-base.
 */
export async function previewVirtualMergeFileDetail(params: {
  repo: string
  targetRef: string
  sourceRef: string
  file?: string
}): Promise<{ conflictFiles: string[]; conflictFileCounts: Record<string, number | null>; mergeBaseHash?: string; fileContent?: string; diffPatch: string }> {
  const { repo, targetRef, sourceRef, file } = params
  const { conflictFiles, conflictFileCounts, treeHash, mergeBaseHash } = await runVirtualMergeTree(repo, targetRef, sourceRef)
  if (!treeHash) {
    return { conflictFiles, conflictFileCounts, mergeBaseHash, diffPatch: '' }
  }
  const baseRef = mergeBaseHash || sanitizeRevisionArg(targetRef)
  const pathArgs = file ? ['--', file] : []
  const [fileContent, diffPatch] = await Promise.all([
    file ? runGitText(repo, ['show', `${treeHash}:${file}`]).catch(() => undefined) : Promise.resolve(undefined),
    runGitText(repo, ['diff', '--unified=3', baseRef, treeHash, ...pathArgs]).catch(() => ''),
  ])
  return { conflictFiles, conflictFileCounts, mergeBaseHash, fileContent, diffPatch }
}

export async function computeBothTouchedFiles(params: { repo: string; leftTip: string; rightTip: string; mergeBaseHash?: string }): Promise<string[]> {
  const { repo, leftTip, rightTip, mergeBaseHash } = params
  if (!mergeBaseHash) return []
  const [leftRaw, rightRaw] = await Promise.all([
    runGitText(repo, ['diff', '--name-only', mergeBaseHash, leftTip]).catch(() => ''),
    runGitText(repo, ['diff', '--name-only', mergeBaseHash, rightTip]).catch(() => ''),
  ])
  const leftSet = new Set(
    leftRaw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  )
  const overlap: string[] = []
  for (const line of rightRaw.split('\n')) {
    const clean = line.trim()
    if (clean && leftSet.has(clean)) overlap.push(clean)
  }
  overlap.sort()
  return overlap
}

export async function readMergePerspectiveChanges(params: {
  repo: string
  revision: string
  perspective: MergeComparisonPerspective
  filesOnly: boolean
  pickedFile: string
  previewBase?: string
  previewHead?: string
}): Promise<GitCommitChanges | null> {
  const { repo, revision, perspective, filesOnly, pickedFile, previewBase, previewHead } = params
  const endpoints = await inspectMergeEndpoints({ repo, revision, previewBase, previewHead })
  if (!endpoints) return null

  const { leftTip, rightTip, mergeBaseHash, isPreview } = endpoints
  // Historical merge-result delegates to native `first-parent` diff in show.ts while still attaching overlap metadata.
  if (!isPreview && (perspective === 'merge-result' || perspective === 'remerge-3way')) {
    return null
  }

  const fromRef = perspective === 'source-intent' ? mergeBaseHash || leftTip : perspective === 'target-concurrent' ? mergeBaseHash || rightTip : leftTip
  const toRef = perspective === 'target-concurrent' ? leftTip : rightTip

  if (pickedFile) {
    const [patchText, blob] = await Promise.all([
      runGitText(repo, ['diff', '--unified=3', fromRef, toRef, '--', pickedFile]),
      runGitBuffer(repo, ['show', `${toRef}:${pickedFile}`]).then(
        (buffer) => ({ buffer, missing: false as const }),
        () => ({ buffer: Buffer.alloc(0), missing: true as const })
      ),
    ])
    const binary = blob.missing ? false : IMAGE_EXT.test(pickedFile) || looksBinaryBuffer(blob.buffer)
    const text = binary || blob.missing ? undefined : blob.buffer.toString('utf8')
    return {
      hash: revision,
      files: [],
      patch: patchText,
      truncated: false,
      content: text,
      contentMissing: blob.missing,
      contentBinary: binary,
      contentTruncated: false,
      perspective,
      mergeBaseHash,
    }
  }

  const [bothTouchedFiles, statusText, patchText] = await Promise.all([
    computeBothTouchedFiles({ repo, leftTip, rightTip, mergeBaseHash }),
    runGitText(repo, ['diff', '--name-status', '--find-renames', fromRef, toRef]),
    filesOnly ? Promise.resolve('') : runGitText(repo, ['diff', '--unified=3', fromRef, toRef]),
  ])

  const truncated = patchText.length > PATCH_LIMIT
  return {
    hash: revision,
    files: parseGitNameStatus(statusText),
    patch: truncated ? patchText.slice(0, PATCH_LIMIT) : patchText,
    truncated,
    perspective,
    mergeBaseHash,
    ...(bothTouchedFiles.length > 0 ? { bothTouchedFiles } : {}),
  }
}
