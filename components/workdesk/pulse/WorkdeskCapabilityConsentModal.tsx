'use client'

import Link from 'next/link'
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuCpu, LuSettings2, LuSparkles, LuTriangleAlert, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, SegmentedNav } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import { cn } from '@/lib/utils'
import type { CapabilityMapSettings } from '@/lib/workdesk/capability-map-store'
import type { CapabilityModelGateEvaluation } from '@/lib/workdesk/capability-model-gate'

export interface WorkdeskCapabilityConsentModalProps {
  open: boolean
  gateEvaluation: CapabilityModelGateEvaluation
  currentSettings: CapabilityMapSettings
  syncing: boolean
  onClose: () => void
  onConfirmEnable: (params: { profileId: string; autoBackgroundSync: boolean }) => Promise<boolean>
  onDisable: () => void
}

/**
 * Mandatory Model Gate & Token/Quota Disclosure Modal for L1 AI Business Capability Grouping.
 * - Blocks activation when zero usable models are connected, offering a direct link to `/settings/models`.
 * - Clearly discloses model dependency and API token / subscription quota impact vs local free compute.
 * - Defaults `autoBackgroundSync` to `true` for `local_free` small models and `false` for `cloud_metered` LLMs.
 */
export function WorkdeskCapabilityConsentModal({ open, gateEvaluation, currentSettings, syncing, onClose, onConfirmEnable, onDisable }: WorkdeskCapabilityConsentModalProps) {
  const t = useT()
  const modeHref = useModeHref()
  const [mounted, setMounted] = useState(false)

  const initialProfileId = currentSettings.boundProfileId || gateEvaluation.recommendedProfileId || gateEvaluation.candidates[0]?.profileId || ''
  const [selectedProfileId, setSelectedProfileId] = useState(initialProfileId)
  const [autoSync, setAutoSync] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!open) return
    const resolvedId =
      (currentSettings.boundProfileId && gateEvaluation.candidates.some((c) => c.profileId === currentSettings.boundProfileId) && currentSettings.boundProfileId) ||
      gateEvaluation.recommendedProfileId ||
      gateEvaluation.candidates[0]?.profileId ||
      ''
    setSelectedProfileId(resolvedId)
    const candidate = gateEvaluation.candidates.find((c) => c.profileId === resolvedId)
    if (candidate?.tier === 'local_free') {
      setAutoSync(true)
    } else if (currentSettings.enabled && currentSettings.boundProfileId === resolvedId) {
      setAutoSync(currentSettings.autoBackgroundSync)
    } else {
      setAutoSync(false)
    }
  }, [currentSettings, gateEvaluation, open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  if (!open || !mounted) return null

  const isUnavailable = gateEvaluation.status === 'unavailable' || gateEvaluation.candidates.length === 0
  const selectedCandidate = gateEvaluation.candidates.find((c) => c.profileId === selectedProfileId) || gateEvaluation.candidates[0]
  const isLocalFree = selectedCandidate?.tier === 'local_free'

  const handleSelectProfile = (nextId: string) => {
    setSelectedProfileId(nextId)
    const nextCandidate = gateEvaluation.candidates.find((c) => c.profileId === nextId)
    if (nextCandidate) {
      setAutoSync(nextCandidate.tier === 'local_free')
    }
  }

  const handleConfirm = async () => {
    if (!selectedCandidate) return
    const ok = await onConfirmEnable({
      profileId: selectedCandidate.profileId,
      autoBackgroundSync: isLocalFree ? true : autoSync,
    })
    if (ok) onClose()
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-testid="workdesk-capability-consent-modal"
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-line/80 px-4 py-3">
          <div className="flex items-center gap-2">
            <LuSparkles className="size-4 shrink-0 text-accent" aria-hidden="true" />
            <h2 className="m-0 text-sm font-bold text-ink">
              {isUnavailable
                ? t('gitAgent.workdeskCapGateUnavailableTitle') || 'Model Connection Required'
                : t('gitAgent.workdeskCapConsentTitle') || 'AI Business Capability Grouping'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close') || 'Close'}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-panel-2 hover:text-ink"
          >
            <LuX className="size-4" aria-hidden="true" />
          </button>
        </div>

        {isUnavailable ? (
          /* Hard Gate: No model connected */
          <div className="flex flex-col gap-4 p-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-warn/35 bg-warn/10 p-3 text-xs leading-relaxed text-ink">
              <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
              <p className="m-0">
                {t('gitAgent.workdeskCapGateUnavailableDesc') ||
                  'AI Business Capability Grouping requires a connected model (supports browser built-in small models, local Ollama, or cloud LLMs). No usable model is currently connected.'}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="default" size="sm" onClick={onClose}>
                {t('common.cancel') || 'Cancel'}
              </Button>
              <Link href={modeHref('/settings/models')} onClick={onClose} data-testid="workdesk-capability-go-models-btn">
                <Button type="button" variant="accent" size="sm">
                  <LuSettings2 className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('gitAgent.workdeskCapGateGoSettingsBtn') || 'Models'}</span>
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          /* Explicit Opt-In & Cost/Quota Disclosure */
          <div className="flex flex-col gap-3.5 p-4">
            <p className="m-0 text-xs leading-relaxed text-ink-muted">
              {t('gitAgent.workdeskCapConsentSubtitle') ||
                'Aggregate cross-layer and cross-repository modules into unified business capabilities (lightweight 3B–8B models are sufficient).'}
            </p>

            {/* Model Profile Selector */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="workdesk-cap-model-select" className="text-xs font-semibold text-ink">
                  {t('gitAgent.workdeskCapModelSelectLabel') || 'Model for capability grouping'}
                </label>
                {selectedCandidate ? (
                  <Badge tone={isLocalFree ? 'ok' : 'warn'} size="mini" dot={false}>
                    {isLocalFree ? t('gitAgent.workdeskCapTierLocalFree') || 'Local / Free Compute' : t('gitAgent.workdeskCapTierCloudMetered') || 'Cloud / Subscription Quota'}
                  </Badge>
                ) : null}
              </div>

              <select
                id="workdesk-cap-model-select"
                data-testid="workdesk-capability-model-select"
                value={selectedCandidate?.profileId || ''}
                onChange={(e) => handleSelectProfile(e.target.value)}
                className="h-8 w-full rounded-md border border-line bg-panel-2/60 px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
              >
                {gateEvaluation.candidates.map((cand) => (
                  <option key={cand.profileId} value={cand.profileId}>
                    {cand.profileName} ({cand.model})
                  </option>
                ))}
              </select>
            </div>

            {/* Tier-Specific Cost / Token Disclosure Banner */}
            <div
              data-testid="workdesk-capability-cost-disclosure"
              className={cn(
                'flex items-start gap-2.5 rounded-lg border p-3 text-xs leading-relaxed',
                isLocalFree ? 'border-ok/30 bg-ok/[0.08] text-ink' : 'border-warn/35 bg-warn/[0.09] text-ink'
              )}
            >
              {isLocalFree ? (
                <LuCpu className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
              ) : (
                <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
              )}
              <p className="m-0">
                {isLocalFree
                  ? t('gitAgent.workdeskCapNoticeLocalFree') ||
                    'This feature uses the selected local small model on your device. It consumes local compute only and incurs zero cloud API billing or subscription token usage.'
                  : t('gitAgent.workdeskCapNoticeCloudMetered') ||
                    'This feature calls the selected cloud/subscription model (~2K–4K tokens per run), which consumes API tokens or subscription quota. Daily browsing runs locally with zero token usage.'}
              </p>
            </div>

            {/* Refresh Mode Selector: hidden for Local AI (always auto-refresh); selectable Auto vs Manual for Cloud AI */}
            {!isLocalFree ? (
              <div className="flex flex-col gap-1.5 rounded-lg border border-line/80 bg-panel-2/35 p-2.5" data-testid="workdesk-capability-refresh-mode">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">{t('gitAgent.workdeskCapRefreshModeLabel') || 'Refresh Mode'}</span>
                  <SegmentedNav<'auto' | 'manual'>
                    size="mini"
                    aria-label={t('gitAgent.workdeskCapRefreshModeLabel') || 'Refresh Mode'}
                    value={autoSync ? 'auto' : 'manual'}
                    onChange={(mode) => setAutoSync(mode === 'auto')}
                    items={[
                      {
                        id: 'manual',
                        label: t('gitAgent.workdeskCapRefreshModeManual') || 'Manual',
                        testId: 'workdesk-capability-mode-manual',
                      },
                      {
                        id: 'auto',
                        label: t('gitAgent.workdeskCapRefreshModeAuto') || 'Auto',
                        testId: 'workdesk-capability-mode-auto',
                      },
                    ]}
                  />
                </div>
                <p className="m-0 text-[11px] leading-snug text-ink-soft">
                  {autoSync
                    ? t('gitAgent.workdeskCapRefreshModeAutoDesc') || 'Automatically refreshes summaries whenever new modules or commits appear.'
                    : t('gitAgent.workdeskCapRefreshModeManualDesc') || 'Only calls the model when you click "AI Summary", preventing background token usage.'}
                </p>
              </div>
            ) : null}

            {/* Footer Actions */}
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              {currentSettings.enabled ? (
                <Button
                  type="button"
                  variant="plain"
                  size="sm"
                  data-testid="workdesk-capability-disable-btn"
                  onClick={() => {
                    onDisable()
                    onClose()
                  }}
                  className="text-fail hover:bg-fail/10"
                >
                  {t('gitAgent.workdeskCapDisableBtn') || 'Turn Off'}
                </Button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <Button type="button" variant="default" size="sm" onClick={onClose}>
                  {t('common.cancel') || 'Cancel'}
                </Button>
                <Button type="button" variant="accent" size="sm" loading={syncing} data-testid="workdesk-capability-confirm-btn" onClick={() => void handleConfirm()}>
                  <LuSparkles className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{currentSettings.enabled ? t('common.save') || 'Save' : t('gitAgent.workdeskCapConfirmEnableBtn') || 'Enable'}</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
