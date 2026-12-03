'use client'

import React, { useState } from 'react'
import { LuCheck, LuShieldAlert, LuShieldCheck, LuTerminal, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Spinner } from '@/components/sk'
import { useAgent } from '@/lib/agent/agent-context'
import { cn } from '@/lib/utils'

interface Props {
  compact?: boolean
  className?: string
}

export function AgentApprovalBanner({ compact = false, className }: Props) {
  const t = useT()
  const { pendingApproval, resolvePendingApproval } = useAgent()
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null)

  if (!pendingApproval) return null

  const isDestructive = pendingApproval.risk === 'destructive'
  const isReadonly = pendingApproval.risk === 'readonly'
  const riskLabel = isDestructive ? t('gitAgent.approvalRiskDestructive') : isReadonly ? t('gitAgent.approvalRiskReadonly') : t('gitAgent.approvalRiskWrite')
  const steps = pendingApproval.steps && pendingApproval.steps.length > 1 ? pendingApproval.steps : null
  const askCount = steps ? steps.filter((step) => step.decision === 'ask').length : 1

  const handleDecision = async (approved: boolean) => {
    if (submitting) return
    setSubmitting(approved ? 'approve' : 'deny')
    try {
      await resolvePendingApproval(approved)
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <div
      role="alertdialog"
      aria-label={t('gitAgent.approvalTitle')}
      className={cn(
        'flex flex-col gap-2 rounded-xl border p-3 text-xs shadow-xs',
        isDestructive ? 'border-fail/40 bg-fail/10' : 'border-warn/40 bg-warn/10',
        compact && 'p-2.5',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-ink">
          {isDestructive ? (
            <LuShieldAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
          ) : (
            <LuShieldCheck className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
          )}
          <span>{t('gitAgent.approvalTitle')}</span>
        </div>
        <div className="flex items-center gap-1">
          {pendingApproval.scope && (
            <Badge tone={pendingApproval.scope === 'remote' ? 'warn' : 'neutral'}>
              {pendingApproval.scope === 'remote' ? t('gitAgent.approvalScopeRemote') : t('gitAgent.approvalScopeLocal')}
            </Badge>
          )}
          <Badge tone={isDestructive ? 'fail' : isReadonly ? 'accent' : 'warn'}>{riskLabel}</Badge>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-ink-soft">{steps ? t('gitAgent.approvalBatchSummary', { count: steps.length, askCount }) : pendingApproval.summary}</p>

      {steps ? (
        <ol className="flex flex-col gap-1.5 rounded-md border border-line/70 bg-panel p-2">
          {steps.map((step, idx) => {
            const stepRiskTone = step.risk === 'destructive' ? 'fail' : step.risk === 'readonly' ? 'accent' : 'warn'
            const isAskStep = step.decision === 'ask'
            return (
              <li
                key={`${step.tool}-${idx}`}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-1.5 rounded border px-2 py-1 text-[11px]',
                  isAskStep ? 'border-warn/50 bg-warn/10' : 'border-line/50 bg-panel-2/60'
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-ink break-all">
                  <span className="font-semibold text-accent">{idx + 1}.</span>
                  <span className="truncate">{step.commandPreview}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Badge tone={step.scope === 'remote' ? 'warn' : 'neutral'}>
                    {step.scope === 'remote' ? t('gitAgent.approvalScopeRemote') : t('gitAgent.approvalScopeLocal')}
                  </Badge>
                  <Badge tone={stepRiskTone}>{isAskStep ? t('gitAgent.approvalRuleAskBadge') : t('gitAgent.approvalRuleAutoBadge')}</Badge>
                </div>
              </li>
            )
          })}
        </ol>
      ) : (
        <div className="flex items-start gap-1.5 rounded-md border border-line/70 bg-panel px-2.5 py-1.5 font-mono text-[11px] text-ink break-all">
          <LuTerminal className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span>{pendingApproval.commandPreview}</span>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-0.5">
        <Button type="button" size="sm" variant="default" disabled={submitting !== null} onClick={() => void handleDecision(false)}>
          {submitting === 'deny' ? <Spinner className="size-3" /> : <LuX className="size-3.5" aria-hidden="true" />}
          <span>{t('gitAgent.approvalDeny')}</span>
        </Button>
        <Button type="button" size="sm" variant={isDestructive ? 'fail' : 'accent'} disabled={submitting !== null} onClick={() => void handleDecision(true)}>
          {submitting === 'approve' ? <Spinner className="size-3" /> : <LuCheck className="size-3.5" aria-hidden="true" />}
          <span>{t('gitAgent.approvalApprove')}</span>
        </Button>
      </div>
    </div>
  )
}
