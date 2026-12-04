'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useEffect, useState } from 'react'
import { LuChevronRight, LuPlus, LuScrollText, LuTrash2 } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { estimatePromptTokens } from '@/lib/agent/model-context-window'
import { PRESET_COMPACT_PROMPT_ID, PRESET_STANDARD_PROMPT_ID } from '@/lib/agent/system-prompt'
import { type AgentSystemPromptRecord, deleteCustomSystemPrompt, listSystemPrompts, subscribeSystemPrompts } from '@/lib/agent/system-prompts'
import { useModeHref } from '@/lib/git/driver'

import { SettingsSectionCard } from './SettingsSectionCard'
import { SystemPromptDetailEditor } from './SystemPromptDetailEditor'

function formatCompactCount(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}K`
  }
  return String(count)
}

export function SystemPromptsSettingsSection() {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const modeHref = useModeHref()
  let router: ReturnType<typeof useRouter> | null = null
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    router = useRouter()
  } catch {
    // Graceful fallback for unit tests rendered without Next App Router
  }

  const [prompts, setPrompts] = useState<AgentSystemPromptRecord[]>(() => listSystemPrompts())
  const [inlineDetailId, setInlineDetailId] = useState<string | null>(null)

  useEffect(() => {
    setPrompts(listSystemPrompts())
    return subscribeSystemPrompts(() => {
      setPrompts(listSystemPrompts())
    })
  }, [])

  if (inlineDetailId) {
    return <SystemPromptDetailEditor promptId={inlineDetailId} onBack={() => setInlineDetailId(null)} onSelectPrompt={(id) => setInlineDetailId(id)} />
  }

  const customPrompts = prompts.filter((p) => p.kind === 'custom')
  const presets = prompts.filter((p) => p.kind === 'preset')

  const getDisplayName = (item: AgentSystemPromptRecord) => {
    if (item.id === PRESET_STANDARD_PROMPT_ID) {
      return t('gitAgent.promptsPresetStandardName') || item.name
    }
    if (item.id === PRESET_COMPACT_PROMPT_ID) {
      return t('gitAgent.promptsPresetCompactName') || item.name
    }
    return item.name
  }

  const getDisplayDescription = (item: AgentSystemPromptRecord) => {
    if (item.id === PRESET_STANDARD_PROMPT_ID) {
      return t('gitAgent.promptsPresetStandardDesc') || item.description
    }
    if (item.id === PRESET_COMPACT_PROMPT_ID) {
      return t('gitAgent.promptsPresetCompactDesc') || item.description
    }
    return item.description
  }

  const openDetail = (id: string) => {
    if (router?.push) {
      router.push(id === 'new' ? modeHref('/settings/prompts/new') : modeHref(`/settings/prompts/${encodeURIComponent(id)}`))
      return
    }
    setInlineDetailId(id)
  }

  const handleDeleteCustom = (item: AgentSystemPromptRecord) => {
    const performDelete = () => {
      deleteCustomSystemPrompt(item.id)
      setPrompts(listSystemPrompts())
      notify.success(t('gitAgent.promptsDeletedSuccess') || 'Deleted custom system prompt')
    }

    if (!confirm) {
      performDelete()
      return
    }

    void confirm({
      title: t('gitAgent.promptsDeleteConfirmTitle') || 'Delete custom system prompt?',
      description: (t('gitAgent.promptsDeleteConfirmDesc') || 'Delete "{name}"?').replace('{name}', item.name),
      confirmLabel: t('gitAgent.promptsActionDelete') || 'Delete',
      confirmVariant: 'fail',
      onConfirm: async () => {
        performDelete()
      },
    })
  }

  const renderPromptListRow = (item: AgentSystemPromptRecord) => {
    const isPreset = item.kind === 'preset'
    const displayName = getDisplayName(item)
    const displayDesc = getDisplayDescription(item)
    const chars = item.content.length
    const tokens = estimatePromptTokens([{ content: item.content }])
    const detailHref = modeHref(`/settings/prompts/${encodeURIComponent(item.id)}`)
    const statsLabel = (t('gitAgent.promptsFieldStats') || '{chars} chars · ~{tokens} tokens')
      .replace('{chars}', formatCompactCount(chars))
      .replace('{tokens}', formatCompactCount(tokens))

    return (
      <li key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-panel-2/60 transition-colors">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={detailHref}
              onClick={(event) => {
                if (!router?.push) {
                  event.preventDefault()
                  setInlineDetailId(item.id)
                }
              }}
              className="text-xs font-bold text-ink hover:text-accent hover:underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm"
            >
              {displayName}
            </Link>
            <Badge tone="neutral" size="mini">
              {statsLabel}
            </Badge>
          </div>
          {displayDesc && <p className="mt-1 text-xs leading-relaxed text-ink-soft line-clamp-1">{displayDesc}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isPreset && (
            <Button type="button" size="xs" variant="ghost" className="text-fail hover:text-fail" onClick={() => handleDeleteCustom(item)}>
              <LuTrash2 aria-hidden="true" />
              {t('gitAgent.promptsActionDelete') || 'Delete'}
            </Button>
          )}
          <Button
            type="button"
            size="mini"
            variant="ghost"
            aria-label={t('gitAgent.promptsActionView') || 'Details'}
            tooltip={t('gitAgent.promptsActionView') || 'Details'}
            onClick={() => openDetail(item.id)}
          >
            <LuChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </li>
    )
  }

  return (
    <div className="flex flex-col gap-4 max-w-4xl">
      {/* Custom System Prompts Card (Top) */}
      <SettingsSectionCard
        title={t('gitAgent.promptsCustomCardTitle') || 'Custom System Prompts'}
        description={t('gitAgent.promptsCustomCardDesc') || 'Custom instructions bound per model channel. Click a title to edit details.'}
        titleAction={
          <Button type="button" variant="accent" size="sm" onClick={() => openDetail('new')}>
            <LuPlus className="size-3.5" aria-hidden="true" />
            {t('gitAgent.promptsAddBtn') || 'New Prompt'}
          </Button>
        }
      >
        {customPrompts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-8 text-center">
            <LuScrollText className="mb-2 size-8 text-ink-soft/40" aria-hidden="true" />
            <div className="text-xs font-semibold text-ink">{t('gitAgent.promptsEmptyTitle') || 'No custom system prompts yet'}</div>
            <p className="mt-1 max-w-sm text-[11px] text-ink-soft">
              {t('gitAgent.promptsEmptyDesc') || 'Create a custom system prompt or click a preset below to view its details.'}
            </p>
          </div>
        ) : (
          <ul data-testid="custom-prompts-list" className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
            {customPrompts.map(renderPromptListRow)}
          </ul>
        )}
      </SettingsSectionCard>

      {/* Built-in Presets Card (Bottom) */}
      <SettingsSectionCard
        title={t('gitAgent.promptsPresetCardTitle') || 'Built-in Presets'}
        description={t('gitAgent.promptsPresetCardDesc') || 'Default system instructions matched by model type. Click a title to view details.'}
      >
        <ul data-testid="preset-prompts-list" className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
          {presets.map(renderPromptListRow)}
        </ul>
      </SettingsSectionCard>
    </div>
  )
}
