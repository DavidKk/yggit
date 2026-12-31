'use client'

import Link from 'next/link'
import React, { type ReactNode } from 'react'
import { LuArrowLeft, LuChevronsUpDown, LuGitBranch, LuRefreshCw, LuSettings, LuUser } from 'react-icons/lu'

import { BrandMark } from '@/components/BrandLogo'
import { AgentFairyIcon } from '@/components/git/agent/AgentFairyIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { WORKSPACE_HEADER_DIVIDER_CLASS } from '@/components/layout/header-chrome'
import { dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { useAgent } from '@/lib/agent/agent-context'
import { cn } from '@/lib/utils'

export interface MobileTopBarProps {
  title: string
  subtitle?: string
  backLabel?: string
  onBack?: () => void
  onOpenSwitcher?: () => void
  onRefresh?: () => void
  refreshing?: boolean
  rightAction?: ReactNode
}

/**
 * Calm Ops mobile top bar aligned with `WorkspaceHeader` visual chrome (`h-11`, `size-7` triggers),
 * featuring an optional lightweight project switcher trigger and direct right-hand Yggi Agent sidebar toggle.
 */
export function MobileTopBar({ title, subtitle, backLabel, onBack, onOpenSwitcher, onRefresh, refreshing = false, rightAction }: MobileTopBarProps) {
  const t = useT()
  const { status: teamStatus } = useTeamClientBinding()
  const { dockMode, setDockMode, isProcessing, globalActiveRuns = [] } = useAgent()
  const isSidebarOpen = dockMode !== 'collapsed'
  const hasAnyRunning = isProcessing || globalActiveRuns.length > 0
  const sidebarLabel = isSidebarOpen ? t('gitAgent.collapseYggi') || 'Collapse Yggi' : t('gitAgent.wakeYggi') || 'Wake Yggi'

  return (
    <header
      data-testid="mobile-top-bar"
      className="flex min-h-11 shrink-0 items-center justify-between gap-1.5 border-b border-line bg-panel-2/70 px-2.5 pt-[env(safe-area-inset-top)] backdrop-blur-md select-none"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            data-testid="mobile-top-back-btn"
            aria-label={backLabel || t('gitAgent.mobileVerifierBackToRisks') || 'Back'}
            className={cn(dropdownTriggerClass, 'h-7 shrink-0 gap-1 px-2 text-xs font-medium text-ink')}
          >
            <LuArrowLeft className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            {backLabel ? <span className="max-w-16 truncate">{backLabel}</span> : null}
          </button>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5 pl-0.5">
            <BrandMark className="size-6 shrink-0 object-contain" />
            <span className={WORKSPACE_HEADER_DIVIDER_CLASS} aria-hidden="true" />
          </div>
        )}

        {onOpenSwitcher ? (
          <button
            type="button"
            onClick={onOpenSwitcher}
            data-testid="mobile-header-project-switcher"
            aria-label={t('gitAgent.mobileSwitcherTitle') || 'Switch Repository'}
            className="flex h-7 min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 text-left transition-colors active:bg-[color-mix(in_oklab,var(--ink)_8%,transparent)]"
          >
            <span className="truncate text-[13px] font-semibold tracking-tight text-ink">{title}</span>
            {subtitle ? (
              <span className="inline-flex max-w-24 shrink-0 items-center gap-0.5 truncate rounded-md border border-line/80 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                <LuGitBranch className="size-2.5 shrink-0 text-accent" aria-hidden="true" />
                <span className="truncate">{subtitle}</span>
              </span>
            ) : null}
            <LuChevronsUpDown className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold tracking-tight text-ink">{title}</span>
            {subtitle ? (
              <span className="inline-flex max-w-28 shrink-0 items-center gap-1 truncate rounded-md border border-line/80 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-soft">
                <LuGitBranch className="size-2.5 shrink-0 text-accent" aria-hidden="true" />
                <span className="truncate">{subtitle}</span>
              </span>
            ) : null}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {rightAction}
        {onRefresh ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={t('git.operations.refresh') || 'Refresh'}
            className={cn(dropdownTriggerClass, 'size-7 justify-center px-0')}
          >
            <LuRefreshCw className={cn('size-3.5 text-ink-soft', refreshing && 'animate-spin text-accent')} aria-hidden="true" />
          </button>
        ) : null}
        <ThemeSwitcher compact />
        <LocaleSwitcher compact />
        <Link
          href={teamStatus.connected ? '/settings/team' : '/settings/auth'}
          aria-label={t('gitAgent.settingsTitle') || 'Settings'}
          className={cn(dropdownTriggerClass, 'size-7 justify-center px-0', teamStatus.connected && 'border-accent/40 bg-accent/15 text-accent shadow-xs')}
        >
          {teamStatus.connected ? <LuUser className="size-3.5" aria-hidden="true" /> : <LuSettings className="size-3.5" aria-hidden="true" />}
        </Link>

        {/* Primary Yggi Agent Right-Sidebar Toggle */}
        <button
          type="button"
          data-testid="mobile-header-yggi-toggle"
          onClick={() => setDockMode(isSidebarOpen ? 'collapsed' : 'dock-right')}
          aria-label={sidebarLabel}
          aria-pressed={isSidebarOpen}
          className={cn(
            dropdownTriggerClass,
            'relative size-7 justify-center px-0',
            (isSidebarOpen || hasAnyRunning) && 'border-accent/45 bg-accent/15 font-semibold text-accent shadow-xs'
          )}
        >
          <AgentFairyIcon className="size-5 shrink-0" active={hasAnyRunning} />
          {globalActiveRuns.length > 0 && !isSidebarOpen ? (
            <span className="pointer-events-none absolute -top-1 -right-1 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-0.5 text-[9px] font-bold text-accent-ink ring-2 ring-panel">
              {globalActiveRuns.length}
            </span>
          ) : null}
        </button>
      </div>
    </header>
  )
}
