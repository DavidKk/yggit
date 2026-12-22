import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { cleanGitMessage } from '@/lib/git/clean-git-message'
import type { GitStashOptions } from '@/lib/git/driver/types'
import { parseGitWorktrees } from '@/lib/git/parse'
import { formatSensitiveFindingsSummary, SensitiveCommitError } from '@/lib/workdesk/sensitive-commit-guard'

import { applyLocalCaseStageFixes, inspectLocalCaseIssues, restoreDiskCaseRename, unstageLocalCasePaths } from './case-sensitivity'
import { runLocalGit, runLocalGitWithInput, runLocalRemoteGit } from './local-auth'
import { LocalRecoveryHttpError } from './local-permission'
import { resolveGitRepo } from './read'
import { withLocalRepoWriteLock } from './repo-lock'
import { inspectSensitiveCommitBeforeWrite } from './sensitive-scan'
import { gitFetch, gitPull, gitPush, gitSyncBranch } from './sync-operations'

const runGit = runLocalGit

async function withResolvedRepoLock<T>(repoInput: string, fn: (repo: string) => Promise<T>): Promise<T> {
  const repo = await resolveGitRepo(repoInput)
  return withLocalRepoWriteLock(repo, () => fn(repo))
}

export { gitFetch, gitPull, gitPush, gitSyncBranch }

export async function gitCheckout(
  repoInput: string,
  branch: string,
  options?: { create?: boolean; startPoint?: string; track?: boolean }
): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args: string[] = ['checkout']
    if (options?.create) {
      args.push('-b', branch)
      if (options.startPoint) {
        // Avoid auto-binding a new local feature branch to origin/master (git branch.autoSetupMerge)
        args.splice(1, 0, '--no-track')
        args.push(options.startPoint)
      }
    } else if (options?.track) {
      args.push('--track', branch)
    } else {
      args.push(branch)
    }
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: stdout || stderr || `已切换到分支 ${branch}` }
  })
}

export async function gitCreateBranch(repoInput: string, branch: string, startPoint?: string, checkout = true): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args = checkout ? ['checkout', '-b', branch] : ['branch', branch]
    if (startPoint) {
      args.splice(1, 0, '--no-track')
      args.push(startPoint)
    }
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: stdout || stderr || (checkout ? `已创建并检出分支 ${branch}` : `已创建分支 ${branch}`) }
  })
}

export async function gitDeleteBranch(
  repoInput: string,
  branch: string,
  force = false,
  options?: { isRemote?: boolean; remote?: string; ephemeralCredentialId?: string }
): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    if (options?.isRemote) {
      const trimmed = branch.trim()
      const explicitRemote = options.remote?.trim()
      let remote = explicitRemote || ''
      let remoteBranch = trimmed
      if (explicitRemote) {
        remoteBranch = trimmed.startsWith(`${explicitRemote}/`) ? trimmed.slice(explicitRemote.length + 1) : trimmed
      } else {
        const slashIdx = trimmed.indexOf('/')
        if (slashIdx <= 0 || slashIdx >= trimmed.length - 1) {
          throw new Error(`Invalid remote branch "${branch}"`)
        }
        remote = trimmed.slice(0, slashIdx)
        remoteBranch = trimmed.slice(slashIdx + 1)
      }
      if (!remote || !remoteBranch) {
        throw new Error(`Invalid remote branch "${branch}"`)
      }
      const { stdout, stderr } = await runLocalRemoteGit({
        repo,
        args: ['push', remote, '--delete', remoteBranch],
        operation: 'delete_remote_branch',
        remoteName: remote,
        ephemeralCredentialId: options.ephemeralCredentialId,
      })
      return { ok: true, message: stdout || stderr || `已删除远程分支 ${remote}/${remoteBranch}` }
    }

    const args = ['branch', force ? '-D' : '-d', branch]
    try {
      const { stdout, stderr } = await runGit(repo, args)
      return { ok: true, message: stdout || stderr || `已删除分支 ${branch}` }
    } catch (err) {
      // Only auto-prune when a stale/missing linked worktree (`prunable`) still pins this branch.
      const worktreeOut = await runGit(repo, ['worktree', 'list', '--porcelain']).catch(() => ({ stdout: '', stderr: '' }))
      const hasPrunableOwner = parseGitWorktrees(worktreeOut.stdout).some((entry) => entry.prunable && entry.branch === branch)
      if (hasPrunableOwner) {
        await runGit(repo, ['worktree', 'prune']).catch(() => undefined)
        const { stdout, stderr } = await runGit(repo, args)
        return { ok: true, message: stdout || stderr || `已删除分支 ${branch}` }
      }
      throw err
    }
  })
}

export async function gitRenameBranch(repoInput: string, oldName: string, newName: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args = oldName ? ['branch', '-m', oldName, newName] : ['branch', '-m', newName]
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: stdout || stderr || `已重命名分支为 ${newName}` }
  })
}

export type InProgressConflictOp = 'merge' | 'rebase' | 'cherry-pick' | 'revert'

async function detectInProgressConflict(repo: string): Promise<InProgressConflictOp | null> {
  const { stdout } = await runGit(repo, ['rev-parse', '--git-dir']).catch(() => ({ stdout: '' }))
  const rawGitDir = stdout.trim()
  if (!rawGitDir) return null
  const gitDir = path.isAbsolute(rawGitDir) ? rawGitDir : path.resolve(repo, rawGitDir)
  const exists = (name: string) => fs.existsSync(path.join(gitDir, name))
  if (exists('MERGE_HEAD')) return 'merge'
  // Rely on rebase-merge/rebase-apply rather than REBASE_HEAD, which Git can leave behind after `rebase --continue`.
  if (exists('rebase-merge') || exists('rebase-apply')) return 'rebase'
  if (exists('CHERRY_PICK_HEAD')) return 'cherry-pick'
  if (exists('REVERT_HEAD')) return 'revert'
  return null
}

/** Detect any active merge, rebase, cherry-pick, or revert conflict state for a local repository. */
export async function gitInProgressConflict(repoInput: string): Promise<{ operation: InProgressConflictOp | null }> {
  const repo = await resolveGitRepo(repoInput)
  return { operation: await detectInProgressConflict(repo) }
}

/** Abort the active merge, rebase, cherry-pick, or revert conflict resolution in a local repository. */
export async function gitAbortConflict(repoInput: string): Promise<{ ok: boolean; message: string; operation?: InProgressConflictOp }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const operation = await detectInProgressConflict(repo)
    if (!operation) {
      return { ok: false, message: 'No in-progress merge, rebase, cherry-pick, or revert to abort' }
    }
    await runGit(repo, [operation, '--abort'])
    return { ok: true, message: `Aborted ${operation}`, operation }
  })
}

const CONFLICT_MESSAGE_RE = /\bCONFLICT\b|conflict|unmerged files|冲突|未合并的文件|未解决的冲突/i

async function isMergeConflictFailure(repo: string, msg: string): Promise<boolean> {
  if (CONFLICT_MESSAGE_RE.test(msg)) return true
  return (await detectInProgressConflict(repo)) !== null
}

export async function gitMergeBranch(repoInput: string, branch: string): Promise<{ ok: boolean; message: string; conflict?: boolean }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args = ['merge', branch]
    try {
      const { stdout, stderr } = await runGit(repo, args)
      return { ok: true, message: stdout || stderr || `Merged branch ${branch}`, conflict: false }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      if (await isMergeConflictFailure(repo, msg)) {
        return { ok: false, message: msg, conflict: true }
      }
      throw err
    }
  })
}

export async function gitRebaseBranch(
  repoInput: string,
  branch: string,
  options?: { abort?: boolean; continue?: boolean }
): Promise<{ ok: boolean; message: string; conflict?: boolean }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    if (options?.abort) {
      await runGit(repo, ['rebase', '--abort'])
      return { ok: true, message: 'Rebase aborted', conflict: false }
    }
    const args = options?.continue ? ['rebase', '--continue'] : ['rebase', branch]
    const okFallback = options?.continue ? 'Rebase continued' : `Rebased current branch onto ${branch}`
    try {
      const { stdout, stderr } = await runGit(repo, args)
      return { ok: true, message: stdout || stderr || okFallback, conflict: false }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      if (await isMergeConflictFailure(repo, msg)) {
        return { ok: false, message: msg, conflict: true }
      }
      throw err
    }
  })
}

export async function gitCherryPick(
  repoInput: string,
  hash: string,
  options?: { abort?: boolean; continue?: boolean }
): Promise<{ ok: boolean; message: string; conflict?: boolean }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    if (options?.abort) {
      await runGit(repo, ['cherry-pick', '--abort'])
      return { ok: true, message: 'Cherry-pick aborted', conflict: false }
    }
    const args = options?.continue ? ['cherry-pick', '--continue'] : ['cherry-pick', hash]
    const okFallback = options?.continue ? 'Cherry-pick continued' : `Cherry-picked ${hash.slice(0, 7)}`
    try {
      const { stdout, stderr } = await runGit(repo, args)
      return { ok: true, message: stdout || stderr || okFallback, conflict: false }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      if (await isMergeConflictFailure(repo, msg)) {
        return { ok: false, message: msg, conflict: true }
      }
      throw err
    }
  })
}

export async function gitStage(repoInput: string, files?: string[], all = false): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    if (all || !files || files.length === 0) {
      // Normalize case-only renames/collisions before `git add -A` so `core.ignorecase=true`
      // on case-sensitive filesystems (e.g. Linux CI) cannot delete the old entry and skip the new casing.
      await applyLocalCaseStageFixes(repo)
      await runGit(repo, ['add', '-A'])
      return { ok: true, message: '已暂存全部更改' }
    }

    const audit = await inspectLocalCaseIssues(repo)
    const casePathSet = new Set(audit.issues.flatMap((issue) => issue.paths.map((p) => p.toLowerCase())))
    const caseTargets: string[] = []
    const normalTargets: string[] = []
    for (const file of files) {
      if (casePathSet.has(file.toLowerCase())) {
        caseTargets.push(file)
      } else {
        normalTargets.push(file)
      }
    }

    if (normalTargets.length > 0) {
      await runGit(repo, ['add', '--', ...normalTargets])
    }
    if (caseTargets.length > 0) {
      await applyLocalCaseStageFixes(repo, caseTargets)
    }
    return { ok: true, message: `已暂存 ${files.length} 个文件` }
  })
}

export async function gitUnstage(repoInput: string, files?: string[], all = false): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    if (all || !files || files.length === 0) {
      await runGit(repo, ['reset', 'HEAD'])
      return { ok: true, message: '已取消全部暂存' }
    }

    const handledCase = await unstageLocalCasePaths(repo, files)
    if (!handledCase) {
      await runGit(repo, ['reset', 'HEAD', '--', ...files])
    }
    return { ok: true, message: `已取消暂存 ${files.length} 个文件` }
  })
}

export async function gitDiscard(repoInput: string, files?: string[], all = false): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const audit = await inspectLocalCaseIssues(repo).catch(() => ({ coreIgnoreCase: false, issues: [] }))
    const renames = audit.issues.filter((i) => i.kind === 'rename')

    if (all || !files || files.length === 0) {
      await runGit(repo, ['restore', '.']).catch(() => runGit(repo, ['checkout', '--', '.']).catch(() => null))
      await runGit(repo, ['clean', '-fd'])
      for (const renameIssue of renames) {
        await restoreDiskCaseRename(repo, renameIssue.oldPath, renameIssue.newPath)
      }
      return { ok: true, message: '已撤销所有未提交更改' }
    }

    const targetLower = new Set(files.map((f) => f.toLowerCase()))
    const matchedRenames = renames.filter((r) => targetLower.has(r.oldPath.toLowerCase()) || targetLower.has(r.newPath.toLowerCase()))
    const restoreTargets = [...new Set([...files, ...matchedRenames.map((r) => r.oldPath)])]

    // Restore tracked files, clean untracked files
    try {
      await runGit(repo, ['restore', '--', ...restoreTargets])
    } catch {
      await runGit(repo, ['checkout', '--', ...restoreTargets]).catch(() => null)
    }
    await runGit(repo, ['clean', '-fd', '--', ...files]).catch(() => null)
    for (const renameIssue of matchedRenames) {
      await restoreDiskCaseRename(repo, renameIssue.oldPath, renameIssue.newPath)
    }
    return { ok: true, message: `已撤销 ${files.length} 个文件的更改` }
  })
}

export type GitApplyPatchMode = 'stage' | 'unstage' | 'discard'

export async function gitApplyPatch(
  repoInput: string,
  patch: string,
  options: { mode: GitApplyPatchMode; scope?: 'unstaged' | 'staged'; filePath?: string }
): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const normalizedPatch = patch.endsWith('\n') ? patch : `${patch}\n`
    if (!normalizedPatch.trim()) {
      throw new Error('补丁内容为空')
    }

    const baseApplyArgs = ['-c', 'core.ignorecase=false', 'apply', '--recount', '--whitespace=nowarn']
    const { mode, scope, filePath } = options

    if (mode === 'stage') {
      await runLocalGitWithInput(repo, [...baseApplyArgs, '--cached', '-'], normalizedPatch)
      return { ok: true, message: '已暂存所选变更' }
    }

    if (mode === 'unstage') {
      await runLocalGitWithInput(repo, [...baseApplyArgs, '--cached', '-'], normalizedPatch)
      return { ok: true, message: '已取消暂存所选变更' }
    }

    // Discard changes from working tree (and unstage first if triggered from the Staged view)
    const isWholeNewFileDelete = Boolean(filePath) && normalizedPatch.includes('deleted file mode 100644') && normalizedPatch.includes('+++ /dev/null')
    if (scope === 'staged') {
      if (!isWholeNewFileDelete) {
        // Pre-flight worktree check so a worktree conflict does not leave the index partially unstaged
        await runLocalGitWithInput(repo, [...baseApplyArgs, '--check', '-'], normalizedPatch)
      }
      await runLocalGitWithInput(repo, [...baseApplyArgs, '--cached', '-'], normalizedPatch)
    }

    if (isWholeNewFileDelete && filePath) {
      const cleanRel = filePath.replace(/^\/+/, '')
      const absTarget = path.resolve(repo, cleanRel)
      if (absTarget.startsWith(`${repo}${path.sep}`) && fs.existsSync(absTarget)) {
        await fs.promises.unlink(absTarget)
        return { ok: true, message: '已撤销所选更改' }
      }
    }

    await runLocalGitWithInput(repo, [...baseApplyArgs, '-'], normalizedPatch)
    return { ok: true, message: '已撤销所选更改' }
  })
}

export async function gitFixCaseIssues(repoInput: string, files?: string[]): Promise<{ ok: boolean; message: string; fixedCount: number }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const { fixedCount } = await applyLocalCaseStageFixes(repo, files)
    return {
      ok: true,
      fixedCount,
      message: fixedCount > 0 ? `已规范处理 ${fixedCount} 项大小写路径` : '未发现需要处理的索引大小写冲突',
    }
  })
}

export interface GitCommitExecOptions {
  stageAll?: boolean
  amend?: boolean
  noVerify?: boolean
  pushAfter?: boolean
  fixCaseIssues?: boolean
  allowSensitiveCommit?: boolean
  ephemeralCredentialId?: string
}

export async function gitCommit(repoInput: string, message: string, options?: boolean | GitCommitExecOptions): Promise<{ ok: boolean; message: string; hash?: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const trimmed = message.trim()
    if (!trimmed) throw new Error('提交信息不能为空')

    const opts: GitCommitExecOptions = typeof options === 'boolean' ? { stageAll: options } : options || {}

    if (!opts.allowSensitiveCommit) {
      const sensitiveFindings = await inspectSensitiveCommitBeforeWrite(repo, trimmed, Boolean(opts.stageAll))
      if (sensitiveFindings.length > 0) {
        throw new SensitiveCommitError(`检测到待提交内容包含疑似敏感信息：\n${formatSensitiveFindingsSummary(sensitiveFindings)}`, sensitiveFindings)
      }
    }

    if (opts.stageAll) {
      await gitStage(repoInput, [], true)
    }

    const auditAfterStage = await inspectLocalCaseIssues(repo).catch(() => ({ coreIgnoreCase: false, issues: [] }))
    const collisions = auditAfterStage.issues.filter((i) => i.kind === 'collision')
    if (collisions.length > 0) {
      if (opts.fixCaseIssues) {
        await applyLocalCaseStageFixes(repo)
      } else {
        const sample = collisions.map((c) => c.paths.join(' / ')).join('; ')
        throw new Error(`检测到 Git 索引大小写冲突文件（${sample}），在 Linux 或大小写敏感环境会导致重名。请先规范大小写后再提交。`)
      }
    }

    const args = ['commit']
    if (opts.amend) {
      args.push('--amend')
    }
    if (opts.noVerify) {
      args.push('--no-verify')
    }
    args.push('-m', trimmed)

    const { stdout, stderr } = await runGit(repo, args)
    let hash = ''
    try {
      const rev = await runGit(repo, ['rev-parse', 'HEAD'])
      hash = rev.stdout.trim()
    } catch {
      // Ignore
    }

    let pushMsg = ''
    if (opts.pushAfter) {
      try {
        const pushRes = await gitPush(repoInput, { ephemeralCredentialId: opts.ephemeralCredentialId })
        pushMsg = `，${pushRes.message}`
      } catch (e) {
        if (e instanceof LocalRecoveryHttpError && (e.code === 'AUTH_REQUIRED' || e.code === 'SSH_AUTH_FAILED') && e.details.kind !== 'local_permission') {
          throw new LocalRecoveryHttpError(e.status, e.code, e.message, { ...e.details, committedHash: hash || undefined })
        }
        pushMsg = `，但推送失败: ${e instanceof Error ? e.message : String(e)}`
      }
    }

    return { ok: true, message: (stdout || stderr || '提交成功') + pushMsg, hash }
  })
}

export async function gitUndoLastCommit(repoInput: string, soft = true): Promise<{ ok: boolean; message: string; undoneHash?: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    try {
      const headRes = await runGit(repo, ['rev-parse', 'HEAD'])
      const headHash = headRes.stdout.trim()
      await runGit(repo, ['rev-parse', 'HEAD~1'])

      // Save undone commit into a dedicated local ref so redo is always accurate
      try {
        await runGit(repo, ['update-ref', 'refs/yggit/last_undone_head', headHash])
      } catch {
        // Ignore
      }

      const args = ['reset', soft ? '--soft' : '--mixed', 'HEAD~1']
      await runGit(repo, args)
      return {
        ok: true,
        message: soft ? '已撤销上一次提交并保留在暂存区' : '已撤销上一次提交并保留在工作区',
        undoneHash: headHash,
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (msg.includes('unknown revision') || msg.includes('HEAD~1')) {
        throw new Error('当前已经是初始提交，无法撤销 (Initial commit cannot be undone)')
      }
      throw error
    }
  })
}

export async function gitRedoCommit(repoInput: string, soft = true): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    let targetRef = ''
    try {
      const res = await runGit(repo, ['rev-parse', '--verify', 'refs/yggit/last_undone_head'])
      targetRef = res.stdout.trim()
    } catch {
      try {
        const origRes = await runGit(repo, ['rev-parse', '--verify', 'ORIG_HEAD'])
        targetRef = origRes.stdout.trim()
      } catch {
        throw new Error('暂无可重做的提交 (No commit available to redo)')
      }
    }

    if (!targetRef) {
      throw new Error('暂无可重做的提交 (No commit available to redo)')
    }

    const args = ['reset', soft ? '--soft' : '--mixed', targetRef]
    const { stdout, stderr } = await runGit(repo, args)
    try {
      await runGit(repo, ['update-ref', '-d', 'refs/yggit/last_undone_head'])
    } catch {
      // Ignore
    }
    return { ok: true, message: stdout || stderr || '已恢复撤销的提交' }
  })
}

export async function gitGetLastCommitMessage(repoInput: string): Promise<{ summary: string; description: string }> {
  const repo = await resolveGitRepo(repoInput)
  try {
    const { stdout } = await runGit(repo, ['log', '-1', '--pretty=format:%B'])
    const text = stdout.trim()
    const firstNewline = text.indexOf('\n')
    if (firstNewline === -1) {
      return { summary: text, description: '' }
    }
    const summary = text.slice(0, firstNewline).trim()
    const description = text.slice(firstNewline).trim()
    return { summary, description }
  } catch {
    return { summary: '', description: '' }
  }
}

export async function gitStash(repoInput: string, options: GitStashOptions): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, (repo) => runStashOperation(repo, options))
}

async function verifyStashTarget(repo: string, ref: string, expectedHash: string) {
  const result = await runGit(repo, ['rev-parse', '--verify', ref]).catch(() => null)
  if (result?.stdout !== expectedHash) throw new Error(`The stash entry ${ref} has changed. Refresh the stash list and select the entry again.`)
}

async function replaceTopStashMessage(repo: string, hash: string, message: string) {
  const previous = await runGit(repo, ['rev-parse', '--verify', 'stash@{1}']).catch(() => null)
  if (previous?.stdout === hash) throw new Error('Editing consecutive entries with the same stash hash requires Git with reflog write support.')

  const { stdout: originalMessage } = await runGit(repo, ['reflog', 'show', '-1', '--format=%gs', 'refs/stash'])
  const backup = `refs/yggit/stash-edit/${randomUUID()}`
  await runGit(repo, ['update-ref', backup, hash])
  let keepBackup = false
  try {
    await verifyStashTarget(repo, 'stash@{0}', hash)
    keepBackup = true
    await runGit(repo, ['stash', 'drop', 'stash@{0}'])
    try {
      await runGit(repo, ['stash', 'store', '-m', message, hash])
    } catch (error) {
      try {
        await runGit(repo, ['stash', 'store', '-m', originalMessage, hash])
      } catch (restoreError) {
        throw new Error(`The stash could not be restored to the list. Its object is saved at ${backup}.`, { cause: restoreError })
      }
      keepBackup = false
      throw error
    }
    keepBackup = false
  } finally {
    if (!keepBackup) await runGit(repo, ['update-ref', '-d', backup, hash])
  }
}

async function editStashMessage(repo: string, index: number, hash: string, message: string) {
  const { stdout: topHash } = await runGit(repo, ['rev-parse', '--verify', 'refs/stash'])
  if (topHash === hash) {
    const usage = await runGit(repo, ['reflog', '-h']).catch((error: Error) => ({ stdout: error.message }))
    if (!usage.stdout.includes('reflog write')) {
      if (index !== 0) throw new Error('Editing another entry with the same hash as the top stash requires Git with reflog write support.')
      await replaceTopStashMessage(repo, hash, message)
      return
    }
    await runGit(repo, ['reflog', 'write', 'refs/stash', hash, hash, message])
  } else {
    await runGit(repo, ['stash', 'store', '-m', message, hash])
  }

  const oldRef = `stash@{${index + 1}}`
  await verifyStashTarget(repo, oldRef, hash)
  await runGit(repo, ['stash', 'drop', oldRef])
}

async function runStashOperation(repo: string, options: GitStashOptions): Promise<{ ok: boolean; message: string }> {
  if (options.index !== undefined && (!Number.isSafeInteger(options.index) || options.index < 0)) throw new Error('Invalid stash index.')
  const stashRef = options.index != null ? `stash@{${options.index}}` : undefined
  const { expectedHash } = options
  if (expectedHash !== undefined) {
    if (!stashRef || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(expectedHash)) throw new Error('A stash index and full object hash are required.')
    await verifyStashTarget(repo, stashRef, expectedHash)
  }

  if (options.action === 'save') {
    const args = ['stash', 'push']
    if (options.message?.trim()) {
      args.push('-m', options.message.trim())
    }
    if (options.paths && options.paths.length > 0) {
      args.push('--', ...options.paths)
    }
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: cleanGitMessage(stdout || stderr, '已暂存工作区更改') }
  }

  if (options.action === 'pop') {
    if (stashRef && expectedHash) {
      await runGit(repo, ['stash', 'apply', expectedHash])
      try {
        await verifyStashTarget(repo, stashRef, expectedHash)
        await runGit(repo, ['stash', 'drop', stashRef])
      } catch (error) {
        throw new Error('The stash was applied, but removing its entry did not complete.', { cause: error })
      }
      return { ok: true, message: '已恢复暂存内容' }
    }
    const args = ['stash', 'pop']
    if (stashRef) args.push(stashRef)
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: cleanGitMessage(stdout || stderr, '已恢复暂存内容') }
  }

  if (options.action === 'apply') {
    const args = ['stash', 'apply']
    const target = expectedHash || stashRef
    if (target) args.push(target)
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: cleanGitMessage(stdout || stderr, '已应用暂存内容') }
  }

  if (options.action === 'drop') {
    const args = ['stash', 'drop']
    if (stashRef) args.push(stashRef)
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: cleanGitMessage(stdout || stderr, '已删除暂存') }
  }

  if (options.action === 'edit') {
    if (!options.message?.trim()) throw new Error('暂存信息不能为空')
    const ref = stashRef || 'stash@{0}'
    const hash = expectedHash || (await runGit(repo, ['rev-parse', '--verify', ref])).stdout
    await editStashMessage(repo, options.index ?? 0, hash, options.message.trim())
    return { ok: true, message: '已更新暂存说明' }
  }

  throw new Error(`未知的暂存操作: ${String(options.action)}`)
}

export async function gitCreatePatch(repoInput: string, options?: { path?: string; staged?: boolean }): Promise<{ ok: boolean; patch: string }> {
  const repo = await resolveGitRepo(repoInput)
  const args = ['diff']
  if (options?.staged) args.push('--cached')
  if (options?.path) args.push('--', options.path)

  try {
    const { stdout } = await runGit(repo, args)
    return { ok: true, patch: stdout || '' }
  } catch {
    return { ok: true, patch: '' }
  }
}

export async function gitIgnorePattern(repoInput: string, pattern: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const gitignorePath = path.join(repo, '.gitignore')
    let content = ''
    if (fs.existsSync(gitignorePath)) {
      content = fs.readFileSync(gitignorePath, 'utf8')
    }
    const trimmed = pattern.trim()
    const lines = content.split('\n').map((l) => l.trim())
    if (!lines.includes(trimmed)) {
      const newContent = content.endsWith('\n') || !content ? `${content}${trimmed}\n` : `${content}\n${trimmed}\n`
      fs.writeFileSync(gitignorePath, newContent, 'utf8')
    }
    return { ok: true, message: `已将 ${trimmed} 加入 .gitignore` }
  })
}

export async function gitCreateFile(repoInput: string, relativePath: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const fullPath = path.resolve(repo, relativePath)
    if (!fullPath.startsWith(repo)) {
      throw new Error('非法路径')
    }
    if (fs.existsSync(fullPath)) {
      throw new Error('文件已存在')
    }
    const dir = path.dirname(fullPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    fs.writeFileSync(fullPath, '', 'utf8')
    return { ok: true, message: `已创建文件 ${relativePath}` }
  })
}

export async function gitDeleteFile(repoInput: string, relativePath: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const fullPath = path.resolve(repo, relativePath)
    if (!fullPath.startsWith(repo)) {
      throw new Error('非法路径')
    }
    if (fs.existsSync(fullPath)) {
      try {
        await runGit(repo, ['rm', '-f', '--', relativePath])
      } catch {
        fs.rmSync(fullPath, { recursive: true, force: true })
      }
    }
    return { ok: true, message: `已删除 ${relativePath}` }
  })
}

export async function gitAddWorktree(repoInput: string, worktreePath: string, branch?: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args: string[] = ['worktree', 'add', worktreePath]
    if (branch) args.push(branch)
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: stdout || stderr || `已创建工作树 ${worktreePath}` }
  })
}

export async function gitCreateTag(repoInput: string, tag: string, target?: string, message?: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args = ['tag']
    if (message) {
      args.push('-a', tag, '-m', message)
    } else {
      args.push(tag)
    }
    if (target) args.push(target)
    const { stdout, stderr } = await runGit(repo, args)
    return { ok: true, message: stdout || stderr || `已创建标签 ${tag}` }
  })
}

export async function gitDeleteTag(repoInput: string, tag: string, options?: { remote?: string }): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    if (options?.remote) {
      const { stdout, stderr } = await runGit(repo, ['push', options.remote, '--delete', tag])
      return { ok: true, message: stdout || stderr || `已删除远程标签 ${options.remote}/${tag}` }
    }
    const { stdout, stderr } = await runGit(repo, ['tag', '-d', tag])
    return { ok: true, message: stdout || stderr || `已删除本地标签 ${tag}` }
  })
}

export async function gitRestoreFile(repoInput: string, commitHash: string, filePath: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const { stdout, stderr } = await runGit(repo, ['checkout', commitHash, '--', filePath])
    return { ok: true, message: stdout || stderr || `已从提交 ${commitHash.slice(0, 7)} 恢复 ${filePath}` }
  })
}

export async function gitReset(repoInput: string, target: string, mode: 'soft' | 'mixed' | 'hard' = 'mixed'): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const flag = mode === 'soft' ? '--soft' : mode === 'hard' ? '--hard' : '--mixed'
    const { stdout, stderr } = await runGit(repo, ['reset', flag, target])
    return { ok: true, message: stdout || stderr || `已重置到 ${target} (${mode})` }
  })
}

export async function gitRevert(repoInput: string, commit: string): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const { stdout, stderr } = await runGit(repo, ['revert', '--no-edit', commit])
    return { ok: true, message: stdout || stderr || `已撤销提交 ${commit.slice(0, 7)}` }
  })
}
