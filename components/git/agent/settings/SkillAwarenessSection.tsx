'use client'

import React from 'react'
import { LuRadar } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, SwitchToggle, TextInput } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'
import type { AwarenessEventKind, SkillAwarenessConfig, SkillAwarenessStats } from '@/lib/skills/types'
import { cn } from '@/lib/utils'

interface SkillAwarenessSectionProps {
  awareness?: SkillAwarenessConfig
  stats?: SkillAwarenessStats
  onChange: (next: SkillAwarenessConfig | undefined) => void
}

function parseCsvList(raw: string): string[] | undefined {
  const arr = raw
    .split(/[,，]/)
    .map((v) => v.trim())
    .filter(Boolean)
  return arr.length > 0 ? arr : undefined
}

const EVENT_OPTIONS: Array<{ value: AwarenessEventKind; labelKey: string; fallback: string }> = [
  { value: 'revisit', labelKey: 'workdesk.awareness.eventRevisit', fallback: 'Revisit' },
  { value: 'rewrite', labelKey: 'workdesk.awareness.eventRewrite', fallback: 'Rewrite' },
  { value: 'sync', labelKey: 'workdesk.awareness.eventSync', fallback: 'Sync' },
]

export function SkillAwarenessSection({ awareness, stats, onChange }: SkillAwarenessSectionProps) {
  const t = useT()

  const reposValue = awareness?.scope?.repos?.join(', ') || ''
  const branchesValue = awareness?.scope?.branches?.join(', ') || ''
  const selectedEvents = awareness?.scope?.events || []
  const priorityValue = String(awareness?.priority ?? 0)
  const alwaysInclude = Boolean(awareness?.alwaysInclude)

  const update = (patch: Partial<SkillAwarenessConfig> & { scopePatch?: Partial<NonNullable<SkillAwarenessConfig['scope']>> }) => {
    const nextScope = {
      ...awareness?.scope,
      ...patch.scopePatch,
    }
    const cleanScope =
      nextScope.repos?.length || nextScope.branches?.length || nextScope.events?.length
        ? {
            ...(nextScope.repos?.length ? { repos: nextScope.repos } : {}),
            ...(nextScope.branches?.length ? { branches: nextScope.branches } : {}),
            ...(nextScope.events?.length ? { events: nextScope.events } : {}),
          }
        : undefined

    const next: SkillAwarenessConfig = {
      alwaysInclude: patch.alwaysInclude !== undefined ? patch.alwaysInclude : alwaysInclude,
      priority: patch.priority !== undefined ? patch.priority : (awareness?.priority ?? 0),
      ...(cleanScope ? { scope: cleanScope } : {}),
    }

    if (!next.alwaysInclude && !next.priority && !next.scope) {
      onChange(undefined)
      return
    }
    onChange(next)
  }

  const toggleEvent = (ev: AwarenessEventKind) => {
    const exists = selectedEvents.includes(ev)
    const nextEvents = exists ? selectedEvents.filter((item) => item !== ev) : [...selectedEvents, ev]
    update({ scopePatch: { events: nextEvents.length > 0 ? nextEvents : undefined } })
  }

  return (
    <div className="rounded-xl border border-line/70 bg-paper-2/40 p-3.5 space-y-3" data-testid="skill-awareness-section">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <LuRadar className="size-3.5 text-accent" aria-hidden="true" />
            <span>{t('workdesk.awareness.sectionTitle' as MessageKey) || 'Proactive Awareness & Recall Scope'}</span>
          </div>
          <p className="text-[11px] text-ink-soft">{t('workdesk.awareness.sectionDesc' as MessageKey)}</p>
        </div>

        {stats && stats.invocationCount > 0 && (
          <div className="flex items-center gap-1.5">
            <Badge tone="neutral" size="mini">
              {t('workdesk.awareness.statsSummary' as MessageKey, {
                invocations: stats.invocationCount,
                hits: stats.hitCount,
              })}
            </Badge>
            {stats.feedback && (
              <Badge tone={stats.feedback === 'effective' ? 'info' : 'warn'} size="mini">
                {stats.feedback === 'effective' ? t('workdesk.awareness.feedbackEffective' as MessageKey) : t('workdesk.awareness.feedbackIneffective' as MessageKey)}
              </Badge>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border border-line/50 bg-panel px-3 py-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-ink">{t('workdesk.awareness.alwaysIncludeLabel' as MessageKey) || 'Always include in delta briefings'}</div>
          <div className="text-[11px] text-ink-soft">{t('workdesk.awareness.alwaysIncludeHint' as MessageKey)}</div>
        </div>
        <SwitchToggle
          checked={alwaysInclude}
          size="sm"
          onCheckedChange={(checked) => update({ alwaysInclude: checked })}
          aria-label={t('workdesk.awareness.alwaysIncludeLabel' as MessageKey) || 'Always include'}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-ink-soft">{t('workdesk.awareness.reposLabel' as MessageKey)}</label>
          <TextInput fullWidth value={reposValue} onChange={(e) => update({ scopePatch: { repos: parseCsvList(e.target.value) } })} placeholder="checkout-*, admin" />
        </div>
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-ink-soft">{t('workdesk.awareness.branchesLabel' as MessageKey)}</label>
          <TextInput fullWidth value={branchesValue} onChange={(e) => update({ scopePatch: { branches: parseCsvList(e.target.value) } })} placeholder="release/*, feat/*" />
        </div>
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-ink-soft">{t('workdesk.awareness.priorityLabel' as MessageKey)}</label>
          <TextInput
            fullWidth
            type="number"
            min={0}
            max={10}
            value={priorityValue}
            onChange={(e) => {
              const num = Number.parseInt(e.target.value, 10)
              update({ priority: Number.isFinite(num) ? Math.min(10, Math.max(0, num)) : 0 })
            }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-ink-soft">{t('workdesk.awareness.eventsLabel' as MessageKey)}:</span>
        {EVENT_OPTIONS.map((opt) => {
          const active = selectedEvents.includes(opt.value)
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => toggleEvent(opt.value)}
              className={cn(
                'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                active ? 'border-accent/50 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft hover:text-ink'
              )}
            >
              {t(opt.labelKey as MessageKey) || opt.fallback}
            </button>
          )
        })}
      </div>
    </div>
  )
}
