'use client'

import { type CSSProperties, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuBot, LuCheck, LuList, LuUser, LuUsers } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Tooltip } from '@/components/sk'
import { useFloatingPanel } from '@/components/sk/useFloatingPanel'
import { useTeamDirectory } from '@/components/team/useTeamDirectory'
import { type CommitAttributionFilter, isCommitAttributionFilterActive } from '@/lib/git/commit-filter'
import type { MessageKey } from '@/lib/i18n'
import type { TeamDirectoryPayload } from '@/lib/team/types'
import { cn } from '@/lib/utils'

interface Props {
  filter: CommitAttributionFilter
  onChange: (next: CommitAttributionFilter) => void
  availableAgents: string[]
  availableAuthors?: string[]
  matchedCount: number
  totalCount: number
  directoryOverride?: TeamDirectoryPayload
}

type OpenMenu = 'human' | 'agent' | 'team' | null

/**
 * Compact icon-only Commit Graph filter control embedded in the commit message column header.
 * Clicking User or Agent auto-selects all matching commits and opens a dropdown to narrow by author or agent name.
 */
export function CommitAttributionFilterBar({ filter, onChange, availableAgents, availableAuthors = [], matchedCount, totalCount, directoryOverride }: Props) {
  const t = useT()
  const teamDirHook = useTeamDirectory()
  const directory = directoryOverride ?? teamDirHook.directory
  const hasTeamDirectory = Boolean(directoryOverride) || (teamDirHook.connected && (directory.groups.length > 0 || directory.members.length > 0))
  const hasAgents = availableAgents.length > 0
  const hasAuthors = availableAuthors.length > 0
  const active = isCommitAttributionFilterActive(filter)

  const [openMenu, setOpenMenu] = useState<OpenMenu>(null)
  const [mounted, setMounted] = useState(false)
  const humanAnchorRef = useRef<HTMLButtonElement>(null)
  const agentAnchorRef = useRef<HTMLButtonElement>(null)
  const teamAnchorRef = useRef<HTMLButtonElement>(null)
  const humanPanelRef = useRef<HTMLDivElement>(null)
  const agentPanelRef = useRef<HTMLDivElement>(null)
  const teamPanelRef = useRef<HTMLDivElement>(null)
  const humanMenuId = useId()
  const agentMenuId = useId()
  const teamMenuId = useId()

  useEffect(() => {
    setMounted(true)
  }, [])

  const humanPanelStyle = useFloatingPanel({
    open: openMenu === 'human',
    anchorRef: humanAnchorRef,
    panelRef: humanPanelRef,
    maxHeight: 280,
    widthMode: 'content',
  })

  const agentPanelStyle = useFloatingPanel({
    open: openMenu === 'agent',
    anchorRef: agentAnchorRef,
    panelRef: agentPanelRef,
    maxHeight: 280,
    widthMode: 'content',
  })

  const teamPanelStyle = useFloatingPanel({
    open: openMenu === 'team',
    anchorRef: teamAnchorRef,
    panelRef: teamPanelRef,
    maxHeight: 320,
    widthMode: 'content',
  })

  useEffect(() => {
    if (!openMenu) return
    const activeAnchor = openMenu === 'human' ? humanAnchorRef : openMenu === 'agent' ? agentAnchorRef : teamAnchorRef
    const activePanel = openMenu === 'human' ? humanPanelRef : openMenu === 'agent' ? agentPanelRef : teamPanelRef
    function onDocMouseDown(event: MouseEvent) {
      const target = event.target as Node
      if (activeAnchor.current?.contains(target) || activePanel.current?.contains(target)) return
      setOpenMenu(null)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpenMenu(null)
      activeAnchor.current?.focus()
    }
    document.addEventListener('mousedown', onDocMouseDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [openMenu])

  if (!hasAgents && !hasAuthors && !hasTeamDirectory && !active) {
    return null
  }

  const showGroupPicker = hasTeamDirectory && directory.groups.length > 0
  const showMemberPicker = hasTeamDirectory && directory.members.length > 0
  const hasTeamFilters = showGroupPicker || showMemberPicker

  const activeTeamCount = Number(Boolean(filter.groupId)) + Number(Boolean(filter.memberId))

  const allLabel = t('gitAgent.commitAttrAll' as MessageKey) || 'All'
  const userLabel = t('gitAgent.commitAttrHuman' as MessageKey) || 'User'
  const allUsersLabel = t('gitAgent.commitAttrAllUsers' as MessageKey) || 'All users'
  const agentLabel = t('gitAgent.commitAttrAgent' as MessageKey) || 'Agent'
  const allAgentsLabel = t('gitAgent.commitAttrAllAgents' as MessageKey) || 'All agents'
  const allGroupsLabel = t('gitAgent.commitAttrAllGroups' as MessageKey) || 'All groups'
  const allMembersLabel = t('gitAgent.commitAttrAllMembers' as MessageKey) || 'All members'
  const resetLabel = t('gitAgent.commitAttrClearBtn' as MessageKey) || 'Reset'
  const matchCountText = (t('gitAgent.commitAttrMatchCount' as MessageKey) || '{matched} / {total}')
    .replace('{matched}', String(matchedCount))
    .replace('{total}', String(totalCount))

  const userTooltip = filter.source === 'human' ? `${filter.authorName ? `${userLabel} · ${filter.authorName}` : userLabel} (${matchedCount}/${totalCount})` : userLabel
  const agentTooltip = filter.source === 'agent' ? `${filter.agentName ? `${agentLabel} · ${filter.agentName}` : agentLabel} (${matchedCount}/${totalCount})` : agentLabel
  const teamTooltip = showGroupPicker ? allGroupsLabel : allMembersLabel

  const handleAllClick = () => {
    setOpenMenu(null)
    onChange({
      ...filter,
      source: 'all',
      authorName: '',
      agentName: '',
    })
  }

  const handleUserButtonClick = () => {
    if (filter.source !== 'human') {
      // Immediately activate all User commits on click, matching the Agent & conflict filter popovers.
      onChange({
        ...filter,
        source: 'human',
        authorName: '',
        agentName: '',
      })
      if (hasAuthors) {
        setOpenMenu('human')
      }
      return
    }
    if (hasAuthors) {
      setOpenMenu((prev) => (prev === 'human' ? null : 'human'))
    }
  }

  const handleAgentButtonClick = () => {
    if (filter.source !== 'agent') {
      // Immediately activate all Agent commits on click, matching the conflict filter popover behavior.
      onChange({
        ...filter,
        source: 'agent',
        authorName: '',
        agentName: '',
      })
      if (hasAgents) {
        setOpenMenu('agent')
      }
      return
    }
    if (hasAgents) {
      setOpenMenu((prev) => (prev === 'agent' ? null : 'agent'))
    }
  }

  const teamButton = (
    <button
      ref={teamAnchorRef}
      type="button"
      data-testid="commit-filter-team-trigger"
      aria-label={teamTooltip}
      aria-expanded={openMenu === 'team'}
      aria-haspopup="menu"
      aria-controls={openMenu === 'team' ? teamMenuId : undefined}
      aria-pressed={activeTeamCount > 0 || undefined}
      onClick={(event) => {
        event.stopPropagation()
        setOpenMenu((prev) => (prev === 'team' ? null : 'team'))
      }}
      className={cn(
        'inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded px-1.5 text-ink-soft transition-colors outline-none',
        'hover:bg-[var(--overlay-08)] hover:text-ink focus-visible:ring-1 focus-visible:ring-accent',
        activeTeamCount > 0 && 'bg-accent/15 text-accent hover:text-accent'
      )}
    >
      <LuUsers className="size-3.5 shrink-0" aria-hidden="true" />
      {activeTeamCount > 0 ? (
        <span className="rounded-full bg-accent/20 px-1 font-mono text-[10px] leading-none font-semibold text-accent tabular-nums">{activeTeamCount}</span>
      ) : null}
    </button>
  )

  const teamPopover =
    openMenu === 'team' && mounted && hasTeamFilters
      ? createPortal(
          <div
            ref={teamPanelRef}
            id={teamMenuId}
            role="menu"
            aria-label={teamTooltip}
            style={teamPanelStyle}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            className="z-popover max-h-80 w-[216px] overflow-y-auto rounded-md border border-line bg-panel shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-line px-2.5 py-1.5 text-[11px] leading-4">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-semibold text-ink">{teamTooltip}</span>
                {active ? (
                  <Badge data-testid="commit-filter-match-count" tone="neutral" size="mini" dot={false} className="shrink-0 font-mono tabular-nums">
                    {`${matchedCount}/${totalCount}`}
                  </Badge>
                ) : null}
              </span>
              <button
                type="button"
                data-testid="commit-filter-reset-btn"
                disabled={activeTeamCount === 0}
                onClick={() => onChange({ ...filter, groupId: '', memberId: '' })}
                className={cn(
                  'inline-flex shrink-0 cursor-pointer items-center rounded px-1 py-0.5 text-[11px] leading-4 transition-colors',
                  activeTeamCount > 0 ? 'text-accent hover:bg-[var(--overlay-08)]' : 'cursor-default text-ink-soft/45'
                )}
              >
                {resetLabel}
              </button>
            </div>
            {showGroupPicker ? (
              <div className="py-1">
                <div className="px-2.5 py-1 text-[11px] font-semibold text-ink-soft">{allGroupsLabel}</div>
                <FilterOptionRow
                  label={allGroupsLabel}
                  selected={!filter.groupId}
                  onSelect={() => {
                    onChange({ ...filter, groupId: '', memberId: '' })
                    setOpenMenu(null)
                  }}
                />
                {directory.groups.map((group) => (
                  <FilterOptionRow
                    key={group.id}
                    label={group.name}
                    selected={filter.groupId === group.id}
                    onSelect={() => {
                      onChange({ ...filter, groupId: group.id, memberId: '' })
                      setOpenMenu(null)
                    }}
                  />
                ))}
              </div>
            ) : null}

            {showMemberPicker ? (
              <div className={cn('py-1', showGroupPicker && 'border-t border-line/70')}>
                <div className="px-2.5 py-1 text-[11px] font-semibold text-ink-soft">{allMembersLabel}</div>
                <FilterOptionRow
                  label={allMembersLabel}
                  selected={!filter.memberId}
                  onSelect={() => {
                    onChange({ ...filter, memberId: '' })
                    setOpenMenu(null)
                  }}
                />
                {directory.members.map((member) => {
                  const label = member.displayName !== member.username ? `${member.displayName} (@${member.username})` : `@${member.username}`
                  return (
                    <FilterOptionRow
                      key={member.id}
                      label={label}
                      selected={filter.memberId === member.id}
                      onSelect={() => {
                        onChange({ ...filter, memberId: member.id })
                        setOpenMenu(null)
                      }}
                    />
                  )
                })}
              </div>
            ) : null}
          </div>,
          document.body
        )
      : null

  return (
    <div data-testid="commit-attribution-filter-bar" className="inline-flex shrink-0 items-center gap-1">
      <div className="inline-flex items-center rounded border border-line/70 bg-panel-2/40 p-0.5">
        <Tooltip content={allLabel} placement="bottom">
          <button
            type="button"
            data-testid="commit-filter-source-all"
            aria-label={allLabel}
            aria-pressed={filter.source === 'all'}
            onClick={handleAllClick}
            className={cn(
              'inline-flex size-5 cursor-pointer items-center justify-center rounded transition-colors outline-none',
              'focus-visible:ring-1 focus-visible:ring-accent',
              filter.source === 'all' ? 'bg-accent/15 text-accent' : 'text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink'
            )}
          >
            <LuList className="size-3.5 shrink-0" aria-hidden="true" />
          </button>
        </Tooltip>

        <Tooltip content={userTooltip} placement="bottom" suppressed={openMenu === 'human'}>
          <button
            ref={humanAnchorRef}
            type="button"
            data-testid="commit-filter-source-human"
            aria-label={userTooltip}
            aria-pressed={filter.source === 'human'}
            aria-expanded={hasAuthors ? openMenu === 'human' : undefined}
            aria-haspopup={hasAuthors ? 'menu' : undefined}
            aria-controls={hasAuthors && openMenu === 'human' ? humanMenuId : undefined}
            onClick={handleUserButtonClick}
            className={cn(
              'relative inline-flex size-5 cursor-pointer items-center justify-center rounded transition-colors outline-none',
              'focus-visible:ring-1 focus-visible:ring-accent',
              filter.source === 'human' ? 'bg-accent/15 text-accent' : 'text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink'
            )}
          >
            <LuUser className="size-3.5 shrink-0" aria-hidden="true" />
            {filter.source === 'human' && filter.authorName ? <span aria-hidden="true" className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-accent" /> : null}
          </button>
        </Tooltip>
        {openMenu === 'human' && mounted && hasAuthors ? (
          <SourcePickerMenu
            panelRef={humanPanelRef}
            menuId={humanMenuId}
            title={userLabel}
            allLabel={allUsersLabel}
            allIcon={<LuUser className="size-3.5 shrink-0 text-accent" aria-hidden="true" />}
            resetLabel={resetLabel}
            matchCountLabel={matchCountText}
            matchedCount={matchedCount}
            totalCount={totalCount}
            style={humanPanelStyle}
            isSourceActive={filter.source === 'human'}
            selectedName={filter.authorName}
            options={availableAuthors}
            onReset={() => {
              onChange({ ...filter, source: 'all', authorName: '', agentName: '' })
              setOpenMenu(null)
            }}
            onSelectAll={() => {
              onChange({ ...filter, source: 'human', authorName: '', agentName: '' })
              setOpenMenu(null)
            }}
            onSelectOption={(authorName) => {
              onChange({ ...filter, source: 'human', authorName, agentName: '' })
              setOpenMenu(null)
            }}
          />
        ) : null}

        <Tooltip content={agentTooltip} placement="bottom" suppressed={openMenu === 'agent'}>
          <button
            ref={agentAnchorRef}
            type="button"
            data-testid="commit-filter-source-agent"
            aria-label={agentTooltip}
            aria-pressed={filter.source === 'agent'}
            aria-expanded={hasAgents ? openMenu === 'agent' : undefined}
            aria-haspopup={hasAgents ? 'menu' : undefined}
            aria-controls={hasAgents && openMenu === 'agent' ? agentMenuId : undefined}
            onClick={handleAgentButtonClick}
            className={cn(
              'relative inline-flex size-5 cursor-pointer items-center justify-center rounded transition-colors outline-none',
              'focus-visible:ring-1 focus-visible:ring-accent',
              filter.source === 'agent' ? 'bg-accent/15 text-accent' : 'text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink'
            )}
          >
            <LuBot className="size-3.5 shrink-0" aria-hidden="true" />
            {filter.source === 'agent' && filter.agentName ? <span aria-hidden="true" className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-accent" /> : null}
          </button>
        </Tooltip>
        {openMenu === 'agent' && mounted && hasAgents ? (
          <SourcePickerMenu
            panelRef={agentPanelRef}
            menuId={agentMenuId}
            title={agentLabel}
            allLabel={allAgentsLabel}
            allIcon={<LuBot className="size-3.5 shrink-0 text-accent" aria-hidden="true" />}
            resetLabel={resetLabel}
            matchCountLabel={matchCountText}
            matchedCount={matchedCount}
            totalCount={totalCount}
            style={agentPanelStyle}
            isSourceActive={filter.source === 'agent'}
            selectedName={filter.agentName}
            options={availableAgents}
            onReset={() => {
              onChange({ ...filter, source: 'all', authorName: '', agentName: '' })
              setOpenMenu(null)
            }}
            onSelectAll={() => {
              onChange({ ...filter, source: 'agent', authorName: '', agentName: '' })
              setOpenMenu(null)
            }}
            onSelectOption={(agentName) => {
              onChange({ ...filter, source: 'agent', authorName: '', agentName })
              setOpenMenu(null)
            }}
          />
        ) : null}
      </div>

      {hasTeamFilters ? (
        <>
          <Tooltip content={teamTooltip} placement="bottom" suppressed={openMenu === 'team'}>
            {teamButton}
          </Tooltip>
          {teamPopover}
        </>
      ) : null}
    </div>
  )
}

interface SourcePickerMenuProps {
  panelRef: RefObject<HTMLDivElement | null>
  menuId: string
  title: string
  allLabel: string
  allIcon: ReactNode
  resetLabel: string
  matchCountLabel: string
  matchedCount: number
  totalCount: number
  style: CSSProperties
  isSourceActive: boolean
  selectedName: string
  options: string[]
  onReset: () => void
  onSelectAll: () => void
  onSelectOption: (name: string) => void
}

function SourcePickerMenu({
  panelRef,
  menuId,
  title,
  allLabel,
  allIcon,
  resetLabel,
  matchCountLabel,
  matchedCount,
  totalCount,
  style,
  isSourceActive,
  selectedName,
  options,
  onReset,
  onSelectAll,
  onSelectOption,
}: SourcePickerMenuProps) {
  return createPortal(
    <div
      ref={panelRef}
      id={menuId}
      role="menu"
      aria-label={title}
      style={style}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className="z-popover w-[208px] overflow-hidden rounded-md border border-line bg-panel shadow-lg"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-1.5 text-[11px] leading-4">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-semibold text-ink">{title}</span>
          {isSourceActive ? (
            <Badge data-testid="commit-filter-match-count" tone="neutral" size="mini" dot={false} title={matchCountLabel} className="shrink-0 font-mono tabular-nums">
              {`${matchedCount}/${totalCount}`}
            </Badge>
          ) : null}
        </span>
        <button
          type="button"
          data-testid="commit-filter-reset-btn"
          disabled={!isSourceActive}
          onClick={onReset}
          className={cn(
            'inline-flex shrink-0 cursor-pointer items-center rounded px-1 py-0.5 text-[11px] leading-4 transition-colors',
            isSourceActive ? 'text-accent hover:bg-[var(--overlay-08)]' : 'cursor-default text-ink-soft/45'
          )}
        >
          {resetLabel}
        </button>
      </div>
      <div className="max-h-60 overflow-y-auto py-1">
        <FilterOptionRow label={allLabel} icon={allIcon} selected={isSourceActive && !selectedName} onSelect={onSelectAll} />
        <div className="my-1 border-t border-line/70" />
        {options.map((name) => (
          <FilterOptionRow key={name} label={name} selected={isSourceActive && selectedName === name} onSelect={() => onSelectOption(name)} />
        ))}
      </div>
    </div>,
    document.body
  )
}

function FilterOptionRow({ label, icon, selected, onSelect }: { label: string; icon?: ReactNode; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      onClick={onSelect}
      className="flex h-7 w-full cursor-pointer items-center justify-between gap-2 px-2.5 text-left text-xs text-ink transition-colors hover:bg-[var(--overlay-08)]"
    >
      <span className="flex min-w-0 items-center gap-2">
        {icon}
        <span className="min-w-0 truncate">{label}</span>
      </span>
      {selected ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
    </button>
  )
}
