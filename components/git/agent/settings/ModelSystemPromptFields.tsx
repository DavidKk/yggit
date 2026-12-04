'use client'

import Link from 'next/link'
import React, { useEffect, useMemo, useState } from 'react'
import { LuSlidersHorizontal } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { FormField, Select, type SelectOption, SwitchToggle } from '@/components/sk'
import { isSmallModelConfig } from '@/lib/agent/model-context-window'
import { PRESET_COMPACT_PROMPT_ID, PRESET_STANDARD_PROMPT_ID } from '@/lib/agent/system-prompt'
import { type AgentSystemPromptRecord, isPresetSystemPromptId, listSystemPrompts, subscribeSystemPrompts } from '@/lib/agent/system-prompts'
import type { EphemeralAgentConfig } from '@/lib/agent/types'
import { useModeHref } from '@/lib/git/driver'

interface ModelSystemPromptFieldsProps {
  config: EphemeralAgentConfig
  onUpdateConfig: (patch: Partial<EphemeralAgentConfig>) => void
}

export function ModelSystemPromptFields({ config, onUpdateConfig }: ModelSystemPromptFieldsProps) {
  const t = useT()
  const modeHref = useModeHref()
  const [prompts, setPrompts] = useState<AgentSystemPromptRecord[]>(() => listSystemPrompts())

  useEffect(() => {
    setPrompts(listSystemPrompts())
    return subscribeSystemPrompts(() => {
      setPrompts(listSystemPrompts())
    })
  }, [])

  const isAutoSmall = useMemo(() => isSmallModelConfig({ ...config, isSmallModel: false }), [config])
  const effectiveSmallModel = Boolean(config.isSmallModel) || isAutoSmall
  const defaultPresetId = effectiveSmallModel ? PRESET_COMPACT_PROMPT_ID : PRESET_STANDARD_PROMPT_ID
  const storedPromptId = config.systemPromptId?.trim()
  const hasStoredPrompt = Boolean(storedPromptId && storedPromptId !== 'auto' && prompts.some((p) => p.id === storedPromptId))
  const selectedPromptId = hasStoredPrompt ? storedPromptId! : defaultPresetId

  const promptOptions: SelectOption[] = useMemo(() => {
    const presetTag = t('gitAgent.promptsBadgePreset') || 'Preset'
    const labelFor = (item: AgentSystemPromptRecord) => {
      const baseName =
        item.id === PRESET_STANDARD_PROMPT_ID
          ? t('gitAgent.promptsPresetStandardName') || item.name
          : item.id === PRESET_COMPACT_PROMPT_ID
            ? t('gitAgent.promptsPresetCompactName') || item.name
            : item.name
      return item.kind === 'preset' ? `${baseName} (${presetTag})` : baseName
    }

    const presets = prompts.filter((p) => p.kind === 'preset')
    const custom = prompts.filter((p) => p.kind === 'custom')
    return [...presets, ...custom].map((item) => ({
      value: item.id,
      label: labelFor(item),
    }))
  }, [prompts, t])

  const handleToggleSmallModel = (checked: boolean) => {
    const currentId = config.systemPromptId?.trim()
    // Automatically track the tier's preset unless user pinned a custom prompt
    if (!currentId || currentId === 'auto' || isPresetSystemPromptId(currentId)) {
      onUpdateConfig({ isSmallModel: checked, systemPromptId: undefined })
      return
    }
    onUpdateConfig({ isSmallModel: checked })
  }

  return (
    <>
      <FormField
        layout="horizontal"
        label={t('gitAgent.modelSmallLabel') || 'Small Model Profile'}
        labelId="agent-model-small-label"
        description={t('gitAgent.modelSmallDesc') || 'Use the compact prompt and budget preset by default.'}
        controlAlign="end"
      >
        <SwitchToggle
          id="agent-model-small-toggle"
          size="sm"
          checked={effectiveSmallModel}
          disabled={isAutoSmall}
          aria-labelledby="agent-model-small-label"
          onCheckedChange={handleToggleSmallModel}
        />
      </FormField>

      <FormField
        layout="horizontal"
        label={t('gitAgent.modelPromptLabel') || 'System Prompt'}
        labelId="agent-model-system-prompt-label"
        labelExtra={
          <Link
            href={modeHref('/settings/prompts')}
            className="inline-flex items-center gap-1 rounded px-1 py-0 text-[11px] leading-none font-medium text-accent hover:bg-accent/10 transition-colors"
          >
            <LuSlidersHorizontal className="size-3" aria-hidden="true" />
            <span>{t('gitAgent.modelPromptManageLink') || 'Manage'}</span>
          </Link>
        }
        description={t('gitAgent.modelPromptDesc') || 'Auto-matched by model size, or pick a prompt below.'}
      >
        <Select
          id="agent-model-system-prompt"
          className="w-full"
          aria-label={t('gitAgent.modelPromptLabel') || 'System Prompt'}
          value={selectedPromptId}
          options={promptOptions}
          onChange={(value) => onUpdateConfig({ systemPromptId: value === defaultPresetId ? undefined : value })}
        />
      </FormField>
    </>
  )
}
