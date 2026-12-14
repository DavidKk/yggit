'use client'

import React, { useMemo, useState } from 'react'
import { LuArchive, LuBot, LuChevronRight, LuExternalLink, LuEye, LuFolderGit2, LuGitBranch, LuGitCommitHorizontal, LuLayers, LuShare2, LuShieldCheck } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge } from '@/components/sk'
import { resolveAgentMenuActionText, useContextMenuConfig } from '@/lib/git/context-menu-config'
import { cn } from '@/lib/utils'

import { buildQuickActionCatalog, buildStashConfigActionCatalog } from './menu-settings-catalog'
import { SettingsSectionCard } from './SettingsSectionCard'

type PreviewTarget = 'branch' | 'commit' | 'stash' | 'stashMulti'

const COMMIT_ONLY_PREVIEW_ACTIONS = new Set([
  'cherry-pick',
  'undo-commit',
  'create-annotated-tag',
  'reset-commit',
  'revert-commit',
  'rollback-wizard',
  'rollback-isolated-mr',
  'rollback-cherry-pick-rebuild',
  'rollback-file-3way',
])

export function ContextMenuPreviewToolbar() {
  const t = useT()
  const [config] = useContextMenuConfig()
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget>('branch')

  const quickCatalog = useMemo(() => buildQuickActionCatalog(t), [t])
  const stashCatalog = useMemo(() => buildStashConfigActionCatalog(t), [t])
  const disabledStashSet = useMemo(() => new Set(config.disabledStashActions || []), [config.disabledStashActions])

  const currentQuickActions = useMemo(() => {
    const raw = config.quickActions || []
    if (previewTarget === 'branch') return raw.filter((id) => !COMMIT_ONLY_PREVIEW_ACTIONS.has(id))
    return raw
  }, [config.quickActions, previewTarget])
  const activeAgentActions = useMemo(() => (config.agentActions || []).filter((a) => a.enabled), [config.agentActions])

  const stashItems = useMemo(() => {
    const scope = previewTarget === 'stashMulti' ? 'multi' : 'single'
    return stashCatalog.filter((item) => item.scope === scope && !disabledStashSet.has(item.id))
  }, [stashCatalog, previewTarget, disabledStashSet])

  const groupRows = [
    { key: 'copy', visible: config.enabledGroups.copy !== false, icon: LuShare2, label: t('git.operations.groupCopy') || 'Copy', submenu: true },
    { key: 'branch', visible: config.enabledGroups.branch !== false, icon: LuGitBranch, label: t('git.operations.groupBranchOps') || 'Branch Operations', submenu: true },
    {
      key: 'commit',
      visible: previewTarget === 'commit' && config.enabledGroups.commit !== false,
      icon: LuGitCommitHorizontal,
      label: t('git.operations.groupCommitForwardOps') || 'Commit Operations',
      submenu: true,
    },
    {
      key: 'rollback',
      visible: previewTarget === 'commit' && config.enabledGroups.rollback !== false,
      icon: LuShieldCheck,
      label: t('git.rollback.menuGroupTitle') || 'Rollback & Recovery',
      submenu: true,
    },
    { key: 'view', visible: config.enabledGroups.view !== false, icon: LuEye, label: t('git.operations.groupViewOps') || 'View & Compare', submenu: true },
    { key: 'worktree', visible: config.enabledGroups.worktree !== false, icon: LuFolderGit2, label: t('git.operations.groupWorktree') || 'Worktree', submenu: true },
    { key: 'remote', visible: config.enabledGroups.remote !== false, icon: LuExternalLink, label: t('git.operations.openRemote') || 'Open in Remote', submenu: false },
    {
      key: 'agent',
      visible: config.enabledGroups.agent !== false,
      icon: LuBot,
      label: t('git.operations.groupAgent') || 'Agent Diagnostics',
      submenu: true,
      accent: true,
    },
  ]

  return (
    <SettingsSectionCard
      title={
        <div className="flex items-center gap-1.5">
          <LuEye className="size-4 text-accent" />
          <span>{t('gitAgent.menuPreviewTitle')}</span>
        </div>
      }
      description={t('gitAgent.menuPreviewDesc')}
      titleAction={
        <Badge tone="accent" size="mini">
          {t('gitAgent.menuPreviewLive')}
        </Badge>
      }
    >
      <div className="flex flex-col gap-2.5">
        {/* Preview Target Tabs */}
        <div className="grid grid-cols-4 gap-1 rounded-md border border-line/70 bg-paper-2 p-1">
          {[
            { id: 'branch' as const, label: t('git.graph.colBranch'), icon: LuGitBranch },
            { id: 'commit' as const, label: t('git.operations.tabCommit'), icon: LuGitCommitHorizontal },
            { id: 'stash' as const, label: t('gitAgent.menuPreviewTabStash'), icon: LuArchive },
            { id: 'stashMulti' as const, label: t('gitAgent.menuPreviewTabStashMulti'), icon: LuLayers },
          ].map((tab) => {
            const Icon = tab.icon
            const active = previewTarget === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPreviewTarget(tab.id)}
                className={cn(
                  'inline-flex items-center justify-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium transition-colors cursor-pointer truncate',
                  active ? 'bg-panel text-accent shadow-2xs font-semibold' : 'text-ink-soft hover:text-ink'
                )}
              >
                <Icon className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{tab.label}</span>
              </button>
            )
          })}
        </div>

        {/* Mock target chip */}
        <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-paper-2 border border-line text-xs font-mono text-ink-soft">
          <span className="flex items-center gap-1.5 truncate text-ink font-semibold">
            {previewTarget === 'branch' ? (
              <LuGitBranch className="size-3.5 text-accent shrink-0" />
            ) : previewTarget === 'commit' ? (
              <LuGitCommitHorizontal className="size-3.5 text-accent shrink-0" />
            ) : (
              <LuArchive className="size-3.5 text-accent shrink-0" />
            )}
            <span className="truncate">
              {previewTarget === 'branch' ? 'feature/payment-v2' : previewTarget === 'commit' ? '3beed2f · fix(pay)' : previewTarget === 'stash' ? 'stash@{0}' : 'stash@{0}..{2}'}
            </span>
          </span>
          <span className="text-[10px] text-ink-soft/70 shrink-0">
            {previewTarget === 'branch'
              ? t('gitAgent.menuPreviewSampleBranch')
              : previewTarget === 'commit'
                ? t('git.operations.groupCommitForwardOps')
                : previewTarget === 'stash'
                  ? t('gitAgent.menuStashSingleBadge')
                  : t('gitAgent.menuStashMultiBadge')}
          </span>
        </div>

        {/* Mock Context Menu Window */}
        <div className="rounded-lg border border-line bg-panel p-1.5 shadow-lg flex flex-col gap-0.5 select-none">
          {previewTarget === 'branch' || previewTarget === 'commit' ? (
            <>
              {currentQuickActions.length > 0 ? (
                <div className="flex flex-col gap-0.5">
                  {currentQuickActions.map((actionId) => {
                    const def = quickCatalog.find((a) => a.id === actionId)
                    if (!def) return null
                    const Icon = def.icon
                    return (
                      <div key={actionId} className="flex items-center justify-between gap-2 rounded px-2 py-1 text-xs text-ink hover:bg-accent/10 transition-colors">
                        <span className="flex items-center gap-2 truncate font-medium">
                          <Icon className="size-3.5 text-accent shrink-0" />
                          <span className="truncate">{def.label}</span>
                        </span>
                        {def.shortcut && <span className="text-[10px] font-mono text-ink-soft shrink-0">{def.shortcut}</span>}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="px-2 py-1.5 text-center text-xs text-ink-soft italic">{t('gitAgent.menuPreviewNoQuick')}</div>
              )}

              <div className="my-1 h-px bg-line/60" />

              <div className="flex flex-col gap-0.5 text-xs text-ink-soft">
                {groupRows
                  .filter((row) => row.visible)
                  .map((row) => {
                    const Icon = row.icon
                    return (
                      <div
                        key={row.key}
                        className={cn('flex items-center justify-between rounded px-2 py-1 hover:bg-paper-2 transition-colors', row.accent && 'text-accent font-medium')}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <Icon className={cn('size-3.5 shrink-0', !row.accent && 'text-ink-soft')} />
                          <span className="truncate">{row.label}</span>
                        </span>
                        {row.submenu && <LuChevronRight className="size-3 shrink-0" />}
                      </div>
                    )
                  })}
              </div>

              {config.enabledGroups.agent && activeAgentActions.length > 0 && (
                <div className="mt-1 pt-1 border-t border-dashed border-line/60 px-2 pb-0.5">
                  <span className="text-[10px] text-ink-soft/70 block mb-1">{t('gitAgent.menuPreviewAgentExt')}</span>
                  <div className="flex flex-wrap gap-1">
                    {activeAgentActions.map((act) => (
                      <span key={act.id} className="inline-block rounded bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent border border-accent/20">
                        {resolveAgentMenuActionText(act, t).label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (previewTarget === 'stash' && config.enabledGroups.stash === false) || (previewTarget === 'stashMulti' && config.enabledGroups.stashMulti === false) ? (
            <div className="px-2 py-2 text-center text-xs text-ink-soft italic">{t('gitAgent.menuPreviewDisabledGroup')}</div>
          ) : stashItems.length === 0 ? (
            <div className="px-2 py-2 text-center text-xs text-ink-soft italic">{t('gitAgent.menuPreviewDisabledGroup')}</div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {stashItems.map((item) => {
                const Icon = item.icon
                return (
                  <div
                    key={item.id}
                    className={cn('flex items-center justify-between gap-2 rounded px-2 py-1 text-xs hover:bg-paper-2 transition-colors', item.danger ? 'text-fail' : 'text-ink')}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Icon className={cn('size-3.5 shrink-0', item.danger ? 'text-fail' : 'text-accent')} />
                      <span className="truncate">{item.label.replace('{count}', '3')}</span>
                    </span>
                    {item.shortcut && <span className="text-[10px] font-mono text-ink-soft shrink-0">{item.shortcut}</span>}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </SettingsSectionCard>
  )
}
