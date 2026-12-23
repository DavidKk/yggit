import type { TranslateFn } from './agent-reply-fallback'
import type { ProjectGroupingPlan } from './project-categorizer'
import type { AgentPersistedSuggestionCard, AgentProjectGroupingCardData, AgentProjectGroupingItem } from './types'

/** Extract a structured ProjectGroupingPlan from an analyze_project_groups tool result. */
export function extractProjectGroupingPlan(toolResult: unknown): ProjectGroupingPlan | null {
  if (!toolResult || typeof toolResult !== 'object') return null
  const plan = (toolResult as { plan?: unknown }).plan
  if (!plan || typeof plan !== 'object') return null
  const record = plan as Partial<ProjectGroupingPlan>
  if (!Array.isArray(record.actions) || record.actions.length === 0) return null
  if (!Array.isArray(record.newGroupsToCreate)) return null
  return record as ProjectGroupingPlan
}

/** Extract existing catalog folder names optionally returned alongside an analyze_project_groups result. */
export function extractProjectGroupingExistingGroups(toolResult: unknown): string[] | undefined {
  if (!toolResult || typeof toolResult !== 'object') return undefined
  const raw = (toolResult as { existingGroups?: unknown }).existingGroups
  if (!Array.isArray(raw)) return undefined
  const cleaned = raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : undefined
}

/** Convert a raw ProjectGroupingPlan into editable card state. */
export function buildProjectGroupingCardData(plan: ProjectGroupingPlan, existingGroups?: string[]): AgentProjectGroupingCardData {
  const items = plan.actions
    .filter((action) => Boolean(action.projectId && action.targetGroup))
    .map((action, index) => {
      const targetGroup = action.targetGroup.trim()
      return {
        projectId: action.projectId,
        projectName: action.projectName || action.projectId,
        currentGroup: action.currentGroup || '',
        targetGroup,
        originalTargetGroup: targetGroup,
        originalIndex: index,
        ...(action.reason ? { reason: action.reason } : {}),
        excluded: false,
      }
    })
  return {
    sourceGroupName: plan.sourceGroupName,
    totalProjects: plan.totalProjects,
    ...(existingGroups?.length ? { existingGroups } : {}),
    items,
  }
}

/** Build effective apply_project_grouping arguments from editable card data in per-group visual order. */
export function buildApplyProjectGroupingArgs(data: AgentProjectGroupingCardData): {
  groupsToCreate: string[]
  moves: Array<{ projectId: string; targetGroup: string }>
} {
  const movesByGroup = new Map<string, Array<{ projectId: string; targetGroup: string }>>()
  const seenProjectIds = new Set<string>()

  for (const item of data.items) {
    if (item.excluded) continue
    const projectId = item.projectId?.trim()
    const targetGroup = item.targetGroup?.trim()
    if (!projectId || !targetGroup || seenProjectIds.has(projectId)) continue
    seenProjectIds.add(projectId)
    const list = movesByGroup.get(targetGroup)
    const entry = { projectId, targetGroup }
    if (list) list.push(entry)
    else movesByGroup.set(targetGroup, [entry])
  }

  const groupsToCreate = Array.from(movesByGroup.keys())
  const moves: Array<{ projectId: string; targetGroup: string }> = []
  for (const groupName of groupsToCreate) {
    const groupMoves = movesByGroup.get(groupName)
    if (groupMoves) moves.push(...groupMoves)
  }

  return {
    groupsToCreate,
    moves,
  }
}

/**
 * Reorder or move a single grouping item into `destinationGroup` before `beforeId` (or at the end of `destinationGroup` when omitted).
 */
export function reorderGroupingItems(items: AgentProjectGroupingItem[], draggedId: string, destinationGroup: string, beforeId?: string | null): AgentProjectGroupingItem[] {
  const targetGroup = destinationGroup.trim()
  const sourceIndex = items.findIndex((item) => item.projectId === draggedId)
  if (!targetGroup || sourceIndex < 0) return items
  if (beforeId === draggedId) return items

  const next = items.slice()
  const [moved] = next.splice(sourceIndex, 1)
  const updated: AgentProjectGroupingItem = {
    ...moved,
    targetGroup,
    excluded: false,
  }

  const normalizedBefore = beforeId?.trim()
  if (normalizedBefore) {
    const beforeIndex = next.findIndex((item) => item.projectId === normalizedBefore && !item.excluded && item.targetGroup.trim() === targetGroup)
    if (beforeIndex >= 0) {
      next.splice(beforeIndex, 0, updated)
      return next
    }
  }

  let lastInGroup = -1
  for (let i = 0; i < next.length; i += 1) {
    if (!next[i].excluded && next[i].targetGroup.trim() === targetGroup) {
      lastInGroup = i
    }
  }
  if (lastInGroup >= 0) {
    next.splice(lastInGroup + 1, 0, updated)
  } else {
    next.push(updated)
  }
  return next
}

/**
 * Derive editable grouping card data from either persisted `projectGroupingPlan` or legacy `apply_project_grouping` action args.
 */
export function deriveGroupingCardDataFromCard(card: AgentPersistedSuggestionCard): AgentProjectGroupingCardData | null {
  if (card.projectGroupingPlan && Array.isArray(card.projectGroupingPlan.items)) {
    return card.projectGroupingPlan
  }
  const applyAction = card.actions.find((action) => action.kind === 'invoke_tool' && action.toolName === 'apply_project_grouping')
  const rawMoves = applyAction?.toolArgs && Array.isArray(applyAction.toolArgs.moves) ? (applyAction.toolArgs.moves as Array<Record<string, unknown>>) : null
  if (!rawMoves || rawMoves.length === 0) return null

  const items = rawMoves
    .filter((move) => typeof move?.projectId === 'string' && move.projectId.trim().length > 0 && typeof move?.targetGroup === 'string' && move.targetGroup.trim().length > 0)
    .map((move, index) => {
      const projectId = String(move.projectId).trim()
      const targetGroup = String(move.targetGroup).trim()
      const projectName = typeof move.projectName === 'string' && move.projectName.trim() ? move.projectName.trim() : projectId
      const currentGroup = typeof move.currentGroup === 'string' ? move.currentGroup.trim() : ''
      return {
        projectId,
        projectName,
        currentGroup,
        targetGroup,
        originalTargetGroup: targetGroup,
        originalIndex: index,
        excluded: false,
      }
    })
  if (items.length === 0) return null

  return {
    totalProjects: items.length,
    items,
  }
}

/**
 * Build an actionable Suggestion Card for a project grouping plan so the user can inspect groups,
 * drag projects between groups, exclude items, and confirm before updating the project catalog.
 */
export function buildProjectGroupingSuggestionCard(plan: ProjectGroupingPlan, t: TranslateFn, options?: { existingGroups?: string[] }): AgentPersistedSuggestionCard | null {
  if (!plan.actions.length) return null
  const cardData = buildProjectGroupingCardData(plan, options?.existingGroups)
  const { groupsToCreate, moves } = buildApplyProjectGroupingArgs(cardData)
  if (moves.length === 0) return null

  const title = t('gitAgent.projectGroupingCardTitle', { count: moves.length, groups: groupsToCreate.length })
  const reason = t('gitAgent.projectGroupingCardReason', { count: moves.length, groups: groupsToCreate.length })
  const applyLabel = t('gitAgent.projectGroupingApplyAction', { count: moves.length })
  const now = Date.now()

  return {
    id: `project_grouping_card_${now}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    reason,
    projectGroupingPlan: cardData,
    status: 'active',
    createdAt: now,
    actions: [
      {
        id: 'apply_project_grouping',
        label: applyLabel,
        kind: 'invoke_tool',
        tone: 'primary',
        toolName: 'apply_project_grouping',
        toolArgs: {
          groupsToCreate,
          moves,
        },
      },
    ],
  }
}

/**
 * Resolve whether a turn that produced a project grouping plan should surface the interactive
 * `ProjectGroupingBoard` card even when the model prematurely called `apply_project_grouping`
 * and triggered deferred approval.
 */
export function resolveProjectGroupingTurnCards<TDeferred extends { calls: ReadonlyArray<{ toolName: string }> }>(params: {
  hasGroupingMutation: boolean
  hasPageCard: boolean
  resolvedDeferred: TDeferred | null | undefined
  latestGroupingPlan: ProjectGroupingPlan | null
  latestGroupingExistingGroups?: string[]
  dismissedTitles: ReadonlySet<string>
  resolvedSuggestionCard: AgentPersistedSuggestionCard | null | undefined
  t: TranslateFn
}): { effectiveDeferred: TDeferred | undefined; finalSuggestionCard: AgentPersistedSuggestionCard | undefined } {
  const { hasGroupingMutation, hasPageCard, resolvedDeferred, latestGroupingPlan, latestGroupingExistingGroups, dismissedTitles, resolvedSuggestionCard, t } = params
  const isGroupingOnlyDeferred = Boolean(
    resolvedDeferred && resolvedDeferred.calls.length > 0 && resolvedDeferred.calls.every((call) => call.toolName === 'apply_project_grouping')
  )
  const groupingSuggestionCard =
    !hasGroupingMutation && !hasPageCard && (!resolvedDeferred || isGroupingOnlyDeferred) && latestGroupingPlan
      ? buildProjectGroupingSuggestionCard(latestGroupingPlan, t, { existingGroups: latestGroupingExistingGroups })
      : null
  const activeGroupingCard = groupingSuggestionCard && !dismissedTitles.has(groupingSuggestionCard.title) ? groupingSuggestionCard : undefined
  return {
    effectiveDeferred: isGroupingOnlyDeferred && activeGroupingCard ? undefined : resolvedDeferred || undefined,
    finalSuggestionCard: activeGroupingCard ?? resolvedSuggestionCard ?? undefined,
  }
}
