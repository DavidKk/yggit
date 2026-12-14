'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useMemo, useState } from 'react'
import { LuClipboardList, LuGitBranch, LuPackage, LuPencil, LuPlus, LuRocket, LuRotateCcw, LuShieldAlert, LuSparkles, LuTrash2, LuTriangleAlert } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle } from '@/components/sk'
import { CONTEXT_MENU_PRESETS, ContextMenuPresetId, resolveAgentMenuActionText, useContextMenuConfig } from '@/lib/git/context-menu-config'
import { useModeHref } from '@/lib/git/driver'
import { cn } from '@/lib/utils'

import {
  type ActionCategory,
  buildMenuGroupCatalog,
  buildQuickActionCatalog,
  buildRollbackConfigActionCatalog,
  buildStashConfigActionCatalog,
  getPresetMeta,
} from './menu-settings-catalog'
import { SettingsSectionCard } from './SettingsSectionCard'

export function MenuSettingsSection() {
  const [config, setConfig] = useContextMenuConfig()
  const t = useT()
  const confirm = useConfirm()
  const notify = useNotification()
  const router = useRouter()
  const modeHref = useModeHref()
  const [activeCategory, setActiveCategory] = useState<ActionCategory>('all')

  const quickActionCatalog = useMemo(() => buildQuickActionCatalog(t), [t])
  const rollbackActionCatalog = useMemo(() => buildRollbackConfigActionCatalog(t), [t])
  const stashActionCatalog = useMemo(() => buildStashConfigActionCatalog(t), [t])
  const groupCatalog = useMemo(() => buildMenuGroupCatalog(t), [t])

  const currentQuickActions = useMemo(() => config.quickActions || [], [config.quickActions])
  const disabledStashSet = useMemo(() => new Set(config.disabledStashActions || []), [config.disabledStashActions])
  const disabledRollbackSet = useMemo(() => new Set(config.disabledRollbackActions || []), [config.disabledRollbackActions])

  const handleToggleQuickAction = (id: string, checked: boolean) => {
    const current = config.quickActions || []
    const updated = checked ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id)
    setConfig({ ...config, quickActions: updated })
  }

  const handleToggleStashAction = (id: string, enabled: boolean) => {
    const next = new Set(config.disabledStashActions || [])
    if (enabled) next.delete(id)
    else next.add(id)
    setConfig({ ...config, disabledStashActions: [...next] })
  }

  const handleToggleRollbackAction = (id: string, enabled: boolean) => {
    const next = new Set(config.disabledRollbackActions || [])
    if (enabled) next.delete(id)
    else next.add(id)
    setConfig({ ...config, disabledRollbackActions: [...next] })
  }

  const applyPreset = (presetId: ContextMenuPresetId) => {
    const preset = CONTEXT_MENU_PRESETS[presetId]
    if (!preset) return
    const { name } = getPresetMeta(t, presetId)
    setConfig({
      ...config,
      presetMode: presetId,
      quickActions: [...preset.quickActions],
      enabledGroups: {
        ...config.enabledGroups,
        ...preset.enabledGroups,
      },
    })
    notify.success(t('gitAgent.presetApplied', { name }) || `Applied preset "${name}"`)
  }

  const handleResetDefaults = () => {
    setConfig({
      ...config,
      presetMode: 'standard',
      quickActions: [...CONTEXT_MENU_PRESETS.standard.quickActions],
      enabledGroups: {
        ...config.enabledGroups,
        ...CONTEXT_MENU_PRESETS.standard.enabledGroups,
      },
      disabledStashActions: [],
      disabledRollbackActions: [],
    })
    notify.success(t('gitAgent.presetReset') || 'Restored to standard mode configuration')
  }

  const handleToggleGroup = (key: keyof typeof config.enabledGroups, checked: boolean) => {
    setConfig({
      ...config,
      enabledGroups: {
        ...config.enabledGroups,
        [key]: checked,
      },
    })
  }

  const handleToggleDangerConfirm = (checked: boolean) => {
    setConfig({ ...config, dangerConfirm: checked })
  }

  const handleToggleHideUnavailable = (checked: boolean) => {
    setConfig({ ...config, hideUnavailableCapabilities: checked })
  }

  const handleToggleAgentAction = (id: string, checked: boolean) => {
    const updated = (config.agentActions || []).map((action) => (action.id === id ? { ...action, enabled: checked } : action))
    setConfig({ ...config, agentActions: updated })
  }

  const handleDeleteAgentAction = async (id: string) => {
    const action = config.agentActions.find((item) => item.id === id)
    if (!action) return
    const { label } = resolveAgentMenuActionText(action, t)
    await confirm({
      title: t('gitAgent.deleteActionConfirm', { name: label }),
      description: t('gitAgent.deleteActionHint'),
      confirmLabel: t('gitAgent.deleteAction', { name: label }),
      confirmVariant: 'fail',
      onConfirm: () => {
        setConfig({ ...config, agentActions: config.agentActions.filter((item) => item.id !== id) })
        notify.success(t('gitAgent.deleteAction', { name: label }))
      },
    })
  }

  const filteredActions = useMemo(() => {
    if (activeCategory === 'all') return quickActionCatalog
    return quickActionCatalog.filter((action) => action.category === activeCategory)
  }, [activeCategory, quickActionCatalog])

  const activePresetId = useMemo(() => {
    for (const [id, preset] of Object.entries(CONTEXT_MENU_PRESETS)) {
      if (preset.quickActions.length === currentQuickActions.length && preset.quickActions.every((act) => currentQuickActions.includes(act))) {
        return id as ContextMenuPresetId
      }
    }
    return config.presetMode || null
  }, [config.presetMode, currentQuickActions])

  return (
    <div className="flex flex-col gap-3">
      {/* 1. Quick Actions Zone */}
      <SettingsSectionCard title={t('gitAgent.menuQuickTitle')} description={t('gitAgent.menuQuickDesc')}>
        <div className="flex flex-col gap-3">
          {/* Preset switcher bar */}
          <div className="flex flex-col gap-2 rounded-lg border border-line/70 bg-panel-2/30 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink-soft flex items-center gap-1.5">
                <LuSparkles className="size-3.5 text-accent" />
                <span>{t('gitAgent.menuPresetsLabel')}</span>
              </span>
              <span className="text-[11px] text-ink-soft">{t('gitAgent.menuPinnedCount', { count: currentQuickActions.length })}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {Object.values(CONTEXT_MENU_PRESETS).map((preset) => {
                const active = activePresetId === preset.id
                const meta = getPresetMeta(t, preset.id)
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset.id)}
                    className={cn(
                      'flex flex-col gap-1 rounded-lg border p-2.5 text-left transition-all cursor-pointer select-none',
                      active
                        ? 'border-accent bg-accent/10 text-accent font-semibold shadow-2xs ring-1 ring-accent/30'
                        : 'border-line/70 bg-panel text-ink hover:border-line hover:bg-panel-2'
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-ink">{meta.name}</span>
                      {meta.badge && (
                        <Badge tone={active ? 'accent' : 'neutral'} size="mini" dot={false}>
                          {meta.badge}
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-ink-soft font-normal leading-tight line-clamp-2">{meta.desc}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Category filter tabs */}
          <div className="flex items-center gap-1 overflow-x-auto border-b border-line/60 pb-1.5 pt-0.5">
            {[
              { key: 'all' as const, label: t('gitAgent.menuCatAll', { count: quickActionCatalog.length }) },
              { key: 'branch' as const, label: t('gitAgent.menuCatBranch'), icon: LuGitBranch },
              { key: 'sync' as const, label: t('gitAgent.menuCatSync'), icon: LuRocket },
              { key: 'workspace' as const, label: t('gitAgent.menuCatWorkspace'), icon: LuPackage },
              { key: 'copy' as const, label: t('gitAgent.menuCatCopy'), icon: LuClipboardList },
            ].map((tab) => {
              const Icon = tab.icon
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveCategory(tab.key as ActionCategory)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer select-none whitespace-nowrap',
                    activeCategory === tab.key ? 'bg-accent/15 text-accent font-semibold' : 'text-ink-soft hover:bg-panel-2 hover:text-ink'
                  )}
                >
                  {Icon && <Icon className="size-3.5 shrink-0" />}
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </div>

          {/* Tool cards grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {filteredActions.map((action) => {
              const isPinned = currentQuickActions.includes(action.id)
              const Icon = action.icon
              return (
                <div
                  key={action.id}
                  onClick={() => handleToggleQuickAction(action.id, !isPinned)}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-lg border p-2.5 transition-all cursor-pointer select-none',
                    isPinned ? 'border-accent/80 bg-accent/5 shadow-2xs' : 'border-line/70 bg-panel-2/40 hover:bg-panel-2/80 hover:border-line'
                  )}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={cn(
                        'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border text-xs',
                        isPinned ? 'border-accent/40 bg-accent/15 text-accent font-semibold' : 'border-line/70 bg-panel text-ink-soft'
                      )}
                    >
                      <Icon className="size-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-ink">{action.label}</span>
                        {action.badge && (
                          <Badge tone={action.badgeTone || 'neutral'} size="mini" dot={false}>
                            {action.badge}
                          </Badge>
                        )}
                        {action.shortcut && (
                          <kbd className="inline-block rounded border border-line bg-panel px-1 py-0.2 text-[10px] font-mono text-ink-soft">{action.shortcut}</kbd>
                        )}
                      </div>
                      <p className="text-[11px] text-ink-soft leading-tight mt-1">{action.description}</p>
                    </div>
                  </div>

                  <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                    <SwitchToggle checked={isPinned} onCheckedChange={(val) => handleToggleQuickAction(action.id, val)} size="sm" aria-label={action.label} />
                  </div>
                </div>
              )
            })}
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-line/60">
            <span className="text-[11px] text-ink-soft">{t('gitAgent.menuResetHint')}</span>
            <Button variant="default" size="sm" onClick={handleResetDefaults}>
              <LuRotateCcw className="size-3.5 mr-1 text-ink-soft" />
              <span>{t('gitAgent.menuResetBtn')}</span>
            </Button>
          </div>
        </div>
      </SettingsSectionCard>

      {/* 2. Grouped / Cascading & Sidebar Stash Areas */}
      <SettingsSectionCard title={t('gitAgent.menuGroupsTitle')} description={t('gitAgent.menuGroupsDesc')}>
        <div className="flex flex-col divide-y divide-line/60">
          {groupCatalog.map((group) => {
            const isEnabled = config.enabledGroups[group.key] !== false
            const Icon = group.icon
            return (
              <div key={group.key} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div
                    className={cn(
                      'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border text-xs',
                      isEnabled ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line/70 bg-panel text-ink-soft'
                    )}
                  >
                    <Icon className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-ink">{group.label}</span>
                      <span className="rounded-full bg-panel-2 px-1.5 py-0.2 text-[10px] text-ink-soft border border-line/60">
                        {t('gitAgent.menuGroupItemsCount', { count: group.includedItems.length })}
                      </span>
                    </div>
                    <p className="text-xs text-ink-soft leading-relaxed mt-0.5">{group.summary}</p>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {group.includedItems.map((item) => (
                        <span key={item} className="inline-block rounded bg-panel px-1.5 py-0.5 text-[10px] text-ink-soft border border-line/60 font-mono">
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 pt-0.5">
                  <SwitchToggle checked={isEnabled} onCheckedChange={(val) => handleToggleGroup(group.key, val)} size="sm" aria-label={group.label} />
                </div>
              </div>
            )
          })}
        </div>
      </SettingsSectionCard>

      {/* 3. Stash Single & Multi-select Item Configuration */}
      <SettingsSectionCard title={t('gitAgent.menuStashConfigTitle')} description={t('gitAgent.menuStashConfigDesc')}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {stashActionCatalog.map((item) => {
            const groupEnabled = item.scope === 'multi' ? config.enabledGroups.stashMulti !== false : config.enabledGroups.stash !== false
            const isEnabled = !disabledStashSet.has(item.id)
            const Icon = item.icon
            return (
              <div
                key={item.id}
                onClick={() => handleToggleStashAction(item.id, !isEnabled)}
                className={cn(
                  'flex items-center justify-between gap-3 rounded-lg border p-2.5 transition-all cursor-pointer select-none',
                  !groupEnabled && 'opacity-55',
                  isEnabled ? 'border-accent/70 bg-accent/5' : 'border-line/70 bg-panel-2/40 hover:bg-panel-2/80'
                )}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={cn(
                      'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border text-xs',
                      isEnabled ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line/70 bg-panel text-ink-soft'
                    )}
                  >
                    <Icon className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cn('text-xs font-semibold', item.danger ? 'text-fail' : 'text-ink')}>{item.label}</span>
                      <Badge tone={item.scope === 'multi' ? 'warn' : 'neutral'} size="mini" dot={false}>
                        {item.scope === 'multi' ? t('gitAgent.menuStashMultiBadge') : t('gitAgent.menuStashSingleBadge')}
                      </Badge>
                      {item.shortcut && <kbd className="inline-block rounded border border-line bg-panel px-1 py-0.2 text-[10px] font-mono text-ink-soft">{item.shortcut}</kbd>}
                    </div>
                    <p className="text-[11px] text-ink-soft leading-tight mt-1">{item.description}</p>
                  </div>
                </div>
                <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  <SwitchToggle checked={isEnabled} onCheckedChange={(val) => handleToggleStashAction(item.id, val)} size="sm" aria-label={item.label} />
                </div>
              </div>
            )
          })}
        </div>
      </SettingsSectionCard>

      {/* 3b. Rollback Strategies & Defect Notes */}
      <SettingsSectionCard title={t('git.rollback.settingsTitle')} description={t('git.rollback.settingsDesc')}>
        <div className="grid grid-cols-1 gap-2.5">
          {rollbackActionCatalog.map((item) => {
            const groupEnabled = config.enabledGroups.rollback !== false
            const isEnabled = !disabledRollbackSet.has(item.id)
            const Icon = item.icon
            const defectToneClass =
              item.defectTone === 'fail'
                ? 'border-fail/30 bg-fail/8 text-fail'
                : item.defectTone === 'warn'
                  ? 'border-warn/30 bg-warn/10 text-warn'
                  : 'border-line/70 bg-panel-2 text-ink-soft'
            return (
              <div
                key={item.id}
                data-rollback-action-id={item.id}
                onClick={() => handleToggleRollbackAction(item.id, !isEnabled)}
                className={cn(
                  'flex items-start justify-between gap-3 rounded-lg border p-3 transition-all cursor-pointer select-none',
                  !groupEnabled && 'opacity-55',
                  isEnabled ? 'border-accent/70 bg-accent/5' : 'border-line/70 bg-panel-2/40 hover:bg-panel-2/80'
                )}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div
                    className={cn(
                      'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border text-xs',
                      isEnabled ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line/70 bg-panel text-ink-soft'
                    )}
                  >
                    <Icon className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-ink">{item.label}</span>
                      {item.badge ? (
                        <Badge tone={item.badgeTone || 'neutral'} size="mini" dot={false}>
                          {item.badge}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">{item.howItWorks}</p>
                    <div className={cn('mt-1.5 flex items-start gap-1.5 rounded border px-2 py-1 text-[11px] leading-snug', defectToneClass)}>
                      <LuTriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      <span>{item.defectWarning}</span>
                    </div>
                  </div>
                </div>
                <div className="shrink-0 pt-0.5" onClick={(e) => e.stopPropagation()}>
                  <SwitchToggle checked={isEnabled} onCheckedChange={(val) => handleToggleRollbackAction(item.id, val)} size="sm" aria-label={item.label} />
                </div>
              </div>
            )
          })}
        </div>
      </SettingsSectionCard>

      {/* 4. Safety & Adaptive Filtering */}
      <SettingsSectionCard title={t('gitAgent.menuSafetyTitle')} description={t('gitAgent.menuSafetyDesc')}>
        <fieldset className="divide-y divide-line/60">
          <div className="flex items-start justify-between gap-3 py-3 first:pt-0">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <span>{t('gitAgent.menuDangerConfirmTitle')}</span>
                <LuShieldAlert className="size-3.5 text-fail shrink-0" aria-hidden="true" />
              </div>
              <p className="text-xs text-ink-soft leading-relaxed mt-0.5">{t('gitAgent.menuDangerConfirmDesc')}</p>
            </div>
            <div className="shrink-0 pt-0.5">
              <SwitchToggle checked={config.dangerConfirm} onCheckedChange={handleToggleDangerConfirm} size="sm" aria-label={t('gitAgent.menuDangerConfirmTitle')} />
            </div>
          </div>

          <div className="flex items-start justify-between gap-3 py-3 last:pb-0">
            <div className="min-w-0 flex-1">
              <span className="text-xs font-semibold text-ink">{t('gitAgent.menuAdaptiveFilterTitle')}</span>
              <p className="text-xs text-ink-soft leading-relaxed mt-0.5">{t('gitAgent.menuAdaptiveFilterDesc')}</p>
            </div>
            <div className="shrink-0 pt-0.5">
              <SwitchToggle
                checked={config.hideUnavailableCapabilities}
                onCheckedChange={handleToggleHideUnavailable}
                size="sm"
                aria-label={t('gitAgent.menuAdaptiveFilterTitle')}
              />
            </div>
          </div>
        </fieldset>
      </SettingsSectionCard>

      {/* 5. Agent Custom Menu Actions */}
      <SettingsSectionCard
        title={t('gitAgent.menuActionsTitle')}
        description={t('gitAgent.menuActionsDesc')}
        titleAction={
          <Button variant="accent" size="sm" onClick={() => router.push(modeHref('/settings/menus/new'))}>
            <LuPlus className="size-3.5 mr-1" aria-hidden="true" />
            <span>{t('gitAgent.addAction')}</span>
          </Button>
        }
      >
        <ul className="divide-y divide-line">
          {(config.agentActions || []).map((action) => {
            const { label, prompt } = resolveAgentMenuActionText(action, t)
            return (
              <li key={action.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Link
                  href={modeHref(`/settings/menus/${encodeURIComponent(action.id)}`)}
                  className="group min-w-0 flex-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  aria-label={t('gitAgent.editNamedAction', { name: label })}
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink group-hover:text-accent">
                    {label}
                    <LuPencil className="size-3" aria-hidden="true" />
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-ink-soft">{action.description || prompt}</span>
                </Link>
                <Button size="mini" variant="plain" aria-label={t('gitAgent.deleteAction', { name: label })} onClick={() => handleDeleteAgentAction(action.id)}>
                  <LuTrash2 className="size-3.5" aria-hidden="true" />
                </Button>
                <SwitchToggle
                  checked={action.enabled}
                  onCheckedChange={(checked) => handleToggleAgentAction(action.id, checked)}
                  size="sm"
                  aria-label={t('gitAgent.enableAction', { name: label })}
                />
              </li>
            )
          })}
        </ul>
      </SettingsSectionCard>
    </div>
  )
}
