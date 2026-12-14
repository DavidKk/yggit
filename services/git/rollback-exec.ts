import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { ROOT_PATH } from '@/constants/paths'
import type { ExecuteRollbackInput, ExecuteRollbackResult, RollbackSessionState } from '@/lib/git/rollback-types'
import { runLocalGit, runLocalGitWithInput } from '@/services/git/local-auth'
import { sanitizeRevisionArg } from '@/services/git/merge-perspective'
import { resolveGitRepo } from '@/services/git/read'
import { withLocalRepoWriteLock } from '@/services/git/repo-lock'

const SESSIONS_DIR = path.join(ROOT_PATH, 'data', 'rollback-sessions')

function sessionFilePath(repo: string): string {
  const id = createHash('sha1').update(repo).digest('hex').slice(0, 16)
  return path.join(SESSIONS_DIR, `${id}.json`)
}

export function readRollbackSession(repo: string): RollbackSessionState | null {
  try {
    const file = sessionFilePath(repo)
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as RollbackSessionState
    if (!parsed || typeof parsed !== 'object' || !parsed.id) return null
    return parsed
  } catch {
    return null
  }
}

function writeRollbackSession(repo: string, session: RollbackSessionState | null): void {
  try {
    const file = sessionFilePath(repo)
    if (!session) {
      if (fs.existsSync(file)) fs.unlinkSync(file)
      return
    }
    fs.mkdirSync(SESSIONS_DIR, { recursive: true })
    fs.writeFileSync(file, JSON.stringify(session, null, 2), 'utf8')
  } catch {
    // Ignore persistence failures softly
  }
}

function sanitizeBranchPart(raw: string): string {
  return (
    raw
      .replace(/^refs\/(heads|remotes)\//, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'branch'
  )
}

async function listUnmergedConflictFiles(dir: string): Promise<string[]> {
  const { stdout } = await runLocalGit(dir, ['diff', '--name-only', '--diff-filter=U']).catch(() => ({ stdout: '', stderr: '' }))
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

async function hasGitInProgressState(dir: string): Promise<{ revertHead: boolean; cherryPickHead: boolean; mergeHead: boolean }> {
  const check = async (name: string) =>
    runLocalGit(dir, ['rev-parse', '--verify', name])
      .then(() => true)
      .catch(() => false)
  const [revertHead, cherryPickHead, mergeHead] = await Promise.all([check('REVERT_HEAD'), check('CHERRY_PICK_HEAD'), check('MERGE_HEAD')])
  return { revertHead, cherryPickHead, mergeHead }
}

async function cleanupWorktreeAndTempBranch(repo: string, worktreePath?: string, branchToDelete?: string): Promise<void> {
  if (worktreePath) {
    await runLocalGit(repo, ['worktree', 'remove', '--force', worktreePath]).catch(() => undefined)
    if (fs.existsSync(worktreePath)) {
      fs.rmSync(worktreePath, { recursive: true, force: true })
    }
    await runLocalGit(repo, ['worktree', 'prune']).catch(() => undefined)
  }
  if (branchToDelete) {
    await runLocalGit(repo, ['branch', '-D', branchToDelete]).catch(() => undefined)
  }
}

async function finalizeCherryPickRebuild(repo: string, session: RollbackSessionState): Promise<ExecuteRollbackResult> {
  const workDir = session.worktreePath || repo
  const workBranch = session.workBranch || ''
  if (session.exportMode === 'tree_sync_branch' && workBranch) {
    const { stdout: treeOut } = await runLocalGit(workDir, ['rev-parse', `${workBranch}^{tree}`])
    const treeHash = treeOut.trim()
    await cleanupWorktreeAndTempBranch(repo, session.worktreePath)
    const { stdout: syncedCommitOut } = await runLocalGit(repo, [
      'commit-tree',
      treeHash,
      '-p',
      session.originalHeadOid,
      '-m',
      `rollback: clean tree rebuild without ${session.targetHash.slice(0, 7)}`,
    ])
    const syncSha = syncedCommitOut.trim()
    await runLocalGit(repo, ['branch', '-f', workBranch, syncSha])
    writeRollbackSession(repo, null)
    return {
      ok: true,
      createdBranch: workBranch,
      commitHash: syncSha,
      message: `Prepared clean tree-sync PR branch ${workBranch}`,
    }
  }

  const { stdout: headOut } = await runLocalGit(workDir, ['rev-parse', 'HEAD'])
  await cleanupWorktreeAndTempBranch(repo, session.worktreePath)
  writeRollbackSession(repo, null)
  return {
    ok: true,
    createdBranch: workBranch || undefined,
    commitHash: headOut.trim(),
    message: workBranch ? `Created rebuilt branch ${workBranch}` : 'Rebuilt commits completed',
  }
}

async function runCherryPickQueueFromCurrent(repo: string, session: RollbackSessionState): Promise<ExecuteRollbackResult> {
  const workDir = session.worktreePath || repo
  const remaining = session.queue.filter((hash) => !session.completedHashes.includes(hash))

  for (const hash of remaining) {
    session.currentHash = hash
    session.status = 'running'
    session.updatedAt = Date.now()
    writeRollbackSession(repo, session)

    const { stdout: parentsRaw } = await runLocalGit(workDir, ['rev-list', '--parents', '-n', '1', hash])
    const isMerge = parentsRaw.trim().split(/\s+/).length > 2
    const args = isMerge ? ['cherry-pick', '-m', '1', '--allow-empty', hash] : ['cherry-pick', '--allow-empty', hash]

    try {
      await runLocalGit(workDir, args)
      session.completedHashes.push(hash)
      session.currentHash = undefined
      session.updatedAt = Date.now()
      writeRollbackSession(repo, session)
    } catch (err) {
      const conflictFiles = await listUnmergedConflictFiles(workDir)
      if (conflictFiles.length > 0) {
        session.status = 'paused_conflict'
        session.conflictFiles = conflictFiles
        session.updatedAt = Date.now()
        writeRollbackSession(repo, session)
        return {
          ok: false,
          paused: true,
          conflictFiles,
          session,
          message: `Cherry-pick conflict on ${hash.slice(0, 7)} (${session.completedHashes.length + 1}/${session.queue.length})`,
        }
      }
      await cleanupWorktreeAndTempBranch(repo, session.worktreePath, session.workBranch)
      writeRollbackSession(repo, null)
      throw err
    }
  }

  return finalizeCherryPickRebuild(repo, session)
}

/** Get the active paused/running rollback session for a repository if one exists. */
export async function getActiveRollbackSession(repoInput: string): Promise<RollbackSessionState | null> {
  const repo = await resolveGitRepo(repoInput)
  return readRollbackSession(repo)
}

/** Execute, resume, or abort a multi-strategy safe rollback operation under repository write lock. */
export async function executeRollbackStrategy(input: ExecuteRollbackInput): Promise<ExecuteRollbackResult> {
  const repo = await resolveGitRepo(input.repo)
  return withLocalRepoWriteLock(repo, async () => {
    const action = input.action || 'start'

    if (action === 'abort') {
      const session = readRollbackSession(repo)
      const state = await hasGitInProgressState(repo)
      if (state.revertHead) await runLocalGit(repo, ['revert', '--abort']).catch(() => undefined)
      if (state.cherryPickHead) await runLocalGit(repo, ['cherry-pick', '--abort']).catch(() => undefined)
      if (session) {
        await cleanupWorktreeAndTempBranch(repo, session.worktreePath, session.workBranch)
      }
      writeRollbackSession(repo, null)
      return { ok: true, message: 'Aborted rollback session and cleaned temporary state' }
    }

    if (action === 'continue') {
      const session = readRollbackSession(repo)
      if (!session) throw new Error('No active rollback session found to continue')
      const workDir = session.worktreePath || repo
      const unresolved = await listUnmergedConflictFiles(workDir)
      if (unresolved.length > 0) {
        return {
          ok: false,
          paused: true,
          conflictFiles: unresolved,
          session,
          message: `Resolve ${unresolved.length} conflicted file(s) before continuing`,
        }
      }

      const inProgress = await hasGitInProgressState(workDir)
      if (session.strategy === 'cherry_pick_rebuild') {
        if (inProgress.cherryPickHead) {
          await runLocalGit(workDir, ['-c', 'core.editor=true', 'cherry-pick', '--continue'])
        }
        if (session.currentHash && !session.completedHashes.includes(session.currentHash)) {
          session.completedHashes.push(session.currentHash)
          session.currentHash = undefined
        }
        return runCherryPickQueueFromCurrent(repo, session)
      }

      if (inProgress.revertHead) {
        await runLocalGit(workDir, ['-c', 'core.editor=true', 'revert', '--continue'])
      }
      const { stdout: revHead } = await runLocalGit(workDir, ['rev-parse', 'HEAD'])
      if (session.worktreePath) {
        await cleanupWorktreeAndTempBranch(repo, session.worktreePath)
      }
      writeRollbackSession(repo, null)
      return {
        ok: true,
        createdBranch: session.workBranch,
        commitHash: revHead.trim(),
        message: session.workBranch ? `Completed revert on branch ${session.workBranch}` : 'Completed safe revert commit',
      }
    }

    const activeState = await hasGitInProgressState(repo)
    if (activeState.revertHead || activeState.cherryPickHead || activeState.mergeHead) {
      throw new Error('Repository has an unfinished merge/revert/cherry-pick state. Finish or abort it first.')
    }

    const cleanHash = sanitizeRevisionArg(input.hash || '')
    const { stdout: targetOut } = await runLocalGit(repo, ['rev-parse', '--verify', `${cleanHash}^{commit}`])
    const targetHash = targetOut.trim()
    const { stdout: branchRaw } = await runLocalGit(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const sourceBranch = branchRaw.trim() || 'HEAD'
    const { stdout: headOut } = await runLocalGit(repo, ['rev-parse', 'HEAD'])
    const originalHeadOid = headOut.trim()
    const onCurrentBranch = await runLocalGit(repo, ['merge-base', '--is-ancestor', targetHash, 'HEAD'])
      .then(() => true)
      .catch(() => false)
    if (!onCurrentBranch) {
      throw new Error(`Commit ${targetHash.slice(0, 7)} is not on the current checked-out branch (${sourceBranch}). Switch to a branch containing this commit first.`)
    }
    const { stdout: parentsRaw } = await runLocalGit(repo, ['rev-list', '--parents', '-n', '1', targetHash])
    const parents = parentsRaw.trim().split(/\s+/).filter(Boolean).slice(1)
    const isMerge = parents.length > 1
    const strategy = input.strategy || 'safe_revert'

    if (strategy === 'local_reset') {
      if (!parents[0]) throw new Error('Cannot reset before the initial root commit')
      const mode = input.resetMode === 'soft' ? 'soft' : 'mixed'
      await runLocalGit(repo, ['reset', mode === 'soft' ? '--soft' : '--mixed', parents[0]])
      return { ok: true, commitHash: parents[0], message: `Reset branch (${mode}) to ${parents[0].slice(0, 7)}` }
    }

    if (strategy === 'file_3way_revert') {
      if (!parents[0]) throw new Error('Cannot extract reverse patch for the initial root commit')
      const files = (input.files || []).map((f) => f.trim()).filter((f) => Boolean(f) && !f.includes('\0') && !f.startsWith('-'))
      if (files.length === 0) throw new Error('Select at least one file for file-level 3-way revert')
      const { stdout: reversePatch } = await runLocalGit(repo, ['diff', '--binary', targetHash, parents[0], '--', ...files])
      if (!reversePatch.trim()) {
        return { ok: true, message: 'Selected files had no reversible changes in target commit' }
      }
      const patchInput = reversePatch.endsWith('\n') ? reversePatch : `${reversePatch}\n`
      await runLocalGitWithInput(repo, ['apply', '--3way', '--index', '-'], patchInput)
      return { ok: true, message: `Applied 3-way reverse patch for ${files.length} file(s) into staging area` }
    }

    if (strategy === 'safe_revert') {
      const args = isMerge ? ['revert', '--no-edit', '-m', '1', targetHash] : ['revert', '--no-edit', targetHash]
      try {
        await runLocalGit(repo, args)
        const { stdout: newHead } = await runLocalGit(repo, ['rev-parse', 'HEAD'])
        return { ok: true, commitHash: newHead.trim(), message: `Created revert commit for ${targetHash.slice(0, 7)}` }
      } catch (err) {
        const conflictFiles = await listUnmergedConflictFiles(repo)
        if (conflictFiles.length > 0) {
          const session: RollbackSessionState = {
            id: randomUUID(),
            repo,
            strategy: 'safe_revert',
            targetHash,
            sourceBranch,
            originalHeadOid,
            queue: [targetHash],
            completedHashes: [],
            currentHash: targetHash,
            status: 'paused_conflict',
            conflictFiles,
            updatedAt: Date.now(),
          }
          writeRollbackSession(repo, session)
          return {
            ok: false,
            paused: true,
            conflictFiles,
            session,
            message: `Revert hit conflicts in ${conflictFiles.length} file(s)`,
          }
        }
        throw err
      }
    }

    if (strategy === 'isolated_revert_mr') {
      const workBranch = `revert/${sanitizeBranchPart(sourceBranch)}-${targetHash.slice(0, 7)}-${Date.now().toString(36).slice(-4)}`
      const worktreePath = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-revert-wt-'))
      await runLocalGit(repo, ['worktree', 'add', '-b', workBranch, worktreePath, originalHeadOid])
      const args = isMerge ? ['revert', '--no-edit', '-m', '1', targetHash] : ['revert', '--no-edit', targetHash]
      try {
        await runLocalGit(worktreePath, args)
        const { stdout: newHead } = await runLocalGit(worktreePath, ['rev-parse', 'HEAD'])
        await cleanupWorktreeAndTempBranch(repo, worktreePath)
        return {
          ok: true,
          createdBranch: workBranch,
          commitHash: newHead.trim(),
          message: `Created isolated revert branch ${workBranch}`,
        }
      } catch (err) {
        const conflictFiles = await listUnmergedConflictFiles(worktreePath)
        if (conflictFiles.length > 0) {
          const session: RollbackSessionState = {
            id: randomUUID(),
            repo,
            strategy: 'isolated_revert_mr',
            targetHash,
            sourceBranch,
            originalHeadOid,
            workBranch,
            worktreePath,
            queue: [targetHash],
            completedHashes: [],
            currentHash: targetHash,
            status: 'paused_conflict',
            conflictFiles,
            updatedAt: Date.now(),
          }
          writeRollbackSession(repo, session)
          return {
            ok: false,
            paused: true,
            conflictFiles,
            session,
            message: `Isolated revert branch ${workBranch} hit conflicts in ${conflictFiles.length} file(s)`,
          }
        }
        await cleanupWorktreeAndTempBranch(repo, worktreePath, workBranch)
        throw err
      }
    }

    // cherry_pick_rebuild
    if (!parents[0]) throw new Error('Cannot rebuild from before the initial root commit')
    const baseRef = input.baseRef ? sanitizeRevisionArg(input.baseRef) : parents[0]
    const queue = (input.includeCommits || []).map((h) => sanitizeRevisionArg(h)).filter(Boolean)
    const exportMode = input.exportMode === 'tree_sync_branch' ? 'tree_sync_branch' : 'new_branch'
    const prefix = exportMode === 'tree_sync_branch' ? 'rollback' : 'rebuild'
    const workBranch = `${prefix}/${sanitizeBranchPart(sourceBranch)}-${targetHash.slice(0, 7)}-${Date.now().toString(36).slice(-4)}`
    const worktreePath = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-rebuild-wt-'))
    await runLocalGit(repo, ['worktree', 'add', '-b', workBranch, worktreePath, baseRef])

    const session: RollbackSessionState = {
      id: randomUUID(),
      repo,
      strategy: 'cherry_pick_rebuild',
      targetHash,
      sourceBranch,
      originalHeadOid,
      workBranch,
      worktreePath,
      exportMode,
      queue,
      completedHashes: [],
      status: 'running',
      updatedAt: Date.now(),
    }
    writeRollbackSession(repo, session)
    return runCherryPickQueueFromCurrent(repo, session)
  })
}
