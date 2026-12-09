import { execFile } from 'node:child_process'
import { lstat, readdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { detectCaseIssuesInFileChanges, findCaseCollisions, type GitCaseAudit, type GitCaseIssue, isCaseOnlyPathChange } from '@/lib/git/case-sensitivity'
import type { GitFileChange } from '@/lib/git/types'

const execFileAsync = promisify(execFile)
const MAX_BUFFER = 32 * 1024 * 1024

interface DirSnapshot {
  exact: Set<string>
  lower: Map<string, string>
}

async function runGitLocal(repo: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repo, ...args], {
    maxBuffer: MAX_BUFFER,
    timeout: 20000,
    encoding: 'utf8',
  })
  return stdout
}

async function runGitWithConfig(repo: string, configArgs: string[], args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repo, ...configArgs, ...args], {
    maxBuffer: MAX_BUFFER,
    timeout: 20000,
    encoding: 'utf8',
  })
  return stdout
}

export async function readCoreIgnoreCase(repo: string): Promise<boolean> {
  try {
    const out = await runGitLocal(repo, ['config', '--bool', '--get', 'core.ignorecase'])
    return out.trim().toLowerCase() === 'true'
  } catch {
    return false
  }
}

export async function readIndexPaths(repo: string): Promise<string[]> {
  try {
    const out = await runGitLocal(repo, ['ls-files', '-z'])
    return out.split('\0').filter(Boolean)
  } catch {
    return []
  }
}

function readDirSnapshot(absDir: string, cache: Map<string, Promise<DirSnapshot | null>>): Promise<DirSnapshot | null> {
  const existing = cache.get(absDir)
  if (existing) return existing
  const promise = readdir(absDir)
    .then((entries) => {
      const exact = new Set<string>()
      const lower = new Map<string, string>()
      for (const name of entries) {
        exact.add(name)
        const key = name.toLowerCase()
        if (!lower.has(key)) lower.set(key, name)
      }
      return { exact, lower }
    })
    .catch(() => null)
  cache.set(absDir, promise)
  return promise
}

async function resolveActualDiskPath(repo: string, relPath: string, dirCache: Map<string, Promise<DirSnapshot | null>>): Promise<{ diskPath: string; changed: boolean } | null> {
  const segments = relPath.split('/').filter(Boolean)
  if (segments.length === 0) return null
  let curAbs = repo
  const actualSegments: string[] = []
  let changed = false

  for (const seg of segments) {
    const snap = await readDirSnapshot(curAbs, dirCache)
    if (!snap) return null
    if (snap.exact.has(seg)) {
      actualSegments.push(seg)
      curAbs = path.join(curAbs, seg)
    } else {
      const actual = snap.lower.get(seg.toLowerCase())
      if (!actual) return null
      actualSegments.push(actual)
      changed = true
      curAbs = path.join(curAbs, actual)
    }
  }

  return { diskPath: actualSegments.join('/'), changed }
}

/**
 * Inspects `.git/index` against the actual working-tree directory entries on disk
 * to catch:
 * 1) Silent case-only renames on case-insensitive filesystems (macOS APFS/HFS+)
 * 2) Duplicate case-colliding paths tracked simultaneously in the index
 */
export async function inspectLocalCaseIssues(repo: string): Promise<GitCaseAudit> {
  const [coreIgnoreCase, indexPaths] = await Promise.all([readCoreIgnoreCase(repo), readIndexPaths(repo)])
  if (indexPaths.length === 0) {
    return { coreIgnoreCase, issues: [] }
  }

  const indexSet = new Set(indexPaths)
  const dirCache = new Map<string, Promise<DirSnapshot | null>>()
  const issues: GitCaseIssue[] = []
  const collidedPaths = new Set<string>()

  // 1. Detect duplicate case collisions already present in the index
  const collisionGroups = findCaseCollisions(indexPaths)
  for (const group of collisionGroups) {
    for (const p of group) collidedPaths.add(p)
    let diskMatch = ''
    for (const candidate of group) {
      const resolved = await resolveActualDiskPath(repo, candidate, dirCache)
      if (resolved && !resolved.changed) {
        diskMatch = resolved.diskPath
        break
      }
      if (resolved && resolved.diskPath && !diskMatch) {
        diskMatch = resolved.diskPath
      }
    }
    const sorted = [...group].sort()
    const newPath = diskMatch || sorted[sorted.length - 1]
    const oldPath = sorted.find((p) => p !== newPath) || sorted[0]
    issues.push({
      kind: 'collision',
      oldPath,
      newPath,
      paths: sorted,
      staged: true,
    })
  }

  // 2. Detect tracked index paths whose actual directory entry casing on disk differs
  for (const idxPath of indexPaths) {
    if (collidedPaths.has(idxPath)) continue
    const resolved = await resolveActualDiskPath(repo, idxPath, dirCache)
    if (!resolved || !resolved.changed) continue
    if (indexSet.has(resolved.diskPath)) continue
    issues.push({
      kind: 'rename',
      oldPath: idxPath,
      newPath: resolved.diskPath,
      paths: [idxPath, resolved.diskPath],
      staged: false,
    })
  }

  return { coreIgnoreCase, issues }
}

/**
 * Merges detected local disk/index case issues into `GitFileChange[]` parsed from `git status --porcelain`.
 * Surfaces invisible macOS case-only renames as `R` entries and tags any index collisions.
 */
export function mergeLocalCaseIssuesIntoChanges(changed: GitFileChange[], audit: GitCaseAudit): { files: GitFileChange[]; caseIssues: GitCaseIssue[] } {
  const next = changed.map((item) => ({ ...item }))

  for (const issue of audit.issues) {
    if (issue.kind === 'rename') {
      const idxByNew = next.findIndex((f) => f.path === issue.newPath)
      const idxByOld = next.findIndex((f) => f.path === issue.oldPath)

      if (idxByNew >= 0) {
        const existing = next[idxByNew]
        next[idxByNew] = {
          ...existing,
          status: idxByOld >= 0 || isCaseOnlyPathChange(existing.oldPath, existing.path) ? 'R' : existing.status,
          oldPath: existing.oldPath || issue.oldPath,
          caseIssue: 'rename',
        }
        // If `core.ignorecase=false` emitted `?? newPath` while oldPath is clean/deleted
        if (idxByOld >= 0 && !next[idxByOld].staged && next[idxByOld].status === 'D') {
          next.splice(idxByOld, 1)
          next[idxByNew > idxByOld ? idxByNew - 1 : idxByNew] = {
            ...next[idxByNew > idxByOld ? idxByNew - 1 : idxByNew],
            status: 'R',
            oldPath: issue.oldPath,
            staged: false,
            unstaged: true,
            caseIssue: 'rename',
          }
        }
        continue
      }

      if (idxByOld >= 0) {
        const oldEntry = next[idxByOld]
        if (!oldEntry.staged && oldEntry.status !== 'D') {
          // Git folded the case-modified disk file under oldPath; surface real disk casing
          next[idxByOld] = {
            ...oldEntry,
            status: 'R',
            path: issue.newPath,
            oldPath: issue.oldPath,
            staged: false,
            unstaged: true,
            caseIssue: 'rename',
          }
          continue
        }
      }

      next.push({
        status: 'R',
        path: issue.newPath,
        oldPath: issue.oldPath,
        staged: false,
        unstaged: true,
        caseIssue: 'rename',
      })
    } else if (issue.kind === 'collision') {
      for (const p of issue.paths) {
        const idx = next.findIndex((f) => f.path === p)
        if (idx >= 0) {
          next[idx] = { ...next[idx], caseIssue: 'collision' }
        } else {
          next.push({
            status: 'M',
            path: p,
            oldPath: '',
            staged: true,
            unstaged: false,
            caseIssue: 'collision',
          })
        }
      }
    }
  }

  // Tag any staged case renames already reported natively by git status (e.g. `R Foo.tsx -> foo.tsx`)
  const mergedIssues = [...audit.issues]
  const seenKeys = new Set(mergedIssues.map((i) => `${i.kind}:${i.newPath.toLowerCase()}`))
  const fromStatus = detectCaseIssuesInFileChanges(next)
  for (const item of fromStatus) {
    const key = `${item.kind}:${item.newPath.toLowerCase()}`
    if (!seenKeys.has(key)) {
      seenKeys.add(key)
      mergedIssues.push(item)
    }
    for (let i = 0; i < next.length; i += 1) {
      if (item.paths.includes(next[i].path)) {
        next[i] = { ...next[i], caseIssue: item.kind }
      }
    }
  }

  next.sort((a, b) => a.path.localeCompare(b.path))
  return { files: next, caseIssues: mergedIssues }
}

/**
 * Stages a case-only rename safely on case-insensitive filesystems by removing the old-case
 * index entry and re-adding the exact disk casing with `core.ignorecase=false`.
 */
export async function stageLocalCaseRename(repo: string, oldPath: string, newPath: string): Promise<void> {
  // Always match index paths case-sensitively so core.ignorecase=true never deletes a surviving entry.
  await runGitWithConfig(repo, ['-c', 'core.ignorecase=false'], ['rm', '--cached', '--ignore-unmatch', '--', oldPath])
  const absNew = path.join(repo, newPath)
  const exists = await lstat(absNew)
    .then(() => true)
    .catch(() => false)
  if (exists) {
    await runGitWithConfig(repo, ['-c', 'core.ignorecase=false'], ['add', '--', newPath])
  }
}

/**
 * Fixes matching disk case-only renames and clears stale colliding index entries.
 * Returns the number of fixed issues.
 */
export async function applyLocalCaseStageFixes(repo: string, targetPaths?: string[]): Promise<{ fixedCount: number; issues: GitCaseIssue[] }> {
  const audit = await inspectLocalCaseIssues(repo)
  const filterSet = targetPaths && targetPaths.length > 0 ? new Set(targetPaths.map((p) => p.toLowerCase())) : null
  let fixedCount = 0

  for (const issue of audit.issues) {
    if (filterSet && !issue.paths.some((p) => filterSet.has(p.toLowerCase()))) {
      continue
    }

    if (issue.kind === 'rename') {
      await stageLocalCaseRename(repo, issue.oldPath, issue.newPath)
      fixedCount += 1
    } else if (issue.kind === 'collision') {
      const stalePaths = issue.paths.filter((p) => p !== issue.newPath)
      for (const stale of stalePaths) {
        await runGitWithConfig(repo, ['-c', 'core.ignorecase=false'], ['rm', '--cached', '--ignore-unmatch', '--', stale])
      }
      const absNew = path.join(repo, issue.newPath)
      const exists = await lstat(absNew)
        .then(() => true)
        .catch(() => false)
      if (exists) {
        await runGitWithConfig(repo, ['-c', 'core.ignorecase=false'], ['add', '--', issue.newPath])
      }
      fixedCount += 1
    }
  }

  return { fixedCount, issues: audit.issues }
}

/**
 * Unstages paths including any staged case-only rename counterpart (`R oldPath -> newPath` or collisions)
 * using `core.ignorecase=false` so the index cleanly reverts to HEAD casing.
 */
export async function unstageLocalCasePaths(repo: string, files: string[]): Promise<boolean> {
  if (files.length === 0) return false
  const [cachedRaw, audit] = await Promise.all([runGitLocal(repo, ['diff', '--cached', '--name-status', '-z']).catch(() => ''), inspectLocalCaseIssues(repo)])
  const fileLowerSet = new Set(files.map((f) => f.toLowerCase()))
  const expanded = new Set<string>(files)
  let hasCaseMatch = false

  // Parse NUL-delimited `diff --cached --name-status -z` for `R<score>\0<old>\0<new>\0`
  const tokens = cachedRaw.split('\0')
  for (let i = 0; i < tokens.length; i += 1) {
    const status = tokens[i]
    if (!status) continue
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldP = tokens[i + 1] || ''
      const newP = tokens[i + 2] || ''
      i += 2
      if (oldP && newP && isCaseOnlyPathChange(oldP, newP) && (fileLowerSet.has(oldP.toLowerCase()) || fileLowerSet.has(newP.toLowerCase()))) {
        expanded.add(oldP)
        expanded.add(newP)
        hasCaseMatch = true
      }
    } else {
      const p = tokens[i + 1] || ''
      i += 1
      if (p && fileLowerSet.has(p.toLowerCase()) && expanded.has(p) === false) {
        expanded.add(p)
      }
    }
  }

  for (const issue of audit.issues) {
    if (issue.paths.some((p) => fileLowerSet.has(p.toLowerCase()))) {
      for (const p of issue.paths) expanded.add(p)
      hasCaseMatch = true
    }
  }

  if (!hasCaseMatch) return false
  await runGitWithConfig(repo, ['-c', 'core.ignorecase=false'], ['reset', 'HEAD', '--', ...expanded])
  return true
}

/**
 * Restores a file's original case on disk using a two-step temporary rename so POSIX/APFS/HFS+
 * never skips the directory entry update.
 */
export async function restoreDiskCaseRename(repo: string, oldPath: string, newPath: string): Promise<boolean> {
  if (!isCaseOnlyPathChange(oldPath, newPath)) return false
  const oldSegs = oldPath.split('/').filter(Boolean)
  const newSegs = newPath.split('/').filter(Boolean)
  if (oldSegs.length !== newSegs.length) return false

  let changed = false
  let currentRelPrefix = ''
  for (let i = 0; i < oldSegs.length; i += 1) {
    const oldSeg = oldSegs[i]
    const newSeg = newSegs[i]
    const fromRel = currentRelPrefix ? `${currentRelPrefix}/${newSeg}` : newSeg
    const toRel = currentRelPrefix ? `${currentRelPrefix}/${oldSeg}` : oldSeg
    if (oldSeg !== newSeg) {
      const absFrom = path.join(repo, fromRel)
      const absTo = path.join(repo, toRel)
      const absTmp = path.join(path.dirname(absFrom), `.ygg_case_tmp_${Date.now()}_${i}`)
      try {
        await rename(absFrom, absTmp)
        await rename(absTmp, absTo)
        changed = true
      } catch {
        // Attempt rollback if temp file remained
        await rename(absTmp, absFrom).catch(() => {})
      }
    }
    currentRelPrefix = toRel
  }
  return changed
}
