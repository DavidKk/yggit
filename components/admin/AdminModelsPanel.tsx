'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuCpu, LuPencil, LuPlus, LuStar } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle } from '@/components/sk'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import { AGENT_PRESETS, type AgentProviderType } from '@/lib/agent/types'
import { useModeHref } from '@/lib/git/driver'
import type { TeamLlmGatewayModelEntry } from '@/lib/team/types'

export function AdminModelsPanel() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const [models, setModels] = useState<TeamLlmGatewayModelEntry[]>([])
  const [loading, setLoading] = useState(true)

  const loadModels = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/team/proxy/admin/models')
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { models?: TeamLlmGatewayModelEntry[] } } | null
      if (body?.ok && Array.isArray(body.data?.models)) {
        setModels(body.data.models)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadModels()
  }, [loadModels])

  const syncLocalClientSnapshot = async () => {
    await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync' }),
    }).catch(() => null)
    dispatchTeamBindingUpdated()
  }

  const handleToggleEnabled = async (entry: TeamLlmGatewayModelEntry, nextEnabled: boolean) => {
    try {
      const res = await fetch('/api/team/proxy/admin/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: entry.id,
          name: entry.name,
          provider: entry.provider,
          baseUrl: entry.baseUrl,
          model: entry.model,
          purpose: entry.purpose,
          enabled: nextEnabled,
          isDefault: entry.isDefault,
          embeddingDimensions: entry.embeddingDimensions,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { models?: TeamLlmGatewayModelEntry[] } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      setModels(body.data?.models || [])
      await syncLocalClientSnapshot()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const purposeLabel = (purpose: TeamLlmGatewayModelEntry['purpose']) => {
    if (purpose === 'specialist') return t('gitAgent.teamAdminPurposeSpecialist')
    if (purpose === 'embedding') return t('gitAgent.teamAdminPurposeEmbedding')
    return t('gitAgent.teamAdminPurposeChat')
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.modelList')}
      description={t('gitAgent.teamAdminModelsDesc')}
      titleAction={
        <Button variant="accent" size="sm" type="button" data-testid="admin-add-model-btn" onClick={() => router.push(modeHref('/settings/models/new'))}>
          <LuPlus className="size-3.5" aria-hidden="true" />
          <span>{t('gitAgent.addModel')}</span>
        </Button>
      }
    >
      {!loading && models.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center">
          <LuCpu className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
          <div className="text-xs font-semibold text-ink">{t('gitAgent.teamAdminModelsEmptyTitle')}</div>
          <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamAdminModelsEmptyDesc')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
          {models.map((m) => {
            const presetName = AGENT_PRESETS[m.provider as AgentProviderType]?.name || m.provider
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-2.5 px-3 py-2">
                <button
                  type="button"
                  aria-label={t('gitAgent.editModel')}
                  onClick={() => router.push(modeHref(`/settings/models/${encodeURIComponent(m.id)}`))}
                  className="group min-w-0 flex-1 cursor-pointer text-left hover:text-accent"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="block text-xs font-semibold break-words transition-colors group-hover:text-accent">{m.name || m.model}</span>
                    <LuPencil className="size-3 shrink-0 text-ink-soft/40 transition-colors group-hover:text-accent" aria-hidden="true" />
                    <Badge tone={m.purpose === 'embedding' ? 'ok' : 'accent'} size="mini" dot={false}>
                      {purposeLabel(m.purpose)}
                    </Badge>
                    {m.embeddingDimensions ? (
                      <Badge tone="neutral" size="mini" dot={false}>
                        {m.embeddingDimensions}d
                      </Badge>
                    ) : null}
                    {m.isDefault ? (
                      <Badge tone="neutral" size="mini" dot={false}>
                        <LuStar className="mr-0.5 inline size-2.5" aria-hidden="true" />
                        {t('gitAgent.teamAdminModelDefaultBadge')}
                      </Badge>
                    ) : null}
                    {m.hasApiKey ? (
                      <Badge tone="ok" size="mini">
                        {t('gitAgent.teamAdminKeySealedBadge')}
                      </Badge>
                    ) : null}
                    {!m.enabled ? (
                      <Badge tone="warn" size="mini" dot={false}>
                        {t('gitAgent.teamAdminModelDisabledBadge')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-ink-soft">
                    {presetName} · {m.model} · {m.baseUrl}
                  </p>
                </button>

                <div className="flex shrink-0 items-center gap-2">
                  <SwitchToggle size="sm" checked={m.enabled} onCheckedChange={(next) => void handleToggleEnabled(m, next)} aria-label={m.name || m.model} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </SettingsSectionCard>
  )
}
