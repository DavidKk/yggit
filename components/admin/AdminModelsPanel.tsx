'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { LuCpu, LuPlus, LuStar, LuTrash2 } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Select } from '@/components/sk'
import { FORM_CONTROL_H, formControlChrome } from '@/components/sk/control'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import type { TeamLlmGatewayModelEntry } from '@/lib/team/types'
import { cn } from '@/lib/utils'

export function AdminModelsPanel() {
  const t = useT()
  const notify = useNotification()
  const [models, setModels] = useState<TeamLlmGatewayModelEntry[]>([])
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1')
  const [modelId, setModelId] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [purpose, setPurpose] = useState<'chat' | 'specialist' | 'embedding'>('chat')
  const [embeddingDim, setEmbeddingDim] = useState('1536')
  const [isDefault, setIsDefault] = useState(true)
  const [busy, setBusy] = useState(false)

  const loadModels = useCallback(async () => {
    const res = await fetch('/api/team/proxy/admin/models')
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { models?: TeamLlmGatewayModelEntry[] } } | null
    if (body?.ok && Array.isArray(body.data?.models)) {
      setModels(body.data.models)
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!modelId.trim() || busy) return
    setBusy(true)
    try {
      const res = await fetch('/api/team/proxy/admin/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || modelId.trim(),
          provider: 'openai',
          baseUrl: baseUrl.trim() || 'https://api.openai.com/v1',
          model: modelId.trim(),
          purpose,
          apiKey: apiKey.trim() || undefined,
          isDefault,
          ...(purpose === 'embedding' ? { embeddingDimensions: Number(embeddingDim) || 1536 } : {}),
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { models?: TeamLlmGatewayModelEntry[] } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      setModels(body.data?.models || [])
      setName('')
      setModelId('')
      setApiKey('')
      await syncLocalClientSnapshot()
      notify.success(t('gitAgent.teamAdminSavedModelToast') || 'Saved Team LLM / Embedding model')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/team/proxy/admin/models?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { models?: TeamLlmGatewayModelEntry[] } } | null
    if (body?.ok) {
      setModels(body.data?.models || [])
      await syncLocalClientSnapshot()
    }
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamAdminNavModels') || 'AI & Vector Gateway'}
      description={t('gitAgent.teamAdminModelsDesc') || 'Configure unified team Chat, Specialist, and /v1/embeddings Vector models.'}
    >
      <div className="flex flex-col gap-3.5 text-xs">
        <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Select
              value={purpose}
              options={[
                { value: 'chat', label: 'Chat / Composer LLM' },
                { value: 'specialist', label: 'Conflict & MR Specialist LLM' },
                { value: 'embedding', label: 'pgvector Embedding (/v1/embeddings)' },
              ]}
              onChange={(v) => setPurpose(v as 'chat' | 'specialist' | 'embedding')}
            />
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Display Name (e.g. Team Claude / BGE-M3)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
            />
            <input
              type="text"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              placeholder="Model ID (e.g. gpt-4.1 / text-embedding-3-small)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="Base URL (https://api.openai.com/v1)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Upstream API Key (AES-256-GCM sealed on server)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
            {purpose === 'embedding' ? (
              <Select
                value={embeddingDim}
                options={[
                  { value: '768', label: '768 dims (nomic / bge-base)' },
                  { value: '1024', label: '1024 dims (bge-m3)' },
                  { value: '1536', label: '1536 dims (text-embedding-3-small)' },
                  { value: '3072', label: '3072 dims (text-embedding-3-large)' },
                ]}
                onChange={setEmbeddingDim}
              />
            ) : (
              <label className="inline-flex items-center gap-2 px-2 text-xs text-ink cursor-pointer">
                <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                <span>Set as default for {purpose}</span>
              </label>
            )}
          </div>

          <div className="flex justify-end">
            <Button variant="accent" size="sm" type="submit" data-testid="admin-add-model-btn" disabled={busy || !modelId.trim()}>
              <LuPlus className="size-3.5 mr-1" aria-hidden="true" />
              <span>Save Team Model</span>
            </Button>
          </div>
        </form>

        {models.length > 0 ? (
          <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
            {models.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <LuCpu className="size-3.5 text-accent shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-ink">{m.name}</span>
                  <code className="font-mono text-[11px] text-ink-soft">{m.model}</code>
                  <Badge tone={m.purpose === 'embedding' ? 'ok' : 'accent'}>{m.purpose}</Badge>
                  {m.embeddingDimensions ? <Badge tone="neutral">{m.embeddingDimensions}d</Badge> : null}
                  {m.isDefault ? (
                    <Badge tone="neutral">
                      <LuStar className="size-2.5 mr-0.5 inline" />
                      default
                    </Badge>
                  ) : null}
                  {m.hasApiKey ? <Badge tone="ok">Key Sealed</Badge> : null}
                </div>
                <Button variant="neutral" size="xs" type="button" onClick={() => void handleDelete(m.id)}>
                  <LuTrash2 className="size-3 text-danger" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </SettingsSectionCard>
  )
}
