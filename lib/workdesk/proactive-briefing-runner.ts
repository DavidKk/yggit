'use client'

import { localizeWorkdeskSummary } from '@/components/workdesk/workdesk-detail-helpers'
import { DELTA_SNAPSHOT_TOOL_DEFINITION, DELTA_SNAPSHOT_TOOL_NAME, parseInspectDeltaArgs } from '@/lib/agent/delta-snapshot-tool'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import { executeAgentTool } from '@/lib/agent/tools'
import { AGENT_PRESETS, type AgentChatMessage, type EphemeralAgentConfig } from '@/lib/agent/types'
import { DEFAULT_LOCALE, type MessageKey, readStoredLocale, translateByLocale } from '@/lib/i18n'
import { mergeSkillsWithWorkdeskTasks, recordSkillAwarenessOutcome, selectAwarenessRulesForDelta } from '@/lib/skills/awareness'
import { listSkills } from '@/lib/skills/storage'
import { fetchWorkdeskAgentTasks } from '@/lib/workdesk/agent-tasks-client'
import { buildDeltaBriefingPrompt, type EdgeBranchSummaryInput } from '@/lib/workdesk/briefing-synthesis'
import { probeWorkdeskDeltaSafely } from '@/lib/workdesk/delta-client'
import type { DeltaSkeletonL0, DeltaWorkdeskHeadline } from '@/lib/workdesk/delta-types'

const MAX_DRILLDOWN_ROUNDS = 2

export interface RunProactiveDeltaBriefingInput {
  repo: string
  repoAlias?: string
  workdeskHeadlines?: DeltaWorkdeskHeadline[]
  branches?: EdgeBranchSummaryInput[]
  config?: EphemeralAgentConfig
  profileId?: string
  signal?: AbortSignal
  force?: boolean
  locale?: string
}

export interface ProactiveDeltaBriefingOutput {
  snapshotId: string
  message: string
  usedLlm: boolean
  matchedSkillIds: string[]
  skeleton: DeltaSkeletonL0
}

export function isCapableBriefingModel(config?: EphemeralAgentConfig, profileId?: string): boolean {
  if (!config) return false
  if (config.provider === 'browser-ai' || config.provider === 'browser-local') return false
  if (config.isSmallModel) return false
  const preset = AGENT_PRESETS[config.provider]
  if (preset?.isCli) return true
  if (profileId?.trim() || config.apiKey?.trim() || config.hasApiKey) return true
  if (!preset?.requiresKey && Boolean(config.baseUrl?.trim())) return true
  return false
}

function buildDeterministicBriefingFallback(skeleton: DeltaSkeletonL0, locale = 'en'): string | null {
  const localizer = (key: MessageKey, params?: Record<string, string | number>) => translateByLocale(locale, key, params)
  const parts: string[] = []
  const topAnomaly = skeleton.anomalies[0]
  if (topAnomaly) {
    const anomalyKey: MessageKey = topAnomaly.kind === 'ref_vanished' ? 'gitAgent.proactiveAnomalyVanished' : 'gitAgent.proactiveAnomalyRewritten'
    parts.push(
      translateByLocale(locale, anomalyKey, {
        branch: topAnomaly.branch,
        prev: topAnomaly.prevShortOid || '-',
        curr: topAnomaly.currShortOid ? ` -> ${topAnomaly.currShortOid}` : '',
        summary: localizeWorkdeskSummary(topAnomaly.summary, localizer),
      })
    )
  }

  const blocking = skeleton.workdeskHeadlines.filter((h) => h.severity === 'blocking' || h.severity === 'warning').slice(0, 2)
  if (blocking.length > 0) {
    const separator = locale.startsWith('zh') || locale === 'cht' ? '、' : ', '
    const itemsText = blocking
      .map((h) => `[${localizeWorkdeskSummary(h.headline, localizer)}](/workdesk/tasks/${encodeURIComponent(h.cardId)}/items/${encodeURIComponent(h.itemId)})`)
      .join(separator)
    parts.push(translateByLocale(locale, 'gitAgent.proactiveWorkdeskHeadlines', { items: itemsText }))
  }

  if (parts.length === 0) return null
  return parts.join('\n\n')
}

async function synthesizeWithModel(
  skeleton: DeltaSkeletonL0,
  awarenessRules: string[],
  config: EphemeralAgentConfig,
  profileId: string | undefined,
  repo: string,
  signal?: AbortSignal,
  locale?: string
): Promise<string | null> {
  const systemPrompt = buildDeltaBriefingPrompt(skeleton, awarenessRules)
  const localeHint = locale ? ` Respond in UI locale "${locale}".` : ''
  const messages: AgentChatMessage[] = [
    { id: 'sys_brief', role: 'system', content: systemPrompt, createdAt: 0 },
    { id: 'usr_brief', role: 'user', content: `Summarize the key repository changes in 1 to 2 concise paragraphs.${localeHint}`, createdAt: Date.now() },
  ]

  for (let round = 0; round <= MAX_DRILLDOWN_ROUNDS; round += 1) {
    if (signal?.aborted) return null
    const res = await sendAgentCompletion({
      config: { ...config, stream: false },
      profileId,
      messages,
      tools: [DELTA_SNAPSHOT_TOOL_DEFINITION],
      signal,
      purpose: 'task',
    })

    const calls = res.toolCalls?.filter((c) => c.function?.name === DELTA_SNAPSHOT_TOOL_NAME) || []
    if (calls.length === 0 || round === MAX_DRILLDOWN_ROUNDS) {
      const text = res.content?.trim()
      return text || null
    }

    messages.push({
      id: `ast_tool_${round}`,
      role: 'assistant',
      content: res.content || '',
      tool_calls: calls,
      createdAt: Date.now(),
    })

    for (const call of calls.slice(0, 3)) {
      let parsedArgs: Record<string, unknown> = {}
      try {
        parsedArgs = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>
      } catch {
        parsedArgs = {}
      }
      const rawSnapshotId = typeof parsedArgs.snapshotId === 'string' ? parsedArgs.snapshotId.trim() : ''
      const rawView = typeof parsedArgs.view === 'string' ? parsedArgs.view.trim() : ''
      const normalizedArgs: Record<string, unknown> = {
        ...parsedArgs,
        snapshotId: rawSnapshotId === skeleton.snapshotId ? rawSnapshotId : skeleton.snapshotId,
        view: ['commits', 'files', 'authors', 'evidence'].includes(rawView) ? rawView : 'commits',
      }
      const validArgs = parseInspectDeltaArgs(normalizedArgs)
      const toolResult = validArgs
        ? await executeAgentTool(DELTA_SNAPSHOT_TOOL_NAME, normalizedArgs, repo)
        : { ok: false, result: { error: 'snapshotId and view ("commits"|"files"|"authors"|"evidence") are required' } }
      messages.push({
        id: `tool_res_${call.id}`,
        role: 'tool',
        name: DELTA_SNAPSHOT_TOOL_NAME,
        tool_call_id: call.id,
        content: JSON.stringify(toolResult.result ?? {}),
        createdAt: Date.now(),
      })
    }
  }

  return null
}

/**
 * End-to-end proactive delta briefing orchestrator:
 * 1) Runs guarded delta probe (Single-tab Web Lock + hidden pause + cooldown/backoff)
 * 2) Recalls relevant Awareness skills against L0 skeleton (BM25 + optional Granite 97M)
 * 3) Synthesizes a 1-2 paragraph briefing via capable model (with optional L1 drill-down) or deterministic fallback
 */
export async function runProactiveDeltaBriefing(input: RunProactiveDeltaBriefingInput): Promise<ProactiveDeltaBriefingOutput | null> {
  const probeOutcome = await probeWorkdeskDeltaSafely({
    repo: input.repo,
    repoAlias: input.repoAlias,
    workdeskHeadlines: input.workdeskHeadlines,
    branches: input.branches,
    force: input.force,
  })

  if (probeOutcome.skipped || probeOutcome.suppressBriefing) {
    return null
  }

  const { skeleton } = probeOutcome
  const [skills, agentTasks] = await Promise.all([listSkills().catch(() => []), fetchWorkdeskAgentTasks().catch(() => [])])
  const effectiveSkills = mergeSkillsWithWorkdeskTasks(skills, agentTasks)
  const recall = await selectAwarenessRulesForDelta(effectiveSkills, { skeleton })

  const resolvedLocale = input.locale || readStoredLocale() || DEFAULT_LOCALE
  let usedLlm = false
  let message: string | null = null

  if (isCapableBriefingModel(input.config, input.profileId)) {
    try {
      message = await synthesizeWithModel(skeleton, recall.promptLines, input.config!, input.profileId, input.repo, input.signal, resolvedLocale)
      if (message) {
        usedLlm = true
      }
    } catch {
      message = null
    }
  }

  if (!message) {
    message = buildDeterministicBriefingFallback(skeleton, resolvedLocale)
  }

  if (!message) {
    return null
  }

  if (recall.matchedSkillIds.length > 0) {
    void Promise.all(recall.matchedSkillIds.map((id) => recordSkillAwarenessOutcome(id, { hit: true }))).catch(() => {})
  }

  return {
    snapshotId: skeleton.snapshotId,
    message,
    usedLlm,
    matchedSkillIds: recall.matchedSkillIds,
    skeleton,
  }
}
