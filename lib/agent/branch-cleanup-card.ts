import type { TranslateFn } from './agent-reply-fallback'
import { type AuditedBranchEntry, branchCleanupCandidateId, type branchCleanupKind, normalizeBranchPatternList, type SuggestedBranchPrefix } from './branch-audit-helper'
import type { ClientServerPendingApprovalBranchCandidate } from './local-server-sync'
import type { AgentRuntimePermissionConfig } from './permissions'
import { executeSuggestionCardTool } from './suggestion-card-tool'
import type { ToolExecutionResponse } from './tools'
import { type DeferredApprovalPayload, executeTurnBatchWithApproval } from './turn-tool-executor'
import type { AgentChatMessage, AgentPersistedSuggestionCard } from './types'

type BranchCleanupKind = ReturnType<typeof branchCleanupKind>

export interface BranchToolRecord {
  toolName: string
  args: Record<string, unknown>
  ok: boolean
  result: unknown
}

const PROTECTED_BRANCH_NAMES = new Set(['main', 'master', 'develop', 'dev', 'test', 'head'])
const EXPLICIT_CLEANUP_RE = /(?:删除|删掉|清理|清除|移除|delete|remove|prune|clean\s*up)/i
const NEGATED_CLEANUP_RE = /(?:不要删除|别删|不要清理|先不删|无需删除|不用删|don'?t delete|do not delete|no cleanup)/i

function isTrunkBranchName(name: string | undefined): boolean {
  if (!name) return false
  const short = name
    .trim()
    .replace(/^refs\/(?:heads|remotes\/origin)\//, '')
    .replace(/^origin\//, '')
    .toLowerCase()
  return PROTECTED_BRANCH_NAMES.has(short)
}

function isProtectedCandidateName(name: string, kind: 'local' | 'remote'): boolean {
  const lower = name.trim().toLowerCase()
  if (!lower) return true
  if (PROTECTED_BRANCH_NAMES.has(lower)) return true
  if (kind === 'remote') {
    const slash = lower.indexOf('/')
    const remoteBranch = slash >= 0 ? lower.slice(slash + 1) : lower
    if (PROTECTED_BRANCH_NAMES.has(remoteBranch)) return true
  }
  return false
}

/** Extract structured branch deletion candidates from branch inspection tool outputs. */
export function extractCandidatesFromBranchToolRecords(
  records: ReadonlyArray<BranchToolRecord>,
  filterArgs?: Record<string, unknown>
): ClientServerPendingApprovalBranchCandidate[] {
  const requestedKind = filterArgs?.kind === 'local' || filterArgs?.kind === 'remote' || filterArgs?.kind === 'all' ? filterArgs.kind : 'all'
  const requestedNames = Array.isArray(filterArgs?.names) ? new Set(filterArgs.names.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)) : null

  for (let i = records.length - 1; i >= 0; i -= 1) {
    const rec = records[i]
    if (!rec.ok || !rec.result || typeof rec.result !== 'object') continue
    const obj = rec.result as Record<string, unknown>

    if (rec.toolName === 'yggit_audit_branches' && Array.isArray(obj.items)) {
      const items = obj.items as Array<Partial<AuditedBranchEntry>>
      const out: ClientServerPendingApprovalBranchCandidate[] = []
      const seen = new Set<string>()
      for (const item of items) {
        if (!item || typeof item.name !== 'string') continue
        const kind: 'local' | 'remote' = item.kind === 'remote' ? 'remote' : 'local'
        if (item.current || isProtectedCandidateName(item.name, kind)) continue
        if (requestedKind !== 'all' && kind !== requestedKind) continue
        if (requestedNames && !requestedNames.has(item.name)) continue
        const id = branchCleanupCandidateId({ kind, name: item.name })
        if (seen.has(id)) continue
        seen.add(id)
        out.push({
          id,
          name: item.name,
          kind,
          ...(typeof item.date === 'string' ? { date: item.date } : {}),
          ...(typeof item.ageDays === 'number' ? { ageDays: item.ageDays } : {}),
          ...(typeof item.upstream === 'string' ? { upstream: item.upstream } : {}),
          ...(typeof item.latestCommitHash === 'string' ? { latestCommitHash: item.latestCommitHash } : {}),
          ...(typeof item.mergedIntoTarget === 'boolean' ? { mergedIntoTarget: item.mergedIntoTarget } : {}),
        })
      }
      if (out.length > 0) return out
    }

    if (rec.toolName === 'get_merged_branches' && Array.isArray(obj.cleanupEligibleLocalBranches)) {
      if (requestedKind === 'remote') continue
      const eligibleNames = (obj.cleanupEligibleLocalBranches as unknown[]).filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      const mergedEntries = Array.isArray(obj.mergedBranches)
        ? (obj.mergedBranches as Array<{
            name?: string
            isRemote?: boolean
            upstream?: string
            latestCommit?: { hash?: string; date?: string }
          }>)
        : []
      const byName = new Map(mergedEntries.filter((e) => e && !e.isRemote && typeof e.name === 'string').map((e) => [e.name!, e]))
      const out: ClientServerPendingApprovalBranchCandidate[] = []
      const seen = new Set<string>()
      for (const name of eligibleNames) {
        if (isProtectedCandidateName(name, 'local')) continue
        if (requestedNames && !requestedNames.has(name)) continue
        const id = branchCleanupCandidateId({ kind: 'local', name })
        if (seen.has(id)) continue
        seen.add(id)
        const meta = byName.get(name)
        out.push({
          id,
          name,
          kind: 'local',
          ...(meta?.latestCommit?.date ? { date: meta.latestCommit.date } : {}),
          ...(meta?.upstream ? { upstream: meta.upstream } : {}),
          ...(meta?.latestCommit?.hash ? { latestCommitHash: meta.latestCommit.hash } : {}),
          mergedIntoTarget: true,
        })
      }
      if (out.length > 0) return out
    }
  }

  return []
}

/** Populate interactive branch selection candidates onto a suggestion card targeting yggit_cleanup_branches. */
export async function hydrateBranchCleanupSuggestionCard(params: {
  card: AgentPersistedSuggestionCard
  branchToolRecords: ReadonlyArray<BranchToolRecord>
  resolveBranchPreview?: (call: { toolName: string; parsedArgs: Record<string, unknown> }) => Promise<ClientServerPendingApprovalBranchCandidate[] | undefined>
}): Promise<AgentPersistedSuggestionCard> {
  const { card, branchToolRecords, resolveBranchPreview } = params
  if (card.branchCandidates?.length) return card
  const cleanupAction = card.actions.find((action) => action.kind === 'invoke_tool' && action.toolName === 'yggit_cleanup_branches')
  if (!cleanupAction) return card

  const args = cleanupAction.toolArgs ?? {}
  let candidates = resolveBranchPreview ? await resolveBranchPreview({ toolName: 'yggit_cleanup_branches', parsedArgs: args }).catch(() => undefined) : undefined
  if (!candidates || candidates.length === 0) {
    candidates = extractCandidatesFromBranchToolRecords(branchToolRecords, args)
  }
  if (!candidates.length) return card

  return {
    ...card,
    branchCandidates: candidates,
  }
}

export function hasDismissedBranchCleanupSuggestion(history: ReadonlyArray<AgentChatMessage>): boolean {
  return history.some((m) => m.suggestionCard?.status === 'dismissed' && m.suggestionCard.actions.some((a) => a.toolName === 'yggit_cleanup_branches'))
}

function findCleanupProposalSpec(params: {
  prompt: string
  records: ReadonlyArray<BranchToolRecord>
}): { cleanupArgs: Record<string, unknown>; fallbackCandidates: ClientServerPendingApprovalBranchCandidate[]; mergedTargetLabel?: string } | null {
  const { prompt, records } = params
  const explicitCleanup = EXPLICIT_CLEANUP_RE.test(prompt)

  for (let i = records.length - 1; i >= 0; i -= 1) {
    const rec = records[i]
    if (!rec.ok || !rec.result || typeof rec.result !== 'object') continue
    const obj = rec.result as Record<string, unknown>

    if (rec.toolName === 'get_merged_branches' && Array.isArray(obj.cleanupEligibleLocalBranches)) {
      const target = typeof obj.resolvedTargetBranch === 'string' ? obj.resolvedTargetBranch : typeof obj.targetBranch === 'string' ? obj.targetBranch : ''
      const remoteRef = typeof obj.remoteTargetRef === 'string' ? obj.remoteTargetRef : ''
      const mergedIntoRemote = obj.mergedIntoRemoteTarget === true
      const eligible = extractCandidatesFromBranchToolRecords([rec])
      if (eligible.length === 0) continue
      if (!explicitCleanup && (!isTrunkBranchName(target) || (Boolean(remoteRef) && !mergedIntoRemote))) continue
      const names = eligible.map((c) => c.name)
      return {
        cleanupArgs: {
          kind: 'local',
          onlyMerged: true,
          ...(target ? { mergedInto: target } : {}),
          names,
        },
        fallbackCandidates: eligible,
        mergedTargetLabel: remoteRef || target || undefined,
      }
    }

    if (rec.toolName === 'yggit_audit_branches' && Array.isArray(obj.items)) {
      const args = rec.args
      const mergedInto = typeof args.mergedInto === 'string' ? args.mergedInto : undefined
      const onlyMerged = args.onlyMerged === true
      const isSafeMergedAudit = !args.containsBranch && (onlyMerged || (Boolean(mergedInto) && isTrunkBranchName(mergedInto) && !args.notMergedInto))
      const isStaleAudit = typeof args.minAgeDays === 'number'
      if (!explicitCleanup && !isSafeMergedAudit && !isStaleAudit) continue

      const eligible = extractCandidatesFromBranchToolRecords([rec])
      if (eligible.length === 0) continue

      const kinds = new Set(eligible.map((c) => c.kind))
      const resolvedKind: BranchCleanupKind | 'all' = kinds.size === 1 ? (kinds.has('local') ? 'local' : 'remote') : 'all'
      const mergedRef = typeof obj.mergedIntoRef === 'string' ? obj.mergedIntoRef.replace(/^refs\/(?:heads|remotes)\//, '') : mergedInto
      return {
        cleanupArgs: {
          kind: resolvedKind,
          ...(onlyMerged ? { onlyMerged: true } : {}),
          ...(mergedInto ? { mergedInto } : {}),
          names: eligible.map((c) => c.name),
        },
        fallbackCandidates: eligible,
        mergedTargetLabel: isSafeMergedAudit ? mergedRef || undefined : undefined,
      }
    }
  }

  return null
}

/**
 * When a branch query or cleanup turn completes without emitting any card, attach a selectable
 * delete-branch suggestion card (or deferred approval card for explicit delete requests).
 */
export async function resolveFallbackBranchCleanupCard(params: {
  prompt: string
  history: ReadonlyArray<AgentChatMessage>
  branchToolRecords: ReadonlyArray<BranchToolRecord>
  allowedToolNames: ReadonlySet<string>
  allowClientFollowUpSuggestion?: boolean
  resolveBranchPreview?: (call: { toolName: string; parsedArgs: Record<string, unknown> }) => Promise<ClientServerPendingApprovalBranchCandidate[] | undefined>
  permissionConfig?: AgentRuntimePermissionConfig
  executeCall?: (
    call: { toolName: string; parsedArgs: Record<string, unknown> },
    index: number,
    execOptions: { permissionMode: AgentRuntimePermissionConfig['mode']; permissionConfig: AgentRuntimePermissionConfig; approved: boolean }
  ) => Promise<ToolExecutionResponse>
  t: TranslateFn
}): Promise<{ suggestionCard?: AgentPersistedSuggestionCard; deferredPayload?: DeferredApprovalPayload }> {
  const { prompt, history, branchToolRecords, allowedToolNames, allowClientFollowUpSuggestion, resolveBranchPreview, permissionConfig, executeCall, t } = params
  if (branchToolRecords.length === 0) return {}
  if (NEGATED_CLEANUP_RE.test(prompt)) return {}
  if (!allowClientFollowUpSuggestion && !allowedToolNames.has('yggit_cleanup_branches')) return {}
  if (hasDismissedBranchCleanupSuggestion(history)) return {}

  const spec = findCleanupProposalSpec({ prompt, records: branchToolRecords })
  if (!spec) return {}

  const liveCandidates = resolveBranchPreview ? await resolveBranchPreview({ toolName: 'yggit_cleanup_branches', parsedArgs: spec.cleanupArgs }).catch(() => undefined) : undefined
  if (resolveBranchPreview && Array.isArray(liveCandidates) && liveCandidates.length === 0) {
    return {}
  }
  const candidates = liveCandidates && liveCandidates.length > 0 ? liveCandidates : spec.fallbackCandidates
  if (candidates.length === 0) return {}

  const explicitCleanup = EXPLICIT_CLEANUP_RE.test(prompt)
  if (explicitCleanup && allowedToolNames.has('yggit_cleanup_branches') && permissionConfig && resolveBranchPreview && executeCall) {
    let deferredPayload: DeferredApprovalPayload | undefined
    await executeTurnBatchWithApproval({
      calls: [{ toolName: 'yggit_cleanup_branches', parsedArgs: spec.cleanupArgs }],
      navigated: false,
      permissionConfig,
      resolveBranchPreview: async () => candidates,
      onDeferApproval: (payload) => {
        deferredPayload = payload
      },
      executeCall,
    })
    if (deferredPayload) {
      return { deferredPayload }
    }
  }

  const title = t('gitAgent.branchAudit.cleanupSuggestionTitle', { count: candidates.length }) || `Delete ${candidates.length} branch(es)`
  const reason = spec.mergedTargetLabel
    ? t('gitAgent.branchAudit.cleanupSuggestionMergedReason', { target: spec.mergedTargetLabel }) ||
      `These branches are already merged into ${spec.mergedTargetLabel}. Select any you want to clean up.`
    : t('gitAgent.branchAudit.cleanupSuggestionReason') || 'Select the branches you want to delete, then confirm cleanup.'
  const actionLabel = t('gitAgent.branchAudit.cleanupSuggestionAction') || 'Delete'

  return {
    suggestionCard: {
      id: `sug_branch_cleanup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      reason,
      branchCandidates: candidates,
      actions: [
        {
          id: 'act_cleanup_branches',
          label: actionLabel,
          tone: 'danger',
          kind: 'invoke_tool',
          toolName: 'yggit_cleanup_branches',
          toolArgs: spec.cleanupArgs,
        },
      ],
      status: 'active',
      createdAt: Date.now(),
    },
  }
}

function parseSuggestedPrefixes(raw: unknown): SuggestedBranchPrefix[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is SuggestedBranchPrefix => Boolean(item && typeof item === 'object' && typeof (item as SuggestedBranchPrefix).prefix === 'string'))
    .map((item) => ({
      prefix: item.prefix,
      count: typeof item.count === 'number' && Number.isFinite(item.count) ? item.count : 0,
    }))
    .slice(0, 10)
}

function buildBranchRefineCard(prompt: AgentPersistedSuggestionCard['branchFilterPrompt'], t: TranslateFn): AgentPersistedSuggestionCard {
  return {
    id: `sug_branch_refine_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: t('gitAgent.branchAudit.noMatchCardTitle') || 'No matching branches found',
    reason: t('gitAgent.branchAudit.noMatchCardReason') || 'No branches matched the current filter. Pick a prefix below or enter keywords / wildcards to re-query.',
    branchFilterPrompt: prompt,
    actions: [
      {
        id: 'act_refine_branch_filter',
        label: t('gitAgent.branchAudit.refineQueryAction') || 'Re-query',
        tone: 'primary',
        kind: 'refine_branch_filter',
        toolName: 'yggit_audit_branches',
      },
    ],
    status: 'active',
    createdAt: Date.now(),
  }
}

function parseBranchNameList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
}

/** Build an interactive filter refinement or single-select target picker card on 0-match / missing-ref lookup. */
export function findZeroMatchFilterPrompt(params: { branchToolRecords: ReadonlyArray<BranchToolRecord>; t: TranslateFn }): AgentPersistedSuggestionCard | null {
  const { branchToolRecords, t } = params
  let discoveredFromGetBranches: string[] = []
  for (let i = branchToolRecords.length - 1; i >= 0; i -= 1) {
    const rec = branchToolRecords[i]
    if (!rec.result || typeof rec.result !== 'object') continue
    const obj = rec.result as Record<string, unknown>

    if (!rec.ok) {
      const code = typeof obj.code === 'string' ? obj.code : ''
      if (code !== 'target_branch_not_found' && code !== 'source_branch_not_found') continue
      const suggestedPrefixes = parseSuggestedPrefixes(obj.suggestedPrefixes)
      const requested = typeof obj.requestedTarget === 'string' ? obj.requestedTarget.trim() : ''
      const matchingBranches = parseBranchNameList(obj.matchingBranches)
      const availableBranches = parseBranchNameList(obj.availableBranches)
      const mergedCandidates = matchingBranches.length > 0 ? matchingBranches : availableBranches.length > 0 ? availableBranches : discoveredFromGetBranches

      if (mergedCandidates.length > 0) {
        const isSource = code === 'source_branch_not_found'
        let targetArgKey: 'targetBranch' | 'branch' | 'sourceBranch' | 'mergedInto' | 'notMergedInto' | 'containsBranch' = isSource
          ? 'sourceBranch'
          : rec.toolName === 'sync_branch'
            ? 'branch'
            : 'targetBranch'
        if (rec.toolName === 'yggit_audit_branches') {
          if (isSource) {
            targetArgKey = 'containsBranch'
          } else if (typeof rec.args.notMergedInto === 'string' && rec.args.notMergedInto.trim() === requested) {
            targetArgKey = 'notMergedInto'
          } else {
            targetArgKey = 'mergedInto'
          }
        }
        const allPool = Array.from(new Set([...mergedCandidates, ...availableBranches, ...discoveredFromGetBranches]))
        return {
          id: `sug_branch_pick_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: t('gitAgent.branchAudit.targetPickerCardTitle') || 'Confirm target branch',
          reason: isSource
            ? t('gitAgent.branchAudit.targetPickerSourceReason') || 'Could not resolve an exact source branch. Search and select one branch below to continue.'
            : t('gitAgent.branchAudit.targetPickerCardReason') || 'Could not resolve an exact target branch. Search and select one branch below to continue.',
          branchTargetPicker: {
            targetArgKey,
            toolName: rec.toolName,
            baseArgs: rec.args,
            candidates: mergedCandidates,
            ...(allPool.length > mergedCandidates.length ? { allBranches: allPool } : {}),
            ...(requested ? { requestedTarget: requested } : {}),
          },
          actions: [
            {
              id: 'act_confirm_target_branch',
              label: t('gitAgent.branchAudit.confirmTargetBranchAction') || 'Confirm',
              tone: 'primary',
              kind: 'select_branch_target',
              toolName: rec.toolName,
            },
          ],
          status: 'active',
          createdAt: Date.now(),
        }
      }

      const sourceBranch = typeof rec.args.sourceBranch === 'string' ? rec.args.sourceBranch.trim() : ''
      const containsBranch = typeof rec.args.containsBranch === 'string' ? rec.args.containsBranch.trim() : code === 'target_branch_not_found' && sourceBranch ? sourceBranch : ''
      const patterns = requested ? [`*${requested}*`] : []
      return buildBranchRefineCard(
        {
          kind: 'all',
          ...(patterns.length > 0 ? { patterns } : {}),
          ...(containsBranch ? { containsBranch } : {}),
          ...(suggestedPrefixes.length > 0 ? { suggestedPrefixes } : {}),
        },
        t
      )
    }

    if (rec.toolName === 'yggit_audit_branches' && Array.isArray(obj.items)) {
      if (obj.items.length > 0) return null
      const args = rec.args
      const hint = typeof obj.hint === 'string' ? obj.hint : ''
      const rawKind = args.kind === 'local' || args.kind === 'remote' ? args.kind : 'all'
      const kind = rawKind === 'local' && /kind=["'](?:all|remote)["']/i.test(hint) ? 'all' : rawKind
      const patterns = normalizeBranchPatternList(args.patterns ?? args.prefix)
      const query = typeof args.query === 'string' ? args.query.trim() : undefined
      const mergedInto = typeof args.mergedInto === 'string' ? args.mergedInto.trim() : undefined
      const notMergedInto = typeof args.notMergedInto === 'string' ? args.notMergedInto.trim() : undefined
      const containsBranch = typeof args.containsBranch === 'string' ? args.containsBranch.trim() : undefined
      const suggestedPrefixes = parseSuggestedPrefixes(obj.suggestedPrefixes)
      return buildBranchRefineCard(
        {
          kind,
          ...(patterns.length > 0 ? { patterns } : {}),
          ...(query ? { query } : {}),
          ...(mergedInto ? { mergedInto } : {}),
          ...(notMergedInto ? { notMergedInto } : {}),
          ...(containsBranch ? { containsBranch } : {}),
          ...(args.onlyMerged === true ? { onlyMerged: true } : {}),
          ...(suggestedPrefixes.length > 0 ? { suggestedPrefixes } : {}),
        },
        t
      )
    }

    if (rec.toolName === 'get_branches' && typeof obj.filteredCount === 'number') {
      const branches = Array.isArray(obj.branches)
        ? obj.branches.map((b) => (b && typeof b === 'object' && typeof (b as { name?: unknown }).name === 'string' ? (b as { name: string }).name.trim() : '')).filter(Boolean)
        : []
      if (obj.filteredCount > 0) {
        if (discoveredFromGetBranches.length === 0) {
          discoveredFromGetBranches = branches.slice(0, 50)
        }
        continue
      }
      const args = rec.args
      const rawKind = args.kind === 'local' || args.kind === 'remote' ? args.kind : 'all'
      const suggestedPrefixes = parseSuggestedPrefixes(obj.suggestedPrefixes)
      const remoteCount = typeof obj.remoteCount === 'number' ? obj.remoteCount : 0
      const kind = rawKind === 'local' && remoteCount > 0 ? 'all' : rawKind
      const patterns = normalizeBranchPatternList(args.patterns)
      const query = typeof args.query === 'string' ? args.query.trim() : undefined
      return buildBranchRefineCard(
        {
          kind,
          ...(patterns.length > 0 ? { patterns } : {}),
          ...(query ? { query } : {}),
          ...(suggestedPrefixes.length > 0 ? { suggestedPrefixes } : {}),
        },
        t
      )
    }

    if (
      (rec.toolName === 'get_merged_branches' ||
        rec.toolName === 'get_unmerged_branches' ||
        rec.toolName === 'check_branch_containment' ||
        rec.toolName === 'get_today_merges' ||
        rec.toolName === 'sync_branch') &&
      rec.ok
    ) {
      return null
    }
  }
  return null
}

/** Hydrate or synthesize a branch cleanup suggestion card for server/headless turns. */
export async function finalizeBranchCleanupSuggestionCard(params: {
  latestSuggestionCard: AgentPersistedSuggestionCard | null
  prompt: string
  history: ReadonlyArray<AgentChatMessage>
  branchToolRecords: ReadonlyArray<BranchToolRecord>
  allowedToolNames: ReadonlySet<string>
  allowClientFollowUpSuggestion: boolean
  t: TranslateFn
}): Promise<AgentPersistedSuggestionCard | null> {
  const { latestSuggestionCard, prompt, history, branchToolRecords, allowedToolNames, allowClientFollowUpSuggestion, t } = params
  if (latestSuggestionCard) {
    return latestSuggestionCard.branchCandidates?.length ? latestSuggestionCard : hydrateBranchCleanupSuggestionCard({ card: latestSuggestionCard, branchToolRecords })
  }
  if (branchToolRecords.length === 0) return null
  const fallback = await resolveFallbackBranchCleanupCard({
    prompt,
    history,
    branchToolRecords,
    allowedToolNames,
    allowClientFollowUpSuggestion,
    t,
  })
  return fallback.suggestionCard ?? findZeroMatchFilterPrompt({ branchToolRecords, t })
}

/** Run propose_follow_up_actions on server turns while permitting client branch cleanup recommendations. */
export function runServerSuggestionCardTool(params: {
  args: Record<string, unknown>
  allowedToolNames: ReadonlySet<string>
  hasRepo: boolean
  dismissedTitles: ReadonlySet<string>
  onCard: (card: AgentPersistedSuggestionCard) => void
}): { ok: boolean; result: Record<string, unknown> } {
  const suggestionTools = params.hasRepo ? new Set([...params.allowedToolNames, 'yggit_cleanup_branches']) : params.allowedToolNames
  const cardOut = executeSuggestionCardTool(params.args, suggestionTools)
  if (cardOut.ok && cardOut.suggestionCard && !params.dismissedTitles.has(cardOut.suggestionCard.title)) {
    params.onCard(cardOut.suggestionCard)
  }
  return { ok: cardOut.ok, result: cardOut.result }
}

/** Record branch audit/merge query outputs for cleanup candidate hydration and fallback cards. */
export function recordBranchToolResult(records: BranchToolRecord[], toolName: string, args: Record<string, unknown>, ok: boolean, result: unknown): void {
  if (
    toolName === 'get_merged_branches' ||
    toolName === 'get_unmerged_branches' ||
    toolName === 'check_branch_containment' ||
    toolName === 'get_today_merges' ||
    toolName === 'sync_branch' ||
    toolName === 'yggit_audit_branches' ||
    toolName === 'get_branches'
  ) {
    records.push({ toolName, args, ok, result })
  }
}

/** Finalize client-side cleanup suggestion hydration and deferred/fallback card emission at turn end. */
export async function finalizeClientBranchCleanupTurn(params: {
  prompt: string
  history: ReadonlyArray<AgentChatMessage>
  branchToolRecords: ReadonlyArray<BranchToolRecord>
  allowedToolNames: ReadonlySet<string>
  hasPageCard: boolean
  deferredApproval: DeferredApprovalPayload | null
  latestSuggestionCard: AgentPersistedSuggestionCard | null
  resolveBranchPreview: (call: { toolName: string; parsedArgs: Record<string, unknown> }) => Promise<ClientServerPendingApprovalBranchCandidate[] | undefined>
  permissionConfig: AgentRuntimePermissionConfig
  executeCall: (
    call: { toolName: string; parsedArgs: Record<string, unknown> },
    index: number,
    execOpts: { permissionMode: AgentRuntimePermissionConfig['mode']; permissionConfig: AgentRuntimePermissionConfig; approved: boolean }
  ) => Promise<ToolExecutionResponse>
  t: TranslateFn
}): Promise<{ deferredApproval: DeferredApprovalPayload | null; suggestionCard: AgentPersistedSuggestionCard | null }> {
  let resolvedDeferred = params.deferredApproval
  let resolvedSuggestionCard = params.latestSuggestionCard
  if (resolvedSuggestionCard && !resolvedSuggestionCard.branchCandidates?.length) {
    resolvedSuggestionCard = await hydrateBranchCleanupSuggestionCard({
      card: resolvedSuggestionCard,
      branchToolRecords: params.branchToolRecords,
      resolveBranchPreview: params.resolveBranchPreview,
    })
  }
  if (!resolvedDeferred && !resolvedSuggestionCard && !params.hasPageCard && params.branchToolRecords.length > 0) {
    const fallbackCleanup = await resolveFallbackBranchCleanupCard({
      prompt: params.prompt,
      history: params.history,
      branchToolRecords: params.branchToolRecords,
      allowedToolNames: params.allowedToolNames,
      resolveBranchPreview: params.resolveBranchPreview,
      permissionConfig: params.permissionConfig,
      executeCall: params.executeCall,
      t: params.t,
    })
    if (fallbackCleanup.deferredPayload) {
      resolvedDeferred = fallbackCleanup.deferredPayload
    } else if (fallbackCleanup.suggestionCard) {
      resolvedSuggestionCard = fallbackCleanup.suggestionCard
    } else {
      resolvedSuggestionCard = findZeroMatchFilterPrompt({ branchToolRecords: params.branchToolRecords, t: params.t })
    }
  }
  return { deferredApproval: resolvedDeferred, suggestionCard: resolvedSuggestionCard }
}
