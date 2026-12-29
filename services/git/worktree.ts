import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { parseGitWorktrees } from '@/lib/git/parse'

import { canonicalRepoPathKey, resolveMainWorktreePath } from './discover'
import { git, gitOptional, resolveGitRepo } from './read'
import { withLocalRepoWriteLock } from './repo-lock'

const execFileAsync = promisify(execFile)
/** Worktree deletion can remove large `node_modules` or build artifacts; avoid the 15s read timeout killing it mid-delete. */
const WORKTREE_REMOVE_TIMEOUT_MS = 120_000

async function resolveCommonGitTarget(repoInput: string): Promise<string> {
  const repo = await resolveGitRepo(repoInput)
  return resolveMainWorktreePath(repo) || repo
}

/**
 * Re-link a moved/renamed linked worktree directory back to its existing admin entry in this repository.
 */
export async function gitRepairWorktree(repoInput: string, oldPathInput: string, newPathInput: string): Promise<{ ok: boolean; message: string; path: string }> {
  const repo = await resolveCommonGitTarget(repoInput)
  return withLocalRepoWriteLock(repo, async () => {
    const newPath = path.resolve(newPathInput.trim())
    if (!newPath) {
      throw new Error('New worktree path is required')
    }

    let stat: fs.Stats
    try {
      stat = fs.statSync(newPath)
    } catch {
      throw new Error(`Directory not found: ${newPath}`)
    }
    if (!stat.isDirectory()) {
      throw new Error(`Selected path is not a directory: ${newPath}`)
    }

    const dotGitPath = path.join(newPath, '.git')
    let dotGitStat: fs.Stats
    try {
      dotGitStat = fs.lstatSync(dotGitPath)
    } catch {
      throw new Error(`Selected folder is not a linked Git worktree: ${newPath}`)
    }
    if (!dotGitStat.isFile()) {
      throw new Error(`Selected folder is not a linked worktree (.git file expected): ${newPath}`)
    }

    const gitFileContent = fs.readFileSync(dotGitPath, 'utf8')
    const match = /^gitdir:\s*(.+)$/m.exec(gitFileContent)
    if (!match?.[1]) {
      throw new Error(`Invalid .git link file in: ${newPath}`)
    }
    const linkedGitDir = path.resolve(newPath, match[1].trim())
    if (canonicalRepoPathKey(resolveMainWorktreePath(newPath)) !== canonicalRepoPathKey(repo)) {
      throw new Error(`Selected worktree belongs to another repository: ${newPath}`)
    }

    const trimmedOld = oldPathInput.trim()
    if (trimmedOld) {
      try {
        const recordedGitdirFile = fs.readFileSync(path.join(linkedGitDir, 'gitdir'), 'utf8').trim()
        const recordedWorktreeRoot = recordedGitdirFile ? path.dirname(path.resolve(linkedGitDir, recordedGitdirFile)) : ''
        if (recordedWorktreeRoot && canonicalRepoPathKey(recordedWorktreeRoot) !== canonicalRepoPathKey(trimmedOld)) {
          throw new Error(`Selected folder belongs to a different worktree (${recordedWorktreeRoot})`)
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Selected folder belongs to')) {
          throw err
        }
      }
    }

    await git(repo, ['worktree', 'repair', '--', newPath])

    const worktreeText = await gitOptional(repo, ['worktree', 'list', '--porcelain'])
    const newKey = canonicalRepoPathKey(newPath)
    const repairedEntry = parseGitWorktrees(worktreeText).find((entry) => canonicalRepoPathKey(entry.path) === newKey)
    if (!repairedEntry || repairedEntry.prunable) {
      throw new Error(`Failed to re-link worktree to: ${newPath}`)
    }

    return { ok: true, message: `Repaired worktree path: ${repairedEntry.path}`, path: repairedEntry.path }
  })
}

/**
 * Remove a linked worktree entry. By default rejects active (`!prunable`) worktrees
 * unless `options.allowActive` is set for merged/abandoned worktree cleanup.
 */
export async function gitRemoveWorktree(
  repoInput: string,
  worktreePathInput: string,
  options?: { allowActive?: boolean; force?: boolean }
): Promise<{ ok: boolean; message: string }> {
  const repo = await resolveCommonGitTarget(repoInput)
  return withLocalRepoWriteLock(repo, async () => {
    const targetPath = worktreePathInput.trim()
    if (!targetPath) {
      throw new Error('Worktree path is required')
    }

    const worktreeText = await gitOptional(repo, ['worktree', 'list', '--porcelain'])
    const targetKey = canonicalRepoPathKey(targetPath)
    const entry = parseGitWorktrees(worktreeText).find((item) => item.path === targetPath || canonicalRepoPathKey(item.path) === targetKey)
    if (!entry) {
      throw new Error(`Worktree not found: ${targetPath}`)
    }
    if (entry.bare || canonicalRepoPathKey(entry.path) === canonicalRepoPathKey(repo)) {
      throw new Error(`Refusing to remove main or bare repository worktree: ${entry.path}`)
    }
    if (!entry.prunable && !options?.allowActive) {
      throw new Error(`Refusing to remove active worktree via missing-worktree cleanup: ${entry.path}`)
    }

    const shouldForce = Boolean(entry.prunable || options?.force)
    const args = ['worktree', 'remove', ...(shouldForce ? ['--force'] : []), ...(entry.locked && shouldForce ? ['--force'] : []), '--', entry.path]
    try {
      await execFileAsync('git', ['-C', repo, ...args], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: WORKTREE_REMOVE_TIMEOUT_MS,
      })
    } catch (err) {
      const execErr = err as { killed?: boolean; signal?: string; stderr?: string; stdout?: string; message?: string }
      if (execErr.killed || execErr.signal === 'SIGTERM') {
        throw new Error(
          `Timed out removing worktree "${entry.path}" after ${Math.round(WORKTREE_REMOVE_TIMEOUT_MS / 1000)}s. Close processes locking node_modules/build and retry.`
        )
      }
      const detail = execErr.stderr?.trim() || execErr.stdout?.trim() || execErr.message || `Failed to remove worktree: ${entry.path}`
      throw new Error(detail)
    }
    return { ok: true, message: `Removed ${entry.prunable ? 'missing ' : ''}worktree: ${entry.path}` }
  })
}

/**
 * Prune missing (`prunable`) worktree registrations in the repository.
 * When `selectedPaths` is provided as a subset, removes only those selected entries without touching others.
 */
export async function gitPruneWorktrees(repoInput: string, selectedPaths?: string[]): Promise<{ ok: boolean; message: string; count: number }> {
  const repo = await resolveCommonGitTarget(repoInput)
  return withLocalRepoWriteLock(repo, async () => {
    const beforeText = await gitOptional(repo, ['worktree', 'list', '--porcelain'])
    const missingEntries = parseGitWorktrees(beforeText).filter((entry) => entry.prunable && !entry.bare)
    const beforeMissing = missingEntries.length

    if (selectedPaths !== undefined) {
      const cleaned = [...new Set(selectedPaths.map((item) => item.trim()).filter(Boolean))]
      if (cleaned.length === 0) {
        return { ok: true, message: 'Pruned 0 missing worktree(s)', count: 0 }
      }
      const selectedKeys = new Set(cleaned.map((item) => canonicalRepoPathKey(item)))
      const targets = missingEntries.filter((entry) => selectedKeys.has(canonicalRepoPathKey(entry.path)))
      if (targets.length === 0) {
        return { ok: true, message: 'Pruned 0 missing worktree(s)', count: 0 }
      }
      if (targets.length < missingEntries.length) {
        for (const entry of targets) {
          const args = ['worktree', 'remove', '--force', ...(entry.locked ? ['--force'] : []), '--', entry.path]
          await git(repo, args)
        }
        return { ok: true, message: `Pruned ${targets.length} missing worktree(s)`, count: targets.length }
      }
    }

    await git(repo, ['worktree', 'prune'])

    const afterText = await gitOptional(repo, ['worktree', 'list', '--porcelain'])
    const afterMissing = parseGitWorktrees(afterText).filter((entry) => entry.prunable && !entry.bare).length
    const prunedCount = Math.max(0, beforeMissing - afterMissing)

    return { ok: true, message: `Pruned ${prunedCount} missing worktree(s)`, count: prunedCount }
  })
}
