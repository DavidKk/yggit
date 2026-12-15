import type { WorkdeskBatchReasonCode } from '@/lib/workdesk/batch-queue-types'
import { runLocalGit } from '@/services/git/local-auth'
import { gitDeleteBranch, gitStash } from '@/services/git/operations'
import { getLocalRepoRemoteMetadata } from '@/services/git/platform-mr'

export function sanitizeGitReasonDetail(rawMsg: string): string {
  const cleanedLines = rawMsg
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^(?:fatal:|致命错误[：:])\s*(?:unable to access|无法访问|repository\b|仓库\b)/i.test(line))
    .map((line) =>
      line
        .replace(/^remote:\s*/i, '')
        .replace(/^(?:fatal:|error:|致命错误[：:]|错误[：:])\s*/i, '')
        .replace(/https?:\/\/\S+/g, '')
        .trim()
    )
    .filter(Boolean)
  const combined = cleanedLines.slice(0, 2).join(' · ')
  return (combined || rawMsg.split(/\r?\n/)[0] || '未知错误').slice(0, 140)
}

export function classifySyncError(
  error: unknown,
  context?: { branch?: string; remote?: string; origin?: string }
): {
  reasonCode: WorkdeskBatchReasonCode
  reasonMessage: string
  suggestion?: string
  rateLimited: boolean
  cooldownSec?: number
  permanentInvalidRemote?: boolean
} {
  const errObj = error as { status?: number; code?: string; retryAfterSec?: number; message?: string }
  const msg = (errObj?.message || (error instanceof Error ? error.message : String(error || 'Git error'))).trim()
  const lower = msg.toLowerCase()
  const hostLabel = context?.origin && context.origin !== 'local' ? `\`${context.origin}\`` : '远端源'
  const branchLabel = context?.branch ? `\`${context.branch}\`` : '当前分支'
  const remoteRefLabel = context?.branch ? `\`${context.remote || 'origin'}/${context.branch}\`` : '远端分支'

  const retryAfterMatch = /retry[- ]after[:\s]+(\d+)/i.exec(msg)
  const retrySec =
    typeof errObj?.retryAfterSec === 'number' && errObj.retryAfterSec > 0
      ? errObj.retryAfterSec
      : retryAfterMatch?.[1]
        ? Math.min(Math.max(1, Number(retryAfterMatch[1])), 3600)
        : 60

  if (
    errObj?.status === 429 ||
    errObj?.code === 'RATE_LIMITED' ||
    /\b429\b|too many requests|rate[- ]?limit|maxstartups|ssh_exchange_identification|connection reset by peer/i.test(lower)
  ) {
    return {
      reasonCode: 'rate_limited',
      reasonMessage: `触发频控限流：${hostLabel} 暂时限制并发拉取，已冷却保护`,
      suggestion: `等待约 ${retrySec}s 后重试`,
      rateLimited: true,
      cooldownSec: retrySec,
    }
  }

  if (/index\.lock|cannot lock ref|unable to create .*\.lock/i.test(lower)) {
    return {
      reasonCode: 'repo_lock_busy',
      reasonMessage: 'Git 锁被占用：检测到 `.git/index.lock`，存在其他 Git 进程正在操作',
      suggestion: '等待相关进程结束后重试',
      rateLimited: false,
    }
  }

  const compactDetail = sanitizeGitReasonDetail(msg)

  if (/non-fast-forward|not possible to fast-forward|diverged|divergent|reconcile divergent|fetch first|rejected/i.test(lower)) {
    return {
      reasonCode: 'diverged_non_ff',
      reasonMessage: `分支历史已分叉：本地 ${branchLabel} 与 ${remoteRefLabel} 各有新提交，无法快进`,
      suggestion: '需手动 Merge 或 Rebase 保留两侧提交',
      rateLimited: false,
    }
  }

  if (/refusing to fetch into branch .* checked out|already used by worktree/i.test(lower)) {
    return {
      reasonCode: 'conflict_in_progress',
      reasonMessage: `分支被工作树占用：${branchLabel} 正在其他工作树目录中检出`,
      suggestion: '需先切换到对应工作树处理后再同步',
      rateLimited: false,
    }
  }

  // Check transient VPN/network blocking BEFORE repository-not-found heuristics so VPN outages never mark repos invalid.
  if (
    /could not resolve host|timed out|operation timed out|failed to connect|connection refused|ssl certificate|connection reset|network is unreachable|unable to access/i.test(
      lower
    )
  ) {
    return {
      reasonCode: 'execution_error',
      reasonMessage: `网络连接异常：无法访问 ${hostLabel}（超时、VPN 未开启或 DNS/证书异常）`,
      suggestion: '请检查网络与 VPN 连通性后重试，不会误标失效',
      rateLimited: false,
      permanentInvalidRemote: false,
    }
  }

  if (/not allowed to download/i.test(lower) || /\b403\b/.test(lower)) {
    return {
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: `无拉取权限（403）：当前账号无权从 ${hostLabel} 下载该项目代码`,
      suggestion: '请确认仓库访问权限，或可在任务配置中忽略此项目',
      rateLimited: false,
      permanentInvalidRemote: false,
    }
  }

  if (/could not be found|repository\s+['"]?\S*['"]?\s+not found|repository not found|does not appear to be a git repository|not a git repository/i.test(lower)) {
    return {
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: `远端仓库已失效或不存在：${hostLabel} 未找到对应仓库`,
      suggestion: '已标记远端失效，归入「失效与归档远程仓库巡检」并暂停自动同步',
      rateLimited: false,
      permanentInvalidRemote: true,
    }
  }

  if (/未配置任何远程仓库|no remote repository specified|no configured push destination|remote.*not found/i.test(lower)) {
    return {
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: `未配置有效远端源：${hostLabel} 缺少可用远端地址`,
      suggestion: '已标记远端失效，归入「失效与归档远程仓库巡检」',
      rateLimited: false,
      permanentInvalidRemote: true,
    }
  }

  if (/authentication|unauthorized|permission denied|could not read username|auth|\b401\b/i.test(lower)) {
    return {
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: `远端认证失败：${hostLabel} 拒绝凭证或授权已失效`,
      suggestion: '请在「设置 -> 凭据/平台认证」更新授权后再试',
      rateLimited: false,
      permanentInvalidRemote: false,
    }
  }

  if (/conflict|unmerged|needs merge|overwritten by (?:merge|checkout)|unstaged changes|commit your changes or stash/i.test(lower)) {
    return {
      reasonCode: 'conflict_in_progress',
      reasonMessage: `冲突或未提交改动阻塞：工作区存在冲突或将被远端覆盖的本地改动（${compactDetail}）`,
      suggestion: '需先解决冲突或暂存/提交改动后再拉取',
      rateLimited: false,
    }
  }

  return {
    reasonCode: 'execution_error',
    reasonMessage: `同步失败：${compactDetail}`,
    rateLimited: false,
  }
}

export function classifyDeleteBranchError(
  error: unknown,
  context?: { branch?: string; primaryBranch?: string }
): {
  reasonCode: WorkdeskBatchReasonCode
  reasonMessage: string
  suggestion?: string
} {
  const msg = (error instanceof Error ? error.message : String(error || 'Git error')).trim()
  const lower = msg.toLowerCase()
  const branchLabel = context?.branch ? `\`${context.branch}\`` : '目标分支'
  const compactDetail = sanitizeGitReasonDetail(msg)

  if (/index\.lock|cannot lock ref|unable to create .*\.lock/i.test(lower)) {
    return {
      reasonCode: 'repo_lock_busy',
      reasonMessage: 'Git 锁被占用：检测到 `.git/index.lock`，存在其他 Git 进程正在操作',
      suggestion: '等待相关进程结束后重试',
    }
  }
  if (/checked out at|used by worktree/i.test(lower)) {
    return {
      reasonCode: 'conflict_in_progress',
      reasonMessage: `分支正在被工作树检出：${branchLabel} 当前挂载在其他 Worktree 目录中，已安全跳过`,
      suggestion: '需先切出对应 Worktree 后再删除',
    }
  }
  if (/not fully merged/i.test(lower)) {
    return {
      reasonCode: 'diverged_non_ff',
      reasonMessage: `存在未合入提交：${branchLabel} 尚未完全合入${context?.primaryBranch ? ` \`${context.primaryBranch}\`` : '当前 HEAD'}，已安全保留`,
      suggestion: '请核对提交历史后再决定是否清理',
    }
  }
  return {
    reasonCode: 'execution_error',
    reasonMessage: `清理失败：${compactDetail}`,
    suggestion: '请检查仓库分支状态后重试',
  }
}

export function classifyDropStashError(
  error: unknown,
  context?: { stashRef?: string }
): {
  reasonCode: WorkdeskBatchReasonCode
  reasonMessage: string
  suggestion?: string
} {
  const msg = (error instanceof Error ? error.message : String(error || 'Git error')).trim()
  const lower = msg.toLowerCase()
  const label = context?.stashRef ? `\`${context.stashRef}\`` : '目标暂存'
  const compactDetail = sanitizeGitReasonDetail(msg)

  if (/index\.lock|cannot lock ref|unable to create .*\.lock/i.test(lower)) {
    return {
      reasonCode: 'repo_lock_busy',
      reasonMessage: 'Git 锁被占用：检测到 `.git/index.lock`，存在其他 Git 进程正在操作',
      suggestion: '等待相关进程结束后重试',
    }
  }
  if (/stash index.*changed|expected.*oid|verify stash/i.test(lower)) {
    return {
      reasonCode: 'execution_error',
      reasonMessage: `暂存索引已偏移：${label} 对应提交指纹校验不一致，已安全中止防误删`,
      suggestion: '刷新工作台任务后重新确认索引位置',
    }
  }
  return {
    reasonCode: 'execution_error',
    reasonMessage: `清理暂存失败：${compactDetail}`,
    suggestion: '请检查仓库 Stash 列表状态后重试',
  }
}

async function listLiveStashEntries(repoPath: string): Promise<Array<{ ref: string; index: number; hash: string }>> {
  const { stdout } = await runLocalGit(repoPath, ['stash', 'list', '--format=%gd|%H']).catch(() => ({ stdout: '' }))
  const entries: Array<{ ref: string; index: number; hash: string }> = []
  for (const line of stdout.split(/\r?\n/)) {
    const clean = line.trim()
    if (!clean) continue
    const sep = clean.indexOf('|')
    if (sep <= 0) continue
    const ref = clean.slice(0, sep).trim()
    const hash = clean.slice(sep + 1).trim()
    const idxMatch = /^stash@\{(\d+)\}$/.exec(ref)
    if (!idxMatch) continue
    entries.push({ ref, index: Number(idxMatch[1]), hash })
  }
  return entries
}

/** Safely drop a single stash by live commit hash lookup so earlier drops never shift indices into wrong entries. */
export async function safeDropStaleStash(repoPath: string, stashRef: string, expectedHash?: string): Promise<{ ok: boolean; alreadyGone?: boolean; message: string }> {
  const cleanRef = stashRef.trim()
  const cleanHash = expectedHash?.trim() || ''

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const entries = await listLiveStashEntries(repoPath)
    const match = cleanHash
      ? entries.find((entry) => entry.hash.toLowerCase() === cleanHash.toLowerCase() || entry.hash.toLowerCase().startsWith(cleanHash.toLowerCase()))
      : entries.find((entry) => entry.ref === cleanRef)
    if (!match) {
      return { ok: true, alreadyGone: true, message: `暂存 ${cleanRef} 已清理或不存在` }
    }
    try {
      const res = await gitStash(repoPath, {
        action: 'drop',
        index: match.index,
        ...(match.hash ? { expectedHash: match.hash } : {}),
      })
      return { ok: true, message: res.message || `已清理暂存 ${cleanRef}` }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '')
      if (attempt === 0 && /stash|verify|mismatch|changed|not found/i.test(msg)) {
        continue
      }
      throw err
    }
  }
  return { ok: true, alreadyGone: true, message: `暂存 ${cleanRef} 已清理或不存在` }
}

async function isAncestorMergedIntoPrimary(repoPath: string, branch: string, primaryBranch?: string): Promise<boolean> {
  const primary = primaryBranch?.trim()
  if (!primary) return false
  for (const candidateRef of [`refs/heads/${primary}`, `refs/remotes/origin/${primary}`, primary]) {
    try {
      await runLocalGit(repoPath, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, candidateRef])
      return true
    } catch {
      // Try next candidate primary ref
    }
  }
  return false
}

export async function safeDeleteMergedBranch(repoPath: string, branch: string, primaryBranch?: string): Promise<{ ok: boolean; alreadyGone?: boolean; message: string }> {
  try {
    await runLocalGit(repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])
  } catch {
    return { ok: true, alreadyGone: true, message: `分支 ${branch} 已清理或不存在` }
  }

  try {
    return await gitDeleteBranch(repoPath, branch, false)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '')
    // Git rejects `branch -d` when HEAD is on another feature branch even if merged into `primaryBranch`.
    if (/not fully merged/i.test(msg) && (await isAncestorMergedIntoPrimary(repoPath, branch, primaryBranch))) {
      return await gitDeleteBranch(repoPath, branch, true)
    }
    throw err
  }
}

export async function enrichRemoteSyncDiagnosis(
  classified: ReturnType<typeof classifySyncError>,
  params: { repoPath: string; remote?: string; alias: string }
): Promise<ReturnType<typeof classifySyncError>> {
  if (classified.reasonCode !== 'auth_or_remote_missing' || classified.rateLimited) {
    return classified
  }
  const remoteDiag = await getLocalRepoRemoteMetadata({
    repo: params.repoPath,
    remoteName: params.remote,
  }).catch(() => null)
  if (!remoteDiag) return classified

  const meta = remoteDiag.metadata
  if (meta?.archived) {
    return {
      ...classified,
      reasonMessage: `项目已归档（只读）：${params.alias} 在远端已归档，当前仅只读不可拉取或同步`,
      suggestion: '已标记远端失效（已归档），归入「失效与归档远程仓库巡检」并暂停自动同步',
      permanentInvalidRemote: true,
    }
  }
  if (meta?.repositoryAccessLevel === 'disabled' || meta?.disabled) {
    return {
      ...classified,
      reasonMessage: `远端代码访问已禁用：${params.alias} 当前已关闭代码库下载（${meta.repositoryAccessLevel || 'disabled'}）`,
      suggestion: '已标记远端失效（禁止访问），归入「失效与归档远程仓库巡检」并暂停自动同步',
      permanentInvalidRemote: true,
    }
  }
  if (typeof meta?.accessLevel === 'number' && meta.accessLevel < 20) {
    return {
      ...classified,
      reasonMessage: `权限不足（访问级别 ${meta.accessLevel}，仅 Guest）：当前账号无权下载 ${params.alias} 代码`,
      suggestion: '需至少 Reporter 及以上权限方可拉取代码',
      permanentInvalidRemote: false,
    }
  }
  if (remoteDiag.errorCode === 'NOT_FOUND') {
    return {
      ...classified,
      reasonMessage: `远端仓库不存在或已失效（404）：${params.alias}`,
      suggestion: '已标记远端失效（404），归入「失效与归档远程仓库巡检」并暂停自动同步',
      permanentInvalidRemote: true,
    }
  }
  return classified
}
