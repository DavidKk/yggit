/**
 * Deterministic clustering algorithm mapping Finding[] to WorkCard[] and WorkItem[].
 * Adheres to docs/technical/yggit-workdesk-architecture.md §4.5
 */

import type { Finding, WorkCard, WorkItem } from '@/lib/workdesk/types'

export interface ClusterResult {
  cards: WorkCard[]
  items: Record<string, WorkItem>
}

/**
 * Cluster raw findings into user-facing actionable cards across the 4 lanes:
 * - branch: Branch maintenance
 * - merge: Merge & integration
 * - standard: Engineering standards
 * - review: Code review
 */
interface HygieneCardSpec {
  ruleId: string
  cardId: string
  groupKey: string
  title: string
  summary: string
  iconName: string
  itemPrefix: string
  scopeUnit: '分支' | '条暂存' | '个 Worktree'
  buildMeta: (finding: Finding, details: Record<string, unknown>) => WorkItem['meta']
}

const HYGIENE_CARD_SPECS: HygieneCardSpec[] = [
  {
    ruleId: 'clean-merged-branch',
    cardId: 'clean-merged-branches',
    groupKey: 'branch:clean-merged',
    title: '清理已合并本地分支',
    summary: '检测已合并到主分支的冗余本地分支，支持一键确认清理',
    iconName: 'LuEraser',
    itemPrefix: 'item_clean_merged_',
    scopeUnit: '分支',
    buildMeta: (_finding, details) => ({
      cleanupAction: 'delete_branch',
      primaryBranch: (details.primaryBranch as string) || 'main',
    }),
  },
  {
    ruleId: 'clean-stale-stash',
    cardId: 'clean-stale-stashes',
    groupKey: 'branch:clean-stashes',
    title: '清理过期或已合并暂存',
    summary: '检测来源分支已合并到主分支或超过 3 个月的 Stash 暂存，提示确认清理',
    iconName: 'LuArchive',
    itemPrefix: 'item_clean_stash_',
    scopeUnit: '条暂存',
    buildMeta: (finding, details) => {
      const stashRef = (details.stashRef as string) || finding.target?.name || 'stash@{0}'
      const parsedIdx = typeof details.stashIndex === 'number' ? details.stashIndex : Number(stashRef.match(/^stash@\{(\d+)\}$/)?.[1] ?? 0)
      return {
        cleanupAction: 'drop_stash',
        stashIndex: parsedIdx,
        sourceBranch: (details.sourceBranch as string) || '',
        ageDays: typeof details.ageDays === 'number' ? details.ageDays : 0,
        commitsBehind: typeof details.commitsBehind === 'number' ? details.commitsBehind : 0,
      }
    },
  },
  {
    ruleId: 'stale-diverged-branch',
    cardId: 'review-stale-diverged-branches',
    groupKey: 'branch:stale-diverged',
    title: '确认长期偏离的闲置分支',
    summary: '检测超过 2-3 个月未提交且与主分支相差较多提交的分支，评估是否仍有必要保留',
    iconName: 'LuHistory',
    itemPrefix: 'item_stale_diverged_',
    scopeUnit: '分支',
    buildMeta: (_finding, details) => ({
      cleanupAction: 'delete_stale_branch',
      ageDays: typeof details.ageDays === 'number' ? details.ageDays : 0,
      aheadPrimary: typeof details.aheadPrimary === 'number' ? details.aheadPrimary : 0,
      behindPrimary: typeof details.behindPrimary === 'number' ? details.behindPrimary : 0,
      totalCommitDiff: typeof details.totalCommitDiff === 'number' ? details.totalCommitDiff : 0,
    }),
  },
  {
    ruleId: 'clean-worktree-hygiene',
    cardId: 'clean-worktrees',
    groupKey: 'branch:clean-worktrees',
    title: '清理已合并或失效 Worktree',
    summary: '检测关联分支已合并、工作目录不存在或长期废弃的独立 Worktree',
    iconName: 'LuGitFork',
    itemPrefix: 'item_clean_worktree_',
    scopeUnit: '个 Worktree',
    buildMeta: (_finding, details) => ({
      cleanupAction: (details.cleanupAction as string) || 'prune_worktree',
      worktreePath: (details.worktreePath as string) || '',
      repoPath: (details.repoPath as string) || '',
      forceRemove: Boolean(details.forceRemove),
    }),
  },
]

function appendHygieneCards(openFindings: Finding[], cards: WorkCard[], items: Record<string, WorkItem>, inMemoryDismissedIds?: Set<string>): void {
  for (const spec of HYGIENE_CARD_SPECS) {
    const matched = openFindings.filter((f) => f.evidence?.ruleId === spec.ruleId)
    if (matched.length === 0) continue
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of matched) {
      const itemId = `${spec.itemPrefix}${finding.id}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)
      const details = (finding.evidence?.details || {}) as Record<string, unknown>

      items[itemId] = {
        id: itemId,
        cardId: spec.cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: (details.branch as string) || (details.stashRef as string) || finding.target?.name || 'item',
        summary: (details.conclusion as string) || spec.summary,
        state: (details.stateKind as 'safe' | 'warn' | 'bad') || 'warn',
        findingIds: [finding.id],
        commit: finding.evidence?.commits?.[0],
        paths: finding.evidence?.paths,
        meta: spec.buildMeta(finding, details),
      }
    }

    cards.push({
      id: spec.cardId,
      groupKey: spec.groupKey,
      title: spec.title,
      summary: spec.summary,
      scope: `${projectSet.size} 个项目 · ${itemIds.length} ${spec.scopeUnit}`,
      projectCount: projectSet.size,
      iconName: spec.iconName,
      categoryId: 'branch',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(spec.cardId) ?? false,
      createdAt: Math.min(...matched.map((f) => f.observedAt)),
      updatedAt: Math.max(...matched.map((f) => f.observedAt)),
    })
  }
}

export function clusterFindingsToCards(findings: Finding[], inMemoryDismissedIds?: Set<string>): ClusterResult {
  const items: Record<string, WorkItem> = {}
  const cards: WorkCard[] = []

  // Filter open findings
  const openFindings = findings.filter((f) => f.lifecycle === 'open')

  // --- Group 1: Default Branch Sync (Lane: branch) ---
  const syncFindings = openFindings.filter((f) => {
    if (f.evidence?.ruleId !== 'default-branch-sync') return false
    const details = f.evidence?.details as Record<string, unknown> | undefined
    const ahead = typeof details?.ahead === 'number' ? details.ahead : undefined
    const behind = typeof details?.behind === 'number' ? details.behind : undefined
    const upstream = typeof details?.upstream === 'string' ? details.upstream : ''
    // Local-only ahead branches with an upstream and zero incoming commits do not need pull sync
    if (behind === 0 && ahead !== undefined && ahead > 0 && upstream) {
      return false
    }
    return true
  })
  if (syncFindings.length > 0) {
    const cardId = 'sync-default-branches'
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of syncFindings) {
      const itemId = `item_sync_${finding.repoId}_${encodeURIComponent(finding.target?.name || 'default')}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)

      const stateKind = (finding.evidence?.details?.stateKind as 'safe' | 'warn' | 'bad') || 'safe'
      const conclusion = (finding.evidence?.details?.conclusion as string) || '远程领先，可安全快进'
      const details = (finding.evidence?.details || {}) as Record<string, unknown>

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: finding.target?.name || 'main',
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        commit: finding.evidence?.commits?.[0],
        paths: finding.evidence?.paths,
        meta: {
          ruleId: 'default-branch-sync',
          ...(typeof details.upstream === 'string' && details.upstream ? { targetBranch: details.upstream } : {}),
          ...(typeof details.ahead === 'number' ? { ahead: details.ahead } : {}),
          ...(typeof details.behind === 'number' ? { behind: details.behind } : {}),
        },
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'sync:default-branches',
      title: '同步默认分支',
      summary: '检查各项目默认分支与远端的同步状态，识别可安全快进的项目',
      scope: `${projectSet.size} 个项目`,
      projectCount: projectSet.size,
      iconName: 'LuRefreshCw',
      categoryId: 'branch',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...syncFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...syncFindings.map((f) => f.observedAt)),
    })
  }

  // --- Group 1b: Remote Health Audit (Lane: branch) ---
  const remoteHealthFindings = openFindings.filter((f) => f.evidence?.ruleId === 'remote-health-audit' || f.scenarioId === 'remote-health-audit')
  if (remoteHealthFindings.length > 0) {
    const cardId = 'remote-health-audit'
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of remoteHealthFindings) {
      const itemId = `item_remote_health_${finding.repoId}_${encodeURIComponent(finding.target?.name || 'origin')}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)
      const details = (finding.evidence?.details || {}) as Record<string, unknown>
      const stateKind = (details.stateKind as 'safe' | 'warn' | 'bad') || 'warn'
      const conclusion = (details.conclusion as string) || '远端源已归档或不存在，无法同步代码'

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: finding.target?.name || 'origin',
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        meta: {
          ruleId: 'remote-health-audit',
          ...(typeof details.invalidKind === 'string' ? { invalidKind: details.invalidKind } : {}),
          ...(typeof details.remoteUrl === 'string' ? { remoteUrl: details.remoteUrl } : {}),
        },
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'branch:remote-health',
      title: '失效与归档远程仓库巡检',
      summary: '识别远端已归档、禁用或 404 不存在的仓库并自动避让同步队列，支持逐项重检或恢复',
      scope: `${projectSet.size} 个项目`,
      projectCount: projectSet.size,
      iconName: 'LuArchive',
      categoryId: 'branch',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...remoteHealthFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...remoteHealthFindings.map((f) => f.observedAt)),
    })
  }

  // --- Group 2: Worktree & Parallel Development (Lane: branch) ---
  const parallelFindings = openFindings.filter((f) => f.evidence?.ruleId === 'worktree-parallel' || f.evidence?.ruleId === 'feature-branch-health')
  if (parallelFindings.length > 0) {
    const cardId = 'worktree-parallel-dev'
    const itemIds: string[] = []
    const projectSet = new Set<string>()
    let worktreeCount = 0

    for (const finding of parallelFindings) {
      const isWt = finding.evidence?.ruleId === 'worktree-parallel'
      if (isWt) worktreeCount++
      const itemId = `item_parallel_${finding.id}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)

      const stateKind = (finding.evidence?.details?.stateKind as 'safe' | 'warn' | 'bad') || 'safe'
      const conclusion = (finding.evidence?.details?.conclusion as string) || '并行开发进行中'
      const itemName = (finding.evidence?.details?.branch as string) || finding.target?.name || 'feature'
      const details = (finding.evidence?.details || {}) as Record<string, unknown>

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: itemName,
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        commit: finding.evidence?.commits?.[0],
        paths: finding.evidence?.paths,
        meta: {
          ruleId: finding.evidence?.ruleId || 'worktree-parallel',
          ...(typeof details.worktreePath === 'string' && details.worktreePath ? { worktreePath: details.worktreePath } : {}),
          ...(typeof details.ahead === 'number' ? { ahead: details.ahead } : {}),
          ...(typeof details.behind === 'number' ? { behind: details.behind } : {}),
        },
      }
    }

    const scope = worktreeCount > 0 ? `${projectSet.size} 个项目 · ${worktreeCount} Worktrees` : `${projectSet.size} 个项目`

    cards.push({
      id: cardId,
      groupKey: 'worktree:parallel-dev',
      title: '检查并行开发工作',
      summary: '巡检各项目的独立 Worktree 与特性分支健康度',
      scope,
      projectCount: projectSet.size,
      iconName: 'LuGitFork',
      categoryId: 'branch',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...parallelFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...parallelFindings.map((f) => f.observedAt)),
    })
  }

  appendHygieneCards(openFindings, cards, items, inMemoryDismissedIds)

  // --- Group 3: Merge & Diverged Branches (Lane: merge) ---
  const mergeFindings = openFindings.filter((f) => f.kind === 'merge')
  if (mergeFindings.length > 0) {
    const cardId = 'merge-diverged-branches'
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of mergeFindings) {
      const itemId = `item_merge_${finding.id}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)

      const stateKind = (finding.evidence?.details?.stateKind as 'safe' | 'warn' | 'bad') || 'warn'
      const conclusion = (finding.evidence?.details?.conclusion as string) || '本地分支与远端分叉，需合并或变基'
      const details = (finding.evidence?.details || {}) as Record<string, unknown>
      const upstream = (typeof details.upstream === 'string' && details.upstream) || finding.sources?.[0]?.name || ''

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: finding.target?.name || 'diverged',
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        commit: finding.evidence?.commits?.[0],
        paths: finding.evidence?.paths,
        meta: {
          ruleId: 'merge-diverged-branch',
          ...(upstream ? { targetBranch: upstream } : {}),
          ...(typeof details.ahead === 'number' ? { ahead: details.ahead } : {}),
          ...(typeof details.behind === 'number' ? { behind: details.behind } : {}),
        },
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'merge:diverged-branches',
      title: '核对分叉与待合并分支',
      summary: '检测本地与远端分叉或存在潜在冲突的分支，指引合并或变基',
      scope: `${projectSet.size} 个项目`,
      projectCount: projectSet.size,
      iconName: 'LuGitMerge',
      categoryId: 'merge',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...mergeFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...mergeFindings.map((f) => f.observedAt)),
    })
  }

  // --- Group 4: Engineering Standards & Branch Hygiene (Lane: standard) ---
  const standardFindings = openFindings.filter((f) => f.kind === 'custom' && (f.evidence?.ruleId === 'standard-branch-naming' || f.evidence?.ruleId === 'standard-commit-message'))
  if (standardFindings.length > 0) {
    const cardId = 'standard-repo-hygiene'
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of standardFindings) {
      const itemId = `item_standard_${finding.id}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)

      const stateKind = (finding.evidence?.details?.stateKind as 'safe' | 'warn' | 'bad') || 'warn'
      const conclusion = (finding.evidence?.details?.conclusion as string) || '未遵循团队研发规范'

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: finding.target?.name || 'standard',
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        commit: finding.evidence?.commits?.[0],
        paths: finding.evidence?.paths,
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'standard:repo-hygiene',
      title: '研发规范与分支命名巡检',
      summary: '巡检未遵循团队约定的分支命名及规范校验',
      scope: `${projectSet.size} 个项目`,
      projectCount: projectSet.size,
      iconName: 'LuFlag',
      categoryId: 'standard',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...standardFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...standardFindings.map((f) => f.observedAt)),
    })
  }

  // --- Group 4.15: Case-Sensitivity Rename & Index Collision Detection (Lane: standard) ---
  const caseFindings = openFindings.filter((f) => f.evidence?.ruleId === 'standard-case-sensitivity')
  if (caseFindings.length > 0) {
    const cardId = 'standard-case-sensitivity'
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of caseFindings) {
      const itemId = `item_case_${finding.id}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)

      const details = (finding.evidence?.details || {}) as Record<string, unknown>
      const stateKind = (details.stateKind as 'safe' | 'warn' | 'bad') || (finding.severity === 'blocking' ? 'bad' : 'warn')
      const conclusion = (details.conclusion as string) || '检测到 Git 路径大小写冲突或仅大小写变更'

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: finding.target?.name || 'path',
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        paths: finding.evidence?.paths,
        meta: {
          cleanupAction: 'fix_case_issues',
          caseKind: typeof details.caseKind === 'string' ? details.caseKind : 'rename',
          repoPath: typeof details.repoPath === 'string' ? details.repoPath : '',
          ...(typeof details.oldPath === 'string' && details.oldPath ? { caseOldPath: details.oldPath } : {}),
          ...(typeof details.newPath === 'string' && details.newPath ? { caseNewPath: details.newPath } : {}),
        },
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'standard:case-sensitivity',
      title: '文件名大小写与索引碰撞检测',
      summary: '检测 macOS 下仅大小写变更及 Git 索引大小写重名，避免推向 Linux/CI 导致无法对应或提交失败',
      scope: `${projectSet.size} 个项目`,
      projectCount: projectSet.size,
      iconName: 'LuCaseSensitive',
      categoryId: 'standard',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...caseFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...caseFindings.map((f) => f.observedAt)),
    })
  }

  // --- Group 4.2: Project Organization & Architecture Hygiene (Lane: standard) ---
  const orgFindings = openFindings.filter((f) => f.evidence?.ruleId === 'project-organization-hygiene')
  if (orgFindings.length > 0) {
    const cardId = 'standard-project-organization'
    const itemIds: string[] = []
    let totalBloatedProjects = 0

    for (const finding of orgFindings) {
      const groupName = (finding.evidence?.details?.groupName as string) || finding.target?.name || 'group'
      const projectCount = (finding.evidence?.details?.projectCount as number) || 0
      totalBloatedProjects += projectCount

      const itemId = `item_org_${finding.id}`
      itemIds.push(itemId)

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: groupName,
        name: `分组: ${groupName}`,
        summary: (finding.evidence?.details?.conclusion as string) || `分组包含 ${projectCount} 个项目，建议使用 Agent 整理分类`,
        state: 'warn',
        findingIds: [finding.id],
        paths: finding.evidence?.paths,
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'standard:project-organization',
      title: '多仓库分组与架构治理巡检',
      summary: '巡检单分组堆叠的大量仓库，由 Agent 辅助归类整理',
      scope: `${totalBloatedProjects} 个项目`,
      projectCount: totalBloatedProjects,
      iconName: 'LuFolderTree',
      categoryId: 'standard',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...orgFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...orgFindings.map((f) => f.observedAt)),
    })
  }

  // --- Group 5: Code Review & Pending Changes (Lane: review) ---
  const sensitiveFindings = openFindings.filter((f) => f.kind === 'review' && f.evidence?.ruleId === 'review-sensitive-secrets')
  if (sensitiveFindings.length > 0) {
    const cardId = 'review-sensitive-secrets'
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of sensitiveFindings) {
      const itemId = `item_secret_${finding.id}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)

      const details = (finding.evidence?.details || {}) as Record<string, unknown>
      const stateKind = (details.stateKind as 'safe' | 'warn' | 'bad') || (finding.severity === 'blocking' ? 'bad' : 'warn')
      const conclusion = (details.conclusion as string) || '检测到疑似敏感信息或凭据泄露风险，建议交给 Agent 真实复核'

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: finding.target?.name || 'HEAD',
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        commit: finding.evidence?.commits?.[0],
        paths: finding.evidence?.paths,
        meta: {
          ruleId: 'review-sensitive-secrets',
          ...(typeof details.scope === 'string' ? { secretScope: details.scope } : {}),
          ...(typeof details.reason === 'string' ? { secretReason: details.reason } : {}),
          ...(typeof details.filePath === 'string' && details.filePath ? { filePath: details.filePath } : {}),
        },
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'review:sensitive-secrets',
      title: '敏感信息与凭据防泄露检测',
      summary: '程序扫描工作区、未推送提交代码及提交说明中的 Token / 私钥 / .env，可随时交给 Agent 真实复核',
      scope: `${projectSet.size} 个项目`,
      projectCount: projectSet.size,
      iconName: 'LuShieldAlert',
      categoryId: 'review',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...sensitiveFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...sensitiveFindings.map((f) => f.observedAt)),
    })
  }

  const reviewFindings = openFindings.filter((f) => f.kind === 'review' && f.evidence?.ruleId !== 'review-sensitive-secrets')
  if (reviewFindings.length > 0) {
    const cardId = 'review-pending-commits'
    const itemIds: string[] = []
    const projectSet = new Set<string>()

    for (const finding of reviewFindings) {
      const itemId = `item_review_${finding.id}`
      itemIds.push(itemId)
      projectSet.add(finding.repoId)

      const stateKind = (finding.evidence?.details?.stateKind as 'safe' | 'warn' | 'bad') || 'safe'
      const conclusion = (finding.evidence?.details?.conclusion as string) || '待复核的提交或工作区改动'
      const details = (finding.evidence?.details || {}) as Record<string, unknown>

      items[itemId] = {
        id: itemId,
        cardId,
        repoId: finding.repoId,
        repoAlias: finding.repoAlias,
        name: finding.target?.name || 'review',
        summary: conclusion,
        state: stateKind,
        findingIds: [finding.id],
        commit: finding.evidence?.commits?.[0],
        paths: finding.evidence?.paths,
        meta: {
          ruleId: finding.evidence?.ruleId || 'review-pending-commits',
          ...(typeof details.ahead === 'number' ? { ahead: details.ahead } : {}),
          ...(typeof details.files === 'number' ? { filesCount: details.files } : {}),
        },
      }
    }

    cards.push({
      id: cardId,
      groupKey: 'review:code-review-pending',
      title: '待推送提交与变更复核',
      summary: '巡检本地已就绪但未推送的提交与工作区改动，支持快速复核',
      scope: `${projectSet.size} 个项目`,
      projectCount: projectSet.size,
      iconName: 'LuCircleCheck',
      categoryId: 'review',
      categorySource: 'rule',
      state: 'prepared',
      itemIds,
      hidden: inMemoryDismissedIds?.has(cardId) ?? false,
      createdAt: Math.min(...reviewFindings.map((f) => f.observedAt)),
      updatedAt: Math.max(...reviewFindings.map((f) => f.observedAt)),
    })
  }

  // Propagate author/owner identity & project group metadata from source findings onto clustered items
  const findingById = new Map<string, Finding>(openFindings.map((f) => [f.id, f]))
  for (const item of Object.values(items)) {
    const primaryFinding = item.findingIds[0] ? findingById.get(item.findingIds[0]) : undefined
    const details = (primaryFinding?.evidence?.details || {}) as Record<string, unknown>
    const extraMeta: Record<string, string | number | boolean> = {}
    if (typeof details.projectGroup === 'string' && details.projectGroup) extraMeta.projectGroup = details.projectGroup
    if (typeof details.author === 'string' && details.author) extraMeta.author = details.author
    if (typeof details.authorEmail === 'string' && details.authorEmail) extraMeta.authorEmail = details.authorEmail
    if (typeof details.gitUserName === 'string' && details.gitUserName) extraMeta.gitUserName = details.gitUserName
    if (typeof details.gitUserEmail === 'string' && details.gitUserEmail) extraMeta.gitUserEmail = details.gitUserEmail
    if (typeof details.isMine === 'boolean') extraMeta.isMine = details.isMine
    if (typeof details.isLocalSelfOwned === 'boolean') extraMeta.isLocalSelfOwned = details.isLocalSelfOwned
    if (typeof details.isRepoSharedTask === 'boolean') extraMeta.isRepoSharedTask = details.isRepoSharedTask
    if (typeof details.repoHasMyActivity === 'boolean') extraMeta.repoHasMyActivity = details.repoHasMyActivity
    if (Object.keys(extraMeta).length > 0) {
      item.meta = { ...extraMeta, ...(item.meta || {}) }
    }
  }

  return { cards, items }
}
