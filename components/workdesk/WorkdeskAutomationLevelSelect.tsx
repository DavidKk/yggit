'use client'

import React, { useState } from 'react'
import { LuBot, LuShieldAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal, Select, type SelectOption } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { getWorkdeskAutomationSpec, requiresHighRiskConfirmation, type WorkdeskAutoLevel } from '@/lib/workdesk/automation-policy'
import { PROGRAM_CARD_I18N_MAP } from '@/lib/workdesk/program-tasks'

import { useWorkdeskAutomation } from './useWorkdeskAutomation'

interface Props {
  taskId: string
  kind?: 'program' | 'watch'
  compact?: boolean
  hideWhenLocked?: boolean
  className?: string
}

const CONTROL_WIDTH_CLASS = 'w-[6.75rem]'

/** Compact per-task custom Select supporting L1/L2 batch & L3/Agent high-risk automation with confirmation. */
export function WorkdeskAutomationLevelSelect({ taskId, kind = 'program', compact = false, className }: Props) {
  const t = useT()
  const { getLevel, setLevel, isSupported, getAllowedLevels, isWatchEnabled, setWatchEnabled } = useWorkdeskAutomation()
  const [confirmMode, setConfirmMode] = useState<'watch' | 'high_risk' | null>(null)
  const heightClass = compact ? 'h-6' : 'h-7'

  if (kind === 'watch') {
    const watchEnabled = isWatchEnabled(taskId)
    const manualTrigger = t('workdesk.automation.levelOff' as MessageKey) || 'Manual'
    const autoTrigger = t('workdesk.automation.levelWatchAuto' as MessageKey) || 'Auto'
    const watchOptions: SelectOption[] = [
      {
        value: 'off',
        triggerLabel: manualTrigger,
        label: t('workdesk.automation.optionOff' as MessageKey) || 'Manual · Prompt & review only',
      },
      {
        value: 'auto',
        triggerLabel: autoTrigger,
        label: t('workdesk.automation.optionWatchAuto' as MessageKey) || 'Auto · Trigger Yggi on match',
      },
      {
        value: '__watch_no_tier__',
        label: t('workdesk.automation.optionWatchNoTier' as MessageKey) || 'No L1-L3 tiers · Confirm required',
        disabled: true,
        divider: true,
      },
    ]
    const watchTooltip = t('workdesk.automation.watchSelectorTooltip' as MessageKey) || 'Custom watch rules cannot pre-classify L1-L3 tiers; enabling auto requires confirmation'

    return (
      <>
        <Select
          size="mini"
          panelWidth="content"
          data-testid={`workdesk-auto-select-${taskId}`}
          aria-label={t('workdesk.automation.selectorAriaLabel' as MessageKey) || 'Automation level'}
          tooltip={watchTooltip}
          value={watchEnabled ? 'auto' : 'off'}
          options={watchOptions}
          onChange={(next) => {
            if (next === 'off') {
              setWatchEnabled(taskId, false)
            } else if (next === 'auto' && !watchEnabled) {
              setConfirmMode('watch')
            }
          }}
          leadingIcon={<LuBot className="size-3 shrink-0" aria-hidden="true" />}
          className={cn('shrink-0', CONTROL_WIDTH_CLASS, className)}
          triggerClassName={cn(
            heightClass,
            'gap-1 px-2 text-[11px] font-medium',
            watchEnabled ? 'border-accent/50 bg-accent/10 text-accent hover:enabled:border-accent/70' : 'text-ink-soft hover:text-ink'
          )}
        />
        <Modal
          open={confirmMode === 'watch'}
          onClose={() => setConfirmMode(null)}
          title={t('workdesk.automation.watchConfirmTitle' as MessageKey) || 'Enable Watch Rule Automation?'}
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button type="button" size="sm" variant="default" onClick={() => setConfirmMode(null)} data-testid={`workdesk-watch-auto-cancel-${taskId}`}>
                {t('common.cancel') || 'Cancel'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="accent"
                data-modal-initial="confirm"
                data-testid={`workdesk-watch-auto-confirm-${taskId}`}
                onClick={() => {
                  setWatchEnabled(taskId, true)
                  setConfirmMode(null)
                }}
              >
                {t('workdesk.automation.watchConfirmEnableBtn' as MessageKey) || 'Confirm & Enable'}
              </Button>
            </div>
          }
        >
          <div className="flex items-start gap-2.5 text-xs leading-relaxed text-ink-soft">
            <LuShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
            <p className="m-0">{t('workdesk.automation.watchConfirmDesc' as MessageKey)}</p>
          </div>
        </Modal>
      </>
    )
  }

  if (!isSupported(taskId)) return null
  const level = getLevel(taskId)
  const allowedLevels = getAllowedLevels(taskId)
  const hasBatchSpec = Boolean(getWorkdeskAutomationSpec(taskId))
  const i18nKey = PROGRAM_CARD_I18N_MAP[taskId]
  const resolvedTitle = (i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : '') || taskId

  const optionMetaByLevel: Record<WorkdeskAutoLevel, { triggerLabel: string; label: string; divider?: boolean }> = {
    off: {
      triggerLabel: t('workdesk.automation.levelOff' as MessageKey) || 'Manual',
      label: t('workdesk.automation.optionOff' as MessageKey) || 'Manual · Prompt & review only',
    },
    safe_only: {
      triggerLabel: t('workdesk.automation.levelSafeOnly' as MessageKey) || 'Auto·L1',
      label: t('workdesk.automation.optionSafeOnly' as MessageKey) || 'Auto · L1 Safe',
    },
    safe_and_warn: {
      triggerLabel: t('workdesk.automation.levelSafeAndWarn' as MessageKey) || 'Auto·L1-L2',
      label: t('workdesk.automation.optionSafeAndWarn' as MessageKey) || 'Auto · L1-L2',
    },
    all: {
      triggerLabel: t('workdesk.automation.levelAll' as MessageKey) || 'Auto·L1-L3',
      label: hasBatchSpec
        ? t('workdesk.automation.optionAllTiered' as MessageKey) || 'Auto · L1-L3 (incl. high-risk via Yggi · Confirm)'
        : t('workdesk.automation.optionAllAgent' as MessageKey) || 'Auto · L1-L3 (Full Yggi Agent · Confirm)',
      divider: true,
    },
  }
  const options: SelectOption[] = allowedLevels.map((opt) => ({
    value: opt,
    triggerLabel: optionMetaByLevel[opt].triggerLabel,
    label: optionMetaByLevel[opt].label,
    divider: optionMetaByLevel[opt].divider,
  }))
  const activeTooltip = t('workdesk.automation.selectorTooltip' as MessageKey) || 'Select automation level (L3/high-risk via Yggi Agent requires confirmation)'
  const isArmed = level !== 'off'
  const isHighRiskArmed = level === 'all'

  return (
    <>
      <Select
        size="mini"
        panelWidth="content"
        data-testid={`workdesk-auto-select-${taskId}`}
        aria-label={t('workdesk.automation.selectorAriaLabel' as MessageKey) || 'Automation level'}
        tooltip={activeTooltip}
        value={level}
        options={options}
        onChange={(next) => {
          if (next !== 'off' && next !== 'safe_only' && next !== 'safe_and_warn' && next !== 'all') return
          if (requiresHighRiskConfirmation(next) && level !== 'all') {
            setConfirmMode('high_risk')
            return
          }
          setLevel(taskId, next)
        }}
        leadingIcon={<LuBot className="size-3 shrink-0" aria-hidden="true" />}
        className={cn('shrink-0', CONTROL_WIDTH_CLASS, className)}
        triggerClassName={cn(
          heightClass,
          'gap-1 px-2 text-[11px] font-medium',
          isHighRiskArmed
            ? 'border-warn/60 bg-warn/10 text-warn hover:enabled:border-warn/80'
            : isArmed
              ? 'border-accent/50 bg-accent/10 text-accent hover:enabled:border-accent/70'
              : 'text-ink-soft hover:text-ink'
        )}
      />
      <Modal
        open={confirmMode === 'high_risk'}
        onClose={() => setConfirmMode(null)}
        title={t('workdesk.automation.highRiskConfirmTitle' as MessageKey) || 'Enable High-Risk Automation?'}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" size="sm" variant="default" onClick={() => setConfirmMode(null)} data-testid={`workdesk-high-risk-auto-cancel-${taskId}`}>
              {t('common.cancel') || 'Cancel'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="warn"
              data-modal-initial="confirm"
              data-testid={`workdesk-high-risk-auto-confirm-${taskId}`}
              onClick={() => {
                setLevel(taskId, 'all')
                setConfirmMode(null)
              }}
            >
              {t('workdesk.automation.highRiskConfirmEnableBtn' as MessageKey) || 'Acknowledge Risk & Enable'}
            </Button>
          </div>
        }
      >
        <div className="flex items-start gap-2.5 text-xs leading-relaxed text-ink-soft">
          <LuShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
          <p className="m-0">{t('workdesk.automation.highRiskConfirmDesc' as MessageKey, { title: resolvedTitle })}</p>
        </div>
      </Modal>
    </>
  )
}
