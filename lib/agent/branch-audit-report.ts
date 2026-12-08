import type { TranslateFn } from './agent-reply-fallback'
import { BRANCH_AUDIT_TOOL_NAME } from './branch-audit-capability'
import { branchAuditFilters, extractAuditedBranchesFromToolResult, parseBranchAuditCriteria } from './branch-audit-helper'
import type { AgentChatMessage } from './types'

export { BRANCH_AUDIT_TOOL_NAME } from './branch-audit-capability'

export function resolveBranchAuditArguments(args: Record<string, unknown>, history: AgentChatMessage[], repoKey: string): Record<string, unknown> {
  if (args.reusePreviousFilters !== true) {
    if ('reusePreviousFilters' in args) {
      const { reusePreviousFilters: _reuse, ...cleanArgs } = args
      return cleanArgs
    }
    return args
  }
  if (args.kind !== undefined && args.kind !== 'local' && args.kind !== 'remote' && args.kind !== 'all') {
    return args
  }
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    if (message.branchAuditRepo === repoKey && message.branchAuditFilters && (message.role === 'assistant' || message.name === BRANCH_AUDIT_TOOL_NAME)) {
      const { reusePreviousFilters: _reuse, ...requested } = args
      const merged: Record<string, unknown> = { ...message.branchAuditFilters, ...requested }
      // Avoid stacking mutually overriding pattern/prefix filters when the follow-up picks a different style.
      if ('patterns' in requested && !('prefix' in requested)) {
        delete merged.prefix
      } else if ('prefix' in requested && !('patterns' in requested)) {
        delete merged.patterns
      }
      if (!merged.kind) {
        merged.kind = 'all'
      }
      return merged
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

export function readBranchAuditReport(raw: unknown, t: TranslateFn, args: Record<string, unknown>) {
  if (!raw || typeof raw !== 'object') return null
  const result = raw as Record<string, unknown>
  const { kind, matchingLocal, matchingRemote, returned, filters, mergedIntoRef, notMergedIntoRef, containsBranchRef } = result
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
  const criteria = parseBranchAuditCriteria(args)
  const expected = Object.entries(branchAuditFilters(criteria))
  if (
    kind !== criteria.kind ||
    expected.length !== Object.keys(applied).length ||
    expected.some(([key, value]) => (Array.isArray(value) ? !Array.isArray(applied[key]) || JSON.stringify(value) !== JSON.stringify(applied[key]) : applied[key] !== value))
  ) {
    return null
  }
  const mergeFilters = [
    ['mergedInto', mergedIntoRef],
    ['notMergedInto', notMergedIntoRef],
    ['containsBranch', containsBranchRef],
  ] as const
  if (mergeFilters.some(([name, ref]) => Boolean(applied[name]) !== (typeof ref === 'string' && ref.startsWith('refs/')))) return null

  const sections: string[] = []
  const labels = [
    ['prefix', applied.prefix],
    ['prefix', Array.isArray(applied.patterns) ? (applied.patterns as string[]).join(', ') : undefined],
    ['author', applied.author],
    ['mergedInto', mergedIntoRef],
    ['notMergedInto', notMergedIntoRef],
    ['containsBranch', containsBranchRef],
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
