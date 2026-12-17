'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuArrowLeft, LuSave, LuTrash2 } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import {
  ApiKeyInput,
  Button,
  Combobox,
  Form,
  FormActions,
  FormField,
  FormSection,
  resolveApiKeySaveAction,
  Select,
  type SelectOption,
  SwitchToggle,
  TextInput,
} from '@/components/sk'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import { AGENT_PRESETS, type AgentProviderType, OPENAPI_ENDPOINT_SUGGESTIONS } from '@/lib/agent/types'
import { useModeHref } from '@/lib/git/driver'
import type { TeamLlmGatewayModelEntry } from '@/lib/team/types'

/**
 * Browser-resident and personal laptop CLI providers cannot run inside the headless Team Server gateway.
 */
const EXCLUDED_TEAM_PROVIDERS = new Set<AgentProviderType>(['browser-ai', 'browser-local', 'claude-cli', 'codex-cli', 'antigravity-cli', 'cursor-cli', 'gemini-cli'])

const EMBEDDING_MODEL_SUGGESTIONS: SelectOption[] = [
  { value: 'text-embedding-3-small', label: 'text-embedding-3-small (OpenAI · 1536d)' },
  { value: 'text-embedding-3-large', label: 'text-embedding-3-large (OpenAI · 3072d)' },
  { value: 'BAAI/bge-m3', label: 'BAAI/bge-m3 (Multilingual · 1024d)' },
  { value: 'nomic-embed-text', label: 'nomic-embed-text (Ollama · 768d)' },
]

interface Props {
  modelId: string
}

export function AdminModelChannelEditor({ modelId }: Props) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const isNew = modelId === 'new'

  const [loading, setLoading] = useState(!isNew)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)

  const [purpose, setPurpose] = useState<'chat' | 'specialist' | 'embedding'>('chat')
  const [provider, setProvider] = useState<AgentProviderType>('openai')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState(AGENT_PRESETS.openai.baseUrl)
  const [model, setModel] = useState(AGENT_PRESETS.openai.defaultModel)
  const [embeddingDim, setEmbeddingDim] = useState('1536')
  const [isDefault, setIsDefault] = useState(true)
  const [enabled, setEnabled] = useState(true)

  const [hasSavedApiKey, setHasSavedApiKey] = useState(false)
  const [keyUnlocked, setKeyUnlocked] = useState(isNew)
  const [keyDraft, setKeyDraft] = useState('')

  const providerOptions: SelectOption[] = useMemo(
    () =>
      (Object.keys(AGENT_PRESETS) as AgentProviderType[])
        .filter((key) => !EXCLUDED_TEAM_PROVIDERS.has(key))
        .map((key) => ({
          value: key,
          label: AGENT_PRESETS[key].name,
        })),
    []
  )

  const baseUrlOptions: SelectOption[] = useMemo(
    () =>
      OPENAPI_ENDPOINT_SUGGESTIONS.map((item) => ({
        value: item.baseUrl,
        label: `${item.label} — ${item.baseUrl}`,
      })),
    []
  )

  const modelOptions: SelectOption[] = useMemo(() => {
    if (purpose === 'embedding') return EMBEDDING_MODEL_SUGGESTIONS
    const preset = AGENT_PRESETS[provider]
    return (preset?.models || []).map((m) => ({
      value: m.id,
      label: `${m.name} (${m.id})`,
    }))
  }, [provider, purpose])

  const loadExisting = useCallback(async () => {
    if (isNew) return
    setNotFound(false)
    setLoading(true)
    try {
      const res = await fetch('/api/team/proxy/admin/models')
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { models?: TeamLlmGatewayModelEntry[] } } | null
      const found = body?.data?.models?.find((m) => m.id === modelId)
      if (!found) {
        setNotFound(true)
        return
      }
      setPurpose(found.purpose)
      const validProvider =
        (found.provider as AgentProviderType) in AGENT_PRESETS && !EXCLUDED_TEAM_PROVIDERS.has(found.provider as AgentProviderType) ? (found.provider as AgentProviderType) : 'byop'
      setProvider(validProvider)
      setName(found.name)
      setBaseUrl(found.baseUrl)
      setModel(found.model)
      setEmbeddingDim(String(found.embeddingDimensions || 1536))
      setIsDefault(Boolean(found.isDefault))
      setEnabled(found.enabled)
      setHasSavedApiKey(found.hasApiKey)
      setKeyUnlocked(!found.hasApiKey)
      setKeyDraft('')
    } finally {
      setLoading(false)
    }
  }, [isNew, modelId])

  useEffect(() => {
    void loadExisting()
  }, [loadExisting])

  const syncLocalClientSnapshot = async () => {
    await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync' }),
    }).catch(() => null)
    dispatchTeamBindingUpdated()
  }

  const handleBack = () => {
    router.replace(modeHref('/settings/models'))
  }

  const handleProviderChange = (nextVal: string) => {
    const nextProvider = nextVal as AgentProviderType
    setProvider(nextProvider)
    const preset = AGENT_PRESETS[nextProvider]
    if (preset) {
      setBaseUrl(preset.baseUrl)
      if (purpose !== 'embedding') {
        setModel(preset.defaultModel)
      }
    }
  }

  const handlePurposeChange = (nextVal: string) => {
    const nextPurpose = nextVal as 'chat' | 'specialist' | 'embedding'
    setPurpose(nextPurpose)
    if (nextPurpose === 'embedding' && (!model.trim() || model === AGENT_PRESETS[provider]?.defaultModel)) {
      setModel('text-embedding-3-small')
    } else if (nextPurpose !== 'embedding' && model === 'text-embedding-3-small') {
      setModel(AGENT_PRESETS[provider]?.defaultModel || 'gpt-4o-mini')
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!model.trim() || !baseUrl.trim() || saving) return
    setSaving(true)
    try {
      const keyAction = resolveApiKeySaveAction({ unlocked: keyUnlocked, value: keyDraft })
      const res = await fetch('/api/team/proxy/admin/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: isNew ? '' : modelId,
          name: name.trim() || model.trim(),
          provider,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          purpose,
          enabled,
          isDefault,
          ...(purpose === 'embedding' ? { embeddingDimensions: Number(embeddingDim) || 1536 } : {}),
          ...(keyAction.kind === 'set' ? { apiKey: keyAction.token } : {}),
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      await syncLocalClientSnapshot()
      notify.success(t('gitAgent.teamAdminSavedModelToast'))
      handleBack()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = () => {
    if (isNew) return
    const performDelete = async () => {
      const res = await fetch(`/api/team/proxy/admin/models?id=${encodeURIComponent(modelId)}`, { method: 'DELETE' })
      if (!res.ok) {
        notify.error(`HTTP ${res.status}`)
        return
      }
      await syncLocalClientSnapshot()
      notify.success(t('gitAgent.modelDeletedSuccess'))
      handleBack()
    }

    if (!confirm) {
      void performDelete()
      return
    }
    void confirm({
      title: t('gitAgent.teamAdminModelDeleteConfirmTitle', { name: name || model || modelId }),
      description: t('gitAgent.teamAdminModelDeleteConfirmDesc'),
      confirmLabel: t('gitAgent.modelDeleteBtn') || t('common.remove'),
      confirmVariant: 'fail',
      onConfirm: performDelete,
    })
  }

  if (loading) {
    return <div className="rounded-lg border border-line bg-panel p-6 text-xs text-ink-soft">{t('common.loading') || '…'}</div>
  }

  if (notFound) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamAdminNavModels')} description={t('gitAgent.modelNotFoundDesc')}>
        <FormActions>
          <Button type="button" onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
        </FormActions>
      </SettingsSectionCard>
    )
  }

  return (
    <SettingsSectionCard
      title={isNew ? t('gitAgent.teamAdminModelNewTitle') : t('gitAgent.teamAdminModelEditTitle', { name: name || model })}
      description={isNew ? t('gitAgent.teamAdminModelNewDesc') : t('gitAgent.teamAdminModelEditDesc')}
    >
      <Form layout="horizontal" onSubmit={(e) => void handleSave(e)}>
        <FormSection divided>
          <FormField layout="horizontal" label={t('gitAgent.teamAdminModelFieldPurpose')} description={t('gitAgent.teamAdminModelFieldPurposeDesc')}>
            <Select
              value={purpose}
              options={[
                { value: 'chat', label: t('gitAgent.teamAdminPurposeChat') || 'Chat / Composer LLM' },
                { value: 'specialist', label: t('gitAgent.teamAdminPurposeSpecialist') || 'Conflict & MR Specialist LLM' },
                { value: 'embedding', label: t('gitAgent.teamAdminPurposeEmbedding') || 'pgvector Embedding (/v1/embeddings)' },
              ]}
              onChange={handlePurposeChange}
            />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.teamAdminModelFieldProvider')} description={t('gitAgent.teamAdminModelFieldProviderDesc')}>
            <Select value={provider} options={providerOptions} onChange={handleProviderChange} />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.teamAdminModelFieldName')} description={t('gitAgent.teamAdminModelFieldNameDesc')}>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder={t('gitAgent.teamAdminModelDisplayNamePlaceholder')} />
          </FormField>

          <FormField layout="horizontal" required label={t('gitAgent.teamAdminModelFieldBaseUrl')} description={t('gitAgent.endpointDesc')}>
            <Combobox value={baseUrl} options={baseUrlOptions} onChange={setBaseUrl} placeholder={t('gitAgent.teamAdminModelBaseUrlPlaceholder')} />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.teamAdminModelFieldApiKey')} description={t('gitAgent.teamAdminModelFieldApiKeyDesc')}>
            <ApiKeyInput
              configured={hasSavedApiKey}
              value={keyDraft}
              onChange={setKeyDraft}
              unlocked={keyUnlocked}
              onUnlockedChange={setKeyUnlocked}
              placeholder={t('gitAgent.teamAdminModelApiKeyPlaceholder')}
            />
          </FormField>

          <FormField layout="horizontal" required label={t('gitAgent.teamAdminModelFieldModelId')} description={t('gitAgent.teamAdminModelFieldModelIdDesc')}>
            <Combobox value={model} options={modelOptions} onChange={setModel} placeholder={t('gitAgent.teamAdminModelIdPlaceholder')} />
          </FormField>

          {purpose === 'embedding' ? (
            <FormField layout="horizontal" label={t('gitAgent.teamAdminModelFieldDimensions')} description={t('gitAgent.teamAdminModelFieldDimensionsDesc')}>
              <Select
                value={embeddingDim}
                options={[
                  { value: '768', label: '768 (nomic / bge-base)' },
                  { value: '1024', label: '1024 (bge-m3)' },
                  { value: '1536', label: '1536 (text-embedding-3-small)' },
                  { value: '3072', label: '3072 (text-embedding-3-large)' },
                ]}
                onChange={setEmbeddingDim}
              />
            </FormField>
          ) : null}

          <FormField layout="horizontal" controlAlign="end" label={t('gitAgent.teamAdminModelSetDefaultLabel')} description={t('gitAgent.teamAdminModelSetDefaultDesc')}>
            <SwitchToggle size="sm" checked={isDefault} onCheckedChange={setIsDefault} />
          </FormField>

          <FormField layout="horizontal" controlAlign="end" label={t('gitAgent.teamAdminEnableBtn')} description={t('gitAgent.teamAdminModelEnabledDesc')}>
            <SwitchToggle size="sm" checked={enabled} onCheckedChange={setEnabled} />
          </FormField>
        </FormSection>

        <FormActions>
          <Button type="button" disabled={saving} onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
          <div className="flex items-center gap-2">
            {!isNew ? (
              <Button variant="outline-fail" type="button" disabled={saving} onClick={handleDelete}>
                <LuTrash2 className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.modelDeleteBtn') || t('common.remove')}</span>
              </Button>
            ) : null}
            <Button variant="accent" type="submit" loading={saving} disabled={!model.trim() || !baseUrl.trim()}>
              <LuSave className="size-3.5" aria-hidden="true" />
              <span>{t('common.save')}</span>
            </Button>
          </div>
        </FormActions>
      </Form>
    </SettingsSectionCard>
  )
}
