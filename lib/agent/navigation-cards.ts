import { isAutomatedWorkdeskMessage } from '@/lib/agent/automated-message'
import type { AgentChatMessage, AgentPersistedSuggestionCard, AgentQuotedMessageRef, AgentSuggestionNavigationLink } from '@/lib/agent/types'
import { type MessageKey, translateByLocale } from '@/lib/i18n'
import { resolveLocalizedPresetWatchCopy, type WorkdeskAgentTask, type WorkdeskAgentTaskMatch } from '@/lib/workdesk/agent-tasks'

function nextNavCardId(): string {
  return `nav-card-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export interface CompletedToolRecord {
  toolName: string
  args?: Record<string, unknown>
  ok: boolean
  result: unknown
}

function dedupeNavigationLinks(links: AgentSuggestionNavigationLink[]): AgentSuggestionNavigationLink[] {
  const seen = new Set<string>()
  const result: AgentSuggestionNavigationLink[] = []
  for (const link of links) {
    const key = link.href.trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(link)
  }
  return result
}

/**
 * Builds the primary Workdesk destination href for a watch task (opening item 0 when matches exist).
 */
export function buildWorkdeskWatchTargetHref(taskId: string, matches?: WorkdeskAgentTaskMatch[]): string {
  const base = `/workdesk/tasks/${encodeURIComponent(taskId)}`
  if (matches && matches.length > 0) {
    return `${base}/items/${encodeURIComponent(`${taskId}__m_0`)}`
  }
  return base
}

/**
 * Builds a persistent quick-jump card attached to completed Workdesk watch completion messages.
 */
export function buildWorkdeskWatchNavigationCard(params: {
  task: WorkdeskAgentTask
  matches: WorkdeskAgentTaskMatch[]
  status: 'ok' | 'no_model' | 'error'
  runId: string
  summary: string
  locale?: string
}): AgentPersistedSuggestionCard {
  const { task, matches, status, runId, summary, locale } = params
  const localizedTitle = locale ? resolveLocalizedPresetWatchCopy(task, (key) => translateByLocale(locale, key as MessageKey)).title : task.title
  const failedSuffix = locale ? translateByLocale(locale, 'workdesk.customTasks.statusError' as MessageKey) || 'Failed' : 'Failed'
  const links: AgentSuggestionNavigationLink[] = [
    {
      id: `nav-watch-${task.id}`,
      label: matches.length > 0 ? `View findings (${matches.length})` : 'View watch rule',
      labelKey: matches.length > 0 ? 'gitAgent.navOpenWatchResults' : 'gitAgent.navOpenWatchTask',
      ...(matches.length > 0 ? { labelParams: { count: matches.length } } : {}),
      href: buildWorkdeskWatchTargetHref(task.id, matches),
      icon: 'workdesk',
      primary: true,
    },
  ]

  for (const m of matches.slice(0, 2)) {
    const repoKey = m.repoKey?.trim()
    if (!repoKey) continue
    links.push({
      id: `nav-repo-${repoKey}`,
      label: m.branch ? `${m.repoAlias || repoKey} · ${m.branch}` : m.repoAlias || repoKey,
      href: m.branch ? `/git/${encodeURIComponent(repoKey)}/branch/${encodeURIComponent(m.branch)}` : `/git/${encodeURIComponent(repoKey)}`,
      icon: m.branch ? 'branch' : 'repo',
    })
  }

  links.push({
    id: `nav-logs-${runId}`,
    label: 'View run logs',
    labelKey: 'gitAgent.navViewRunLogs',
    href: `/dev/agent-logs?q=${encodeURIComponent(runId)}`,
    icon: 'logs',
  })

  return {
    id: nextNavCardId(),
    title: status === 'error' ? `${localizedTitle} · ${failedSuffix}` : localizedTitle,
    reason: summary.split('\n')[0]?.slice(0, 180),
    navigationLinks: dedupeNavigationLinks(links),
    externalTraceRunId: runId,
    actions: [],
    status: 'active',
    createdAt: Date.now(),
  }
}

/**
 * Extracts contextual navigation shortcuts after Workdesk, project-grouping, or branch tools succeed.
 */
export function deriveNavigationLinksFromToolExecutions(toolExecutions: CompletedToolRecord[], activeRepo?: string): AgentSuggestionNavigationLink[] {
  const links: AgentSuggestionNavigationLink[] = []

  for (const exec of toolExecutions) {
    if (!exec.ok) continue
    const resObj = exec.result && typeof exec.result === 'object' ? (exec.result as Record<string, unknown>) : null
    const args = exec.args ?? {}

    if (exec.toolName === 'apply_project_grouping' || exec.toolName === 'yggit_create_project_folder' || exec.toolName === 'yggit_move_project_to_group') {
      links.push({
        id: `nav-git-${links.length}`,
        label: 'View grouped projects',
        labelKey: 'gitAgent.navOpenProjectList',
        href: '/git',
        icon: 'repo',
        primary: true,
      })
      links.push({
        id: `nav-wd-org-${links.length}`,
        label: 'Open Workdesk',
        labelKey: 'gitAgent.navOpenWorkdesk',
        href: '/workdesk',
        icon: 'workdesk',
      })
    }

    if (
      exec.toolName === 'yggit_manage_workdesk_custom_task' ||
      exec.toolName === 'yggit_manage_workdesk_card' ||
      exec.toolName === 'yggit_open_workdesk_task' ||
      exec.toolName === 'run_workdesk_task'
    ) {
      const taskObj = resObj?.task && typeof resObj.task === 'object' ? (resObj.task as Record<string, unknown>) : null
      const taskId =
        (typeof taskObj?.id === 'string' && taskObj.id.trim()) ||
        (typeof resObj?.taskId === 'string' && resObj.taskId.trim()) ||
        (typeof args.taskId === 'string' && args.taskId.trim()) ||
        ''
      const cardId = (typeof resObj?.cardId === 'string' && resObj.cardId.trim()) || (typeof args.cardId === 'string' && args.cardId.trim()) || ''
      const targetId = taskId || cardId
      if (targetId) {
        links.push({
          id: `nav-task-${targetId}`,
          label: 'Open task details',
          labelKey: 'gitAgent.navOpenWorkdeskTask',
          href: `/workdesk/tasks/${encodeURIComponent(targetId)}`,
          icon: 'workdesk',
          primary: true,
        })
      } else {
        links.push({
          id: `nav-workdesk-${links.length}`,
          label: 'Open Workdesk',
          labelKey: 'gitAgent.navOpenWorkdesk',
          href: '/workdesk',
          icon: 'workdesk',
          primary: true,
        })
      }
    }

    if (exec.toolName === 'yggit_open_workdesk') {
      links.push({
        id: `nav-wd-${links.length}`,
        label: 'Open Workdesk',
        labelKey: 'gitAgent.navOpenWorkdesk',
        href: '/workdesk',
        icon: 'workdesk',
        primary: true,
      })
    }

    if ((exec.toolName === 'yggit_cleanup_branches' || exec.toolName === 'yggit_audit_branches' || exec.toolName === 'checkout_branch') && activeRepo?.trim()) {
      links.push({
        id: `nav-repo-${activeRepo}`,
        label: 'Open repository',
        labelKey: 'gitAgent.navOpenRepo',
        href: `/git/${encodeURIComponent(activeRepo.trim())}`,
        icon: 'repo',
      })
    }
  }

  return dedupeNavigationLinks(links)
}

/**
 * Merges navigation links onto an existing suggestion card, or builds a standalone navigation card.
 */
export function attachNavigationLinksToSuggestionCard(params: {
  existingCard: AgentPersistedSuggestionCard | null
  links: AgentSuggestionNavigationLink[]
  title: string
  reason?: string
  runId?: string
  sourceQuote?: AgentQuotedMessageRef
}): AgentPersistedSuggestionCard | null {
  const deduped = dedupeNavigationLinks(params.links)
  if (deduped.length === 0) return params.existingCard
  if (params.existingCard) {
    return {
      ...params.existingCard,
      navigationLinks: dedupeNavigationLinks([...(params.existingCard.navigationLinks ?? []), ...deduped]),
      ...(params.runId && !params.existingCard.externalTraceRunId ? { externalTraceRunId: params.runId } : {}),
      ...(params.sourceQuote && !params.existingCard.sourceQuote ? { sourceQuote: params.sourceQuote } : {}),
    }
  }
  return {
    id: nextNavCardId(),
    title: params.title,
    ...(params.reason ? { reason: params.reason.slice(0, 180) } : {}),
    navigationLinks: deduped,
    ...(params.runId ? { externalTraceRunId: params.runId } : {}),
    ...(params.sourceQuote ? { sourceQuote: params.sourceQuote } : {}),
    actions: [],
    status: 'active',
    createdAt: Date.now(),
  }
}

/**
 * Builds a single-card reference pointing strictly to the specific suggestion card that triggered a follow-up card/turn,
 * without mixing prose paragraphs or card sub-fragments.
 */
export function buildTriggeredSuggestionSourceQuote(params: {
  messageId: string
  cardId?: string
  runId?: string
  cardTitle: string
  actionLabel?: string
  sourceCreatedAt?: number
}): AgentQuotedMessageRef {
  const cleanLabel = params.actionLabel?.trim() || ''
  return {
    id: params.messageId,
    quoteKind: 'card',
    ...(params.cardId ? { cardId: params.cardId } : {}),
    role: 'assistant',
    ...(params.runId ? { runId: params.runId } : {}),
    title: params.cardTitle,
    ...(cleanLabel ? { actionLabel: cleanLabel } : {}),
    ...(typeof params.sourceCreatedAt === 'number' && params.sourceCreatedAt > 0 ? { sourceCreatedAt: params.sourceCreatedAt } : {}),
    content: params.cardTitle,
  }
}

/**
 * Returns true when a completed navigation card already repeats the assistant message text verbatim,
 * allowing the timeline to render a single clean completed card with its reply-quote dependency.
 */
export function hasRedundantCompletionCardBubble(m: AgentChatMessage): boolean {
  if (m.role !== 'assistant' || m.isError || m.isStreaming) return false
  const card = m.suggestionCard
  if (!card || card.actions.length > 0 || (card.navigationLinks?.length ?? 0) === 0) return false
  const text = m.content?.trim() || ''
  return Boolean(text && card.reason?.trim() === text)
}

/**
 * Resolves the source card/message quote for a completed navigation card, including historical sessions
 * where a card action executed after automated tasks or concurrent turns were inserted.
 */
export function resolveCompletedCardSourceQuote(messages: AgentChatMessage[], index: number): AgentQuotedMessageRef | undefined {
  const m = messages[index]
  const card = m?.suggestionCard
  if (!m || !card) return undefined
  if (card.sourceQuote) return card.sourceQuote
  const isCompletionCard = card.actions.length === 0 && (card.navigationLinks?.length ?? 0) > 0
  if (!isCompletionCard) return undefined
  if (m.quotedMessage && hasRedundantCompletionCardBubble(m)) return m.quotedMessage

  if (!m.runId) {
    for (let i = index - 1; i >= 0; i -= 1) {
      const prev = messages[i]
      if (!prev?.suggestionCard || prev.suggestionCard.status !== 'triggered') continue
      const actLabel = prev.suggestionCard.actions.find((a) => a.id === prev.suggestionCard?.triggeredActionId)?.label
      return buildTriggeredSuggestionSourceQuote({
        messageId: prev.id,
        cardId: prev.suggestionCard.id,
        runId: prev.runId,
        cardTitle: prev.suggestionCard.title,
        actionLabel: actLabel,
        sourceCreatedAt: prev.createdAt || prev.suggestionCard.createdAt,
      })
    }
  }

  let sawInterveningOtherEntry = false
  for (let i = index - 1; i >= 0; i -= 1) {
    const prev = messages[i]
    if (!prev || prev.role === 'tool') continue
    if (prev.role === 'user') {
      if (!sawInterveningOtherEntry) return undefined
      const preview = prev.content.replace(/\s+/g, ' ').trim()
      if (!preview) return undefined
      return {
        id: prev.id,
        quoteKind: 'message',
        role: 'user',
        title: preview.slice(0, 80),
        content: prev.content,
      }
    }
    if (isAutomatedWorkdeskMessage(prev) || (m.runId && prev.runId && prev.runId !== m.runId)) {
      sawInterveningOtherEntry = true
    }
  }
  return undefined
}

/**
 * Checks whether newer messages from a different turn arrived after `activeAssistantId`.
 */
export function hasNewerTurnMessagesAfter(messages: AgentChatMessage[], activeAssistantId: string, runId: string): boolean {
  const idx = messages.findIndex((m) => m.id === activeAssistantId)
  if (idx === -1) return false
  for (let i = idx + 1; i < messages.length; i += 1) {
    const msg = messages[i]
    if (msg.parentTaskRunId) continue
    if (msg.runId && msg.runId !== runId) return true
    if (msg.role === 'user') return true
    if (msg.role === 'assistant' && !msg.runId) return true
  }
  return false
}

export interface TimelineQuoteRelations {
  presentMessageIds: Set<string>
  prevVisibleIdByMessageId: Map<string, string>
}

/**
 * Computes visual adjacency and presence across a chat message list,
 * ignoring hidden tool results and intermediate tool-call turns.
 */
export function buildTimelineQuoteRelations(messages: AgentChatMessage[]): TimelineQuoteRelations {
  const presentMessageIds = new Set<string>()
  const prevVisibleIdByMessageId = new Map<string, string>()
  let lastVisibleId = ''

  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]
    if (!m || m.role === 'tool') continue
    const hasLaterAssistant = messages.slice(i + 1).some((later) => later.role === 'assistant')
    if (m.role !== 'user' && !m.isError && !m.isStreaming && (m.tool_calls?.length ?? 0) > 0 && !m.approvalCard && !m.suggestionCard && (!m.content?.trim() || hasLaterAssistant)) {
      continue
    }

    presentMessageIds.add(m.id)
    if (lastVisibleId) {
      prevVisibleIdByMessageId.set(m.id, lastVisibleId)
    }
    lastVisibleId = m.id
  }

  return { presentMessageIds, prevVisibleIdByMessageId }
}
