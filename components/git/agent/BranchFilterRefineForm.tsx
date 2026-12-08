'use client'

import React, { useMemo } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { TagInput } from '@/components/sk'
import { normalizeBranchPatternList } from '@/lib/agent/branch-pattern-matcher'
import type { AgentBranchFilterPrompt } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

interface Props {
  prompt: AgentBranchFilterPrompt
  filterText: string
  filterKind: 'local' | 'remote' | 'all'
  disabled?: boolean
  onFilterTextChange: (value: string) => void
  onDraftChange?: (draft: string) => void
  onFilterKindChange: (value: 'local' | 'remote' | 'all') => void
}

/** Toggle a prefix wildcard token (`prefix*`) cleanly inside a comma-separated input value. */
export function toggleBranchPrefixPattern(currentInput: string, prefix: string): string {
  const cleanPrefix = prefix.trim()
  if (!cleanPrefix) return currentInput
  const wildcard = cleanPrefix.endsWith('*') ? cleanPrefix : `${cleanPrefix}*`
  const tokens = normalizeBranchPatternList(currentInput)
  const existsIdx = tokens.findIndex((t) => t.toLowerCase() === wildcard.toLowerCase() || t.toLowerCase() === cleanPrefix.toLowerCase())
  if (existsIdx >= 0) {
    tokens.splice(existsIdx, 1)
  } else {
    tokens.push(wildcard)
  }
  return tokens.join(', ')
}

/** Build structured `yggit_audit_branches` args from the user's refined filter tags or text. */
export function buildRefinedBranchAuditArgs(basePrompt: AgentBranchFilterPrompt, filterInput: string | string[], filterKind: 'local' | 'remote' | 'all'): Record<string, unknown> {
  const tokens = normalizeBranchPatternList(filterInput)
  let patterns: string[] | undefined
  if (tokens.length > 1) {
    patterns = tokens
  } else if (tokens.length === 1) {
    const single = tokens[0]
    patterns = single.includes('*') || single.includes('?') || single.includes('/') ? [single] : [`*${single}*`]
  }

  return {
    kind: filterKind,
    ...(patterns ? { patterns } : {}),
    ...(basePrompt.mergedInto ? { mergedInto: basePrompt.mergedInto } : {}),
    ...(basePrompt.notMergedInto ? { notMergedInto: basePrompt.notMergedInto } : {}),
    ...(basePrompt.containsBranch ? { containsBranch: basePrompt.containsBranch } : {}),
    ...(basePrompt.onlyMerged ? { onlyMerged: true } : {}),
  }
}

export function BranchFilterRefineForm({ prompt, filterText, filterKind, disabled = false, onFilterTextChange, onDraftChange, onFilterKindChange }: Props) {
  const t = useT()
  const tags = useMemo(() => normalizeBranchPatternList(filterText), [filterText])
  const activeTokens = new Set(tags.map((item) => item.toLowerCase()))
  const scopes: Array<{ value: 'all' | 'local' | 'remote'; label: string }> = [
    { value: 'all', label: t('gitAgent.branchAudit.scopeAll') || 'All' },
    { value: 'local', label: t('gitAgent.branchAudit.scopeLocal') || 'Local' },
    { value: 'remote', label: t('gitAgent.branchAudit.scopeRemote') || 'Remote' },
  ]

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-line/70 bg-paper/70 p-2">
      {prompt.suggestedPrefixes && prompt.suggestedPrefixes.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[10px] font-medium text-ink-soft">{t('gitAgent.branchAudit.suggestedPrefixesLabel') || 'Available prefixes'}</span>
          <div className="flex flex-wrap gap-1">
            {prompt.suggestedPrefixes.map((item) => {
              const wildcard = `${item.prefix}*`.toLowerCase()
              const active = activeTokens.has(wildcard) || activeTokens.has(item.prefix.toLowerCase())
              return (
                <button
                  key={item.prefix}
                  type="button"
                  disabled={disabled}
                  onClick={() => onFilterTextChange(toggleBranchPrefixPattern(filterText, item.prefix))}
                  className={cn(
                    'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
                    active ? 'border-accent/60 bg-accent/15 text-accent font-medium' : 'border-line bg-paper-2/80 text-ink-soft hover:border-accent/40 hover:text-ink'
                  )}
                >
                  <span>{item.prefix}</span>
                  <span className="text-[9px] opacity-70">{item.count}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-1">
        <label className="text-[10px] font-medium text-ink-soft">{t('gitAgent.branchAudit.refineInputLabel') || 'Branch pattern or keyword'}</label>
        <TagInput
          value={tags}
          onChange={(nextTags) => onFilterTextChange(nextTags.join(', '))}
          onDraftChange={onDraftChange}
          commitOnSpace
          compact
          disabled={disabled}
          placeholder={t('gitAgent.branchAudit.refineInputPlaceholder') || 'e.g. feat/*, feature/*, *hotfix*'}
          addPlaceholder={t('gitAgent.branchAudit.refineAddPlaceholder') || '+ Press Enter or Space...'}
          aria-label={t('gitAgent.branchAudit.refineInputLabel') || 'Branch pattern or keyword'}
          className="w-full min-w-0 bg-paper"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {scopes.map((scope) => (
          <button
            key={scope.value}
            type="button"
            disabled={disabled}
            onClick={() => onFilterKindChange(scope.value)}
            className={cn(
              'rounded border px-2 py-0.5 text-[10px] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
              filterKind === scope.value ? 'border-accent/60 bg-accent/15 text-accent font-medium' : 'border-line bg-paper text-ink-soft hover:border-accent/40 hover:text-ink'
            )}
          >
            {scope.label}
          </button>
        ))}
      </div>
    </div>
  )
}
