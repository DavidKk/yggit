'use client'

import React from 'react'
import { LuBot, LuFilter, LuUser, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Select } from '@/components/sk'
import { useTeamDirectory } from '@/components/team/useTeamDirectory'
import { type CommitAttributionFilter, type CommitAttributionSource, INITIAL_COMMIT_ATTRIBUTION_FILTER, isCommitAttributionFilterActive } from '@/lib/git/commit-filter'
import type { MessageKey } from '@/lib/i18n'
import type { TeamDirectoryPayload } from '@/lib/team/types'
import { cn } from '@/lib/utils'

interface Props {
  filter: CommitAttributionFilter
  onChange: (next: CommitAttributionFilter) => void
  availableAgents: string[]
  matchedCount: number
  totalCount: number
  directoryOverride?: TeamDirectoryPayload
}

/**
 * Slim Commit Graph filter bar supporting Human/Agent attribution slicing and Team Group/Member filtering.
 */
export function CommitAttributionFilterBar({ filter, onChange, availableAgents, matchedCount, totalCount, directoryOverride }: Props) {
  const t = useT()
  const teamDirHook = useTeamDirectory()
  const directory = directoryOverride ?? teamDirHook.directory
  const hasTeamDirectory = Boolean(directoryOverride) || (teamDirHook.connected && (directory.groups.length > 0 || directory.members.length > 0))
  const hasAgents = availableAgents.length > 0
  const active = isCommitAttributionFilterActive(filter)

  if (!hasAgents && !hasTeamDirectory && !active) {
    return null
  }

  const setSource = (source: CommitAttributionSource) => {
    onChange({
      ...filter,
      source,
      agentName: source === 'human' ? '' : filter.agentName,
    })
  }

  return (
    <div data-testid="commit-attribution-filter-bar" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-panel-2/35 px-3 py-1 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-soft select-none">
          <LuFilter className="size-3 shrink-0" aria-hidden="true" />
        </span>

        <div className="inline-flex items-center rounded-md border border-line bg-panel p-0.5">
          {(['all', 'human', 'agent'] as const).map((mode) => {
            const selected = filter.source === mode
            const label =
              mode === 'all'
                ? t('gitAgent.commitAttrAll' as MessageKey) || 'All'
                : mode === 'human'
                  ? t('gitAgent.commitAttrHuman' as MessageKey) || 'Human'
                  : t('gitAgent.commitAttrAgent' as MessageKey) || 'Agent'
            return (
              <button
                key={mode}
                type="button"
                data-testid={`commit-filter-source-${mode}`}
                aria-pressed={selected}
                onClick={() => setSource(mode)}
                className={cn(
                  'inline-flex h-5 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors select-none',
                  selected ? 'bg-accent/15 text-accent' : 'text-ink-soft hover:text-ink'
                )}
              >
                {mode === 'human' ? <LuUser className="size-3 shrink-0" aria-hidden="true" /> : null}
                {mode === 'agent' ? <LuBot className="size-3 shrink-0" aria-hidden="true" /> : null}
                <span>{label}</span>
              </button>
            )
          })}
        </div>

        {availableAgents.length > 1 && filter.source !== 'human' ? (
          <Select
            size="mini"
            className="w-32"
            value={filter.agentName}
            onChange={(agentName) =>
              onChange({
                ...filter,
                source: agentName ? 'agent' : filter.source,
                agentName,
              })
            }
            options={[{ value: '', label: t('gitAgent.commitAttrAllAgents' as MessageKey) || 'All agents' }, ...availableAgents.map((name) => ({ value: name, label: name }))]}
          />
        ) : null}

        {hasTeamDirectory && directory.groups.length > 0 ? (
          <Select
            size="mini"
            className="w-36"
            value={filter.groupId}
            onChange={(groupId) =>
              onChange({
                ...filter,
                groupId,
                memberId: '',
              })
            }
            options={[{ value: '', label: t('gitAgent.commitAttrAllGroups' as MessageKey) || 'All groups' }, ...directory.groups.map((g) => ({ value: g.id, label: g.name }))]}
          />
        ) : null}

        {hasTeamDirectory && directory.members.length > 0 ? (
          <Select
            size="mini"
            className="w-36"
            value={filter.memberId}
            onChange={(memberId) =>
              onChange({
                ...filter,
                memberId,
              })
            }
            options={[
              { value: '', label: t('gitAgent.commitAttrAllMembers' as MessageKey) || 'All members' },
              ...directory.members.map((m) => ({
                value: m.id,
                label: m.displayName !== m.username ? `${m.displayName} (@${m.username})` : `@${m.username}`,
              })),
            ]}
          />
        ) : null}
      </div>

      {active ? (
        <div className="flex items-center gap-2 text-[11px] text-ink-soft">
          <span data-testid="commit-filter-match-count" className="font-mono">
            {(t('gitAgent.commitAttrMatchCount' as MessageKey) || '{matched} / {total}').replace('{matched}', String(matchedCount)).replace('{total}', String(totalCount))}
          </span>
          <button
            type="button"
            data-testid="commit-filter-reset-btn"
            onClick={() => onChange(INITIAL_COMMIT_ATTRIBUTION_FILTER)}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-accent hover:bg-panel-2"
          >
            <LuX className="size-3" aria-hidden="true" />
            <span>{t('gitAgent.commitAttrClearBtn' as MessageKey) || 'Reset'}</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}
