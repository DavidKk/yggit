'use client'

import React from 'react'
import { LuLock, LuRotateCcw, LuShieldAlert, LuShieldCheck, LuShieldOff, LuTerminal } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { useAgent } from '@/lib/agent/agent-context'
import { type AgentPermissionMode, DEFAULT_AGENT_PERMISSION_MODE } from '@/lib/agent/permissions'
import { cn } from '@/lib/utils'

import { SettingsSectionCard } from './SettingsSectionCard'

export function PermissionsSettingsSection() {
  const t = useT()
  const notify = useNotification()
  const { permissionMode, setPermissionMode } = useAgent()

  const handleSelect = (mode: AgentPermissionMode) => {
    setPermissionMode(mode)
    const label = mode === 'ask_all' ? t('gitAgent.permissionsModeAskAll') : mode === 'skip_all' ? t('gitAgent.permissionsModeSkipAll') : t('gitAgent.permissionsModeAskDangerous')
    notify.success(`${t('gitAgent.permissionsSectionTitle')} · ${label}`)
  }

  const options: Array<{
    mode: AgentPermissionMode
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

  const matrixRows: Array<{
    id: string
    label: string
    outcome: 'ask' | 'auto' | 'blocked'
  }> = [
    {
      id: 'readonly',
      label: t('gitAgent.permissionsRiskReadonly'),
      outcome: permissionMode === 'ask_all' ? 'ask' : 'auto',
    },
    {
      id: 'write',
      label: t('gitAgent.permissionsRiskWrite'),
      outcome: permissionMode === 'skip_all' ? 'auto' : 'ask',
    },
    {
      id: 'destructive',
      label: t('gitAgent.permissionsRiskDestructive'),
      outcome: permissionMode === 'skip_all' ? 'auto' : 'ask',
    },
    {
      id: 'blocked',
      label: t('gitAgent.permissionsRiskBlocked'),
      outcome: 'blocked',
    },
  ]

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={t('gitAgent.permissionsSectionTitle')}
        description={t('gitAgent.permissionsSectionDesc')}
        titleAction={
          <Button type="button" variant="default" size="sm" disabled={permissionMode === DEFAULT_AGENT_PERMISSION_MODE} onClick={() => handleSelect(DEFAULT_AGENT_PERMISSION_MODE)}>
            <LuRotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.menuResetBtn')}</span>
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-line/70 bg-panel-2/60 px-3 py-2 text-xs text-ink-soft">
            <LuTerminal className="size-4 shrink-0 text-accent" aria-hidden="true" />
            <span>{t('gitAgent.permissionsGlobalScopeHint')}</span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {options.map((item) => {
              const selected = permissionMode === item.mode
              const Icon = item.icon
              return (
                <button
                  key={item.mode}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelect(item.mode)}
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

          {permissionMode === 'skip_all' && (
            <div className="flex items-start gap-2 rounded-lg border border-fail/35 bg-fail/10 px-3 py-2.5 text-xs text-fail">
              <LuShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="leading-relaxed">{t('gitAgent.permissionsSkipAllWarning')}</span>
            </div>
          )}
        </div>
      </SettingsSectionCard>

      <SettingsSectionCard title={t('gitAgent.permissionsMatrixTitle')} description={t('gitAgent.permissionsMatrixDesc')}>
        <div className="flex flex-col divide-y divide-line/60">
          {matrixRows.map((row) => {
            const badgeTone = row.outcome === 'blocked' ? 'fail' : row.outcome === 'ask' ? 'warn' : 'ok'
            const badgeText =
              row.outcome === 'blocked' ? t('gitAgent.permissionsActionBlocked') : row.outcome === 'ask' ? t('gitAgent.permissionsActionAsk') : t('gitAgent.permissionsActionAuto')
            return (
              <div key={row.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs">
                <span className="text-ink min-w-0">{row.label}</span>
                <Badge tone={badgeTone}>{badgeText}</Badge>
              </div>
            )
          })}
        </div>
        <p className="mt-3 rounded-lg border border-line/60 bg-panel-2/50 px-3 py-2 text-[11px] leading-relaxed text-ink-soft">{t('gitAgent.permissionsLocalFallbackNote')}</p>
      </SettingsSectionCard>
    </div>
  )
}
