'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuCircleAlert, LuFileText, LuGitPullRequest, LuLock, LuRadar, LuShieldAlert, LuSparkles } from 'react-icons/lu'

import { useBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import type { useBranchComparison } from '@/components/git/hooks/useBranchComparison'
import { useRepoManifest } from '@/components/git/hooks/useRepoManifest'
import { MrDescriptionMarkdown } from '@/components/git/mr/MrDescriptionMarkdown'
import { QuickMrLaunchModal } from '@/components/git/mr/QuickMrLaunchModal'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Spinner, Tooltip } from '@/components/sk'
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

const DECISION_AI_CACHE_PREFIX = 'yggit.branchDecisionAi.v3.'

function formatTemplate(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''))
}

function formatCompactCount(count: number): string {
  return count > 99 ? '99+' : String(count)
}

/**
 * Strip leaked `tool_code` / JSON tool-call blocks so only human-readable prose reaches the UI.
 * Returns an empty string when the model emitted nothing besides tool-call markup.
 */
export function sanitizeDecisionAiText(raw: string): string {
  if (!raw) return ''
  let text = raw
    // Remove fenced tool_code blocks (e.g. ```tool_code { ... } ```)
    .replace(/```(?:tool_code|tool_call|function_call)\b[\s\S]*?```/gi, '')
    // Remove fenced JSON blocks that look like tool-call invocations
    .replace(/```json\s*\{[\s\S]*?"(?:name|function|tool)"\s*:[\s\S]*?\}\s*```/gi, '')
    // Remove bare inline tool-call JSON payloads containing name + arguments
    .replace(/\{\s*"name"\s*:\s*"[^"]+"\s*,\s*"arguments"\s*:\s*\{[\s\S]*?\}\s*\}/g, '')
    .trim()

  // Discard orphan empty code fences or tool markers left behind
  text = text.replace(/```[a-z_]*\s*```/gi, '').trim()
  text = text.replace(/\n{3,}/g, '\n\n')
  return text
}

/**
 * Compact decision brief docked at the bottom of the Branch Net Diff panel.
 * Combines config/API surface checks, Team Conflict Radar, CI state,
 * icon+tooltip on-demand AI summary, and 1-click Quick MR launch inside a fixed-height container.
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

  const effectiveCommits = summary.totalCommits || branchComparison.uniqueCommitCount
  const effectiveFiles = summary.totalFiles || branchComparison.changedFileCount
  const aiCacheKey = `${DECISION_AI_CACHE_PREFIX}${view.repo}::${baseBranch}->${targetBranch}::${effectiveCommits}:${effectiveFiles}`
  const [aiText, setAiText] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [quickMrOpen, setQuickMrOpen] = useState(false)

  useEffect(() => {
    try {
      const cached = typeof window !== 'undefined' ? window.sessionStorage.getItem(aiCacheKey) || '' : ''
      setAiText(sanitizeDecisionAiText(cached))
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
  const formatFilePreview = (paths: string[]) => {
    const shown = paths.slice(0, 2).join(', ')
    return paths.length > 2 ? `${shown} +${formatCompactCount(paths.length - 2)}` : shown
  }
  const riskHighlights: string[] = []
  if (summary.ciSummary?.status === 'failed') {
    riskHighlights.push('- CI Failed')
  }
  if (protectedFiles.length > 0) {
    riskHighlights.push(
      `- ${formatTemplate(t('gitAgent.branchDecisionProtectedBadge' as MessageKey) || 'Protected {count}', { count: formatCompactCount(protectedFiles.length) })}: ${formatFilePreview(protectedFiles)}`
    )
  }
  if (summary.radarWarnings.length > 0) {
    const first = summary.radarWarnings[0]
    if (first) {
      riskHighlights.push(`- @${first.username}: ${formatFilePreview(first.conflictFiles.length > 0 ? first.conflictFiles : first.overlappingPaths) || first.branch}`)
    }
  }
  if (summary.sensitiveSurfaceFiles.length > 0) {
    riskHighlights.push(
      `- ${formatTemplate(t('gitAgent.branchDecisionApiBadge' as MessageKey) || 'API/Auth {count}', { count: formatCompactCount(summary.sensitiveSurfaceFiles.length) })}: ${formatFilePreview(summary.sensitiveSurfaceFiles)}`
    )
  }
  if (summary.configFiles.length > 0) {
    riskHighlights.push(
      `- ${formatTemplate(t('gitAgent.branchDecisionConfigBadge' as MessageKey) || 'Config {count}', { count: formatCompactCount(summary.configFiles.length) })}: ${formatFilePreview(summary.configFiles)}`
    )
  }
  const deterministicNote =
    riskHighlights.length > 0
      ? riskHighlights.join('\n')
      : t('gitAgent.branchDecisionDeterministicNote' as MessageKey) || 'No config, API/auth, or collision risks detected. Ready to review or generate an AI brief.'
  const aiTooltip = aiBusy ? t('gitAgent.branchDecisionAiSummarizing' as MessageKey) || 'Summarizing…' : t('gitAgent.branchDecisionAiSummarizeBtn' as MessageKey) || 'AI Summary'
  const quickMrTooltip = t('gitAgent.branchDecisionQuickMrBtn' as MessageKey) || 'Quick MR'

  const handleAiSummarize = async () => {
    if (aiBusy || !agent?.config) return
    setAiBusy(true)
    try {
      const relevantCommits = view.commits
        .filter((c) => branchComparison.uniqueHashes.includes(c.hash))
        .slice(0, 15)
        .map((c) => `- ${c.short} [${c.attribution?.kind === 'agent' ? c.attribution.agentName || 'agent' : 'user'}] ${c.subject}`)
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
              'Write 2-3 direct, concise Markdown bullet points summarizing the actual code changes and any concrete review risks. Do NOT echo prompt labels (never write "意图", "风险/配置面", "合并建议", "intent", or "readiness"). Do NOT add an intro line like "本次分支比较的摘要：". Do NOT output tool calls, tool_code blocks, or JSON. Stay strictly in a single language matching the user/commit messages.',
          },
          {
            id: 'usr_decision',
            role: 'user',
            content: `Compare ${baseBranch} -> ${targetBranch}\nCommits (${effectiveCommits}):\n${relevantCommits || '(none)'}\n\nFiles (${effectiveFiles}):\n${filesList || '(loading or unavailable)'}`,
          },
        ],
      })
      const cleaned = sanitizeDecisionAiText(res.content || '')
      if (!cleaned) {
        notify.error(t('gitAgent.branchDecisionAiFailed' as MessageKey) || 'Failed to generate AI decision summary')
        return
      }
      setAiText(cleaned)
      try {
        window.sessionStorage.setItem(aiCacheKey, cleaned)
      } catch {
        // Ignore storage quota errors
      }
    } catch {
      notify.error(t('gitAgent.branchDecisionAiFailed' as MessageKey) || 'Failed to generate AI decision summary')
    } finally {
      setAiBusy(false)
    }
  }

  return (
    <div data-testid="branch-decision-card" className="mt-auto flex h-52 max-h-[45%] shrink-0 flex-col border-t border-line bg-panel-2/45 text-xs">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-ink">
            <LuFileText className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
            <span>{t('gitAgent.branchDecisionTitle' as MessageKey) || 'Decision Brief'}</span>
          </span>
          {summary.configFiles.length > 0 ? (
            <Tooltip content={summary.configFiles.slice(0, 5).join('\n')} placement="top">
              <Badge tone="warn" size="mini" dot={false}>
                {formatTemplate(t('gitAgent.branchDecisionConfigBadge' as MessageKey) || 'Config {count}', { count: formatCompactCount(summary.configFiles.length) })}
              </Badge>
            </Tooltip>
          ) : null}
          {summary.sensitiveSurfaceFiles.length > 0 ? (
            <Tooltip content={summary.sensitiveSurfaceFiles.slice(0, 5).join('\n')} placement="top">
              <Badge tone="accent" size="mini" dot={false}>
                <span className="inline-flex items-center gap-1">
                  <LuShieldAlert className="size-3 shrink-0" aria-hidden="true" />
                  <span>
                    {formatTemplate(t('gitAgent.branchDecisionApiBadge' as MessageKey) || 'API/Auth {count}', { count: formatCompactCount(summary.sensitiveSurfaceFiles.length) })}
                  </span>
                </span>
              </Badge>
            </Tooltip>
          ) : null}
          {protectedFiles.length > 0 ? (
            <Tooltip content={protectedFiles.slice(0, 8).join('\n')} placement="top">
              <Badge tone="fail" size="mini" dot={false} data-testid="branch-decision-protected-badge">
                <span className="inline-flex items-center gap-1">
                  <LuLock className="size-3 shrink-0" aria-hidden="true" />
                  <span>
                    {formatTemplate(t('gitAgent.branchDecisionProtectedBadge' as MessageKey) || 'Protected {count}', { count: formatCompactCount(protectedFiles.length) })}
                  </span>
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

        <div className="flex shrink-0 items-center gap-1">
          {canAiSummarize ? (
            <Tooltip content={aiTooltip} placement="top">
              <button
                type="button"
                data-testid="branch-decision-ai-btn"
                aria-label={aiTooltip}
                disabled={aiBusy}
                onClick={() => void handleAiSummarize()}
                className={cn(
                  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-soft transition-colors',
                  aiBusy ? 'cursor-wait opacity-60' : 'cursor-pointer hover:bg-panel-2 hover:text-accent'
                )}
              >
                {aiBusy ? <Spinner className="size-3.5" /> : <LuSparkles className="size-3.5 shrink-0" aria-hidden="true" />}
              </button>
            </Tooltip>
          ) : null}
          {primaryRemote && !session.includeWorktree ? (
            <Tooltip content={quickMrTooltip} placement="top">
              <button
                type="button"
                data-testid="branch-decision-quick-mr-btn"
                aria-label={quickMrTooltip}
                onClick={() => setQuickMrOpen(true)}
                className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-accent transition-colors hover:bg-accent/12"
              >
                <LuGitPullRequest className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </div>

      <div
        data-testid="branch-decision-summary-text"
        className={cn('min-h-0 flex-1 overflow-y-auto border-t border-line bg-panel px-3 py-2 text-[11px] leading-relaxed', aiText ? 'text-ink' : 'text-ink-soft')}
      >
        <MrDescriptionMarkdown
          value={aiText || deterministicNote}
          className="text-[11px] leading-relaxed [&_code]:text-[10.5px] [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:pl-4 [&_p]:my-1 [&_ul]:my-1 [&_ul]:pl-4 [&_ul:last-child]:mb-0 [&_p:last-child]:mb-0"
        />
      </div>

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
