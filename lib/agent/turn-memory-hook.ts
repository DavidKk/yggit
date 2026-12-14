'use client'

import { currentLocale } from '@/lib/i18n/current'

import { resolveAgentChatMode, resolveAgentChatProjectKey } from './chat-storage'
import type { ModelBudgetTier } from './context-compaction'
import { extractDeterministicEpisodeSummary, resolveEpisodeScopeLabel } from './episode-distiller'
import {
  isCrossScopeMemoryEnabled,
  readPreviousScopeVisit,
  readStoredEpisodes,
  readStoredPatterns,
  recordRecentScopeVisit,
  syncEpisodeToServerApi,
  upsertStoredEpisode,
} from './episode-store'
import { formatFastContextPromptBlock, resolveCrossScopeContext } from './fast-context-router'

/**
 * Computes fast-routed cross-scope L0 footprints + L1 digests for client-side Agent turns.
 */
export function buildClientCrossScopePromptSection(params: { prompt: string; repo?: string; branch?: string; budgetTier: ModelBudgetTier }): string {
  if (!isCrossScopeMemoryEnabled()) return ''
  const mode = resolveAgentChatMode()
  const projectKey = resolveAgentChatProjectKey(params.repo, undefined, mode)
  const episodes = readStoredEpisodes()
  const patterns = readStoredPatterns()
  const prevVisit = readPreviousScopeVisit(projectKey)

  let handoffEpisodeId: string | null = null
  if (typeof window !== 'undefined') {
    try {
      const searchParams = new URLSearchParams(window.location.search)
      handoffEpisodeId = searchParams.get('handoffEpisodeId')?.trim() || window.sessionStorage.getItem('yggit.agent.pending_handoff.v1')?.trim() || null
    } catch {
      handoffEpisodeId = null
    }
  }

  const routed = resolveCrossScopeContext({
    prompt: params.prompt,
    activeProjectKey: projectKey,
    activeRepo: params.repo,
    activeBranch: params.branch,
    episodes,
    patterns,
    previousProjectKey: prevVisit?.projectKey,
    handoffEpisodeId,
    budgetTier: params.budgetTier,
  })
  return formatFastContextPromptBlock(routed)
}

/**
 * Records current scope visit, persists sanitized episode to LocalStorage + LOCAL server API,
 * and clears consumed one-shot handoff pointer.
 */
export function finalizeClientTurnMemory(params: {
  repo?: string
  branch?: string
  sessionId: string
  runId: string
  userPrompt: string
  assistantReply: string
  toolExecutions: Array<{ name: string; args?: Record<string, unknown>; ok: boolean }>
  hasDeferredApproval: boolean
}): void {
  if (!isCrossScopeMemoryEnabled()) return
  const mode = resolveAgentChatMode()
  const projectKey = resolveAgentChatProjectKey(params.repo, undefined, mode)
  recordRecentScopeVisit({
    projectKey,
    scopeLabel: resolveEpisodeScopeLabel(projectKey, params.repo),
    ...(params.repo ? { repoPath: params.repo } : {}),
  })

  if (params.hasDeferredApproval) return
  if (!params.userPrompt.trim() && !params.assistantReply.trim()) return

  const episode = extractDeterministicEpisodeSummary({
    projectKey,
    repo: params.repo,
    branch: params.branch,
    sessionId: params.sessionId,
    runId: params.runId,
    userPrompt: params.userPrompt,
    assistantReply: params.assistantReply,
    outcome: 'completed',
    toolExecutions: params.toolExecutions,
    locale: currentLocale(),
  })

  upsertStoredEpisode(episode)
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem('yggit.agent.pending_handoff.v1')
    } catch {
      // Ignore storage error
    }
    if (mode === 'local') {
      void syncEpisodeToServerApi(episode)
    }
  }
}
