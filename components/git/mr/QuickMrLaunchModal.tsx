'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuArrowRight, LuKeyRound, LuQuote } from 'react-icons/lu'

import { GitMessageComposerFields } from '@/components/git/commit-panel/GitMessageComposerFields'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { SearchableBranchSelect } from '@/components/git/mr/QuickMrBranchSelect'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Modal, Spinner } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { quoteToAgent } from '@/lib/agent/agent-quote'
import { composeMergeRequestWithAi, type ComposeMrCommitItem, type ComposeMrFileItem } from '@/lib/agent/mr-composer'
import { readApiErrorMessage } from '@/lib/api-error'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { clearEdgeGitCredential, getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { type ResolvedRemotePlatformSource, resolvePlatformRepoTarget, type UpsertMergeRequestResult, upsertPlatformMergeRequest } from '@/lib/git/platform-api'
import type { PlatformAuthStatus, PlatformMergeRequestSummary, PlatformProvider } from '@/lib/git/platform-mr-types'
import type { GitBranch, GitRemoteBranch } from '@/lib/git/types'
import { cn } from '@/lib/utils'

const LOCK_OR_MINIFIED_RE = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum)$|\.(?:min\.js|min\.css|map)$/i

export function resolveDefaultTargetBranchName(params: { primaryBranch?: string; branches?: GitBranch[]; remotes?: GitRemoteBranch[]; remoteName?: string }): string {
  const { primaryBranch, branches = [], remotes = [], remoteName = 'origin' } = params
  if (primaryBranch?.trim()) {
    return primaryBranch
      .trim()
      .replace(/^refs\/heads\//, '')
      .replace(new RegExp(`^${remoteName}/`), '')
      .replace(/^origin\//, '')
  }

  const scopedRemotes = remotes.filter((r) => !remoteName || r.remote === remoteName)
  for (const candidate of ['main', 'master', 'trunk', 'develop']) {
    if (scopedRemotes.some((r) => r.branch === candidate) || branches.some((b) => b.name === candidate)) {
      return candidate
    }
  }
  return scopedRemotes[0]?.branch || branches[0]?.name || 'main'
}

export function buildQuickMrAgentPrompt(params: {
  provider: PlatformProvider
  sourceBranch: string
  targetBranch: string
  remoteUrl?: string
  preferredTitle?: string
  note?: string
}): string {
  const kindLabel = params.provider === 'github' ? 'PR' : 'MR'
  const triggerTag = params.provider === 'github' ? 'Quick PR' : 'Quick MR'
  const remotePart = params.remoteUrl ? `（远端：${params.remoteUrl}）` : ''
  const lines = [
    `请执行快速 ${kindLabel} (${triggerTag}) 流程：将源分支 \`${params.sourceBranch}\` 合并至目标分支 \`${params.targetBranch}\`${remotePart}。`,
    `请按快速 ${kindLabel} 规范先执行预检与整分支净改动按需分级读取，自动编写标题与结构化描述（若该方向已有活跃 ${kindLabel} 则保留原正文并增量追加本次更新）；若预合并存在冲突，请在隔离临时 Worktree 创建 merge/* 分支完成语义解冲突并创建配套冲突解决 ${kindLabel}。`,
  ]
  if (params.preferredTitle?.trim()) {
    lines.push(`指定参考标题：${params.preferredTitle.trim()}`)
  }
  if (params.note?.trim()) {
    lines.push(`补充说明 / 草稿内容：\n${params.note.trim()}`)
  }
  return lines.join('\n')
}

export interface QuickMrLaunchModalProps {
  open: boolean
  repo?: string
  provider: PlatformProvider
  remoteUrl: string
  remoteName?: string
  remoteSources?: ResolvedRemotePlatformSource[]
  currentBranch?: string
  primaryBranch?: string
  branches?: GitBranch[]
  remotes?: GitRemoteBranch[]
  status?: PlatformAuthStatus
  existingItems?: PlatformMergeRequestSummary[]
  onClose: () => void
  onRequestAuth?: () => void
  onDirectSubmitted?: () => void
}

export function QuickMrLaunchModal({
  open,
  repo = '',
  provider: initialProvider,
  remoteUrl: initialRemoteUrl,
  remoteName: initialRemoteName = 'origin',
  remoteSources,
  currentBranch,
  primaryBranch,
  branches = [],
  remotes = [],
  status,
  existingItems = [],
  onClose,
  onRequestAuth,
  onDirectSubmitted,
}: QuickMrLaunchModalProps) {
  const t = useT()
  const locale = useLocaleCode()
  const notify = useNotification()
  const agent = useOptionalAgent()

  const [selectedRemoteUrl, setSelectedRemoteUrl] = useState(initialRemoteUrl)
  const activeRemoteSource = useMemo(() => remoteSources?.find((s) => s.remoteUrl === selectedRemoteUrl) || remoteSources?.[0], [remoteSources, selectedRemoteUrl])
  const effectiveProvider: PlatformProvider = activeRemoteSource?.target.provider ?? initialProvider
  const effectiveRemoteName = activeRemoteSource?.remoteName ?? initialRemoteName
  const effectiveRemoteUrl = activeRemoteSource?.remoteUrl ?? (selectedRemoteUrl || initialRemoteUrl)

  const defaultSourceBranch = useMemo(() => currentBranch?.trim() || branches.find((b) => b.current)?.name || branches[0]?.name || '', [branches, currentBranch])
  const defaultTargetBranch = useMemo(
    () => resolveDefaultTargetBranchName({ primaryBranch, branches, remotes, remoteName: effectiveRemoteName }),
    [branches, effectiveRemoteName, primaryBranch, remotes]
  )

  const [sourceBranch, setSourceBranch] = useState(defaultSourceBranch)
  const [targetBranch, setTargetBranch] = useState(defaultTargetBranch)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [aiComposing, setAiComposing] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setSelectedRemoteUrl(initialRemoteUrl)
    setSourceBranch(defaultSourceBranch)
    setTargetBranch(defaultTargetBranch)
    setTitle('')
    setDescription('')
    setAiComposing(false)
    setSubmitting(false)
  }, [defaultSourceBranch, defaultTargetBranch, initialRemoteUrl, open])

  const sourceOptions = useMemo(() => {
    const set = new Set<string>()
    if (defaultSourceBranch) set.add(defaultSourceBranch)
    for (const b of branches) {
      if (b.name) set.add(b.name)
    }
    for (const r of remotes) {
      if ((!effectiveRemoteName || r.remote === effectiveRemoteName) && r.branch && r.branch !== 'HEAD') {
        set.add(r.branch)
      }
    }
    return [...set]
  }, [branches, defaultSourceBranch, effectiveRemoteName, remotes])

  const targetOptions = useMemo(() => {
    const set = new Set<string>()
    if (defaultTargetBranch) set.add(defaultTargetBranch)
    for (const r of remotes) {
      if ((!effectiveRemoteName || r.remote === effectiveRemoteName) && r.branch && r.branch !== 'HEAD') {
        set.add(r.branch)
      }
    }
    for (const b of branches) {
      if (b.name) set.add(b.name)
    }
    return [...set]
  }, [branches, defaultTargetBranch, effectiveRemoteName, remotes])

  const matchedExistingMr = useMemo(
    () => existingItems.find((item) => item.state === 'open' && item.sourceBranch === sourceBranch && item.targetBranch === targetBranch),
    [existingItems, sourceBranch, targetBranch]
  )

  const isSameBranch = Boolean(sourceBranch && targetBranch && sourceBranch === targetBranch)
  const isUnauthenticated = status?.state === 'unauthenticated'
  const canUseBranches = Boolean(sourceBranch && targetBranch && !isSameBranch && !isUnauthenticated)
  const canAgentGenerate = canUseBranches && !submitting && !aiComposing
  const canDirectSubmit = canUseBranches && Boolean(title.trim()) && !submitting && !aiComposing

  const handleAiFillContent = useCallback(async () => {
    if (!sourceBranch || !targetBranch || isSameBranch || aiComposing || submitting) return
    setAiComposing(true)
    try {
      const mode = getDriverMode()
      let commits: ComposeMrCommitItem[] = []
      let files: ComposeMrFileItem[] = []
      let diffSnippets: Array<{ path: string; diff: string }> = []

      if (mode === 'local') {
        const qs = new URLSearchParams({ sourceBranch, targetBranch })
        if (repo) qs.set('repo', repo)
        if (effectiveRemoteUrl) qs.set('remoteUrl', effectiveRemoteUrl)
        const res = await fetch(`/api/git/mr/create?${qs.toString()}`)
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean
          error?: unknown
          overview?: {
            commits?: ComposeMrCommitItem[]
            files?: ComposeMrFileItem[]
          }
          diffSnippets?: Array<{ path: string; diff: string }>
        } | null
        if (!res.ok || !body?.ok) {
          throw new Error(readApiErrorMessage(body, `HTTP ${res.status}`))
        }
        commits = body.overview?.commits || []
        files = body.overview?.files || []
        diffSnippets = body.diffSnippets || []
      } else {
        const driver = getGitDriver()
        const treeRes = repo ? await driver.readCommitDiff({ repo, hash: sourceBranch, tree: true, previewBase: targetBranch, previewHead: sourceBranch }) : null
        files = (treeRes?.files || []).map((f) => ({ path: f.path, status: f.status }))
        const topPaths = files
          .filter((f) => !LOCK_OR_MINIFIED_RE.test(f.path))
          .slice(0, 5)
          .map((f) => f.path)
        diffSnippets = await Promise.all(
          topPaths.map(async (filePath) => {
            const patchRes = repo
              ? await driver.readCommitDiff({ repo, hash: sourceBranch, file: filePath, previewBase: targetBranch, previewHead: sourceBranch }).catch(() => null)
              : null
            return { path: filePath, diff: (patchRes?.patch || '').slice(0, 1400) }
          })
        )
      }

      if (commits.length === 0 && files.length === 0) {
        notify.info(t('git.mr.quickMrNoDiffToast'))
        return
      }

      const activeProfile = agent?.profiles.find((p) => p.id === agent.activeProfileId)
      const composed = await composeMergeRequestWithAi({
        repo,
        provider: effectiveProvider,
        sourceBranch,
        targetBranch,
        commits,
        files,
        diffSnippets,
        existingHint: [title.trim(), description.trim()].filter(Boolean).join('\n'),
        config: agent?.config,
        profileId: agent?.activeProfileId,
        profileName: activeProfile?.name,
        redactionOptions: agent?.redactionOptions,
        modelFilter: agent?.modelFilter,
        locale,
      })

      setTitle(composed.title)
      setDescription(composed.description)
      notify.success(t('git.mr.quickMrAiGeneratedToast'))
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      notify.error(t('git.mr.quickMrSubmitFailedToast', { reason }))
    } finally {
      setAiComposing(false)
    }
  }, [agent, aiComposing, description, effectiveProvider, effectiveRemoteUrl, isSameBranch, locale, notify, repo, sourceBranch, submitting, t, targetBranch, title])

  const handleQuoteToYggi = () => {
    if (!canAgentGenerate) return
    const kindLabel = effectiveProvider === 'github' ? 'PR' : 'MR'
    const prompt = buildQuickMrAgentPrompt({
      provider: effectiveProvider,
      sourceBranch,
      targetBranch,
      remoteUrl: effectiveRemoteUrl,
      preferredTitle: title,
      note: description,
    })
    const contextLines = [
      `${kindLabel}: ${sourceBranch} -> ${targetBranch}`,
      effectiveRemoteUrl ? `Remote: ${effectiveRemoteUrl}` : '',
      title.trim() ? `Draft Title: ${title.trim()}` : '',
      description.trim() ? `Draft Description:\n${description.trim()}` : '',
    ].filter(Boolean)

    quoteToAgent(
      {
        title: `${kindLabel}: ${sourceBranch} → ${targetBranch}`,
        kind: 'branch',
        branch: sourceBranch,
        repoId: repo || undefined,
        skillId: 'builtin_quick_mr_workflow',
        summary: title.trim() || undefined,
        context: contextLines.join('\n'),
        prompt,
      },
      { mode: 'replace' }
    )
    onClose()
  }

  const handleDirectSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canDirectSubmit) return
    setSubmitting(true)
    try {
      const mode = getDriverMode()
      let createdMr: UpsertMergeRequestResult

      if (mode === 'local') {
        const res = await fetch('/api/git/mr/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            repo: repo || undefined,
            remoteUrl: effectiveRemoteUrl || undefined,
            sourceBranch,
            targetBranch,
            title: title.trim(),
            description: description.trim(),
            pushSource: true,
          }),
        })
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean
          error?: unknown
          mr?: UpsertMergeRequestResult
        } | null
        if (!res.ok || !body?.ok || !body.mr) {
          throw new Error(readApiErrorMessage(body, `HTTP ${res.status}`))
        }
        createdMr = body.mr
      } else {
        const target = resolvePlatformRepoTarget({ remoteUrl: effectiveRemoteUrl })
        if (!target) {
          throw new Error('Unsupported GitHub/GitLab remote URL')
        }
        const cred = await getStoredEdgeGitCredential(target.origin)
        if (!cred?.password) {
          throw new Error(t('git.mr.quickMrAuthRequiredHint'))
        }
        createdMr = await upsertPlatformMergeRequest({
          remoteUrl: effectiveRemoteUrl,
          token: cred.password,
          sourceBranch,
          targetBranch,
          title: title.trim(),
          description: description.trim(),
          updateSectionMarkdown: description.trim() || undefined,
          onUnauthorized: () => void clearEdgeGitCredential(target.origin),
        })
      }

      const parsedTarget = resolvePlatformRepoTarget({ remoteUrl: effectiveRemoteUrl })
      if (parsedTarget) {
        clearMrClientCache(`${parsedTarget.origin}::`)
      } else {
        clearMrClientCache()
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
      }

      const refPrefix = effectiveProvider === 'gitlab' ? '!' : '#'
      notify.success(
        t(createdMr.action === 'created' ? 'git.mr.quickMrCreatedToast' : 'git.mr.quickMrUpdatedToast', {
          ref: `${refPrefix}${createdMr.number}`,
        })
      )
      onDirectSubmitted?.()
      onClose()
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      notify.error(t('git.mr.quickMrSubmitFailedToast', { reason }))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      title={effectiveProvider === 'github' ? t('git.mr.quickPrModalTitle') : t('git.mr.quickMrModalTitle')}
      description={t('git.mr.quickMrModalDesc')}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleDirectSubmit(e)} className="flex flex-col gap-3.5 py-1 text-xs">
        {remoteSources && remoteSources.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="quick-mr-remote-select" className="text-[11px] font-semibold text-ink-soft">
              {t('git.mr.quickMrRemoteLabel')}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {remoteSources.map((src) => {
                const active = src.remoteUrl === effectiveRemoteUrl
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => setSelectedRemoteUrl(src.remoteUrl)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs cursor-pointer transition-colors',
                      active ? 'border-accent bg-accent/10 font-medium text-accent' : 'border-line bg-panel text-ink hover:border-line-solid'
                    )}
                  >
                    <MrProviderIcon provider={src.target.provider} className="size-3.5 shrink-0" />
                    <span>{src.remoteName}</span>
                    <span className="text-[11px] text-ink-soft">· {src.target.repoSlug}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-end">
          <SearchableBranchSelect
            id="quick-mr-source-select"
            label={t('git.mr.quickMrSourceLabel')}
            value={sourceBranch}
            options={sourceOptions}
            currentBranch={defaultSourceBranch}
            defaultBranch={defaultTargetBranch}
            searchPlaceholder={t('git.mr.quickMrSearchBranchPlaceholder')}
            currentBadgeLabel={t('git.mr.quickMrCurrentBadge')}
            defaultBadgeLabel={t('git.mr.quickMrDefaultBadge')}
            onChange={setSourceBranch}
          />
          <div className="hidden sm:flex h-8 items-center justify-center text-ink-soft">
            <LuArrowRight className="size-4" aria-hidden="true" />
          </div>
          <SearchableBranchSelect
            id="quick-mr-target-select"
            label={t('git.mr.quickMrTargetLabel')}
            value={targetBranch}
            options={targetOptions}
            currentBranch={defaultSourceBranch}
            defaultBranch={defaultTargetBranch}
            searchPlaceholder={t('git.mr.quickMrSearchBranchPlaceholder')}
            currentBadgeLabel={t('git.mr.quickMrCurrentBadge')}
            defaultBadgeLabel={t('git.mr.quickMrDefaultBadge')}
            onChange={setTargetBranch}
          />
        </div>

        {isSameBranch ? (
          <div data-testid="quick-mr-same-branch-hint" className="rounded-md border border-warn/35 bg-warn/10 px-3 py-2 text-[11px] text-ink">
            {t('git.mr.quickMrSameBranchHint')}
          </div>
        ) : null}

        {!isSameBranch && matchedExistingMr ? (
          <div data-testid="quick-mr-existing-hint" className="rounded-md border border-accent/30 bg-accent/8 px-3 py-2 text-[11px] text-ink">
            {t('git.mr.quickMrExistingUpdateHint', {
              ref: `${effectiveProvider === 'gitlab' ? '!' : '#'}${matchedExistingMr.number}`,
            })}
          </div>
        ) : null}

        {isUnauthenticated ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-warn/35 bg-warn/10 px-3 py-2 text-[11px] text-ink">
            <span>{t('git.mr.quickMrAuthRequiredHint')}</span>
            {onRequestAuth ? (
              <Button
                variant="outline-accent"
                size="xs"
                type="button"
                onClick={() => {
                  onClose()
                  onRequestAuth()
                }}
              >
                <LuKeyRound className="size-3 mr-1" aria-hidden="true" />
                <span>{t('git.mr.manageAuthAction')}</span>
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="quick-mr-title-input" className="text-[11px] font-semibold text-ink-soft">
            {effectiveProvider === 'github' ? t('git.mr.quickPrContentLabel') : t('git.mr.quickMrContentLabel')}
          </label>

          <div className="flex flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-xs transition-colors focus-within:border-accent/60">
            <GitMessageComposerFields
              summary={title}
              onSummaryChange={setTitle}
              summaryId="quick-mr-title-input"
              summaryTestId="quick-mr-title-input"
              summaryPlaceholder={t('git.mr.quickMrTitlePlaceholder')}
              description={description}
              onDescriptionChange={setDescription}
              descriptionId="quick-mr-desc-input"
              descriptionTestId="quick-mr-desc-input"
              descriptionPlaceholder={t('git.mr.quickMrDescPlaceholder')}
              onAiCompose={() => void handleAiFillContent()}
              aiComposing={aiComposing}
              aiComposeDisabled={!sourceBranch || !targetBranch || isSameBranch || submitting}
              aiComposeTooltip={aiComposing ? t('git.mr.quickMrAiFilling') : t('git.mr.quickMrAiFillBtn')}
              aiComposeTestId="quick-mr-ai-fill-btn"
              minRows={4}
              maxRows={7}
              maxHeightClassName="max-h-[168px]"
              flushEdge
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
          <Button variant="neutral" size="sm" type="button" data-testid="quick-mr-submit-btn" disabled={!canAgentGenerate} onClick={handleQuoteToYggi}>
            <LuQuote className="size-3.5 mr-1" aria-hidden="true" />
            <span>{effectiveProvider === 'github' ? t('git.mr.quickPrSubmitBtn') : t('git.mr.quickMrSubmitBtn')}</span>
          </Button>
          <Button variant="accent" size="sm" type="submit" data-testid="quick-mr-direct-submit-btn" disabled={!canDirectSubmit}>
            {submitting ? <Spinner className="size-3.5 mr-1 text-current" /> : null}
            <span>
              {submitting ? t('git.mr.quickMrDirectSubmitting') : effectiveProvider === 'github' ? t('git.mr.quickPrDirectSubmitBtn') : t('git.mr.quickMrDirectSubmitBtn')}
            </span>
          </Button>
        </div>
      </form>
    </Modal>
  )
}
