import { getCrAnalysis } from '@/components/workdesk/workdesk-detail-helpers'
import { makeShareUrl } from '@/lib/git/resolver'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'
import { type AgentTaskCategory, resolveAgentTaskOrigin, WORKDESK_TASK_PRESETS, type WorkdeskAgentTask, type WorkdeskAgentTaskMatch } from '@/lib/workdesk/agent-tasks'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { appendHandoffQueryParam, recordWorkdeskHandoffEpisode } from '@/lib/workdesk/handoff'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

export const WORKDESK_LANES = ['branch', 'merge', 'standard', 'review'] as const

export interface WorkdeskToolContext {
  locale: string
  cards: WorkCard[]
  itemsMap: Record<string, WorkItem>
  activeTaskId: string | null
  activeItemId: string | null
  openTask: (cardId: string, itemId?: string) => void
  closeTask: () => void
  dismissCard?: (cardId: string) => void
  undoDismissCard?: (cardId: string) => void
  moveCardLane?: (cardId: string, laneId: string) => void
  navigateGitRepo: (url: string) => void
  agentTasks?: WorkdeskAgentTask[]
  openCustomTasksSettings?: (taskId?: string | null) => void
  createAgentTask?: (input: {
    title?: string
    description?: string
    instruction?: string
    category?: AgentTaskCategory
    presetId?: string
    repoFilter?: string[]
    branchFilter?: string[]
    pathFilter?: string[]
    enabled?: boolean
  }) => Promise<WorkdeskAgentTask>
  updateAgentTask?: (
    taskId: string,
    patch: Partial<Pick<WorkdeskAgentTask, 'title' | 'description' | 'instruction' | 'category' | 'repoFilter' | 'branchFilter' | 'pathFilter' | 'enabled'>>
  ) => Promise<WorkdeskAgentTask>
  deleteAgentTask?: (taskId: string) => Promise<void>
  runAgentTask?: (taskId: string) => Promise<{
    task: WorkdeskAgentTask
    matches?: WorkdeskAgentTaskMatch[]
    runId?: string
    sessionId?: string
    alreadyRunning?: boolean
  }>
}

function summarizeCard(card: WorkCard, itemsMap: Record<string, WorkItem>) {
  const items = card.itemIds.map((id) => itemsMap[id]).filter(Boolean)
  const states = { safe: 0, warn: 0, bad: 0 }
  for (const item of items) states[item.state] += 1
  return {
    id: card.id,
    title: card.title,
    summary: card.summary,
    categoryId: card.categoryId,
    categorySource: card.categorySource,
    ...(card.originTag ? { originTag: card.originTag } : {}),
    scope: card.scope,
    state: card.state,
    itemCount: items.length || card.itemIds.length,
    states,
    updatedAt: card.updatedAt,
  }
}

export function buildWorkdeskTools(getContext: () => WorkdeskToolContext | null): WebMcpToolDefinition[] {
  const define = (
    name: string,
    description: string,
    readOnlyHint: boolean,
    inputSchema: Record<string, unknown>,
    run: (ctx: WorkdeskToolContext, input: Record<string, unknown>) => unknown
  ): WebMcpToolDefinition => ({
    name: `yggit_${name}`,
    description,
    annotations: { readOnlyHint, untrustedContentHint: true, consequentialHint: false },
    inputSchema,
    execute(input) {
      const ctx = getContext()
      if (!ctx) return webMcpError('context_stale', 'The Workdesk context is no longer active.')
      return run(ctx, input)
    },
  })

  return [
    define(
      'get_workdesk_state',
      'Read the Yggit Workdesk 4-lane board state, including all visible task cards, item state counts, and any currently open task or item.',
      true,
      { type: 'object', properties: {}, additionalProperties: false },
      ({ cards, itemsMap, activeTaskId, activeItemId }) => ({
        lanes: WORKDESK_LANES,
        activeTaskId: activeTaskId || null,
        activeItemId: activeItemId || null,
        cardCount: cards.length,
        cards: cards.map((card) => summarizeCard(card, itemsMap)),
      })
    ),
    define(
      'list_workdesk_items',
      'List repository/branch diagnostic work items for a Workdesk card (or across all cards) with optional deterministic root-cause and solution analysis.',
      true,
      {
        type: 'object',
        properties: {
          cardId: { type: 'string', description: 'Optional card ID. Defaults to the active task card, or all cards if none is open.' },
          state: { type: 'string', enum: ['safe', 'warn', 'bad'] },
          query: { type: 'string', description: 'Optional substring filter across repo, branch, or summary.' },
          includeAnalysis: { type: 'boolean', default: true },
          offset: { type: 'integer', minimum: 0, default: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
        },
        additionalProperties: false,
      },
      ({ locale, cards, itemsMap, activeTaskId }, input) => {
        const requestedCardId = typeof input?.cardId === 'string' && input.cardId.trim() ? input.cardId.trim() : activeTaskId || ''
        if (requestedCardId && !cards.some((card) => card.id === requestedCardId)) {
          return webMcpError('card_not_found', `Workdesk card "${requestedCardId}" was not found.`)
        }
        const targetCards = requestedCardId ? cards.filter((card) => card.id === requestedCardId) : cards
        const stateFilter = typeof input?.state === 'string' ? input.state : ''
        const query = typeof input?.query === 'string' ? input.query.trim().toLowerCase() : ''
        const includeAnalysis = input?.includeAnalysis !== false
        const offset = typeof input?.offset === 'number' && Number.isInteger(input.offset) && input.offset >= 0 ? input.offset : 0
        const limit = typeof input?.limit === 'number' && Number.isInteger(input.limit) && input.limit >= 1 && input.limit <= 100 ? input.limit : 30

        const collected: WorkItem[] = []
        for (const card of targetCards) {
          for (const itemId of card.itemIds) {
            const item = itemsMap[itemId]
            if (item) collected.push(item)
          }
        }

        const filtered = collected.filter((item) => {
          if (stateFilter && item.state !== stateFilter) return false
          if (query) {
            const haystack = `${item.repoAlias}\n${item.repoId}\n${item.name}\n${item.summary}`.toLowerCase()
            if (!haystack.includes(query)) return false
          }
          return true
        })

        return {
          cardId: requestedCardId || null,
          totalMatching: filtered.length,
          offset,
          items: filtered.slice(offset, offset + limit).map((item) => ({
            id: item.id,
            cardId: item.cardId,
            repoId: item.repoId,
            repoAlias: item.repoAlias,
            branchOrTarget: item.name,
            summary: item.summary,
            state: item.state,
            commit: item.commit,
            paths: item.paths,
            ...(includeAnalysis ? { analysis: getCrAnalysis(item.cardId, item, locale) } : {}),
          })),
        }
      }
    ),
    define(
      'scan_workdesk',
      'Trigger a fresh read-only diagnostic scan across configured repositories on the Yggit Workdesk and return updated card counts.',
      false,
      { type: 'object', properties: {}, additionalProperties: false },
      async ({ itemsMap }) => {
        const result = await workdeskEngine.scan()
        return {
          ok: true,
          lastChecked: result.lastChecked,
          cardCount: result.cards.length,
          itemCount: Object.keys(result.items || itemsMap).length,
          cards: result.cards.map((card) => summarizeCard(card, result.items)),
        }
      }
    ),
    define(
      'open_workdesk_task',
      'Open a Workdesk task card and optionally select a specific repository item, or close the detail view back to the board.',
      false,
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['open', 'close'], default: 'open' },
          cardId: { type: 'string' },
          itemId: { type: 'string' },
        },
        additionalProperties: false,
      },
      ({ cards, itemsMap, activeTaskId, openTask, closeTask }, input) => {
        const action = input?.action === 'close' ? 'close' : 'open'
        if (action === 'close') {
          closeTask()
          return { ok: true, action: 'close' }
        }
        const cardId = typeof input?.cardId === 'string' && input.cardId.trim() ? input.cardId.trim() : activeTaskId || ''
        if (!cardId) return webMcpError('invalid_input', 'Provide a cardId to open a Workdesk task.')
        const card = cards.find((entry) => entry.id === cardId)
        if (!card) return webMcpError('card_not_found', `Workdesk card "${cardId}" was not found.`)
        const itemId = typeof input?.itemId === 'string' && input.itemId.trim() ? input.itemId.trim() : undefined
        if (itemId && !card.itemIds.includes(itemId) && !itemsMap[itemId]) {
          return webMcpError('item_not_found', `Work item "${itemId}" was not found in card "${cardId}".`)
        }
        openTask(cardId, itemId)
        return { ok: true, action: 'open', cardId, itemId: itemId ?? card.itemIds[0] ?? null }
      }
    ),
    define(
      'manage_workdesk_card',
      'Dismiss or restore a Workdesk card, move it to another lane, or open an evidence repository/branch directly in the Git view.',
      false,
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['dismiss', 'undo_dismiss', 'move_lane', 'open_evidence_repo'] },
          cardId: { type: 'string' },
          itemId: { type: 'string' },
          laneId: { type: 'string', enum: [...WORKDESK_LANES] },
        },
        required: ['action'],
        additionalProperties: false,
      },
      ({ cards, itemsMap, activeTaskId, activeItemId, dismissCard, undoDismissCard, moveCardLane, navigateGitRepo }, input) => {
        const action = input?.action
        if (action === 'dismiss' || action === 'undo_dismiss' || action === 'move_lane') {
          const cardId = typeof input?.cardId === 'string' && input.cardId.trim() ? input.cardId.trim() : activeTaskId || ''
          if (!cardId) return webMcpError('invalid_input', 'Provide a cardId for card management.')
          if (action === 'dismiss') {
            if (!dismissCard || !cards.some((c) => c.id === cardId)) return webMcpError('card_not_found', `Card "${cardId}" is unavailable.`)
            dismissCard(cardId)
            return { ok: true, action, cardId }
          }
          if (action === 'undo_dismiss') {
            if (!undoDismissCard) return webMcpError('unsupported', 'Undo dismiss is only available on the Workdesk board view.')
            undoDismissCard(cardId)
            return { ok: true, action, cardId }
          }
          const laneId = typeof input?.laneId === 'string' ? input.laneId : ''
          if (!WORKDESK_LANES.includes(laneId as (typeof WORKDESK_LANES)[number])) {
            return webMcpError('invalid_input', 'Specify a valid laneId: branch, merge, standard, or review.')
          }
          if (!moveCardLane || !cards.some((c) => c.id === cardId)) return webMcpError('card_not_found', `Card "${cardId}" is unavailable.`)
          moveCardLane(cardId, laneId)
          return { ok: true, action, cardId, laneId }
        }

        if (action === 'open_evidence_repo') {
          const fallbackCardId = typeof input?.cardId === 'string' && input.cardId.trim() ? input.cardId.trim() : activeTaskId || ''
          const cardFirstItemId = fallbackCardId ? cards.find((c) => c.id === fallbackCardId)?.itemIds[0] : undefined
          const targetItemId = (typeof input?.itemId === 'string' && input.itemId.trim()) || activeItemId || cardFirstItemId || ''
          const item = targetItemId ? itemsMap[targetItemId] : undefined
          if (!item) return webMcpError('item_not_found', 'Specify a valid itemId to open its repository in the Git view.')
          const handoffEpisodeId = recordWorkdeskHandoffEpisode({ cardId: fallbackCardId || item.cardId, item })
          const baseUrl = makeShareUrl(item.repoId, {
            hash: item.commit || undefined,
          })
          const url = appendHandoffQueryParam(baseUrl, handoffEpisodeId)
          navigateGitRepo(url)
          return { ok: true, action, itemId: item.id, repo: item.repoId, handoffEpisodeId, url }
        }

        return webMcpError('invalid_input', 'Unsupported Workdesk management action.')
      }
    ),
    define(
      'list_workdesk_presets_and_tasks',
      'List all built-in Workdesk watch presets and currently configured user/preset/agent custom watch tasks.',
      true,
      { type: 'object', properties: {}, additionalProperties: false },
      ({ agentTasks = [] }) => ({
        ok: true,
        presets: WORKDESK_TASK_PRESETS.map((preset) => ({
          ...preset,
          added: agentTasks.some((t) => t.presetId === preset.presetId),
        })),
        customTasks: agentTasks.map((t) => ({
          id: t.id,
          title: t.title,
          category: t.category,
          origin: resolveAgentTaskOrigin(t),
          isCustomized: Boolean(t.isCustomized),
          enabled: t.enabled,
          presetId: t.presetId || null,
          repoFilter: t.repoFilter || [],
          branchFilter: t.branchFilter || [],
          pathFilter: t.pathFilter || [],
          instruction: t.instruction,
          lastRunAt: t.lastRunAt || null,
          matchCount: t.lastResults?.length ?? 0,
        })),
      })
    ),
    define(
      'manage_workdesk_custom_task',
      'Open the Workdesk Watch Rules settings page, enable a built-in preset, or create/update/toggle/run/delete custom watch tasks.',
      false,
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['open_settings', 'add_preset', 'create', 'update', 'toggle', 'run', 'delete'] },
          taskId: { type: 'string' },
          presetId: { type: 'string' },
          title: { type: 'string' },
          instruction: { type: 'string' },
          category: { type: 'string', enum: [...WORKDESK_LANES] },
          repoFilter: { type: 'array', items: { type: 'string' } },
          branchFilter: { type: 'array', items: { type: 'string' } },
          pathFilter: { type: 'array', items: { type: 'string' } },
          enabled: { type: 'boolean' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      async (ctx, input) => {
        const action = typeof input?.action === 'string' ? input.action : ''
        if (action === 'open_settings') {
          if (!ctx.openCustomTasksSettings) return webMcpError('unsupported', 'Watch rules settings navigation is only available on the Workdesk board view.')
          const taskId = typeof input?.taskId === 'string' && input.taskId.trim() ? input.taskId.trim() : null
          ctx.openCustomTasksSettings(taskId)
          return { ok: true, action, taskId }
        }
        if (action === 'add_preset') {
          if (!ctx.createAgentTask) return webMcpError('unsupported', 'Task creation is unavailable in this Workdesk view.')
          const presetId = typeof input?.presetId === 'string' ? input.presetId.trim() : ''
          const preset = WORKDESK_TASK_PRESETS.find((p) => p.presetId === presetId)
          if (!preset) return webMcpError('invalid_input', `Preset "${presetId}" was not found.`)
          const task = await ctx.createAgentTask({ presetId })
          return { ok: true, action, task }
        }
        if (action === 'create') {
          if (!ctx.createAgentTask) return webMcpError('unsupported', 'Task creation is unavailable in this Workdesk view.')
          const title = typeof input?.title === 'string' ? input.title.trim() : ''
          const instruction = typeof input?.instruction === 'string' ? input.instruction.trim() : ''
          if (!title || !instruction) return webMcpError('invalid_input', 'title and instruction are required to create a custom task.')
          const task = await ctx.createAgentTask({
            title,
            instruction,
            category: typeof input?.category === 'string' ? (input.category as AgentTaskCategory) : undefined,
            repoFilter: Array.isArray(input?.repoFilter) ? input.repoFilter.filter((v): v is string => typeof v === 'string') : undefined,
            branchFilter: Array.isArray(input?.branchFilter) ? input.branchFilter.filter((v): v is string => typeof v === 'string') : undefined,
            pathFilter: Array.isArray(input?.pathFilter) ? input.pathFilter.filter((v): v is string => typeof v === 'string') : undefined,
            enabled: input?.enabled !== false,
          })
          return { ok: true, action, task }
        }
        const taskId = typeof input?.taskId === 'string' ? input.taskId.trim() : ''
        if (!taskId) return webMcpError('invalid_input', 'taskId is required for this action.')
        if (action === 'update' || action === 'toggle') {
          if (!ctx.updateAgentTask) return webMcpError('unsupported', 'Task updating is unavailable in this Workdesk view.')
          const task = await ctx.updateAgentTask(taskId, {
            ...(typeof input?.title === 'string' ? { title: input.title } : {}),
            ...(typeof input?.instruction === 'string' ? { instruction: input.instruction } : {}),
            ...(typeof input?.category === 'string' ? { category: input.category as AgentTaskCategory } : {}),
            ...(Array.isArray(input?.repoFilter) ? { repoFilter: input.repoFilter.filter((v): v is string => typeof v === 'string') } : {}),
            ...(Array.isArray(input?.branchFilter) ? { branchFilter: input.branchFilter.filter((v): v is string => typeof v === 'string') } : {}),
            ...(Array.isArray(input?.pathFilter) ? { pathFilter: input.pathFilter.filter((v): v is string => typeof v === 'string') } : {}),
            ...(typeof input?.enabled === 'boolean' ? { enabled: input.enabled } : {}),
          })
          return { ok: true, action, task }
        }
        if (action === 'run') {
          if (!ctx.runAgentTask) return webMcpError('unsupported', 'Task execution is unavailable in this Workdesk view.')
          const res = await ctx.runAgentTask(taskId)
          return { ok: true, action, ...res }
        }
        if (action === 'delete') {
          if (!ctx.deleteAgentTask) return webMcpError('unsupported', 'Task deletion is unavailable in this Workdesk view.')
          await ctx.deleteAgentTask(taskId)
          return { ok: true, action, deletedId: taskId }
        }
        return webMcpError('invalid_input', 'Unsupported Workdesk custom task action.')
      }
    ),
  ]
}
