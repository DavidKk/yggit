'use client'

import Link from 'next/link'
import React, { useState } from 'react'
import { LuBot, LuCheck, LuEraser, LuExternalLink, LuFolderGit2, LuFolderTree, LuGitBranch, LuPlay, LuSlidersHorizontal, LuSparkles, LuSquare } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Spinner } from '@/components/sk'
import { quotePromptToAgent } from '@/lib/agent/agent-quote'
import { deleteLocalBranchWithMergedFallback } from '@/lib/git/branch-hygiene'
import { requestDangerConfirm } from '@/lib/git/confirm-danger'
import { getDriverMode, getGitDriver, useModeHref } from '@/lib/git/driver'
import type { MessageKey, MessageParams } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { resolveLocalizedPresetWatchCopy } from '@/lib/workdesk/agent-tasks'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { buildWorkdeskGitHref, useWorkdeskProjectLookup } from '@/lib/workdesk/git-links'
import { recordWorkdeskHandoffEpisode } from '@/lib/workdesk/handoff'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

import { getCrAnalysis, getItemProblemTitle, localizeWorkdeskSummary } from './workdesk-detail-helpers'
import { WorkdeskEvidenceMarkers } from './WorkdeskEvidenceMarkers'

interface WorkdeskEvidencePanelProps {
  card: WorkCard
  cardTitle?: string
  activeItem?: WorkItem
  watchTask?: WorkdeskAgentTask
  runningWatch?: boolean
  activeRunId?: string
  activePhase?: string
  activeModelLabel?: string
  stoppingWatch?: boolean
  onRunWatchTask?: () => void
  onStopWatchRun?: () => void
  watchSettingsHref?: string
  isGathering: boolean
  isDealing?: boolean
  locale: string
  t: (key: MessageKey, params?: MessageParams) => string
  handleSendToAgent: (item?: WorkItem) => void
}

export function WorkdeskEvidencePanel({
  card,
  cardTitle,
  activeItem,
  watchTask,
  runningWatch,
  activeRunId,
  activePhase,
  activeModelLabel,
  stoppingWatch,
  onRunWatchTask,
  onStopWatchRun,
  watchSettingsHref,
  isGathering,
  isDealing,
  locale,
  t,
  handleSendToAgent,
}: WorkdeskEvidencePanelProps) {
  const modeHref = useModeHref()
  const matchedProject = useWorkdeskProjectLookup(activeItem?.repoId)
  const confirmModal = useOptionalConfirm()
  const notify = useNotification()
  const [cleaningItemId, setCleaningItemId] = useState<string | null>(null)
  const [reviewingItemId, setReviewingItemId] = useState<string | null>(null)
  const [markingOrganizedGroup, setMarkingOrganizedGroup] = useState<string | null>(null)
  const [agentReviews, setAgentReviews] = useState<
    Record<string, { available: boolean; code?: string; verdict?: string; analysis?: string; recommendation?: string; model?: string; message?: string }>
  >({})

  const handleAgentReview = async () => {
    if (!activeItem || reviewingItemId) return
    if (getDriverMode() !== 'local') {
      notify.info(t('workdesk.action.agentVerifyNoModel' as MessageKey))
      return
    }
    setReviewingItemId(activeItem.id)
    try {
      const res = await fetch('/api/git/workdesk/agent-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: activeItem.repoId,
          cardId: card.id,
          itemId: activeItem.id,
          branch: activeItem.name,
          summary: activeItem.summary,
          commit: activeItem.commit,
          paths: activeItem.paths,
          secretScope: typeof activeItem.meta?.secretScope === 'string' ? activeItem.meta.secretScope : undefined,
        }),
      })
      const json = (await res.json().catch(() => null)) as {
        data?: { available: boolean; code?: string; verdict?: string; analysis?: string; recommendation?: string; model?: string; message?: string }
      } | null
      const result = json?.data
      if (!res.ok || !result) throw new Error(t('git.errors.operationFailed'))
      setAgentReviews((prev) => ({ ...prev, [activeItem.id]: result }))
      if (!result.available) {
        notify.info(result.code === 'no_model' ? t('workdesk.action.agentVerifyNoModel' as MessageKey) : result.message || t('git.errors.operationFailed'))
      }
    } catch (e) {
      notify.error(e instanceof Error ? e.message : t('git.errors.operationFailed'))
    } finally {
      setReviewingItemId(null)
    }
  }

  const organizationGroupName = card.id === 'standard-project-organization' && activeItem ? (activeItem.repoAlias || activeItem.name.replace(/^分组:\s*/, '')).trim() : ''

  const localizedWatchCopy = watchTask ? resolveLocalizedPresetWatchCopy(watchTask, (key) => t(key as MessageKey)) : null

  const resolveWatchPhaseText = (rawPhase?: string): string => {
    if (!rawPhase) {
      return t('workdesk.customTasks.runningDefaultPhase' as MessageKey) || 'Probing repository contexts…'
    }
    if (rawPhase === '正在准备检查并探测本地仓库…' || rawPhase === '正在并发探测本地仓库变更上下文…' || /^已收集\s+\d+\s+个仓库/.test(rawPhase)) {
      return t('workdesk.customTasks.watchScanningPhase' as MessageKey)
    }
    const scannedMatch = rawPhase.match(/^已扫描\s+(\d+)\s+个本地仓库/)
    if (scannedMatch) {
      return t('workdesk.customTasks.watchScannedReposPhase' as MessageKey, { count: Number(scannedMatch[1]) })
    }
    const evalMatch = rawPhase.match(/^正在调用模型（([^）]+)）语义评估\s+(\d+)\/(\d+)/)
    if (evalMatch) {
      return t('workdesk.customTasks.watchEvalModelPhase' as MessageKey, {
        model: evalMatch[1],
        shown: Number(evalMatch[2]),
        total: Number(evalMatch[3]),
      })
    }
    if (rawPhase === '正在评估模型规则并生成证据…') {
      return t('workdesk.customTasks.runningDefaultPhase' as MessageKey) || 'Evaluating watch rule…'
    }
    return rawPhase
  }

  const resolveWatchStatusBanner = (task: WorkdeskAgentTask): string => {
    if (task.lastRunStatus === 'no_model') {
      return t('workdesk.customTasks.noModelBanner' as MessageKey) || task.lastRunMessage || ''
    }
    if (task.lastRunMessage === '检查已取消。') {
      return t('workdesk.customTasks.watchCancelled' as MessageKey) || task.lastRunMessage
    }
    if (task.lastRunMessage === '后台检查失败。' || task.lastRunMessage === 'Agent 规则执行失败') {
      return t('workdesk.customTasks.watchFailed' as MessageKey) || task.lastRunMessage
    }
    return task.lastRunMessage || ''
  }

  const handleMarkOrganizationSettled = async () => {
    if (!organizationGroupName || markingOrganizedGroup) return
    setMarkingOrganizedGroup(organizationGroupName)
    try {
      const driver = getGitDriver()
      const catalog = await driver.getProjects()
      const projectIds = (catalog.projects || []).filter((project) => (project.group || '个人项目').trim() === organizationGroupName).map((project) => project.id)
      if (projectIds.length > 0) {
        await workdeskEngine.markOrganizationGroupsSettled({ [organizationGroupName]: projectIds })
      } else {
        await workdeskEngine.recomputeOrganizationHygiene()
      }
      notify.success(t('workdesk.organization.markSettledSuccess', { group: organizationGroupName }))
    } catch (e) {
      notify.error(e instanceof Error ? e.message : t('git.errors.operationFailed'))
    } finally {
      setMarkingOrganizedGroup(null)
    }
  }

  const cleanupAction = typeof activeItem?.meta?.cleanupAction === 'string' ? activeItem.meta.cleanupAction : ''
  const isCaseFix = cleanupAction === 'fix_case_issues'
  const canExecuteCleanup =
    cleanupAction === 'delete_branch' ||
    cleanupAction === 'drop_stash' ||
    cleanupAction === 'delete_stale_branch' ||
    cleanupAction === 'prune_worktree' ||
    cleanupAction === 'remove_worktree' ||
    cleanupAction === 'fix_case_issues'

  const handleDirectCleanup = async () => {
    if (!activeItem || !canExecuteCleanup || cleaningItemId) return
    const isWorktree = cleanupAction === 'prune_worktree' || cleanupAction === 'remove_worktree'
    const repoTarget = (typeof activeItem.meta?.repoPath === 'string' && activeItem.meta.repoPath) || activeItem.paths?.[0] || activeItem.repoId
    const targetName = activeItem.name
    const isStash = cleanupAction === 'drop_stash'
    const isForceBranch = cleanupAction === 'delete_stale_branch'
    const confirmed = await requestDangerConfirm(confirmModal, {
      title: isCaseFix
        ? t('git.operations.fixCaseBtn') || 'Fix & Stage'
        : isStash
          ? t('workdesk.action.cleanNowStashConfirmTitle' as MessageKey, { target: targetName })
          : t('workdesk.action.cleanNowBranchConfirmTitle' as MessageKey, { target: targetName }),
      description: isCaseFix
        ? activeItem.summary
        : isStash
          ? t('workdesk.action.cleanNowStashConfirmDesc' as MessageKey, { target: targetName, repo: activeItem.repoAlias || activeItem.repoId })
          : t('workdesk.action.cleanNowBranchConfirmDesc' as MessageKey, { target: targetName, repo: activeItem.repoAlias || activeItem.repoId }),
      confirmLabel: isCaseFix ? t('git.operations.fixCaseBtn') || 'Fix & Stage' : t('workdesk.action.cleanNow' as MessageKey),
      confirmVariant: isCaseFix ? 'accent' : 'fail',
    })
    if (!confirmed) return

    setCleaningItemId(activeItem.id)
    try {
      const driver = getGitDriver()
      if (isCaseFix) {
        if (!driver.fixCaseIssues) throw new Error(t('git.errors.operationFailed'))
        const res = await driver.fixCaseIssues(repoTarget, activeItem.paths)
        if (res && res.ok === false) throw new Error(res.message || t('git.errors.operationFailed'))
      } else if (isStash) {
        const indexMeta = activeItem.meta?.stashIndex
        const parsedIndex = typeof indexMeta === 'number' ? indexMeta : Number(targetName.match(/^stash@\{(\d+)\}$/)?.[1] ?? 0)
        const res = await driver.stash(repoTarget, { action: 'drop', index: parsedIndex })
        if (res && res.ok === false) throw new Error(res.message || t('workdesk.action.cleanNowFailed' as MessageKey))
      } else if (isWorktree) {
        const wtPath = (typeof activeItem.meta?.worktreePath === 'string' && activeItem.meta.worktreePath) || activeItem.paths?.[0] || ''
        if (cleanupAction === 'prune_worktree' && driver.pruneWorktrees) {
          const res = await driver.pruneWorktrees(repoTarget, [wtPath])
          if (res && res.ok === false) throw new Error(res.message || t('workdesk.action.cleanNowFailed' as MessageKey))
        } else if (driver.removeWorktree) {
          const res = await driver.removeWorktree(repoTarget, wtPath, {
            allowActive: true,
            force: Boolean(activeItem.meta?.forceRemove),
          })
          if (res && res.ok === false) throw new Error(res.message || t('workdesk.action.cleanNowFailed' as MessageKey))
        } else {
          throw new Error(t('workdesk.action.cleanNowFailed' as MessageKey))
        }
      } else {
        if (!driver.deleteBranch) throw new Error(t('workdesk.action.cleanNowFailed' as MessageKey))
        const res = await deleteLocalBranchWithMergedFallback({
          driver,
          repo: repoTarget,
          branch: targetName,
          force: isForceBranch,
          fallbackOnNotFullyMerged: !isForceBranch,
        })
        if (res && res.ok === false) throw new Error(res.message || t('workdesk.action.cleanNowFailed' as MessageKey))
      }
      notify.success(t('workdesk.action.cleanNowSuccess' as MessageKey, { target: targetName }))
      await workdeskEngine.scan({ force: true })
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('workdesk.action.cleanNowFailed' as MessageKey))
    } finally {
      setCleaningItemId(null)
    }
  }
  const renderStateBadge = (state: 'safe' | 'warn' | 'bad') => {
    if (state === 'safe') {
      return (
        <Badge tone="ok" size="mini">
          {t('workdesk.status.safe')}
        </Badge>
      )
    }
    if (state === 'warn') {
      return (
        <Badge tone="warn" size="mini">
          {t('workdesk.status.warn')}
        </Badge>
      )
    }
    return (
      <Badge tone="fail" size="mini">
        {t('workdesk.status.bad')}
      </Badge>
    )
  }

  return (
    <div
      className={cn(
        'custom-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-panel-2/20 p-3 pb-20 transition-all duration-200',
        isGathering || isDealing ? 'pointer-events-none opacity-0 translate-x-2' : 'opacity-100 translate-x-0'
      )}
    >
      {activeItem ? (
        <div className="w-full max-w-4xl rounded-xl border border-line bg-panel p-3.5 shadow-2xs">
          {/* Header: Title + Status Badge */}
          <div className="flex items-center justify-between gap-3 border-b border-line/60 pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <LuFolderGit2 className="size-4 shrink-0 text-accent" aria-hidden="true" />
              <h3 className="truncate text-sm font-bold text-ink">{getItemProblemTitle(card.id, activeItem, t)}</h3>
            </div>
            {renderStateBadge(activeItem.state)}
          </div>

          <div className="mt-3 flex flex-col gap-3">
            {/* 1. 关联项目 & 问题分支 - 均单独一行展示，点击名称直接进入 */}
            <div className="flex flex-col gap-2 rounded-lg border border-line/60 bg-panel-2/40 p-3 text-xs">
              {/* Row 1: 关联项目 (点击直接进入) */}
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center">
                <span className="w-16 shrink-0 whitespace-nowrap text-[11px] font-medium text-ink-muted sm:w-20">{t('workdesk.detail.targetProject')}</span>
                <div className="flex min-w-0 flex-1 items-center">
                  <Link
                    href={buildWorkdeskGitHref({ repoId: activeItem.repoId, project: matchedProject, modeHref })}
                    onClick={() => recordWorkdeskHandoffEpisode({ cardId: card.id, cardTitle: card.title, item: activeItem })}
                    className="pointer-events-none truncate font-semibold text-ink transition-colors lg:pointer-events-auto lg:hover:text-accent lg:hover:underline"
                    title={activeItem.repoAlias}
                  >
                    {activeItem.repoAlias}
                  </Link>
                </div>
              </div>

              <div className="h-px bg-line/40" />

              {/* Row 2: 问题分支 (单独一行，点击直接进入) */}
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center">
                <span className="w-16 shrink-0 whitespace-nowrap text-[11px] font-medium text-ink-muted sm:w-20">{t('workdesk.detail.problemBranch')}</span>
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <Link
                    href={buildWorkdeskGitHref({ repoId: activeItem.repoId, project: matchedProject, branch: activeItem.name, modeHref })}
                    onClick={() => recordWorkdeskHandoffEpisode({ cardId: card.id, cardTitle: card.title, item: activeItem })}
                    className="pointer-events-none inline-flex items-center gap-1.5 font-mono text-xs font-medium text-ink transition-colors break-all select-all lg:pointer-events-auto lg:hover:text-accent lg:hover:underline"
                    title={activeItem.name}
                  >
                    <LuGitBranch className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span>{activeItem.name}</span>
                  </Link>
                </div>
              </div>
            </div>

            {/* 1.5 Structured Git & Code Evidence Markers (Branch compare, Commits, Files, Code Highlights) */}
            <WorkdeskEvidenceMarkers card={card} item={activeItem} t={t} />

            {/* 2. CR 诊断分析 (类似 CR 代码审查：问题描述、产生原因、潜在风险、解决方案) */}
            {(() => {
              const cr = getCrAnalysis(card.id, activeItem, locale)
              return (
                <div className="flex flex-col gap-3 rounded-lg border border-line/70 bg-panel-2/40 p-3.5">
                  {/* 问题描述 */}
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink">
                      <span className="size-1.5 rounded-full bg-accent" />
                      {t('workdesk.detail.problemDesc')}
                    </span>
                    <p className="pl-3 text-xs font-medium leading-relaxed text-ink">
                      {localizeWorkdeskSummary(activeItem.summary, t as (key: MessageKey, params?: Record<string, string | number>) => string)}
                    </p>
                  </div>

                  {/* 产生原因 */}
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink-soft">
                      <span className="size-1.5 rounded-full bg-line-contrast" />
                      {t('workdesk.detail.causeTitle')}
                    </span>
                    <p className="pl-3 text-xs leading-relaxed text-ink-muted">{cr.cause}</p>
                  </div>

                  {/* 潜在风险 */}
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      <span className="size-1.5 rounded-full bg-amber-500" />
                      {t('workdesk.detail.riskTitle')}
                    </span>
                    <p className="pl-3 text-xs leading-relaxed text-ink-muted">{cr.risk}</p>
                  </div>

                  {/* 解决方案 */}
                  <div className="flex flex-col gap-1">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-[#28a388]">
                      <span className="size-1.5 rounded-full bg-[#28a388]" />
                      {t('workdesk.detail.solutionTitle')}
                    </span>
                    <div className="ml-3 whitespace-pre-line rounded-md border border-line/60 bg-panel/60 p-2.5 text-xs leading-relaxed text-ink font-mono">{cr.solution}</div>
                  </div>
                </div>
              )
            })()}

            {/* 3. 由 Git Agent 协助处理此任务 (支持服务端 Agent 真实复核或引用到侧栏对话) */}
            {activeItem && agentReviews[activeItem.id] ? (
              <div data-testid="workdesk-agent-review-result" className="flex flex-col gap-2 rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-ink">
                    <LuSparkles className="size-3.5 text-accent" aria-hidden="true" />
                    {t('workdesk.action.agentVerifyTitle' as MessageKey)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {agentReviews[activeItem.id].model ? <span className="text-[11px] font-mono text-ink-soft">{agentReviews[activeItem.id].model}</span> : null}
                    {agentReviews[activeItem.id].available ? (
                      <Badge
                        size="mini"
                        tone={agentReviews[activeItem.id].verdict === 'confirmed_risk' ? 'fail' : agentReviews[activeItem.id].verdict === 'likely_benign' ? 'ok' : 'warn'}
                      >
                        {agentReviews[activeItem.id].verdict === 'confirmed_risk'
                          ? t('workdesk.action.agentVerifyConfirmedRisk' as MessageKey)
                          : agentReviews[activeItem.id].verdict === 'likely_benign'
                            ? t('workdesk.action.agentVerifyLikelyBenign' as MessageKey)
                            : t('workdesk.action.agentVerifyNeedsAttention' as MessageKey)}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <p className="leading-relaxed text-ink">{agentReviews[activeItem.id].analysis || agentReviews[activeItem.id].message}</p>
                {agentReviews[activeItem.id].recommendation ? (
                  <p className="text-[11px] leading-relaxed text-ink-muted">
                    <span className="font-semibold text-ink-soft">{t('workdesk.action.agentVerifyRecommendation' as MessageKey)}: </span>
                    {agentReviews[activeItem.id].recommendation}
                  </p>
                ) : null}
              </div>
            ) : null}

            {card.id !== 'standard-project-organization' ? (
              <div className="flex flex-col gap-3 rounded-lg border border-[#b5ddd4] bg-[#f4faf7] p-3 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-800/40 dark:bg-emerald-950/20">
                <div className="flex min-w-0 flex-1 flex-col pr-3">
                  <span className="text-xs font-semibold text-ink">{t('workdesk.detail.agentAssistTitle')}</span>
                  <span className="mt-0.5 text-[11px] text-ink-muted">{t('workdesk.detail.agentAssistDesc')}</span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {canExecuteCleanup ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0 gap-1.5 border border-warn/40 text-warn hover:border-fail/50 hover:text-fail"
                      disabled={cleaningItemId === activeItem.id}
                      onClick={() => void handleDirectCleanup()}
                    >
                      <LuEraser className="size-3.5" aria-hidden="true" />
                      <span>{isCaseFix ? t('git.operations.fixCaseBtn') || 'Fix & Stage' : t('workdesk.action.cleanNow' as MessageKey)}</span>
                    </Button>
                  ) : null}
                  {!watchTask && (
                    <Button size="sm" variant="default" className="shrink-0 gap-1.5" loading={reviewingItemId === activeItem.id} onClick={() => void handleAgentReview()}>
                      <LuSparkles className="size-3.5 text-accent" aria-hidden="true" />
                      <span>{t('workdesk.action.agentVerifyNow' as MessageKey)}</span>
                    </Button>
                  )}
                  <Button size="sm" className="shrink-0 gap-1.5" onClick={() => handleSendToAgent()}>
                    <LuBot className="size-3.5" aria-hidden="true" />
                    <span>{t('workdesk.action.sendToAgent')}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3 rounded-lg border border-[#b5ddd4] bg-[#f4faf7] p-3 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-800/40 dark:bg-emerald-950/20">
                <div className="flex flex-col">
                  <span className="text-xs font-semibold text-ink">{t('workdesk.organization.bannerTitle')}</span>
                  <span className="mt-0.5 text-[11px] text-ink-muted">{t('workdesk.organization.bannerDesc')}</span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="default"
                    disabled={!organizationGroupName || Boolean(markingOrganizedGroup)}
                    loading={markingOrganizedGroup === organizationGroupName}
                    onClick={() => void handleMarkOrganizationSettled()}
                  >
                    <LuCheck className="mr-1.5 size-3.5 text-accent" aria-hidden="true" />
                    {t('workdesk.organization.markSettledBtn')}
                  </Button>
                  <Button
                    size="sm"
                    className="shrink-0"
                    onClick={() => {
                      quotePromptToAgent(t('workdesk.organization.prompt'))
                    }}
                  >
                    <LuFolderTree className="mr-1.5 size-3.5" aria-hidden="true" />
                    {t('workdesk.organization.bannerAction')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : watchTask ? (
        <div className="w-full max-w-4xl rounded-xl border border-line bg-panel p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <LuBot className="size-4 shrink-0 text-accent" aria-hidden="true" />
              <h3 className="truncate text-sm font-bold text-ink">{cardTitle || card.title}</h3>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {watchTask.repoFilter?.length ? (
                watchTask.repoFilter.map((r) => (
                  <Badge key={`r-${r}`} tone="neutral" size="mini">
                    {r}
                  </Badge>
                ))
              ) : (
                <Badge tone="neutral" size="mini">
                  {t('workdesk.customTasks.allReposBadge' as MessageKey) || 'All Repositories'}
                </Badge>
              )}
              {watchTask.branchFilter?.map((b) => (
                <Badge key={`b-${b}`} tone="neutral" size="mini">
                  {b}
                </Badge>
              ))}
              {watchTask.pathFilter?.map((p) => (
                <Badge key={`p-${p}`} tone="neutral" size="mini">
                  {p}
                </Badge>
              ))}
              <Badge
                tone={runningWatch ? 'accent' : !watchTask.enabled || watchTask.lastRunStatus === 'no_model' || watchTask.lastRunStatus === 'error' ? 'warn' : 'neutral'}
                size="mini"
              >
                {runningWatch
                  ? t('workdesk.customTasks.statusRunning' as MessageKey) || 'Checking…'
                  : !watchTask.enabled
                    ? t('workdesk.customTasks.statusDisabled' as MessageKey) || 'Disabled'
                    : watchTask.lastRunStatus === 'no_model'
                      ? t('workdesk.customTasks.statusNoModel' as MessageKey) || 'Not active'
                      : watchTask.lastRunStatus === 'error'
                        ? t('workdesk.customTasks.statusError' as MessageKey) || 'Error'
                        : t('workdesk.customTasks.noMatches' as MessageKey) || 'No matches'}
              </Badge>
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-3 rounded-lg border border-line/70 bg-panel-2/40 p-3.5">
            <div className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink">
                <span className="size-1.5 rounded-full bg-accent" />
                {t('workdesk.detail.problemDesc')}
              </span>
              <p className="pl-3 text-xs leading-relaxed text-ink">
                {localizedWatchCopy?.description?.trim() || localizedWatchCopy?.instruction || watchTask.description?.trim() || watchTask.instruction}
              </p>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                <span className="size-1.5 rounded-full bg-amber-500" />
                {t('workdesk.detail.riskTitle')}
              </span>
              <p className="pl-3 text-xs leading-relaxed text-ink-muted">
                {localizedWatchCopy?.description?.trim() &&
                localizedWatchCopy?.instruction?.trim() &&
                localizedWatchCopy.description.trim() !== localizedWatchCopy.instruction.trim()
                  ? localizedWatchCopy.instruction
                  : t('workdesk.customTasks.emptyWatchRiskHint' as MessageKey)}
              </p>
            </div>
          </div>
          {runningWatch ? (
            <div
              data-testid="watch-task-running-banner"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/35 bg-accent/10 px-3 py-2 text-xs text-ink"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Spinner className="size-3.5 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-accent">{t('workdesk.customTasks.statusRunning' as MessageKey) || 'Checking in background'}</span>
                    {activeModelLabel && (
                      <Badge tone="neutral" size="mini">
                        {activeModelLabel}
                      </Badge>
                    )}
                    {activeRunId && (
                      <Link
                        href={`/dev/agent-logs?q=${encodeURIComponent(activeRunId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 font-mono text-[10px] text-ink-soft hover:text-accent hover:underline"
                      >
                        <span>{activeRunId}</span>
                        <LuExternalLink className="size-2.5" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-ink-muted">{resolveWatchPhaseText(activePhase)}</p>
                </div>
              </div>
              {onStopWatchRun && (
                <Button size="xs" variant="outline-fail" loading={stoppingWatch} onClick={onStopWatchRun}>
                  <LuSquare className="mr-1 size-2.5 fill-current" aria-hidden="true" />
                  <span>{t('gitAgent.stop') || 'Stop'}</span>
                </Button>
              )}
            </div>
          ) : (watchTask.lastRunStatus === 'no_model' || watchTask.lastRunStatus === 'error') && (watchTask.lastRunStatus === 'no_model' || watchTask.lastRunMessage) ? (
            <div data-testid="watch-task-run-status-banner" className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-ink">
              {resolveWatchStatusBanner(watchTask)}
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {onRunWatchTask && (
              <Button size="sm" variant="accent" loading={runningWatch} disabled={runningWatch} data-testid="watch-detail-run-btn" onClick={onRunWatchTask}>
                {!runningWatch && <LuPlay className="mr-1.5 size-3.5" aria-hidden="true" />}
                <span>{runningWatch ? t('workdesk.customTasks.runningBtn' as MessageKey) || 'Checking…' : t('workdesk.customTasks.runBtn' as MessageKey) || 'Run Now'}</span>
              </Button>
            )}
            <Button size="sm" variant="default" onClick={() => handleSendToAgent()}>
              <LuBot className="mr-1.5 size-3.5" aria-hidden="true" />
              <span>{t('workdesk.action.sendToAgent')}</span>
            </Button>
            {watchSettingsHref && (
              <Link href={watchSettingsHref}>
                <Button size="sm" variant="ghost">
                  <LuSlidersHorizontal className="mr-1.5 size-3.5" aria-hidden="true" />
                  <span>{t('workdesk.customTasks.editBtn' as MessageKey) || 'Edit'}</span>
                </Button>
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-xs text-ink-muted">{t('workdesk.detail.selectPrompt')}</div>
      )}
    </div>
  )
}
