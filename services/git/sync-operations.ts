import { cleanGitMessage } from '@/lib/git/clean-git-message'
import { parseGitWorktrees } from '@/lib/git/parse'

import { runLocalGit, runLocalRemoteGit } from './local-auth'
import { resolveGitRepo } from './read'
import { withLocalRepoWriteLock } from './repo-lock'

async function withResolvedRepoLock<T>(repoInput: string, fn: (repo: string) => Promise<T>): Promise<T> {
  const repo = await resolveGitRepo(repoInput)
  return withLocalRepoWriteLock(repo, () => fn(repo))
}

async function getTargetRemote(repo: string, branch?: string, explicitRemote?: string): Promise<string> {
  if (explicitRemote?.trim()) return explicitRemote.trim()
  if (branch?.trim()) {
    try {
      const cfg = await runLocalGit(repo, ['config', `branch.${branch.trim()}.remote`])
      const r = cfg.stdout.trim()
      if (r) return r
    } catch {
      // ignore
    }
  }
  let list: string[] = []
  try {
    const remotesRes = await runLocalGit(repo, ['remote'])
    list = remotesRes.stdout
      .trim()
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  } catch {
    list = []
  }
  if (list.length === 0) {
    throw new Error('当前仓库未配置任何远程仓库 (Remote)，请先关联远程地址后再执行推送/拉取')
  }
  if (list.includes('origin')) return 'origin'
  return list[0]
}

export async function gitPush(
  repoInput: string,
  options?: { remote?: string; branch?: string; setUpstream?: boolean; force?: boolean; ephemeralCredentialId?: string }
): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args = ['push']

    if (options?.force) {
      args.push('--force-with-lease')
    }

    let currentBranch = ''
    try {
      const branchRes = await runLocalGit(repo, ['symbolic-ref', '--short', 'HEAD'])
      currentBranch = branchRes.stdout.trim()
    } catch {
      currentBranch = ''
    }

    const targetBranch = options?.branch?.trim() || currentBranch
    const { targetRemote, remoteBranch } = await getBranchPullRemoteConfig(repo, targetBranch, options?.remote)

    // Check if target branch has an upstream
    let hasUpstream = false
    if (targetBranch) {
      try {
        await runLocalGit(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${targetBranch}@{u}`])
        hasUpstream = true
      } catch {
        hasUpstream = false
      }
    }

    if (targetBranch) {
      const pushRefspec = remoteBranch && remoteBranch !== targetBranch ? `${targetBranch}:refs/heads/${remoteBranch}` : targetBranch
      if (!hasUpstream || options?.setUpstream) {
        args.push('-u', targetRemote, pushRefspec)
      } else {
        args.push(targetRemote, pushRefspec)
      }
    } else if (targetRemote) {
      args.push(targetRemote)
    }

    const { stdout, stderr } = await runLocalRemoteGit({
      repo,
      args,
      operation: 'push',
      remoteName: targetRemote,
      ephemeralCredentialId: options?.ephemeralCredentialId,
    })
    return { ok: true, message: cleanGitMessage(stdout || stderr, '推送成功') }
  })
}

async function getBranchPullRemoteConfig(
  repo: string,
  targetBranch?: string,
  explicitRemote?: string
): Promise<{ targetRemote: string; remoteBranch?: string; hasConfiguredMerge: boolean }> {
  const targetRemote = await getTargetRemote(repo, targetBranch, explicitRemote)
  if (!targetBranch) {
    return { targetRemote, hasConfiguredMerge: false }
  }
  try {
    const mergeRes = await runLocalGit(repo, ['config', `branch.${targetBranch}.merge`])
    const cleaned = mergeRes.stdout.trim().replace(/^refs\/heads\//, '')
    if (cleaned) {
      return { targetRemote, remoteBranch: cleaned, hasConfiguredMerge: true }
    }
  } catch {
    // Fallback to matching remote branch name when no upstream merge config exists
  }
  return { targetRemote, remoteBranch: targetBranch, hasConfiguredMerge: false }
}

export async function gitPull(
  repoInput: string,
  options?: { remote?: string; branch?: string; rebase?: boolean; ffOnly?: boolean; ephemeralCredentialId?: string }
): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    let currentBranch = ''
    try {
      const branchRes = await runLocalGit(repo, ['symbolic-ref', '--short', 'HEAD'])
      currentBranch = branchRes.stdout.trim()
    } catch {
      currentBranch = ''
    }

    const rawBranch = options?.branch?.trim().replace(/^refs\/heads\//, '') || ''
    const preliminaryRemote = options?.remote?.trim()
    const normalizedWithoutPrefix = rawBranch.replace(/^refs\/remotes\/[^/]+\//, '')
    const candidateBranch =
      preliminaryRemote && normalizedWithoutPrefix.startsWith(`${preliminaryRemote}/`) ? normalizedWithoutPrefix.slice(preliminaryRemote.length + 1) : normalizedWithoutPrefix

    const { targetRemote, remoteBranch: configuredRemoteBranch, hasConfiguredMerge } = await getBranchPullRemoteConfig(repo, candidateBranch || currentBranch, preliminaryRemote)
    const targetBranch = !preliminaryRemote && candidateBranch.startsWith(`${targetRemote}/`) ? candidateBranch.slice(targetRemote.length + 1) : candidateBranch
    const remoteBranch = hasConfiguredMerge ? configuredRemoteBranch || targetBranch : targetBranch

    // Updating a non-current local branch directly via `git pull <remote> <branch>` would wrongly merge into HEAD.
    if (targetBranch && targetBranch !== currentBranch) {
      let linkedWorktreePath = ''
      try {
        const wtOut = await runLocalGit(repo, ['worktree', 'list', '--porcelain'])
        const checkedOutWt = parseGitWorktrees(wtOut.stdout).find((wt) => !wt.bare && !wt.prunable && wt.branch === targetBranch && wt.path)
        if (checkedOutWt?.path) {
          linkedWorktreePath = checkedOutWt.path
        }
      } catch {
        // Ignore worktree inspection error and attempt direct ref fast-forward
      }

      if (linkedWorktreePath) {
        const wtArgs = ['pull']
        if (options?.rebase) {
          wtArgs.push('--rebase')
        } else if (options?.ffOnly) {
          wtArgs.push('--ff-only')
        } else {
          // Explicitly pass --no-rebase so Pull (Merge) works even when pull.rebase is unset globally.
          wtArgs.push('--no-rebase')
        }
        wtArgs.push(targetRemote, remoteBranch)
        const { stdout, stderr } = await runLocalRemoteGit({
          repo: linkedWorktreePath,
          args: wtArgs,
          operation: 'pull',
          remoteName: targetRemote,
          ephemeralCredentialId: options?.ephemeralCredentialId,
        })
        return { ok: true, message: cleanGitMessage(stdout || stderr, `分支 ${targetBranch} 拉取成功`) }
      }

      if (options?.rebase) {
        throw new Error(`非当前分支 ${targetBranch} 未检出，无法执行 rebase 拉取；请先切换分支或使用快进拉取`)
      }

      let beforeOid = ''
      try {
        const oidRes = await runLocalGit(repo, ['rev-parse', '--verify', `refs/heads/${targetBranch}`])
        beforeOid = oidRes.stdout.trim()
      } catch {
        beforeOid = ''
      }

      const { stdout, stderr } = await runLocalRemoteGit({
        repo,
        args: ['fetch', targetRemote, `refs/heads/${remoteBranch}:refs/heads/${targetBranch}`, `+refs/heads/${remoteBranch}:refs/remotes/${targetRemote}/${remoteBranch}`],
        operation: 'pull',
        remoteName: targetRemote,
        ephemeralCredentialId: options?.ephemeralCredentialId,
      })

      let afterOid = ''
      try {
        const oidRes = await runLocalGit(repo, ['rev-parse', '--verify', `refs/heads/${targetBranch}`])
        afterOid = oidRes.stdout.trim()
      } catch {
        afterOid = ''
      }

      if (beforeOid && afterOid && beforeOid === afterOid) {
        return { ok: true, message: `分支 ${targetBranch} 已是最新 (${targetRemote}/${remoteBranch})` }
      }
      return {
        ok: true,
        message: cleanGitMessage(stdout || stderr, `分支 ${targetBranch} 已快进更新至 ${targetRemote}/${remoteBranch}`),
      }
    }

    if (!targetBranch && currentBranch) {
      let hasUpstream = false
      try {
        await runLocalGit(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${currentBranch}@{u}`])
        hasUpstream = true
      } catch {
        hasUpstream = false
      }
      if (!hasUpstream) {
        const err = new Error(
          `NO_UPSTREAM_BRANCH: Current branch "${currentBranch}" has no upstream tracking branch configured. Right-click another branch (e.g. master) to pull it, or set an upstream branch first.`
        ) as Error & { status: number; code: string; details: Record<string, unknown> }
        err.status = 400
        err.code = 'NO_UPSTREAM_BRANCH'
        err.details = { branch: currentBranch }
        throw err
      }
    }

    const args = ['pull']
    if (options?.rebase) {
      args.push('--rebase')
    } else if (options?.ffOnly) {
      args.push('--ff-only')
    } else {
      // Explicitly pass --no-rebase so Pull (Merge) works even when pull.rebase is unset globally.
      args.push('--no-rebase')
    }

    if (targetBranch) {
      args.push(targetRemote, remoteBranch)
    } else if (options?.remote) {
      args.push(targetRemote)
    }

    const { stdout, stderr } = await runLocalRemoteGit({
      repo,
      args,
      operation: 'pull',
      remoteName: targetRemote,
      ephemeralCredentialId: options?.ephemeralCredentialId,
    })
    return { ok: true, message: cleanGitMessage(stdout || stderr, '拉取成功') }
  })
}

export async function gitFetch(
  repoInput: string,
  options?: { remote?: string; all?: boolean; prune?: boolean; ephemeralCredentialId?: string }
): Promise<{ ok: boolean; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const args = ['fetch']
    if (options?.prune !== false) {
      args.push('--prune')
    }
    if (options?.all) {
      args.push('--all')
    } else if (options?.remote) {
      args.push(options.remote)
    }

    const { stdout, stderr } = await runLocalRemoteGit({
      repo,
      args,
      operation: 'fetch',
      remoteName: options?.remote?.trim() || 'origin',
      ephemeralCredentialId: options?.ephemeralCredentialId,
    })
    return { ok: true, message: cleanGitMessage(stdout || stderr, '抓取完成') }
  })
}

export async function gitSyncBranch(
  repoInput: string,
  options?: { branch?: string; remote?: string; ephemeralCredentialId?: string }
): Promise<{ ok: boolean; branch: string; remote: string; currentBranch: string; message: string }> {
  return withResolvedRepoLock(repoInput, async (repo) => {
    const { stdout: headOut } = await runLocalGit(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const currentBranch = headOut.trim()
    const rawBranch = options?.branch?.trim().replace(/^refs\/heads\//, '') || (currentBranch && currentBranch !== 'HEAD' ? currentBranch : 'master')
    const remoteHint = options?.remote?.trim()
    const normalizedBranch = remoteHint && rawBranch.startsWith(`${remoteHint}/`) ? rawBranch.slice(remoteHint.length + 1) : rawBranch.replace(/^refs\/remotes\/[^/]+\//, '')
    const targetRemote = await getTargetRemote(repo, normalizedBranch, remoteHint)
    const targetBranch = normalizedBranch.startsWith(`${targetRemote}/`) ? normalizedBranch.slice(targetRemote.length + 1) : normalizedBranch

    await runLocalRemoteGit({
      repo,
      args: ['fetch', '--prune', targetRemote],
      operation: 'sync_branch',
      remoteName: targetRemote,
      ephemeralCredentialId: options?.ephemeralCredentialId,
    })

    if (currentBranch === targetBranch) {
      const { stdout, stderr } = await runLocalRemoteGit({
        repo,
        args: ['pull', '--ff-only', targetRemote, targetBranch],
        operation: 'sync_branch',
        remoteName: targetRemote,
        ephemeralCredentialId: options?.ephemeralCredentialId,
      })
      return {
        ok: true,
        branch: targetBranch,
        remote: targetRemote,
        currentBranch,
        message: cleanGitMessage(stdout || stderr, `分支 ${targetBranch} 已与 ${targetRemote}/${targetBranch} 同步`),
      }
    }

    const { stdout, stderr } = await runLocalRemoteGit({
      repo,
      args: ['fetch', targetRemote, `${targetBranch}:${targetBranch}`],
      operation: 'sync_branch',
      remoteName: targetRemote,
      ephemeralCredentialId: options?.ephemeralCredentialId,
    })
    return {
      ok: true,
      branch: targetBranch,
      remote: targetRemote,
      currentBranch,
      message: cleanGitMessage(stdout || stderr, `本地分支 ${targetBranch} 已快进同步至 ${targetRemote}/${targetBranch}`),
    }
  })
}
