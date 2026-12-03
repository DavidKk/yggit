'use client'

import React from 'react'
import { LuFolderGit2, LuGitBranch, LuGlobe, LuLayers, LuLock, LuPackage, LuRotateCcw, LuShieldAlert, LuShieldCheck, LuShieldOff, LuTag } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { useAgent } from '@/lib/agent/agent-context'
import {
  type AgentPermissionCategory,
  type AgentPermissionPreset,
  type AgentRuleAction,
  buildRuntimePermissionConfig,
  DEFAULT_AGENT_PERMISSION_MODE,
  readAgentPermissionStore,
} from '@/lib/agent/permissions'
import { useGitDriver } from '@/lib/git/driver'
import { cn } from '@/lib/utils'

import { SettingsSectionCard } from './SettingsSectionCard'

interface OperationRow {
  id: AgentPermissionCategory
  title: string
  desc: string
}

interface OperationGroup {
  key: string
  title: string
  desc: string
  icon: typeof LuFolderGit2
  edgeHint?: boolean
  rows: OperationRow[]
}

export function PermissionsSettingsSection() {
  const t = useT()
  const notify = useNotification()
  const { permissionStore, permissionConfig, setPermissionMode, setPermissionRule, setPermissionGroupRule } = useAgent()
  const { mode: driverMode } = useGitDriver()

  const store = permissionStore ?? readAgentPermissionStore()
  const activeConfig = store[driverMode] ?? permissionConfig ?? buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE)
  const runtimeLabel = driverMode === 'local' ? t('gitAgent.permissionsRuntimeLocal') : t('gitAgent.permissionsRuntimeEdge')

  const handleSelectPreset = (preset: AgentPermissionPreset) => {
    setPermissionMode(preset, driverMode)
    const label =
      preset === 'ask_all' ? t('gitAgent.permissionsModeAskAll') : preset === 'skip_all' ? t('gitAgent.permissionsModeSkipAll') : t('gitAgent.permissionsModeAskDangerous')
    notify.success(`${runtimeLabel} · ${label}`)
  }

  const handleSelectRule = (category: AgentPermissionCategory, action: AgentRuleAction) => {
    setPermissionRule?.(category, action, driverMode)
  }

  const handleGroupQuickAction = (rows: OperationRow[], action: AgentRuleAction) => {
    const categories = rows.map((r) => r.id)
    if (setPermissionGroupRule) {
      setPermissionGroupRule(categories, action, driverMode)
      return
    }
    for (const cat of categories) {
      setPermissionRule?.(cat, action, driverMode)
    }
  }

  const presetOptions: Array<{
    mode: AgentPermissionPreset
    title: string
    desc: string
    icon: typeof LuShieldCheck
    badge?: { text: string; tone: 'accent' | 'fail' }
  }> = [
    {
      mode: 'ask_all',
      title: t('gitAgent.permissionsModeAskAll'),
      desc: t('gitAgent.permissionsModeAskAllDesc'),
      icon: LuLock,
    },
    {
      mode: 'ask_dangerous',
      title: t('gitAgent.permissionsModeAskDangerous'),
      desc: t('gitAgent.permissionsModeAskDangerousDesc'),
      icon: LuShieldCheck,
      badge: { text: t('gitAgent.permissionsRecommendedBadge'), tone: 'accent' },
    },
    {
      mode: 'skip_all',
      title: t('gitAgent.permissionsModeSkipAll'),
      desc: t('gitAgent.permissionsModeSkipAllDesc'),
      icon: LuShieldOff,
      badge: { text: t('gitAgent.permissionsHighRiskBadge'), tone: 'fail' },
    },
  ]

  const operationGroups: OperationGroup[] = [
    {
      key: 'core',
      title: t('gitAgent.permissionsGroupCoreTitle'),
      desc: t('gitAgent.permissionsGroupCoreDesc'),
      icon: LuFolderGit2,
      rows: [
        { id: 'read_status_log', title: t('gitAgent.permissionsOpReadStatusLog'), desc: t('gitAgent.permissionsOpReadStatusLogDesc') },
        { id: 'stage_unstage', title: t('gitAgent.permissionsOpStageUnstage'), desc: t('gitAgent.permissionsOpStageUnstageDesc') },
        { id: 'commit_changes', title: t('gitAgent.permissionsOpCommitChanges'), desc: t('gitAgent.permissionsOpCommitChangesDesc') },
        { id: 'branch_create_rename', title: t('gitAgent.permissionsOpBranchCreateRename'), desc: t('gitAgent.permissionsOpBranchCreateRenameDesc') },
        { id: 'branch_checkout', title: t('gitAgent.permissionsOpBranchCheckout'), desc: t('gitAgent.permissionsOpBranchCheckoutDesc') },
        { id: 'branch_merge_rebase', title: t('gitAgent.permissionsOpBranchMergeRebase'), desc: t('gitAgent.permissionsOpBranchMergeRebaseDesc') },
        { id: 'branch_delete', title: t('gitAgent.permissionsOpBranchDelete'), desc: t('gitAgent.permissionsOpBranchDeleteDesc') },
        { id: 'workspace_reset_clean', title: t('gitAgent.permissionsOpWorkspaceResetClean'), desc: t('gitAgent.permissionsOpWorkspaceResetCleanDesc') },
      ],
    },
    {
      key: 'stash',
      title: t('gitAgent.permissionsGroupStashTitle'),
      desc: t('gitAgent.permissionsGroupStashDesc'),
      icon: LuLayers,
      rows: [
        { id: 'stash_read', title: t('gitAgent.permissionsOpStashRead'), desc: t('gitAgent.permissionsOpStashReadDesc') },
        { id: 'stash_save', title: t('gitAgent.permissionsOpStashSave'), desc: t('gitAgent.permissionsOpStashSaveDesc') },
        { id: 'stash_apply_pop', title: t('gitAgent.permissionsOpStashApplyPop'), desc: t('gitAgent.permissionsOpStashApplyPopDesc') },
        { id: 'stash_drop', title: t('gitAgent.permissionsOpStashDrop'), desc: t('gitAgent.permissionsOpStashDropDesc') },
      ],
    },
    {
      key: 'tags',
      title: t('gitAgent.permissionsGroupTagsTitle'),
      desc: t('gitAgent.permissionsGroupTagsDesc'),
      icon: LuTag,
      rows: [
        { id: 'tag_read', title: t('gitAgent.permissionsOpTagRead'), desc: t('gitAgent.permissionsOpTagReadDesc') },
        { id: 'tag_create', title: t('gitAgent.permissionsOpTagCreate'), desc: t('gitAgent.permissionsOpTagCreateDesc') },
        { id: 'tag_delete', title: t('gitAgent.permissionsOpTagDelete'), desc: t('gitAgent.permissionsOpTagDeleteDesc') },
      ],
    },
    {
      key: 'worktrees',
      title: t('gitAgent.permissionsGroupWorktreesTitle'),
      desc: t('gitAgent.permissionsGroupWorktreesDesc'),
      icon: LuGitBranch,
      rows: [
        { id: 'worktree_read', title: t('gitAgent.permissionsOpWorktreeRead'), desc: t('gitAgent.permissionsOpWorktreeReadDesc') },
        { id: 'worktree_create', title: t('gitAgent.permissionsOpWorktreeCreate'), desc: t('gitAgent.permissionsOpWorktreeCreateDesc') },
        { id: 'worktree_remove', title: t('gitAgent.permissionsOpWorktreeRemove'), desc: t('gitAgent.permissionsOpWorktreeRemoveDesc') },
      ],
    },
    {
      key: 'submodules',
      title: t('gitAgent.permissionsGroupSubmodulesTitle'),
      desc: t('gitAgent.permissionsGroupSubmodulesDesc'),
      icon: LuPackage,
      rows: [
        { id: 'submodule_read', title: t('gitAgent.permissionsOpSubmoduleRead'), desc: t('gitAgent.permissionsOpSubmoduleReadDesc') },
        { id: 'submodule_sync_update', title: t('gitAgent.permissionsOpSubmoduleSyncUpdate'), desc: t('gitAgent.permissionsOpSubmoduleSyncUpdateDesc') },
        { id: 'submodule_remove', title: t('gitAgent.permissionsOpSubmoduleRemove'), desc: t('gitAgent.permissionsOpSubmoduleRemoveDesc') },
      ],
    },
    {
      key: 'remote',
      title: t('gitAgent.permissionsScopeRemoteTitle'),
      desc: t('gitAgent.permissionsScopeRemoteDesc'),
      icon: LuGlobe,
      edgeHint: true,
      rows: [
        { id: 'remote_fetch_pull', title: t('gitAgent.permissionsOpRemoteFetchPull'), desc: t('gitAgent.permissionsOpRemoteFetchPullDesc') },
        { id: 'remote_push', title: t('gitAgent.permissionsOpRemotePush'), desc: t('gitAgent.permissionsOpRemotePushDesc') },
        { id: 'remote_force_delete', title: t('gitAgent.permissionsOpRemoteForceDelete'), desc: t('gitAgent.permissionsOpRemoteForceDeleteDesc') },
      ],
    },
  ]

  const hasDestructiveAutoAllow =
    activeConfig.mode === 'skip_all' ||
    activeConfig.rules.stash_drop === 'allow' ||
    activeConfig.rules.branch_delete === 'allow' ||
    activeConfig.rules.tag_delete === 'allow' ||
    activeConfig.rules.worktree_remove === 'allow' ||
    activeConfig.rules.submodule_remove === 'allow' ||
    activeConfig.rules.workspace_reset_clean === 'allow' ||
    activeConfig.rules.remote_force_delete === 'allow'

  const actionOptions: Array<{ value: AgentRuleAction; label: string }> = [
    { value: 'allow', label: t('gitAgent.permissionsRuleAllow') },
    { value: 'ask', label: t('gitAgent.permissionsRuleAsk') },
    { value: 'deny', label: t('gitAgent.permissionsRuleDeny') },
  ]

  const renderCategoryRows = (rows: OperationRow[]) => (
    <div className="flex flex-col divide-y divide-line/60">
      {rows.map((row) => {
        const currentAction = activeConfig.rules[row.id]
        return (
          <div key={row.id} className="grid grid-cols-1 gap-2.5 py-2.5 first:pt-0 last:pb-0 md:grid-cols-12 md:items-center">
            <div className="min-w-0 md:col-span-7">
              <div className="text-xs font-medium text-ink">{row.title}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">{row.desc}</p>
            </div>
            <div className="flex items-center md:col-span-5 md:justify-end">
              <div className="inline-flex rounded-lg border border-line bg-panel-2/60 p-0.5" role="group" aria-label={row.title}>
                {actionOptions.map((opt) => {
                  const selected = currentAction === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectRule(row.id, opt.value)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer select-none',
                        selected
                          ? opt.value === 'deny'
                            ? 'bg-fail/15 text-fail font-semibold shadow-2xs'
                            : opt.value === 'allow'
                              ? 'bg-ok/15 text-ok font-semibold shadow-2xs'
                              : 'bg-accent/15 text-accent font-semibold shadow-2xs'
                          : 'text-ink-soft hover:text-ink'
                      )}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={
          <span className="inline-flex items-center gap-2">
            <span>{t('gitAgent.permissionsSectionTitle')}</span>
            {activeConfig.mode === 'custom' && <Badge tone="accent">{t('gitAgent.permissionsModeCustom')}</Badge>}
          </span>
        }
        description={t('gitAgent.permissionsSectionDesc')}
        titleAction={
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={activeConfig.mode === DEFAULT_AGENT_PERMISSION_MODE}
            onClick={() => handleSelectPreset(DEFAULT_AGENT_PERMISSION_MODE)}
          >
            <LuRotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.menuResetBtn')}</span>
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {presetOptions.map((item) => {
              const selected = activeConfig.mode === item.mode
              const Icon = item.icon
              return (
                <button
                  key={item.mode}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectPreset(item.mode)}
                  className={cn(
                    'flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-all cursor-pointer select-none',
                    selected
                      ? item.mode === 'skip_all'
                        ? 'border-fail bg-fail/8 shadow-xs'
                        : 'border-accent bg-accent/8 shadow-xs'
                      : 'border-line bg-panel hover:bg-[var(--overlay-06)]'
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className={cn('size-4 shrink-0', selected ? (item.mode === 'skip_all' ? 'text-fail' : 'text-accent') : 'text-ink-soft')} aria-hidden="true" />
                      <span className="text-xs font-semibold text-ink truncate">{item.title}</span>
                    </div>
                    {item.badge && <Badge tone={item.badge.tone}>{item.badge.text}</Badge>}
                  </div>
                  <p className="text-[11px] leading-relaxed text-ink-soft">{item.desc}</p>
                </button>
              )
            })}
          </div>

          {hasDestructiveAutoAllow && (
            <div className="flex items-start gap-2 rounded-lg border border-fail/35 bg-fail/10 px-3 py-2.5 text-xs text-fail">
              <LuShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="leading-relaxed">{t('gitAgent.permissionsSkipAllWarning')}</span>
            </div>
          )}
        </div>
      </SettingsSectionCard>

      <SettingsSectionCard title={t('gitAgent.permissionsRulesCardTitle')} description={t('gitAgent.permissionsRulesCardDesc')}>
        <div className="flex flex-col gap-3.5">
          {operationGroups.map((group) => {
            const GroupIcon = group.icon
            return (
              <div key={group.key} className="rounded-xl border border-line/70 bg-panel-2/35 p-3">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-line/50 pb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <GroupIcon className="size-4 shrink-0 text-accent" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink">{group.title}</div>
                      <p className="text-[11px] text-ink-soft">{group.desc}</p>
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg border border-line bg-panel p-0.5">
                    {actionOptions.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleGroupQuickAction(group.rows, opt.value)}
                        className="rounded-md px-2 py-0.5 text-[10px] font-medium text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink cursor-pointer"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {group.edgeHint && driverMode === 'edge' && (
                  <p className="mb-2.5 rounded-md border border-line/70 bg-panel px-2.5 py-1.5 text-[11px] text-ink-soft">{t('gitAgent.permissionsEdgeRemoteHint')}</p>
                )}
                {renderCategoryRows(group.rows)}
              </div>
            )
          })}

          {/* Hard guardrail row */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-fail/30 bg-fail/8 px-3 py-2 text-xs">
            <span className="text-ink min-w-0">{t('gitAgent.permissionsRiskBlocked')}</span>
            <Badge tone="fail">{t('gitAgent.permissionsActionBlocked')}</Badge>
          </div>
          <p className="rounded-lg border border-line/60 bg-panel-2/50 px-3 py-2 text-[11px] leading-relaxed text-ink-soft">{t('gitAgent.permissionsLocalFallbackNote')}</p>
        </div>
      </SettingsSectionCard>
    </div>
  )
}
