import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { splitRemoteTrackingBranch } from '@/lib/git/branch-governance'
import { cleanGitMessage } from '@/lib/git/clean-git-message'
import { parseGitRemoteLocation } from '@/lib/git/remote-location'
import { assertSafeGitRemoteUrl, isLoopbackHostname } from '@/lib/security/ssrf'
import { getServiceMode } from '@/lib/service-mode'

import { findLocalCredentialSummary, getProjectRemotes } from './projects'
import { withLocalRepoWriteLock } from './repo-lock'

const execFileAsync = promisify(execFile)

async function resolveGitRemoteValidationOptions(repo: string, rawUrl: string): Promise<{ allowLan?: boolean }> {
  if (getServiceMode() === 'remote') return {}
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return {}
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return {}
  const targetHost = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
  if (!targetHost || isLoopbackHostname(targetHost)) return {}

  // Allow LAN resolution in local/app mode only when the host is already trusted via saved credentials or configured remotes in this repo.
  if (findLocalCredentialSummary(parsed.origin).hasSavedToken) {
    return { allowLan: true }
  }
  const existingRemotes = await getProjectRemotes(repo).catch(() => [])
  for (const item of existingRemotes) {
    const loc = parseGitRemoteLocation(item.url)
    if ((loc.kind === 'http' || loc.kind === 'ssh') && loc.host.toLowerCase() === targetHost) {
      return { allowLan: true }
    }
  }
  return {}
}

function assertValidRemoteName(name: string): string {
  const clean = name.trim()
  if (!clean || clean.startsWith('-') || /[\s\r\n\0]/.test(clean)) {
    throw new Error('Invalid Git remote name')
  }
  return clean
}

function formatGitExecError(error: unknown, fallback: string): Error {
  const err = error as { stderr?: unknown; stdout?: unknown; message?: unknown } | null
  const stderr = typeof err?.stderr === 'string' ? err.stderr.trim() : ''
  const stdout = typeof err?.stdout === 'string' ? err.stdout.trim() : ''
  const rawMessage = typeof err?.message === 'string' ? err.message.replace(/^Command failed:[^\n]*\n?/i, '').trim() : ''
  const cleaned = cleanGitMessage(stderr || stdout || rawMessage, '')
  if (!cleaned) return new Error(fallback)
  const concise = cleaned
    .split(/\r?\n/)
    .filter((line) => !/^(?:hint:|提示：)/i.test(line))
    .join('\n')
    .trim()
  return new Error(concise || cleaned || fallback)
}

/**
 * Returns the URL configured for a specific git remote.
 */
export async function gitGetRemoteUrl(repo: string, remote: string): Promise<string> {
  try {
    const cleanRemote = assertValidRemoteName(remote)
    const { stdout } = await execFileAsync('git', ['-C', repo, 'remote', 'get-url', '--', cleanRemote], { timeout: 8000, encoding: 'utf8' })
    return stdout.trim()
  } catch {
    return ''
  }
}

/**
 * Updates the URL for a remote: git remote set-url <remote> <newUrl>
 */
export async function gitSetRemoteUrl(repo: string, remote: string, newUrl: string): Promise<{ ok: boolean; message: string }> {
  const cleanRemote = assertValidRemoteName(remote)
  const validationOpts = await resolveGitRemoteValidationOptions(repo, newUrl)
  const safeUrl = await assertSafeGitRemoteUrl(newUrl, validationOpts)
  return withLocalRepoWriteLock(repo, async () => {
    try {
      await execFileAsync('git', ['-C', repo, 'remote', 'set-url', '--', cleanRemote, safeUrl], { timeout: 8000, encoding: 'utf8' })
      return { ok: true, message: `已成功更新远程源 ${cleanRemote} 的地址` }
    } catch (error) {
      throw formatGitExecError(error, `更新远程源 ${cleanRemote} 失败`)
    }
  })
}

/**
 * Renames a remote: git remote rename <oldName> <newName>
 */
export async function gitRenameRemote(repo: string, oldName: string, newName: string): Promise<{ ok: boolean; message: string }> {
  const cleanOld = assertValidRemoteName(oldName)
  const cleanNew = assertValidRemoteName(newName)
  return withLocalRepoWriteLock(repo, async () => {
    try {
      await execFileAsync('git', ['-C', repo, 'remote', 'rename', '--', cleanOld, cleanNew], { timeout: 8000, encoding: 'utf8' })
      return { ok: true, message: `已成功将远程源重命名为 ${cleanNew}` }
    } catch (error) {
      throw formatGitExecError(error, `重命名远程源 ${cleanOld} 失败`)
    }
  })
}

/**
 * Removes a remote: git remote remove <remote>
 */
export async function gitRemoveRemote(repo: string, remote: string): Promise<{ ok: boolean; message: string }> {
  const cleanRemote = assertValidRemoteName(remote)
  return withLocalRepoWriteLock(repo, async () => {
    try {
      await execFileAsync('git', ['-C', repo, 'remote', 'remove', '--', cleanRemote], { timeout: 8000, encoding: 'utf8' })
      return { ok: true, message: `已成功删除远程源 ${cleanRemote}` }
    } catch (error) {
      throw formatGitExecError(error, `删除远程源 ${cleanRemote} 失败`)
    }
  })
}

/**
 * Adds a new remote: git remote add <name> <url>
 * If pushUrl is provided and distinct, configures push URL: git remote set-url --push <name> <pushUrl>
 */
export async function gitAddRemote(repo: string, name: string, pullUrl: string, pushUrl?: string): Promise<{ ok: boolean; message: string }> {
  const trimmedName = assertValidRemoteName(name)
  const pullOpts = await resolveGitRemoteValidationOptions(repo, pullUrl)
  const safePull = await assertSafeGitRemoteUrl(pullUrl, pullOpts)
  const hasDistinctPush = Boolean(pushUrl && pushUrl.trim() && pushUrl.trim() !== safePull)
  const pushOpts = hasDistinctPush ? await resolveGitRemoteValidationOptions(repo, pushUrl!) : {}
  const safePush = hasDistinctPush ? await assertSafeGitRemoteUrl(pushUrl!, pushOpts) : ''
  return withLocalRepoWriteLock(repo, async () => {
    try {
      await execFileAsync('git', ['-C', repo, 'remote', 'add', '--', trimmedName, safePull], { timeout: 8000, encoding: 'utf8' })
      if (safePush) {
        await execFileAsync('git', ['-C', repo, 'remote', 'set-url', '--push', '--', trimmedName, safePush], { timeout: 8000, encoding: 'utf8' })
      }
      return { ok: true, message: `已成功添加远程源 ${trimmedName}` }
    } catch (error) {
      throw formatGitExecError(error, `添加远程源 ${trimmedName} 失败`)
    }
  })
}

/**
 * Pre-configures upstream tracking via `git config` when the local branch exists,
 * the remote is configured, and the target remote-tracking ref has not been pushed/fetched yet.
 */
async function tryPreconfigureUnpushedUpstream(repo: string, branch: string, upstream: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['-C', repo, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { timeout: 8000, encoding: 'utf8' })
    const { stdout: remotesStdout } = await execFileAsync('git', ['-C', repo, 'remote'], { timeout: 8000, encoding: 'utf8' })
    const configuredRemotes = remotesStdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    const parsed = splitRemoteTrackingBranch(upstream, configuredRemotes)
    if (!parsed || !configuredRemotes.includes(parsed.remoteName)) return false

    const remoteBranch = parsed.branchPath.trim()
    if (!remoteBranch || remoteBranch.startsWith('-')) return false
    await execFileAsync('git', ['-C', repo, 'check-ref-format', `refs/heads/${remoteBranch}`], { timeout: 8000, encoding: 'utf8' })

    const remoteRefExists = await execFileAsync('git', ['-C', repo, 'show-ref', '--verify', '--quiet', `refs/remotes/${parsed.remoteName}/${remoteBranch}`], {
      timeout: 8000,
      encoding: 'utf8',
    })
      .then(() => true)
      .catch(() => false)
    if (remoteRefExists) return false

    await execFileAsync('git', ['-C', repo, 'config', '--', `branch.${branch}.remote`, parsed.remoteName], { timeout: 8000, encoding: 'utf8' })
    await execFileAsync('git', ['-C', repo, 'config', '--', `branch.${branch}.merge`, `refs/heads/${remoteBranch}`], { timeout: 8000, encoding: 'utf8' })
    return true
  } catch {
    return false
  }
}

/**
 * Sets the upstream tracking branch for a local branch:
 * git branch --set-upstream-to=<upstream> <branch> (or pre-configures git config if the remote ref does not exist yet)
 */
export async function gitSetUpstream(repo: string, branch: string, upstream: string): Promise<{ ok: boolean; message: string }> {
  const trimmedBranch = branch.trim()
  const trimmedUpstream = upstream.trim()
  if (!trimmedBranch || trimmedBranch.startsWith('-') || !trimmedUpstream || trimmedUpstream.startsWith('-')) {
    throw new Error('Invalid branch or upstream name')
  }
  return withLocalRepoWriteLock(repo, async () => {
    try {
      await execFileAsync('git', ['-C', repo, '-c', 'advice.setUpstreamFailure=false', 'branch', `--set-upstream-to=${trimmedUpstream}`, '--', trimmedBranch], {
        timeout: 8000,
        encoding: 'utf8',
      })
      return { ok: true, message: `已成功将 ${trimmedBranch} 的上游设置为 ${trimmedUpstream}` }
    } catch (error) {
      if (await tryPreconfigureUnpushedUpstream(repo, trimmedBranch, trimmedUpstream)) {
        return { ok: true, message: `已成功将 ${trimmedBranch} 的上游设置为 ${trimmedUpstream}` }
      }
      throw formatGitExecError(error, '设置上游分支失败')
    }
  })
}

/**
 * Removes the upstream tracking configuration for a local branch:
 * git branch --unset-upstream <branch>
 */
export async function gitUnsetUpstream(repo: string, branch: string): Promise<{ ok: boolean; message: string }> {
  const trimmedBranch = branch.trim()
  if (!trimmedBranch || trimmedBranch.startsWith('-')) {
    throw new Error('Invalid branch name')
  }
  return withLocalRepoWriteLock(repo, async () => {
    try {
      await execFileAsync('git', ['-C', repo, 'branch', '--unset-upstream', '--', trimmedBranch], { timeout: 8000, encoding: 'utf8' })
      return { ok: true, message: `已解除 ${trimmedBranch} 的上游分支关联` }
    } catch (error) {
      throw formatGitExecError(error, '解除上游分支关联失败')
    }
  })
}
