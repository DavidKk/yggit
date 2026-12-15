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
  type WorkdeskBatchSeverityTier,
  type WorkdeskBatchTargetItem,
} from '@/lib/workdesk/batch-queue-types'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import { buildRemoteHealthFinding, type RemoteInvalidKind } from '@/lib/workdesk/detectors/remote-health'
import { isWorkdeskTargetIgnoredInList, mergeIgnoredWorkdeskTargets } from '@/lib/workdesk/ignored-targets'
import { getWorkdeskBatchTaskCapability, listSupportedWorkdeskBatchTaskIds } from '@/lib/workdesk/task-registry'
import { gitSyncBranch } from '@/services/git/operations'
import { listGitCatalog } from '@/services/git/projects'
import { checkLocalRepoOperability } from '@/services/git/repo-operability'
import { readServerWorkdeskStore, writeServerWorkdeskStore } from '@/services/git/workdesk-agent-tasks-store'

import {
  classifyDeleteBranchError,
  classifyDropStashError,
  classifySyncError,
  enrichRemoteSyncDiagnosis,
  safeDeleteMergedBranch,
  safeDropStaleStash,
} from './workdesk-batch-diagnosis'

export interface ExecuteWorkdeskBatchInput {
  taskId: string
  concurrency?: number
  staggerMs?: number
  dryRun?: boolean
  pilotLimit?: number
  repoIds?: string[]
  itemIds?: string[]
  items?: WorkdeskBatchTargetItem[]
  baseDir?: string
  locale?: string
  signal?: AbortSignal
  onProgress?: (progress: WorkdeskBatchProgressSnapshot) => void
}

function resolveTargetSeverityTier(target: WorkdeskBatchTargetItem): WorkdeskBatchSeverityTier {
  if (target.severityTier === 1 || target.severityTier === 2 || target.severityTier === 3) return target.severityTier
  if (target.stateKind === 'bad') return 3
  if (target.stateKind === 'warn') return 2
  return 1
}

function resolveTargetItems(input: ExecuteWorkdeskBatchInput): WorkdeskBatchTargetItem[] {
  const allowedReposRaw = input.repoIds && input.repoIds.length > 0 ? input.repoIds.map((id) => id.trim().toLowerCase()).filter(Boolean) : null
  const allowedRepos = allowedReposRaw ? new Set(allowedReposRaw) : null
  const allowedItems = input.itemIds && input.itemIds.length > 0 ? new Set(input.itemIds.map((id) => id.trim()).filter(Boolean)) : null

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
      .filter((item) => !allowedItems || (item.itemId && allowedItems.has(item.itemId)))
      .map((item) => ({
        itemId: item.itemId,
        repoId: item.repoId.trim(),
        repoAlias: item.repoAlias?.trim() || item.repoId.split('/').pop() || item.repoId.trim(),
        branch: item.branch.trim(),
        primaryBranch: item.primaryBranch,
        remote: item.remote?.trim() || undefined,
        origin: item.origin?.trim() || undefined,
        requiresCheckout: item.requiresCheckout,
        stateKind: item.stateKind,
        conclusion: item.conclusion,
        stashHash: item.stashHash,
        stashIndex: item.stashIndex,
        stashSubject: item.stashSubject,
        severityTier: item.severityTier,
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
    if (isWorkdeskTargetIgnoredInList(store.ignoredTargets, input.taskId, item.repoId, item.repoAlias)) continue
    if (!matchesAllowedRepo(item.repoId, item.repoAlias)) continue
    if (allowedItems && !allowedItems.has(item.id)) continue
    const branch = (item.name || '').trim() || 'main'
    const key = `${item.repoId}::${branch}::${item.commit || ''}`
    if (dedup.has(key)) continue
    dedup.add(key)

    const upstream = typeof item.meta?.targetBranch === 'string' ? item.meta.targetBranch.trim() : ''
    const primaryBranch = typeof item.meta?.primaryBranch === 'string' ? item.meta.primaryBranch.trim() : undefined
    const stashIndex = typeof item.meta?.stashIndex === 'number' ? item.meta.stashIndex : undefined
    const remote = upstream.includes('/') ? upstream.split('/')[0] : undefined
    collected.push({
      itemId: item.id,
      repoId: item.repoId,
      repoAlias: item.repoAlias || item.repoId.split('/').pop() || item.repoId,
      branch,
      ...(primaryBranch ? { primaryBranch } : {}),
      remote,
      stateKind: item.state,
      conclusion: item.summary,
      ...(item.commit ? { stashHash: item.commit } : {}),
      ...(typeof stashIndex === 'number' ? { stashIndex } : {}),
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
    const baseTier = resolveTargetSeverityTier(target)
    if (!check.operable) {
      const blockedTier: WorkdeskBatchSeverityTier = check.reasonCode === 'conflict_in_progress' || check.reasonCode === 'diverged_non_ff' ? 3 : baseTier === 3 ? 3 : 2
      unresolvedItems.push({
        itemId: target.itemId,
        repoId: target.repoId,
        repoAlias: alias,
        branch: target.branch,
        remote: check.targetRemote || target.remote,
        origin: target.origin || check.originHost,
        status: 'skipped',
        severityTier: blockedTier,
        defaultSelected: false,
        reasonCode: check.reasonCode || 'execution_error',
        reasonMessage: check.reasonMessage || '当前仓库状态不可操作，已安全跳过',
        suggestion: check.suggestion,
        durationMs,
      })
      continue
    }

    if (operation === 'sync_default_branch' && (baseTier === 3 || /分叉|diverg/i.test(target.conclusion || ''))) {
      unresolvedItems.push({
        itemId: target.itemId,
        repoId: target.repoId,
        repoAlias: alias,
        branch: target.branch,
        remote: check.targetRemote || target.remote,
        origin: target.origin || check.originHost,
        status: 'skipped',
        severityTier: 3,
        defaultSelected: false,
        reasonCode: 'diverged_non_ff',
        reasonMessage: target.conclusion || '本地与远程分叉，无法安全快进同步（归为第 3 层人工排查）',
        suggestion: '先完成第 1 层安全同步，再打开仓库对比提交分叉并手工变基或合并',
        durationMs,
      })
      continue
    }

    if (operation === 'sync_default_branch' && baseTier === 2 && /未提交|dirty|暂存|缺少远程|upstream/i.test(target.conclusion || '')) {
      unresolvedItems.push({
        itemId: target.itemId,
        repoId: target.repoId,
        repoAlias: alias,
        branch: target.branch,
        remote: check.targetRemote || target.remote,
        origin: target.origin || check.originHost,
        status: 'skipped',
        severityTier: 2,
        defaultSelected: false,
        reasonCode: /未提交|dirty|暂存/i.test(target.conclusion || '') ? 'dirty_worktree' : 'auth_or_remote_missing',
        reasonMessage: target.conclusion || '需先补充前置检查条件（归为第 2 层）',
        suggestion: '请先处理工作区变更或绑定远端上游分支后再同步',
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
        severityTier: 2,
        defaultSelected: false,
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
        severityTier: 3,
        defaultSelected: false,
        reasonCode: 'execution_error',
        reasonMessage: `跳过主分支 \`${target.branch}\`：受保护的主分支不可作为冗余分支清理`,
        durationMs,
      })
      continue
    }

    operableQueueItems.push({
      id: target.itemId || `${target.repoId}::${target.branch}::${target.stashHash || ''}`,
      // Local branch/stash cleanup mutates packed-refs or refs/stash per repo, so shard per repoKey.
      origin: operation === 'clean_merged_branch' || operation === 'clean_stale_stash' ? check.repoKey : target.origin || check.originHost || 'local',
      repoKey: check.repoKey,
      target: { ...target, severityTier: baseTier },
      resolvedRepoPath: check.repoPath,
      targetRemote: check.targetRemote || target.remote,
    })
  }

  // Layer queue execution from lowest-severity (Tier 1 safe) to higher-severity items; drop higher stash indices first.
  operableQueueItems.sort((a, b) => {
    const tierDiff = resolveTargetSeverityTier(a.target) - resolveTargetSeverityTier(b.target)
    if (tierDiff !== 0) return tierDiff
    if (operation === 'clean_stale_stash' && a.repoKey === b.repoKey) {
      return (b.target.stashIndex ?? 0) - (a.target.stashIndex ?? 0)
    }
    return 0
  })
  unresolvedItems.sort((a, b) => (a.severityTier ?? 2) - (b.severityTier ?? 2))

  const succeededItems: WorkdeskBatchItemResult[] = []
  let activeQueueItems = operableQueueItems
  const deferredPilotRepoIds: string[] = []
  const pilotLimit = typeof input.pilotLimit === 'number' && Number.isFinite(input.pilotLimit) && input.pilotLimit > 0 ? Math.trunc(input.pilotLimit) : 0
  if (!input.dryRun && pilotLimit > 0 && operableQueueItems.length > 0) {
    const distinctRepoIds: string[] = []
    const repoSet = new Set<string>()
    for (const q of operableQueueItems) {
      if (!repoSet.has(q.target.repoId)) {
        repoSet.add(q.target.repoId)
        distinctRepoIds.push(q.target.repoId)
      }
    }
    if (distinctRepoIds.length > pilotLimit) {
      const pilotRepos = new Set(distinctRepoIds.slice(0, pilotLimit))
      activeQueueItems = operableQueueItems.filter((q) => pilotRepos.has(q.target.repoId))
      deferredPilotRepoIds.push(...distinctRepoIds.slice(pilotLimit))
    }
  }
  const pilotApplied = deferredPilotRepoIds.length > 0

  if (input.dryRun) {
    for (const queued of operableQueueItems) {
      const tier = resolveTargetSeverityTier(queued.target)
      const defaultMsg =
        operation === 'clean_stale_stash'
          ? tier === 1
            ? '来源分支已合并，可作为第 1 层优先安全清理'
            : '长期未清理且来源未合并，建议第 2 层二次核对后清理'
          : operation === 'clean_merged_branch'
            ? '本地状态安全，可安全清理已合并分支'
            : '本地状态安全，可执行同步'
      succeededItems.push({
        itemId: queued.target.itemId,
        repoId: queued.target.repoId,
        repoAlias: queued.target.repoAlias || queued.target.repoId,
        branch: queued.target.branch,
        remote: queued.targetRemote,
        origin: queued.origin,
        status: 'succeeded',
        severityTier: tier,
        defaultSelected: tier === 1,
        reasonCode: 'succeeded',
        reasonMessage: queued.target.conclusion?.trim() || defaultMsg,
        durationMs: 0,
      })
    }
  } else if (activeQueueItems.length > 0) {
    let queueSucceeded = 0
    let queueUnresolved = unresolvedItems.length
    const liveSucceededItems: WorkdeskBatchItemResult[] = []
    const liveUnresolvedItems: WorkdeskBatchItemResult[] = [...unresolvedItems]
    const totalScopeItems = unresolvedItems.length + activeQueueItems.length
    const effectivePerOriginConcurrency = operation === 'clean_merged_branch' || operation === 'clean_stale_stash' ? 1 : perOriginConcurrency
    const emitLiveProgress = (activeRepos: string[], coolingOrigins: Array<{ origin: string; remainingSec: number }>) => {
      input.onProgress?.({
        taskId,
        completed: liveSucceededItems.length + liveUnresolvedItems.length,
        total: totalScopeItems,
        succeeded: queueSucceeded,
        unresolved: queueUnresolved,
        activeRepos,
        coolingOrigins,
        succeededItems: [...liveSucceededItems],
        unresolvedItems: [...liveUnresolvedItems],
      })
    }
    const pushLiveOutcome = (itemResult: WorkdeskBatchItemResult) => {
      if (itemResult.status === 'succeeded' || itemResult.status === 'already_up_to_date') {
        liveSucceededItems.push(itemResult)
      } else {
        liveUnresolvedItems.push(itemResult)
      }
      emitLiveProgress([], [])
    }
    if (unresolvedItems.length > 0) {
      emitLiveProgress([], [])
    }
    const outcomes = await executeOriginAwareQueue<(typeof activeQueueItems)[number], WorkdeskBatchItemResult>({
      items: activeQueueItems,
      concurrency,
      perOriginConcurrency: effectivePerOriginConcurrency,
      staggerMs,
      signal: input.signal,
      isOriginCoolingDown: (origin) => getOriginCooldownRemainingSec(origin),
      onProgress: (progress) => {
        emitLiveProgress(progress.activeIds, progress.coolingOrigins)
      },
      onRateLimitedResult: (item, remainingSec) => {
        const res: WorkdeskBatchItemResult = {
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
        }
        pushLiveOutcome(res)
        return res
      },
      onAbortedResult: (item) => {
        const res: WorkdeskBatchItemResult = {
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
        }
        pushLiveOutcome(res)
        return res
      },
      runItem: async (item) => {
        const itemStart = Date.now()
        const alias = item.target.repoAlias || item.target.repoId
        if (operation === 'clean_merged_branch') {
          try {
            const delRes = await safeDeleteMergedBranch(item.resolvedRepoPath, item.target.branch, item.target.primaryBranch)
            const elapsed = Date.now() - itemStart
            queueSucceeded += 1
            const res: WorkdeskBatchItemResult = {
              itemId: item.target.itemId,
              repoId: item.target.repoId,
              repoAlias: alias,
              branch: item.target.branch,
              origin: 'local',
              status: delRes.alreadyGone ? 'already_up_to_date' : 'succeeded',
              reasonCode: delRes.alreadyGone ? 'already_up_to_date' : 'succeeded',
              reasonMessage: delRes.message || `已清理分支 ${item.target.branch}`,
              durationMs: elapsed,
            }
            pushLiveOutcome(res)
            return { ok: true, result: res }
          } catch (err) {
            const elapsed = Date.now() - itemStart
            const classified = classifyDeleteBranchError(err, { branch: item.target.branch, primaryBranch: item.target.primaryBranch })
            queueUnresolved += 1
            const res: WorkdeskBatchItemResult = {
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
            }
            pushLiveOutcome(res)
            return { ok: false, rateLimited: false, result: res }
          }
        }
        if (operation === 'clean_stale_stash') {
          try {
            const dropRes = await safeDropStaleStash(item.resolvedRepoPath, item.target.branch, item.target.stashHash)
            const elapsed = Date.now() - itemStart
            queueSucceeded += 1
            const res: WorkdeskBatchItemResult = {
              itemId: item.target.itemId,
              repoId: item.target.repoId,
              repoAlias: alias,
              branch: item.target.branch,
              origin: 'local',
              status: dropRes.alreadyGone ? 'already_up_to_date' : 'succeeded',
              severityTier: resolveTargetSeverityTier(item.target),
              reasonCode: dropRes.alreadyGone ? 'already_up_to_date' : 'succeeded',
              reasonMessage: dropRes.message || `已清理暂存 ${item.target.branch}`,
              durationMs: elapsed,
            }
            pushLiveOutcome(res)
            return { ok: true, result: res }
          } catch (err) {
            const elapsed = Date.now() - itemStart
            const classified = classifyDropStashError(err, { stashRef: item.target.branch })
            queueUnresolved += 1
            const res: WorkdeskBatchItemResult = {
              itemId: item.target.itemId,
              repoId: item.target.repoId,
              repoAlias: alias,
              branch: item.target.branch,
              origin: 'local',
              status: 'failed',
              severityTier: resolveTargetSeverityTier(item.target),
              reasonCode: classified.reasonCode,
              reasonMessage: classified.reasonMessage,
              suggestion: classified.suggestion,
              durationMs: elapsed,
            }
            pushLiveOutcome(res)
            return { ok: false, rateLimited: false, result: res }
          }
        }
        try {
          const syncRes = await gitSyncBranch(item.resolvedRepoPath, {
            branch: item.target.branch,
            remote: item.targetRemote,
          })
          const elapsed = Date.now() - itemStart
          const alreadyLatest = /already up[- ]to[- ]date|已是最新/i.test(syncRes.message || '')
          const syncedBranch = syncRes.branch || item.target.branch
          const syncedRemote = syncRes.remote || item.targetRemote
          const cleanSyncMessage = input.locale?.startsWith('en')
            ? alreadyLatest
              ? 'Already up to date'
              : `Synced branch ${syncedBranch} with ${syncedRemote}/${syncedBranch}`
            : alreadyLatest
              ? '已是最新'
              : `分支 ${syncedBranch} 已同步`
          queueSucceeded += 1
          const res: WorkdeskBatchItemResult = {
            itemId: item.target.itemId,
            repoId: item.target.repoId,
            repoAlias: alias,
            branch: syncedBranch,
            remote: syncedRemote,
            origin: item.origin,
            status: alreadyLatest ? 'already_up_to_date' : 'succeeded',
            reasonCode: alreadyLatest ? 'already_up_to_date' : 'succeeded',
            reasonMessage: cleanSyncMessage,
            durationMs: elapsed,
          }
          pushLiveOutcome(res)
          return { ok: true, result: res }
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
          const shouldAutoIgnore = Boolean(classified.permanentInvalidRemote && !input.dryRun)
          queueUnresolved += 1
          const res: WorkdeskBatchItemResult = {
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
            ...(shouldAutoIgnore ? { autoIgnored: true } : {}),
            durationMs: elapsed,
          }
          pushLiveOutcome(res)
          return {
            ok: false,
            rateLimited: classified.rateLimited,
            cooldownRemainingSec: classified.cooldownSec,
            result: res,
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

  const autoIgnoredItems = !input.dryRun ? unresolvedItems.filter((item) => item.autoIgnored === true && Boolean(item.repoId)) : []
  if (!input.dryRun && (succeededItems.length > 0 || autoIgnoredItems.length > 0)) {
    const storeSnapshot = readServerWorkdeskStore(input.baseDir) ?? { version: 1, lastChecked: Date.now(), findings: [] }
    let storeChanged = false
    const targetScenario = operation === 'clean_merged_branch' ? 'clean-merged-branch' : operation === 'clean_stale_stash' ? 'clean-stale-stash' : 'default-branch-sync'

    const nextFindings = Array.isArray(storeSnapshot.findings)
      ? storeSnapshot.findings.map((finding) => {
          const findingScenario = finding.scenarioId || finding.evidence?.ruleId
          if (finding.kind !== 'sync' || findingScenario !== targetScenario || finding.lifecycle !== 'open') return finding
          const matchedResolved = succeededItems.some(
            (ok) =>
              (ok.repoId === finding.repoId || (ok.repoAlias && ok.repoAlias === finding.repoAlias)) && (!ok.branch || !finding.target?.name || ok.branch === finding.target.name)
          )
          if (matchedResolved) {
            storeChanged = true
            return { ...finding, lifecycle: 'resolved' as const }
          }
          const matchedIgnored = autoIgnoredItems.some((ig) => ig.repoId === finding.repoId || (ig.repoAlias && ig.repoAlias === finding.repoAlias))
          if (matchedIgnored) {
            storeChanged = true
            return { ...finding, lifecycle: 'dismissed' as const }
          }
          return finding
        })
      : []

    let nextIgnoredTargets = storeSnapshot.ignoredTargets
    const updatedFindings = [...nextFindings]
    if (autoIgnoredItems.length > 0) {
      nextIgnoredTargets = mergeIgnoredWorkdeskTargets(
        storeSnapshot.ignoredTargets,
        autoIgnoredItems.map((it) => ({
          taskId,
          repoId: it.repoId,
          repoAlias: it.repoAlias,
          markState: 'invalid' as const,
          markedBy: 'program' as const,
          reason: it.reasonMessage,
          auto: true,
        }))
      )
      for (const it of autoIgnoredItems) {
        const msg = it.reasonMessage || ''
        const invalidKind: RemoteInvalidKind = /归档|archived/i.test(msg)
          ? 'archived'
          : /禁用|disabled/i.test(msg)
            ? 'disabled'
            : /未配置/i.test(msg)
              ? 'missing_remote'
              : 'not_found'
        const healthFinding = buildRemoteHealthFinding({
          repoId: it.repoId,
          repoAlias: it.repoAlias,
          remoteName: it.remote || 'origin',
          invalidKind,
          conclusion: it.reasonMessage,
        })
        const existingIdx = updatedFindings.findIndex((f) => f.id === healthFinding.id)
        if (existingIdx >= 0) {
          updatedFindings[existingIdx] = healthFinding
        } else {
          updatedFindings.push(healthFinding)
        }
      }
      storeChanged = true
    }

    if (storeChanged) {
      writeServerWorkdeskStore(
        {
          ...storeSnapshot,
          lastChecked: Date.now(),
          findings: updatedFindings,
          ...(nextIgnoredTargets && nextIgnoredTargets.length > 0 ? { ignoredTargets: nextIgnoredTargets } : {}),
        },
        input.baseDir
      )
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

  const maxCooldownSec = Array.from(new Set(activeQueueItems.map((q) => q.origin))).reduce((maxSec, origin) => Math.max(maxSec, getOriginCooldownRemainingSec(origin)), 0)
  const interruptedByAbort = Boolean(input.signal?.aborted)
  const unfinishedRepoIds = new Set<string>(deferredPilotRepoIds)
  for (const unresolved of unresolvedItems) {
    if (unresolved.reasonCode === 'rate_limited' || unresolved.reasonMessage === '批处理任务已被手动取消') {
      if (unresolved.repoId) unfinishedRepoIds.add(unresolved.repoId)
    }
  }
  const remainingRepoIds = Array.from(unfinishedRepoIds)

  const reportBase = {
    taskId,
    operation,
    dryRun: Boolean(input.dryRun),
    concurrency,
    perOriginConcurrency,
    staggerMs,
    total: input.dryRun ? targets.length : unresolvedItems.length + succeededItems.length,
    succeededCount,
    alreadyUpToDateCount,
    skippedCount,
    failedCount,
    rateLimitedCount,
    durationMs: Date.now() - startedAt,
    interruptedByRateLimit: rateLimitedCount > 0,
    ...(interruptedByAbort ? { interruptedByAbort: true } : {}),
    ...(pilotApplied ? { pilotApplied: true } : {}),
    ...(remainingRepoIds.length > 0 ? { remainingCount: remainingRepoIds.length, remainingRepoIds } : {}),
    ...(maxCooldownSec > 0 ? { cooldownRemainingSec: maxCooldownSec } : {}),
    succeededItems,
    unresolvedItems,
  }

  return {
    ...reportBase,
    summaryText: formatWorkdeskBatchSummary(reportBase, input.locale),
  }
}
