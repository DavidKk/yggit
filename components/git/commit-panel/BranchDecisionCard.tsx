'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuBot, LuCircleAlert, LuFileCode2, LuGitPullRequest, LuLock, LuRadar, LuShieldAlert, LuSparkles, LuUser } from 'react-icons/lu'

import { useBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import type { useBranchComparison } from '@/components/git/hooks/useBranchComparison'
import { useRepoManifest } from '@/components/git/hooks/useRepoManifest'
import { QuickMrLaunchModal } from '@/components/git/mr/QuickMrLaunchModal'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Spinner, Tooltip } from '@/components/sk'
import { useTeamConflictRadar } from '@/components/team/useTeamConflictRadar'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import { createRedactionSession, RedactionEngine } from '@/lib/agent/redact/engine'
import { buildBranchDecisionSummary } from '@/lib/git/branch-inbox'
import { resolveDistinctPlatformRemotes } from '@/lib/git/platform-api'
import { stripKnownRemotePrefix } from '@/lib/git/topology'
import type { GitLogView } from '@/lib/git/types'
import type { MessageKey } from '@/lib/i18n'
import { findProtectedPathMatches } from '@/lib/team/repo-manifest'
import { cn } from '@/lib/utils'

interface Props {
  view: GitLogView
  branchComparison: ReturnType<typeof useBranchComparison>
}

const DECISION_AI_CACHE_PREFIX = 'yggit.branchDecisionAi.'

function formatTemplate(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''))
}

/**
 * Compact 30-second decision brief displayed above the Branch Net Diff file tree.
 * Combines zero-token attribution, config/API surface checks, Team Conflict Radar, CI state,
 * optional on-demand AI summary, and 1-click Quick MR launch.
 */
export function BranchDecisionCard({ view, branchComparison }: Props) {
  const t = useT()
  const notify = useNotification()
  const agent = useOptionalAgent()
  const session = branchComparison.session
  const targetBranch = session?.target.name || ''
  const baseBranch = session?.base.name || ''

  const { ciByBranch } = useBranchCiStatuses({ repo: view.repo, remoteUrl: view.remoteUrl })
  const { warningsByBranch } = useTeamConflictRadar({ repo: view.repo, remoteUrl: view.remoteUrl, currentBranch: view.head || view.branch })
  const { manifest: repoManifest } = useRepoManifest(view.repo)
  const protectedFiles = useMemo(
    () =>
      findProtectedPathMatches(
        branchComparison.loadedFiles.map((f) => f.path),
        repoManifest?.protectedPaths
      ),
    [branchComparison.loadedFiles, repoManifest?.protectedPaths]
  )

  const cleanTargetName = useMemo(
    () =>
      stripKnownRemotePrefix(
        targetBranch,
        view.remotes.map((r) => r.remote)
      ),
    [targetBranch, view.remotes]
  )
  const radarWarnings = useMemo(() => warningsByBranch.get(cleanTargetName) || warningsByBranch.get(targetBranch) || [], [cleanTargetName, targetBranch, warningsByBranch])
  const ciSummary = useMemo(() => ciByBranch.get(cleanTargetName) || ciByBranch.get(targetBranch), [ciByBranch, cleanTargetName, targetBranch])

  const summary = useMemo(
    () =>
      buildBranchDecisionSummary({
        commits: view.commits,
        uniqueHashes: branchComparison.uniqueHashes,
        files: branchComparison.loadedFiles,
        radarWarnings,
        ciSummary,
      }),
    [branchComparison.loadedFiles, branchComparison.uniqueHashes, ciSummary, radarWarnings, view.commits]
  )

  const distinctRemotes = useMemo(() => resolveDistinctPlatformRemotes({ remoteUrl: view.remoteUrl, remoteSources: view.remoteSources }), [view.remoteSources, view.remoteUrl])
  const primaryRemote = distinctRemotes[0]

  const aiCacheKey = `${DECISION_AI_CACHE_PREFIX}${view.repo}::${baseBranch}->${targetBranch}::${summary.totalCommits}:${summary.totalFiles}`
  const [aiText, setAiText] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [quickMrOpen, setQuickMrOpen] = useState(false)

  useEffect(() => {
    try {
      const cached = typeof window !== 'undefined' ? window.sessionStorage.getItem(aiCacheKey) || '' : ''
      setAiText(cached)
    } catch {
      setAiText('')
    }
  }, [aiCacheKey])

  if (!session) return null

  const canAiSummarize = Boolean(
    agent?.config?.model &&
    (agent.config.apiKey ||
      agent.config.provider === 'local-sdk' ||
      agent.config.provider === 'browser-ai' ||
      agent.config.provider === 'browser-local' ||
      agent.config.provider === 'vercel-free' ||
      agent.config.provider === 'kilo-free')
  )
  const deterministicNote = formatTemplate(
    t('gitAgent.branchDecisionDeterministicNote' as MessageKey) || '{files} file(s) changed across {commits} commit(s); review sensitive surface and risk pills before merging.',
    {
      commits: summary.totalCommits || branchComparison.uniqueCommitCount,
      files: summary.totalFiles || branchComparison.changedFileCount,
    }
  )

  const handleAiSummarize = async () => {
    if (aiBusy || !agent?.config) return
    setAiBusy(true)
    try {
      const relevantCommits = view.commits
        .filter((c) => branchComparison.uniqueHashes.includes(c.hash))
        .slice(0, 15)
        .map((c) => `- ${c.short} [${c.attribution?.kind === 'agent' ? c.attribution.agentName || 'agent' : 'human'}] ${c.subject}`)
        .join('\n')
      const filesList = branchComparison.loadedFiles
        .slice(0, 25)
        .map((f) => `- ${f.path} (${f.status})`)
        .join('\n')

      const redactionEngine = agent.redactionOptions?.enabled ? new RedactionEngine(agent.redactionOptions, createRedactionSession()) : undefined
      const res = await sendAgentCompletion({
        config: agent.config,
        profileId: agent.activeProfileId,
        redactionEngine,
        purpose: 'diagnostic',
        messages: [
          {
            id: 'sys_decision',
            role: 'system',
            content:
              'Summarize this Git branch net diff for a 30-second engineering merge review in 2-3 concise bullet points (intent, risky/config surface, merge readiness). Match the repository/user language concisely.',
          },
          {
            id: 'usr_decision',
            role: 'user',
            content: `Compare ${baseBranch} -> ${targetBranch}\nCommits (${summary.totalCommits}):\n${relevantCommits || '(none)'}\n\nFiles (${summary.totalFiles}):\n${filesList || '(none)'}`,
          },
        ],
      })
      const cleaned = (res.content || '').trim()
      if (cleaned) {
        setAiText(cleaned)
        try {
          window.sessionStorage.setItem(aiCacheKey, cleaned)
        } catch {
          // Ignore storage quota errors
        }
      }
    } catch {
      notify.error(t('gitAgent.branchDecisionAiFailed' as MessageKey) || 'Failed to generate AI decision summary')
    } finally {
      setAiBusy(false)
    }
  }

  return (
    <div data-testid="branch-decision-card" className="shrink-0 border-b border-line bg-panel-2/45 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-ink">{t('gitAgent.branchDecisionTitle' as MessageKey) || '30s Decision Brief'}</span>
          <Badge tone={summary.agentCommits > 0 ? 'accent' : 'neutral'} size="mini" dot={false}>
            <span className="inline-flex items-center gap-1">
              {summary.agentCommits > 0 ? <LuBot className="size-3 shrink-0" aria-hidden="true" /> : <LuUser className="size-3 shrink-0" aria-hidden="true" />}
              <span>
                {formatTemplate(t('gitAgent.branchDecisionAgentHumanCount' as MessageKey) || 'Agent {agent} · Human {human}', {
                  agent: summary.agentCommits,
                  human: summary.humanCommits,
                })}
              </span>
            </span>
          </Badge>
          {summary.totalFiles > 0 ? (
            <Badge tone="neutral" size="mini" dot={false}>
              <span className="inline-flex items-center gap-1 font-mono">
                <LuFileCode2 className="size-3 shrink-0" aria-hidden="true" />
                <span>
                  {summary.totalFiles} · +{summary.addedFiles}/~{summary.modifiedFiles}/-{summary.deletedFiles}
                </span>
              </span>
            </Badge>
          ) : null}
          {summary.configFiles.length > 0 ? (
            <Tooltip content={summary.configFiles.slice(0, 5).join('\n')} placement="bottom">
              <Badge tone="warn" size="mini" dot={false}>
                {formatTemplate(t('gitAgent.branchDecisionConfigBadge' as MessageKey) || 'Config {count}', { count: summary.configFiles.length })}
              </Badge>
            </Tooltip>
          ) : null}
          {summary.sensitiveSurfaceFiles.length > 0 ? (
            <Tooltip content={summary.sensitiveSurfaceFiles.slice(0, 5).join('\n')} placement="bottom">
              <Badge tone="accent" size="mini" dot={false}>
                <span className="inline-flex items-center gap-1">
                  <LuShieldAlert className="size-3 shrink-0" aria-hidden="true" />
                  <span>{formatTemplate(t('gitAgent.branchDecisionApiBadge' as MessageKey) || 'API/Auth {count}', { count: summary.sensitiveSurfaceFiles.length })}</span>
                </span>
              </Badge>
            </Tooltip>
          ) : null}
          {protectedFiles.length > 0 ? (
            <Tooltip content={protectedFiles.slice(0, 8).join('\n')} placement="bottom">
              <Badge tone="fail" size="mini" dot={false} data-testid="branch-decision-protected-badge">
                <span className="inline-flex items-center gap-1">
                  <LuLock className="size-3 shrink-0" aria-hidden="true" />
                  <span>{formatTemplate(t('gitAgent.branchDecisionProtectedBadge' as MessageKey) || 'Protected {count}', { count: protectedFiles.length })}</span>
                </span>
              </Badge>
            </Tooltip>
          ) : null}
          {summary.radarWarnings.length > 0 ? (
            <Badge tone={summary.radarWarnings.some((w) => w.severity === 'error') ? 'fail' : 'warn'} size="mini" dot={false}>
              <span className="inline-flex items-center gap-1">
                <LuRadar className="size-3 shrink-0" aria-hidden="true" />
                <span>@{summary.radarWarnings[0]?.username}</span>
              </span>
            </Badge>
          ) : null}
          {summary.ciSummary?.status === 'failed' ? (
            <Badge tone="fail" size="mini" dot={false}>
              <span className="inline-flex items-center gap-1">
                <LuCircleAlert className="size-3 shrink-0" aria-hidden="true" />
                <span>CI Failed</span>
              </span>
            </Badge>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          {canAiSummarize ? (
            <Button variant="ghost" size="xs" type="button" data-testid="branch-decision-ai-btn" disabled={aiBusy} onClick={() => void handleAiSummarize()}>
              {aiBusy ? <Spinner className="size-3" /> : <LuSparkles className="size-3 shrink-0" aria-hidden="true" />}
              <span>
                {aiBusy ? t('gitAgent.branchDecisionAiSummarizing' as MessageKey) || 'Summarizing…' : t('gitAgent.branchDecisionAiSummarizeBtn' as MessageKey) || 'AI Summary'}
              </span>
            </Button>
          ) : null}
          {primaryRemote && !session.includeWorktree ? (
            <Button variant="accent" size="xs" type="button" data-testid="branch-decision-quick-mr-btn" onClick={() => setQuickMrOpen(true)}>
              <LuGitPullRequest className="size-3 shrink-0" aria-hidden="true" />
              <span>{t('gitAgent.branchDecisionQuickMrBtn' as MessageKey) || 'Quick MR'}</span>
            </Button>
          ) : null}
        </div>
      </div>

      <p data-testid="branch-decision-summary-text" className={cn('mt-1.5 whitespace-pre-line text-[11px] leading-relaxed', aiText ? 'text-ink' : 'text-ink-soft')}>
        {aiText || deterministicNote}
      </p>

      {primaryRemote && quickMrOpen ? (
        <QuickMrLaunchModal
          open={quickMrOpen}
          repo={view.repo}
          provider={primaryRemote.target.provider}
          remoteUrl={primaryRemote.remoteUrl}
          remoteName={primaryRemote.remoteName}
          remoteSources={distinctRemotes}
          currentBranch={cleanTargetName}
          primaryBranch={stripKnownRemotePrefix(
            repoManifest?.defaultTargetBranch || baseBranch,
            view.remotes.map((r) => r.remote)
          )}
          branches={view.branches}
          remotes={view.remotes}
          onClose={() => setQuickMrOpen(false)}
        />
      ) : null}
    </div>
  )
}
