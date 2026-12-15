import { executeOriginAwareQueue } from '@/lib/agent/origin-queue'
import { getOriginCooldownRemainingSec, setOriginCooldown } from '@/lib/git/platform-api/rate-limit-guard'
import {
  clampBatchConcurrency,
  DEFAULT_PER_ORIGIN_CONCURRENCY,
  DEFAULT_QUEUE_STAGGER_MS,
  formatWorkdeskBatchSummary,
  type WorkdeskBatchExecutionReport,
  type WorkdeskBatchItemResult,
  type WorkdeskBatchProgressSnapshot,
  type WorkdeskBatchReasonCode,
  type WorkdeskBatchTargetItem,
} from '@/lib/workdesk/batch-queue-types'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import { getWorkdeskBatchTaskCapability, listSupportedWorkdeskBatchTaskIds } from '@/lib/workdesk/task-registry'
import { runLocalGit } from '@/services/git/local-auth'
import { gitDeleteBranch, gitSyncBranch } from '@/services/git/operations'
import { getLocalRepoRemoteMetadata } from '@/services/git/platform-mr'
import { listGitCatalog } from '@/services/git/projects'
import { checkLocalRepoOperability } from '@/services/git/repo-operability'
import { readServerWorkdeskStore, writeServerWorkdeskStore } from '@/services/git/workdesk-agent-tasks-store'

export interface ExecuteWorkdeskBatchInput {
  taskId: string
  concurrency?: number
  staggerMs?: number
  dryRun?: boolean
  repoIds?: string[]
  items?: WorkdeskBatchTargetItem[]
  baseDir?: string
  locale?: string
  signal?: AbortSignal
  onProgress?: (progress: WorkdeskBatchProgressSnapshot) => void
}

function sanitizeGitReasonDetail(rawMsg: string): string {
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

function classifySyncError(
  error: unknown,
  context?: { branch?: string; remote?: string; origin?: string }
): {
  reasonCode: WorkdeskBatchReasonCode
  reasonMessage: string
  suggestion?: string
  rateLimited: boolean
  cooldownSec?: number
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

  if (/not allowed to download/i.test(lower) || /\b403\b/.test(lower)) {
    return {
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: `无拉取权限（403）：当前账号无权从 ${hostLabel} 下载该项目代码`,
      suggestion: '请确认仓库访问权限，或移除已无权的本地项目',
      rateLimited: false,
    }
  }

  if (/could not be found|repository not found|does not appear to be a git repository/i.test(lower)) {
    return {
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: `远端仓库不存在或无权查看：${hostLabel} 未找到对应仓库`,
      suggestion: '请确认项目是否已迁移、删除或当前账号缺少访问权',
      rateLimited: false,
    }
  }

  if (/authentication|unauthorized|permission denied|could not read username|auth|remote.*not found|\b401\b|未配置任何远程仓库/i.test(lower)) {
    return {
      reasonCode: 'auth_or_remote_missing',
      reasonMessage: `远端认证或地址无效：${hostLabel} 拒绝凭证或未配置有效远端`,
      suggestion: '请在「设置 -> 凭据/平台认证」更新授权后再试',
      rateLimited: false,
    }
  }

  if (/could not resolve host|timed out|failed to connect|connection refused|ssl certificate|unable to access/i.test(lower)) {
    return {
      reasonCode: 'execution_error',
      reasonMessage: `网络连接异常：无法访问 ${hostLabel}（超时、DNS 或证书异常）`,
      suggestion: '请检查网络、VPN/内网连通性后重试',
      rateLimited: false,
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

function classifyDeleteBranchError(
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

async function safeDeleteMergedBranch(repoPath: string, branch: string, primaryBranch?: string): Promise<{ ok: boolean; alreadyGone?: boolean; message: string }> {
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

async function enrichRemoteSyncDiagnosis(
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
      suggestion: '该仓库已归档为只读状态，建议跳过同步或从本地工作台归档/移除',
    }
  }
  if (meta?.repositoryAccessLevel === 'disabled' || meta?.disabled) {
    return {
      ...classified,
      reasonMessage: `远端代码访问已禁用：${params.alias} 当前已关闭代码库下载（${meta.repositoryAccessLevel || 'disabled'}）`,
      suggestion: '请联系仓库管理员确认项目状态或移除本地无效项目',
    }
  }
  if (typeof meta?.accessLevel === 'number' && meta.accessLevel < 20) {
    return {
      ...classified,
      reasonMessage: `权限不足（访问级别 ${meta.accessLevel}，仅 Guest）：当前账号无权下载 ${params.alias} 代码`,
      suggestion: '需至少 Reporter 及以上权限方可拉取代码',
    }
  }
  if (remoteDiag.errorCode === 'NOT_FOUND') {
    return {
      ...classified,
      reasonMessage: `远端仓库不存在或无权查看（404）：${params.alias}`,
      suggestion: '请确认项目是否已迁移、删除或当前账号缺少访问权限',
    }
  }
  return classified
}

function resolveTargetItems(input: ExecuteWorkdeskBatchInput): WorkdeskBatchTargetItem[] {
  const allowedReposRaw = input.repoIds && input.repoIds.length > 0 ? input.repoIds.map((id) => id.trim().toLowerCase()).filter(Boolean) : null
  const allowedRepos = allowedReposRaw ? new Set(allowedReposRaw) : null

  const catalog = listGitCatalog().projects
  const catalogByKey = new Map<string, { id: string; name: string; localPath: string }>()
  for (const proj of catalog) {
    if (proj.id) catalogByKey.set(proj.id.toLowerCase(), { id: proj.id, name: proj.name, localPath: proj.localPath })
    if (proj.name) catalogByKey.set(proj.name.toLowerCase(), { id: proj.id, name: proj.name, localPath: proj.localPath })
    if (proj.localPath) catalogByKey.set(proj.localPath.toLowerCase(), { id: proj.id, name: proj.name, localPath: proj.localPath })
  }

  const matchesAllowedRepo = (repoId: string, repoAlias?: string): boolean => {
    if (!allowedRepos) return true
    const idLower = repoId.trim().toLowerCase()
    const aliasLower = (repoAlias || '').trim().toLowerCase()
    if (allowedRepos.has(idLower) || (aliasLower && allowedRepos.has(aliasLower))) return true
    const cat = catalogByKey.get(idLower) || (aliasLower ? catalogByKey.get(aliasLower) : undefined)
    if (cat) {
      if (allowedRepos.has(cat.id.toLowerCase()) || allowedRepos.has(cat.name.toLowerCase()) || allowedRepos.has(cat.localPath.toLowerCase())) {
        return true
      }
    }
    return false
  }

  if (Array.isArray(input.items) && input.items.length > 0) {
    return input.items
      .filter((item) => item && typeof item.repoId === 'string' && item.repoId.trim() && typeof item.branch === 'string' && item.branch.trim())
      .filter((item) => matchesAllowedRepo(item.repoId, item.repoAlias))
      .map((item) => ({
        itemId: item.itemId,
        repoId: item.repoId.trim(),
        repoAlias: item.repoAlias?.trim() || item.repoId.split('/').pop() || item.repoId.trim(),
        branch: item.branch.trim(),
        remote: item.remote?.trim() || undefined,
        origin: item.origin?.trim() || undefined,
        requiresCheckout: item.requiresCheckout,
      }))
  }

  const store = readServerWorkdeskStore(input.baseDir)
  if (!store) return []

  const storeItems =
    Array.isArray(store.items) && store.items.length > 0
      ? store.items
      : Array.isArray(store.findings) && store.findings.length > 0
        ? Object.values(clusterFindingsToCards(store.findings).items)
        : []
  if (storeItems.length === 0) return []

  const dedup = new Set<string>()
  const collected: WorkdeskBatchTargetItem[] = []
  for (const item of storeItems) {
    if (item.cardId !== input.taskId) continue
    if (!matchesAllowedRepo(item.repoId, item.repoAlias)) continue
    const branch = (item.name || '').trim() || 'main'
    const key = `${item.repoId}::${branch}`
    if (dedup.has(key)) continue
    dedup.add(key)

    const upstream = typeof item.meta?.targetBranch === 'string' ? item.meta.targetBranch.trim() : ''
    const primaryBranch = typeof item.meta?.primaryBranch === 'string' ? item.meta.primaryBranch.trim() : undefined
    const remote = upstream.includes('/') ? upstream.split('/')[0] : undefined
    collected.push({
      itemId: item.id,
      repoId: item.repoId,
      repoAlias: item.repoAlias || item.repoId.split('/').pop() || item.repoId,
      branch,
      ...(primaryBranch ? { primaryBranch } : {}),
      remote,
    })
  }
  return collected
}

/**
 * Execute a Workdesk task set via local pre-flight operability checks and an origin-paced staggered queue.
 */
export async function executeWorkdeskBatchTask(input: ExecuteWorkdeskBatchInput): Promise<WorkdeskBatchExecutionReport> {
  const startedAt = Date.now()
  const taskId = input.taskId.trim()
  const concurrency = clampBatchConcurrency(input.concurrency)
  const perOriginConcurrency = Math.min(DEFAULT_PER_ORIGIN_CONCURRENCY, concurrency)
  const staggerMs = typeof input.staggerMs === 'number' && input.staggerMs >= 0 ? input.staggerMs : DEFAULT_QUEUE_STAGGER_MS
  const capability = getWorkdeskBatchTaskCapability(taskId)
  const operation = capability?.operation

  if (!operation || !capability) {
    const emptyBase = {
      taskId,
      operation: 'sync_default_branch' as const,
      dryRun: Boolean(input.dryRun),
      concurrency,
      perOriginConcurrency,
      staggerMs,
      total: 0,
      succeededCount: 0,
      alreadyUpToDateCount: 0,
      skippedCount: 0,
      failedCount: 1,
      rateLimitedCount: 0,
      durationMs: Date.now() - startedAt,
      interruptedByRateLimit: false,
      succeededItems: [],
      unresolvedItems: [
        {
          repoId: '',
          repoAlias: taskId,
          branch: '',
          status: 'failed' as const,
          reasonCode: 'unsupported_task' as const,
          reasonMessage: `暂不支持对该工作台任务（${taskId}）执行队列批处理`,
          suggestion: `当前支持 ${listSupportedWorkdeskBatchTaskIds().join(', ')} 批处理`,
          durationMs: Date.now() - startedAt,
        },
      ],
    }
    return {
      ...emptyBase,
      summaryText: formatWorkdeskBatchSummary(emptyBase, input.locale),
    }
  }

  const targets = resolveTargetItems(input)
  if (targets.length === 0) {
    const emptyBase = {
      taskId,
      operation,
      dryRun: Boolean(input.dryRun),
      concurrency,
      perOriginConcurrency,
      staggerMs,
      total: 0,
      succeededCount: 0,
      alreadyUpToDateCount: 0,
      skippedCount: 0,
      failedCount: 0,
      rateLimitedCount: 0,
      durationMs: Date.now() - startedAt,
      interruptedByRateLimit: false,
      succeededItems: [],
      unresolvedItems: [],
    }
    return {
      ...emptyBase,
      summaryText: formatWorkdeskBatchSummary(emptyBase, input.locale),
    }
  }

  // Phase 1: Pure local pre-flight operability verification (0 network calls, preserves conflicts/dirty states).
  const unresolvedItems: WorkdeskBatchItemResult[] = []
  const operableQueueItems: Array<{
    id: string
    origin: string
    repoKey: string
    target: WorkdeskBatchTargetItem
    resolvedRepoPath: string
    targetRemote?: string
  }> = []

  const preflightCache = new Map<string, ReturnType<typeof checkLocalRepoOperability>>()
  const preflightResults = await Promise.all(
    targets.map(async (target) => {
      const checkStart = Date.now()
      const requiresCheckout = operation === 'sync_default_branch' ? Boolean(target.requiresCheckout) : false
      // Deduplicate repo-level Git status/lock probes across multi-branch items of the same repository so concurrent probes never race on index.lock.
      const probeKey = `${target.repoId}::${target.remote || ''}::${requiresCheckout ? '1' : '0'}::${capability.blockIfDirtyOnTargetBranch ? '1' : '0'}::${capability.requireRemote ? '1' : '0'}`
      let baseCheckPromise = preflightCache.get(probeKey)
      if (!baseCheckPromise) {
        baseCheckPromise = checkLocalRepoOperability(target.repoId, {
          explicitRemote: target.remote,
          requiresCheckout,
          blockIfDirtyOnTargetBranch: capability.blockIfDirtyOnTargetBranch,
          requireRemote: capability.requireRemote,
        })
        preflightCache.set(probeKey, baseCheckPromise)
      }
      const baseCheck = await baseCheckPromise
      if (!baseCheck.operable) {
        return { target, check: baseCheck, durationMs: Date.now() - checkStart }
      }
      if (
        operation === 'sync_default_branch' &&
        baseCheck.isDirty &&
        baseCheck.currentBranch &&
        baseCheck.currentBranch === target.branch &&
        capability.blockIfDirtyOnTargetBranch
      ) {
        const dirtyCheck = await checkLocalRepoOperability(target.repoId, {
          targetBranch: target.branch,
          explicitRemote: target.remote,
          requiresCheckout,
          blockIfDirtyOnTargetBranch: capability.blockIfDirtyOnTargetBranch,
          requireRemote: capability.requireRemote,
        })
        return { target, check: dirtyCheck, durationMs: Date.now() - checkStart }
      }
      return { target, check: baseCheck, durationMs: Date.now() - checkStart }
    })
  )

  for (const { target, check, durationMs } of preflightResults) {
    const alias = target.repoAlias || target.repoId
    if (!check.operable) {
      unresolvedItems.push({
        itemId: target.itemId,
        repoId: target.repoId,
        repoAlias: alias,
        branch: target.branch,
        remote: check.targetRemote || target.remote,
        origin: target.origin || check.originHost,
        status: 'skipped',
        reasonCode: check.reasonCode || 'execution_error',
        reasonMessage: check.reasonMessage || '当前仓库状态不可操作，已安全跳过',
        suggestion: check.suggestion,
        durationMs,
      })
      continue
    }

    if (operation === 'clean_merged_branch' && check.currentBranch && check.currentBranch === target.branch) {
      unresolvedItems.push({
        itemId: target.itemId,
        repoId: target.repoId,
        repoAlias: alias,
        branch: target.branch,
        origin: target.origin || check.originHost,
        status: 'skipped',
        reasonCode: 'dirty_worktree',
        reasonMessage: `当前正在检出 \`${target.branch}\`，已安全跳过（不会强制切出或 reset）`,
        suggestion: '请先切换到主分支后再清理该分支',
        durationMs,
      })
      continue
    }

    if (operation === 'clean_merged_branch' && target.primaryBranch && target.branch === target.primaryBranch) {
      unresolvedItems.push({
        itemId: target.itemId,
        repoId: target.repoId,
        repoAlias: alias,
        branch: target.branch,
        origin: target.origin || check.originHost,
        status: 'skipped',
        reasonCode: 'execution_error',
        reasonMessage: `跳过主分支 \`${target.branch}\`：受保护的主分支不可作为冗余分支清理`,
        durationMs,
      })
      continue
    }

    operableQueueItems.push({
      id: target.itemId || `${target.repoId}::${target.branch}`,
      // Local branch cleanup writes `.git/packed-refs` per repo, so shard per repoKey (1 per repo in parallel across repos).
      origin: operation === 'clean_merged_branch' ? check.repoKey : target.origin || check.originHost || 'local',
      repoKey: check.repoKey,
      target,
      resolvedRepoPath: check.repoPath,
      targetRemote: check.targetRemote || target.remote,
    })
  }

  const succeededItems: WorkdeskBatchItemResult[] = []

  if (input.dryRun) {
    for (const queued of operableQueueItems) {
      succeededItems.push({
        itemId: queued.target.itemId,
        repoId: queued.target.repoId,
        repoAlias: queued.target.repoAlias || queued.target.repoId,
        branch: queued.target.branch,
        remote: queued.targetRemote,
        origin: queued.origin,
        status: 'succeeded',
        reasonCode: 'succeeded',
        reasonMessage: operation === 'clean_merged_branch' ? '本地状态安全，可安全清理已合并分支' : '本地状态安全，可执行同步',
        durationMs: 0,
      })
    }
  } else if (operableQueueItems.length > 0) {
    let queueSucceeded = 0
    let queueUnresolved = unresolvedItems.length
    const effectivePerOriginConcurrency = operation === 'clean_merged_branch' ? 1 : perOriginConcurrency
    const outcomes = await executeOriginAwareQueue<(typeof operableQueueItems)[number], WorkdeskBatchItemResult>({
      items: operableQueueItems,
      concurrency,
      perOriginConcurrency: effectivePerOriginConcurrency,
      staggerMs,
      signal: input.signal,
      isOriginCoolingDown: (origin) => getOriginCooldownRemainingSec(origin),
      onProgress: (progress) => {
        input.onProgress?.({
          taskId,
          completed: preflightResults.length - operableQueueItems.length + progress.completed,
          total: targets.length,
          succeeded: queueSucceeded,
          unresolved: queueUnresolved,
          activeRepos: progress.activeIds,
          coolingOrigins: progress.coolingOrigins,
        })
      },
      onRateLimitedResult: (item, remainingSec) => ({
        itemId: item.target.itemId,
        repoId: item.target.repoId,
        repoAlias: item.target.repoAlias || item.target.repoId,
        branch: item.target.branch,
        remote: item.targetRemote,
        origin: item.origin,
        status: 'skipped',
        reasonCode: 'rate_limited',
        reasonMessage: '同源请求触发风控冷却，已暂停剩余同步以防进一步限流',
        suggestion: `建议等待约 ${remainingSec}s 后继续重试`,
        durationMs: 0,
      }),
      onAbortedResult: (item) => ({
        itemId: item.target.itemId,
        repoId: item.target.repoId,
        repoAlias: item.target.repoAlias || item.target.repoId,
        branch: item.target.branch,
        remote: item.targetRemote,
        origin: item.origin,
        status: 'skipped',
        reasonCode: 'execution_error',
        reasonMessage: '批处理任务已被手动取消',
        durationMs: 0,
      }),
      runItem: async (item) => {
        const itemStart = Date.now()
        const alias = item.target.repoAlias || item.target.repoId
        if (operation === 'clean_merged_branch') {
          try {
            const delRes = await safeDeleteMergedBranch(item.resolvedRepoPath, item.target.branch, item.target.primaryBranch)
            const elapsed = Date.now() - itemStart
            queueSucceeded += 1
            return {
              ok: true,
              result: {
                itemId: item.target.itemId,
                repoId: item.target.repoId,
                repoAlias: alias,
                branch: item.target.branch,
                origin: 'local',
                status: delRes.alreadyGone ? 'already_up_to_date' : 'succeeded',
                reasonCode: delRes.alreadyGone ? 'already_up_to_date' : 'succeeded',
                reasonMessage: delRes.message || `已清理分支 ${item.target.branch}`,
                durationMs: elapsed,
              },
            }
          } catch (err) {
            const elapsed = Date.now() - itemStart
            const classified = classifyDeleteBranchError(err, { branch: item.target.branch, primaryBranch: item.target.primaryBranch })
            queueUnresolved += 1
            return {
              ok: false,
              rateLimited: false,
              result: {
                itemId: item.target.itemId,
                repoId: item.target.repoId,
                repoAlias: alias,
                branch: item.target.branch,
                origin: 'local',
                status: 'failed',
                reasonCode: classified.reasonCode,
                reasonMessage: classified.reasonMessage,
                suggestion: classified.suggestion,
                durationMs: elapsed,
              },
            }
          }
        }
        try {
          const syncRes = await gitSyncBranch(item.resolvedRepoPath, {
            branch: item.target.branch,
            remote: item.targetRemote,
          })
          const elapsed = Date.now() - itemStart
          const alreadyLatest = /already up[- ]to[- ]date|已是最新/i.test(syncRes.message || '')
          queueSucceeded += 1
          return {
            ok: true,
            result: {
              itemId: item.target.itemId,
              repoId: item.target.repoId,
              repoAlias: alias,
              branch: syncRes.branch || item.target.branch,
              remote: syncRes.remote || item.targetRemote,
              origin: item.origin,
              status: alreadyLatest ? 'already_up_to_date' : 'succeeded',
              reasonCode: alreadyLatest ? 'already_up_to_date' : 'succeeded',
              reasonMessage: syncRes.message || `分支 ${item.target.branch} 已同步`,
              durationMs: elapsed,
            },
          }
        } catch (err) {
          const elapsed = Date.now() - itemStart
          const baseClassified = classifySyncError(err, { branch: item.target.branch, remote: item.targetRemote, origin: item.origin })
          const classified = await enrichRemoteSyncDiagnosis(baseClassified, {
            repoPath: item.resolvedRepoPath,
            remote: item.targetRemote,
            alias,
          })
          if (classified.rateLimited) {
            setOriginCooldown(item.origin, classified.cooldownSec ?? 60)
          }
          queueUnresolved += 1
          return {
            ok: false,
            rateLimited: classified.rateLimited,
            cooldownRemainingSec: classified.cooldownSec,
            result: {
              itemId: item.target.itemId,
              repoId: item.target.repoId,
              repoAlias: alias,
              branch: item.target.branch,
              remote: item.targetRemote,
              origin: item.origin,
              status: classified.rateLimited ? 'skipped' : 'failed',
              reasonCode: classified.reasonCode,
              reasonMessage: classified.reasonMessage,
              suggestion: classified.suggestion,
              durationMs: elapsed,
            },
          }
        }
      },
    })

    for (const outcome of outcomes) {
      if (outcome.result.status === 'succeeded' || outcome.result.status === 'already_up_to_date') {
        succeededItems.push(outcome.result)
      } else {
        unresolvedItems.push(outcome.result)
      }
    }
  }

  if (!input.dryRun && succeededItems.length > 0) {
    const storeSnapshot = readServerWorkdeskStore(input.baseDir)
    if (storeSnapshot && Array.isArray(storeSnapshot.findings) && storeSnapshot.findings.length > 0) {
      let findingsChanged = false
      const targetScenario = operation === 'clean_merged_branch' ? 'clean-merged-branch' : 'default-branch-sync'
      const nextFindings = storeSnapshot.findings.map((finding) => {
        const findingScenario = finding.scenarioId || finding.evidence?.ruleId
        if (finding.kind !== 'sync' || findingScenario !== targetScenario || finding.lifecycle !== 'open') return finding
        const matched = succeededItems.some(
          (ok) =>
            (ok.repoId === finding.repoId || (ok.repoAlias && ok.repoAlias === finding.repoAlias)) && (!ok.branch || !finding.target?.name || ok.branch === finding.target.name)
        )
        if (!matched) return finding
        findingsChanged = true
        return { ...finding, lifecycle: 'resolved' as const }
      })
      if (findingsChanged) {
        writeServerWorkdeskStore({ ...storeSnapshot, lastChecked: Date.now(), findings: nextFindings }, input.baseDir)
      }
    }
  }

  let succeededCount = 0
  let alreadyUpToDateCount = 0
  for (const okItem of succeededItems) {
    if (okItem.status === 'already_up_to_date') alreadyUpToDateCount += 1
    else succeededCount += 1
  }

  let skippedCount = 0
  let failedCount = 0
  let rateLimitedCount = 0
  for (const unresolved of unresolvedItems) {
    if (unresolved.reasonCode === 'rate_limited') rateLimitedCount += 1
    if (unresolved.status === 'skipped') skippedCount += 1
    else failedCount += 1
  }

  const maxCooldownSec = Array.from(new Set(operableQueueItems.map((q) => q.origin))).reduce((maxSec, origin) => Math.max(maxSec, getOriginCooldownRemainingSec(origin)), 0)

  const reportBase = {
    taskId,
    operation,
    dryRun: Boolean(input.dryRun),
    concurrency,
    perOriginConcurrency,
    staggerMs,
    total: targets.length,
    succeededCount,
    alreadyUpToDateCount,
    skippedCount,
    failedCount,
    rateLimitedCount,
    durationMs: Date.now() - startedAt,
    interruptedByRateLimit: rateLimitedCount > 0,
    ...(maxCooldownSec > 0 ? { cooldownRemainingSec: maxCooldownSec } : {}),
    succeededItems,
    unresolvedItems,
  }

  return {
    ...reportBase,
    summaryText: formatWorkdeskBatchSummary(reportBase, input.locale),
  }
}
