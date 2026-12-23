import type { AgentPersistedSuggestionCard, AgentToolDefinition, SuggestionActionItem, SuggestionActionTone } from './types'

export const SUGGESTION_CARD_TOOL_NAME = 'propose_follow_up_actions'

export const PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION: AgentToolDefinition = {
  type: 'function',
  function: {
    name: SUGGESTION_CARD_TOOL_NAME,
    description:
      'Emit a compact, non-blocking follow-up recommendation card below the assistant reply based on verified tool results (e.g. cleanup merged local branches, cleanup stale stashes, or sync lagging main/master). Up to 3 actions; destructive tools still pass through standard confirmation.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Concise recommendation card title (2-80 chars)',
        },
        reason: {
          type: 'string',
          description: 'Optional short evidence summary explaining why these actions are recommended (<= 200 chars)',
        },
        selectionMode: {
          type: 'string',
          enum: ['single', 'multiple'],
          description: 'Optional choice UI mode when presenting mutually exclusive (single/radio) or combinable (multiple/checkbox) options with a confirm button.',
        },
        actions: {
          type: 'array',
          description: 'Up to 3 suggested follow-up actions',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string', description: 'Button label shown to the user (<= 48 chars)' },
              tone: { type: 'string', enum: ['primary', 'danger', 'neutral'] },
              kind: { type: 'string', enum: ['invoke_tool', 'send_prompt'] },
              toolName: { type: 'string', description: 'Tool name when kind=invoke_tool' },
              toolArgs: { type: 'object', description: 'Structured arguments for toolName' },
              prompt: { type: 'string', description: 'Follow-up prompt text when kind=send_prompt' },
            },
            required: ['label', 'kind'],
          },
        },
      },
      required: ['title', 'actions'],
    },
  },
}

function normalizeTone(raw: unknown): SuggestionActionTone {
  return raw === 'danger' || raw === 'primary' || raw === 'neutral' ? raw : 'primary'
}

/**
 * Validate and normalize recommendation card arguments against the current session's allowed tools.
 * Prevents hallucinated/unpermitted tool names and caps action count cleanly.
 */
export function normalizeSuggestionCardArgs(args: Record<string, unknown>, allowedToolNames: ReadonlySet<string>): AgentPersistedSuggestionCard | null {
  const title = typeof args.title === 'string' ? args.title.trim().slice(0, 80) : ''
  if (title.length < 2) return null

  const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim().slice(0, 200) : undefined
  const rawActions = Array.isArray(args.actions) ? args.actions : []
  const actions: SuggestionActionItem[] = []
  const seenKeys = new Set<string>()

  for (const rawItem of rawActions) {
    if (!rawItem || typeof rawItem !== 'object') continue
    const item = rawItem as Record<string, unknown>
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 48) : ''
    if (!label) continue

    const kind = item.kind === 'send_prompt' ? 'send_prompt' : item.kind === 'invoke_tool' ? 'invoke_tool' : null
    if (!kind) continue

    if (kind === 'invoke_tool') {
      const toolName = typeof item.toolName === 'string' ? item.toolName.trim() : ''
      if (!toolName || toolName === SUGGESTION_CARD_TOOL_NAME || !allowedToolNames.has(toolName)) continue
      const toolArgs = item.toolArgs && typeof item.toolArgs === 'object' && !Array.isArray(item.toolArgs) ? (item.toolArgs as Record<string, unknown>) : {}
      const dedupeKey = `tool:${toolName}:${JSON.stringify(toolArgs)}`
      if (seenKeys.has(dedupeKey)) continue
      seenKeys.add(dedupeKey)

      const defaultTone: SuggestionActionTone = /delete|drop|cleanup|reset|abort/i.test(toolName) ? 'danger' : 'primary'
      actions.push({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 32) : `act_${actions.length + 1}`,
        label,
        tone: item.tone ? normalizeTone(item.tone) : defaultTone,
        kind: 'invoke_tool',
        toolName,
        toolArgs,
      })
    } else {
      const prompt = typeof item.prompt === 'string' ? item.prompt.trim().slice(0, 240) : ''
      if (!prompt) continue
      const dedupeKey = `prompt:${prompt}`
      if (seenKeys.has(dedupeKey)) continue
      seenKeys.add(dedupeKey)

      actions.push({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 32) : `act_${actions.length + 1}`,
        label,
        tone: normalizeTone(item.tone),
        kind: 'send_prompt',
        prompt,
      })
    }

    if (actions.length >= 3) break
  }

  if (actions.length === 0) return null

  const selectionMode = args.selectionMode === 'single' || args.selectionMode === 'multiple' ? args.selectionMode : undefined

  return {
    id: `suggest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    ...(reason ? { reason } : {}),
    ...(selectionMode ? { selectionMode } : {}),
    actions,
    status: 'active',
    createdAt: Date.now(),
  }
}

export function executeSuggestionCardTool(
  args: Record<string, unknown>,
  allowedToolNames: ReadonlySet<string>
): { ok: boolean; result: Record<string, unknown>; suggestionCard?: AgentPersistedSuggestionCard } {
  const card = normalizeSuggestionCardArgs(args, allowedToolNames)
  if (!card) {
    return {
      ok: false,
      result: { ok: false, skipped: true, error: 'No valid follow-up actions provided.' },
    }
  }
  return {
    ok: true,
    result: {
      ok: true,
      cardAttached: true,
      title: card.title,
      actionLabels: card.actions.map((a) => a.label),
    },
    suggestionCard: card,
  }
}
