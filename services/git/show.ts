import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { looksBinaryBuffer } from '@/lib/git/binary'
import { DEFAULT_CONTENT_SEGMENT_BYTES } from '@/lib/git/content-segments'
import type { MergeComparisonPerspective } from '@/lib/git/platform-mr-types'
import { GIT_WORKTREE_HASH, type GitCommitChanges, type GitFileChange } from '@/lib/git/types'

import { inspectLocalCaseIssues, mergeLocalCaseIssuesIntoChanges } from './case-sensitivity'
import { computeBothTouchedFiles, inspectMergeEndpoints, parseGitNameStatus, readMergePerspectiveChanges } from './merge-perspective'
import { resolveGitRepo } from './read'

const execFileAsync = promisify(execFile)
const HASH = /^[0-9a-f]{7,64}$/i
const PATCH_LIMIT = DEFAULT_CONTENT_SEGMENT_BYTES
const LOCAL_MAX_BUFFER = 32 * 1024 * 1024
const IMAGE_EXT = /\.(png|jpe?g|jfif|pjp(?:eg)?|gif|webp|bmp|ico|cur|avif|apng|pdf|mp4|m4v|webm|ogv|mov|mp3|wav|ogg|oga|flac|aac|m4a|opus|weba)$/i

function gitFailure(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT') return '未找到 git'
  const stderr = error && typeof error === 'object' && 'stderr' in error ? String((error as { stderr?: string }).stderr || '') : ''
  const message = (stderr || (error instanceof Error ? error.message : '')).trim()
  if (/bad object|bad revision|unknown revision|ambiguous argument/i.test(message)) return '找不到这次提交'
  return message || 'git 失败'
}

async function git(repo: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repo, ...args], {
    maxBuffer: LOCAL_MAX_BUFFER,
    timeout: 20000,
    encoding: 'utf8',
  })
  return stdout
}

async function gitBuffer(repo: string, args: string[]): Promise<Buffer> {
  const { stdout } = await execFileAsync('git', ['-C', repo, ...args], {
    maxBuffer: LOCAL_MAX_BUFFER,
    timeout: 20000,
    encoding: 'buffer',
  })
  return stdout as Buffer
}

function looksBinary(buf: Buffer): boolean {
  return looksBinaryBuffer(buf)
}

const parseNameStatus = parseGitNameStatus

function assertFilePath(input: string): string {
  const filePath = input.trim()
  if (!filePath || filePath.startsWith('-') || filePath.startsWith('/') || filePath.includes('\0') || filePath.split('/').includes('..')) {
    throw new Error('无效的文件')
  }
  return filePath
}

function parsePorcelain(text: string): GitFileChange[] {
  const files: GitFileChange[] = []
  const seen = new Set<string>()
  for (const raw of text.split('\n')) {
    if (raw.length < 4) continue
    const xy = raw.slice(0, 2)
    const rest = raw.slice(3)
    let oldPath = ''
    let filePath = rest
    if (rest.includes(' -> ')) {
      const parts = rest.split(' -> ')
      oldPath = parts[0] || ''
      filePath = parts[1] || parts[0] || ''
    }
    filePath = filePath.replace(/^"|"$/g, '').replace(/\\"/g, '"')
    oldPath = oldPath.replace(/^"|"$/g, '').replace(/\\"/g, '"')
    // Directory paths end with '/' (folders are not file changes)
    if (!filePath || filePath.endsWith('/') || seen.has(filePath)) continue
    seen.add(filePath)
    const isConflict = xy === 'UU' || xy === 'AA' || xy === 'DD' || xy === 'AU' || xy === 'UD' || xy === 'UA' || xy === 'DU'
    let status = 'M'
    if (isConflict) status = 'U'
    else if (xy === '??' || xy === 'A ' || xy === 'AM' || xy[0] === 'A' || xy[1] === 'A') status = 'A'
    else if (xy[0] === 'D' || xy[1] === 'D') status = 'D'
    else if (xy[0] === 'R' || xy[1] === 'R') status = 'R'
    else if (xy[0] === 'C' || xy[1] === 'C') status = 'C'

    const staged = !isConflict && xy[0] !== ' ' && xy[0] !== '?'
    const unstaged = isConflict || xy[1] !== ' ' || xy === '??'

    files.push({
      status,
      path: filePath,
      oldPath: status === 'R' || status === 'C' ? oldPath : '',
      staged,
      unstaged,
      conflict: isConflict,
    })
  }
  files.sort((left, right) => left.path.localeCompare(right.path))
  return files
}

async function readWorktreeChanges(repo: string, filesOnly: boolean, filePath: string, allFiles: boolean): Promise<GitCommitChanges> {
  const [porcelain, caseAudit] = await Promise.all([git(repo, ['status', '--porcelain', '-uall']), inspectLocalCaseIssues(repo)])
  const parsed = parsePorcelain(porcelain)
  const { files: changed, caseIssues } = mergeLocalCaseIssuesIntoChanges(parsed, caseAudit)
  const picked = filePath ? assertFilePath(filePath) : ''
  if (picked) {
    const entry = changed.find((file) => file.path === picked || file.oldPath === picked)
    const isUntracked = entry?.status === 'A' && !entry.staged && !entry.oldPath
    const isCaseRename = entry?.caseIssue === 'rename' && Boolean(entry.oldPath)
    const abs = path.join(repo, picked)
    const diffTarget = isCaseRename && !entry?.staged && entry?.oldPath ? entry.oldPath : picked
    const [patchText, unstagedText, stagedText, disk] = await Promise.all([
      isUntracked ? Promise.resolve('') : git(repo, ['diff', 'HEAD', '--', diffTarget]).catch(() => ''),
      isUntracked ? Promise.resolve('') : git(repo, ['diff', '--', diffTarget]).catch(() => ''),
      isUntracked ? Promise.resolve('') : git(repo, ['diff', '--cached', '--', diffTarget]).catch(() => ''),
      readFile(abs)
        .then((buffer) => ({ buffer, missing: false as const }))
        .catch(() => ({ buffer: Buffer.alloc(0), missing: true as const })),
    ])
    let patch = patchText
    let unstagedPatch = unstagedText
    if (isCaseRename && entry?.oldPath) {
      const renameMeta = [`diff --git a/${entry.oldPath} b/${entry.path}`, 'similarity index 100%', `rename from ${entry.oldPath}`, `rename to ${entry.path}`].join('\n')
      patch = patch ? `${renameMeta}\n${patch}` : renameMeta
    }
    if (!patch && !disk.missing && entry?.status === 'A') {
      const text = looksBinary(disk.buffer) || IMAGE_EXT.test(picked) ? '' : disk.buffer.toString('utf8')
      if (text) {
        const hasTrailingNewline = text.endsWith('\n')
        const lines = (hasTrailingNewline ? text.slice(0, -1) : text).split('\n')
        const patchLines = [
          `diff --git a/${picked} b/${picked}`,
          'new file mode 100644',
          `--- /dev/null`,
          `+++ b/${picked}`,
          `@@ -0,0 +1,${lines.length} @@`,
          ...lines.map((line) => `+${line}`),
          ...(hasTrailingNewline ? [] : ['\\ No newline at end of file']),
        ]
        const syntheticNewPatch = `${patchLines.join('\n')}\n`
        patch = syntheticNewPatch
        if (!unstagedPatch && entry.unstaged) {
          unstagedPatch = syntheticNewPatch
        }
      }
    }
    const forceBinary = IMAGE_EXT.test(picked)
    let stagedContent: string | undefined
    let stagedContentMissing = false
    if (stagedText && unstagedPatch && !forceBinary) {
      const stagedBuf = await gitBuffer(repo, ['show', `:${diffTarget}`]).catch(() => null)
      if (stagedBuf === null) {
        stagedContentMissing = true
      } else if (!looksBinary(stagedBuf)) {
        stagedContent = stagedBuf.toString('utf8')
      }
    }
    const binary = disk.missing ? false : forceBinary || looksBinary(disk.buffer)
    const text = binary || disk.missing ? undefined : disk.buffer.toString('utf8')
    return {
      hash: GIT_WORKTREE_HASH,
      files: [],
      patch,
      ...(unstagedPatch ? { unstagedPatch } : {}),
      ...(stagedText ? { stagedPatch: stagedText } : {}),
      ...(typeof stagedContent === 'string' ? { stagedContent } : {}),
      ...(stagedContentMissing ? { stagedContentMissing } : {}),
      truncated: false,
      content: text,
      contentMissing: disk.missing,
      contentBinary: binary,
      contentTruncated: false,
      ...(caseIssues.length > 0 ? { caseIssues } : {}),
    }
  }
  if (filesOnly) {
    if (!allFiles) return { hash: GIT_WORKTREE_HASH, files: changed, patch: '', truncated: false, ...(caseIssues.length > 0 ? { caseIssues } : {}) }
    // Working tree "all files" = changed set only (no full ls-files dump for dirty WIP).
    return { hash: GIT_WORKTREE_HASH, files: changed, patch: '', truncated: false, ...(caseIssues.length > 0 ? { caseIssues } : {}) }
  }
  return { hash: GIT_WORKTREE_HASH, files: changed, patch: '', truncated: false, ...(caseIssues.length > 0 ? { caseIssues } : {}) }
}

const commitChangesCache = new Map<string, GitCommitChanges>()
const inFlightCommitChanges = new Map<string, Promise<GitCommitChanges>>()
const MAX_SERVER_CACHE_SIZE = 300

export interface ReadCommitChangesExtraOptions {
  perspective?: MergeComparisonPerspective
  previewBase?: string
  previewHead?: string
}

export async function readCommitChanges(
  repoInput: string | undefined,
  hash: string,
  filesOnly = false,
  filePath = '',
  allFiles = false,
  extra?: ReadCommitChangesExtraOptions
): Promise<GitCommitChanges> {
  const revision = hash.trim()
  const repo = await resolveGitRepo(repoInput)
  if (revision === GIT_WORKTREE_HASH) {
    try {
      return await readWorktreeChanges(repo, filesOnly, filePath, allFiles)
    } catch (error) {
      throw new Error(gitFailure(error))
    }
  }
  const previewBase = extra?.previewBase?.trim() || ''
  const previewHead = extra?.previewHead?.trim() || ''
  const perspective: MergeComparisonPerspective = extra?.perspective || 'merge-result'
  const isPreview = Boolean(previewBase && previewHead)
  if (!isPreview && !HASH.test(revision)) throw new Error('无效的提交')
  const picked = filePath ? assertFilePath(filePath) : ''

  const cacheable = !isPreview || (HASH.test(previewBase) && HASH.test(previewHead))
  const cacheKey = `${repo}:${revision}:${filesOnly ? 1 : 0}:${picked}:${allFiles ? 1 : 0}:${perspective}:${previewBase}:${previewHead}`
  const cached = cacheable ? commitChangesCache.get(cacheKey) : undefined
  if (cached) return cached

  const inFlight = cacheable ? inFlightCommitChanges.get(cacheKey) : undefined
  if (inFlight) return inFlight

  const statusArgs = ['diff-tree', '--root', '--diff-merges=first-parent', '--no-commit-id', '--name-status', '-r', '--find-renames', revision]
  const task = (async () => {
    try {
      const perspectiveResult =
        perspective !== 'merge-result' || isPreview
          ? await readMergePerspectiveChanges({
              repo,
              revision: isPreview ? previewHead : revision,
              perspective,
              filesOnly,
              pickedFile: picked,
              previewBase,
              previewHead,
            })
          : null

      let result: GitCommitChanges
      if (perspectiveResult) {
        result = perspectiveResult
      } else if (picked) {
        const [patchText, blob] = await Promise.all([
          git(repo, ['show', '--format=', '--unified=3', '--diff-merges=first-parent', revision, '--', picked]),
          gitBuffer(repo, ['show', `${revision}:${picked}`]).then(
            (buffer) => ({ buffer, missing: false as const }),
            () => ({ buffer: Buffer.alloc(0), missing: true as const })
          ),
        ])
        const forceBinary = IMAGE_EXT.test(picked)
        const binary = blob.missing ? false : forceBinary || looksBinary(blob.buffer)
        const text = binary || blob.missing ? undefined : blob.buffer.toString('utf8')
        result = {
          hash: revision,
          files: [],
          patch: patchText,
          truncated: false,
          content: text,
          contentMissing: blob.missing,
          contentBinary: binary,
          contentTruncated: false,
          perspective,
        }
      } else if (filesOnly) {
        const [statusText, mergeMeta] = await Promise.all([
          git(repo, statusArgs),
          inspectMergeEndpoints({ repo, revision }).then(async (ep) => {
            if (!ep) return null
            const both = await computeBothTouchedFiles({ repo, ...ep })
            return { mergeBaseHash: ep.mergeBaseHash, bothTouchedFiles: both }
          }),
        ])
        const changed = parseNameStatus(statusText)
        if (!allFiles) {
          result = {
            hash: revision,
            files: changed,
            patch: '',
            truncated: false,
            perspective,
            ...(mergeMeta?.mergeBaseHash ? { mergeBaseHash: mergeMeta.mergeBaseHash } : {}),
            ...(mergeMeta?.bothTouchedFiles?.length ? { bothTouchedFiles: mergeMeta.bothTouchedFiles } : {}),
          }
        } else {
          const treeText = await git(repo, ['ls-tree', '-r', '--name-only', revision])
          const byPath = new Map(changed.map((file) => [file.path, file]))
          const files: GitFileChange[] = treeText
            .split('\n')
            .map((path) => path.trim())
            .filter(Boolean)
            .map((path) => byPath.get(path) || { status: '', path, oldPath: '' })
          for (const file of changed) {
            if (file.status === 'D' && !files.some((item) => item.path === file.path)) files.push(file)
          }
          files.sort((left, right) => left.path.localeCompare(right.path))
          result = {
            hash: revision,
            files,
            patch: '',
            truncated: false,
            perspective,
            ...(mergeMeta?.mergeBaseHash ? { mergeBaseHash: mergeMeta.mergeBaseHash } : {}),
            ...(mergeMeta?.bothTouchedFiles?.length ? { bothTouchedFiles: mergeMeta.bothTouchedFiles } : {}),
          }
        }
      } else {
        const [statusText, patchText, mergeMeta] = await Promise.all([
          git(repo, statusArgs),
          git(repo, ['show', '--format=', '--unified=3', '--diff-merges=first-parent', revision]),
          inspectMergeEndpoints({ repo, revision }).then(async (ep) => {
            if (!ep) return null
            const both = await computeBothTouchedFiles({ repo, ...ep })
            return { mergeBaseHash: ep.mergeBaseHash, bothTouchedFiles: both }
          }),
        ])
        const truncated = patchText.length > PATCH_LIMIT
        result = {
          hash: revision,
          files: parseNameStatus(statusText),
          patch: truncated ? patchText.slice(0, PATCH_LIMIT) : patchText,
          truncated,
          perspective,
          ...(mergeMeta?.mergeBaseHash ? { mergeBaseHash: mergeMeta.mergeBaseHash } : {}),
          ...(mergeMeta?.bothTouchedFiles?.length ? { bothTouchedFiles: mergeMeta.bothTouchedFiles } : {}),
        }
      }

      if (cacheable) {
        if (commitChangesCache.size >= MAX_SERVER_CACHE_SIZE) {
          const firstKey = commitChangesCache.keys().next().value
          if (firstKey) commitChangesCache.delete(firstKey)
        }
        commitChangesCache.set(cacheKey, result)
      }
      return result
    } catch (error) {
      throw new Error(gitFailure(error))
    }
  })().finally(() => {
    if (cacheable) inFlightCommitChanges.delete(cacheKey)
  })

  if (cacheable) inFlightCommitChanges.set(cacheKey, task)
  return task
}
