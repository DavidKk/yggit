import type { TranslateFn } from './agent-reply-fallback'
import { extractAuditedBranchesFromToolResult } from './branch-audit-helper'
import type { AgentChatMessage } from './types'

export const BRANCH_AUDIT_TOOL_NAME = 'yggit_audit_branches'

export const BRANCH_AUDIT_MODEL_GUIDANCE =
  'When yggit_audit_branches is available, use it for branch listings with multiple filters. Put each requested merge condition in its own field: mergedInto for inclusion, notMergedInto for exclusion. Both may apply to the same query. Use kind="all" if the user leaves scope open. For a follow-up that only changes the previous audit scope, call yggit_audit_branches with the requested kind and reusePreviousFilters=true. Treat the current tool result as evidence for scope, filters and counts. If a new result is unavailable, say the requested scope could not be verified.'

export function resolveBranchAuditArguments(args: Record<string, unknown>, history: AgentChatMessage[]): Record<string, unknown> {
  if (args.reusePreviousFilters !== true || (args.kind !== 'local' && args.kind !== 'remote' && args.kind !== 'all')) return args
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    if (message.role === 'tool' && message.name === BRANCH_AUDIT_TOOL_NAME && message.branchAuditFilters) {
      return { ...message.branchAuditFilters, kind: args.kind }
    }
  }
  return args
}

function codeSpan(value: string) {
  const ticks = value.match(/`+/g)
  if (!ticks) return `\`${value}\``
  const fence = '`'.repeat(Math.max(...ticks.map((run) => run.length)) + 1)
  return `${fence} ${value} ${fence}`
}

export function readBranchAuditReport(raw: unknown, t: TranslateFn) {
  if (!raw || typeof raw !== 'object') return null
  const result = raw as Record<string, unknown>
  const { kind, matchingLocal, matchingRemote, returned, filters, mergedIntoRef, notMergedIntoRef } = result
  const items = extractAuditedBranchesFromToolResult(result)
  if (
    result.ok !== true ||
    (kind !== 'all' && kind !== 'local' && kind !== 'remote') ||
    typeof matchingLocal !== 'number' ||
    typeof matchingRemote !== 'number' ||
    !Number.isSafeInteger(matchingLocal) ||
    !Number.isSafeInteger(matchingRemote) ||
    matchingLocal < items.filter((item) => item.kind === 'local').length ||
    matchingRemote < items.filter((item) => item.kind === 'remote').length ||
    returned !== items.length ||
    !Array.isArray(result.items) ||
    returned !== result.items.length ||
    (kind === 'local' && matchingRemote !== 0) ||
    (kind === 'remote' && matchingLocal !== 0) ||
    !filters ||
    typeof filters !== 'object' ||
    Array.isArray(filters)
  ) {
    return null
  }

  const applied = filters as Record<string, unknown>
  const mergeFilters = [
    ['mergedInto', mergedIntoRef],
    ['notMergedInto', notMergedIntoRef],
  ] as const
  if (mergeFilters.some(([name, ref]) => Boolean(applied[name]) !== (typeof ref === 'string' && ref.startsWith('refs/')))) return null

  const sections: string[] = []
  const labels = [
    ['prefix', applied.prefix],
    ['author', applied.author],
    ['mergedInto', mergedIntoRef],
    ['notMergedInto', notMergedIntoRef],
  ] as const
  const appliedLabels = labels.flatMap(([name, value]) => (typeof value === 'string' ? [t(`gitAgent.branchAudit.${name}`, { value: codeSpan(value) })] : []))
  if (appliedLabels.length) sections.push(appliedLabels.join(' · '))
  for (const scope of ['local', 'remote'] as const) {
    if (kind !== 'all' && kind !== scope) continue
    const count = scope === 'local' ? matchingLocal : matchingRemote
    const names = items.filter((item) => item.kind === scope).map((item) => `- ${codeSpan(item.name)}`)
    sections.push([`**${t(`gitAgent.branchAudit.${scope}`, { count })}**`, ...names].join('\n'))
  }
  const count = matchingLocal + matchingRemote
  if (count > items.length) sections.push(t('gitAgent.branchAudit.partial', { count, shown: items.length }))
  return { content: sections.join('\n\n'), filters: applied }
}
