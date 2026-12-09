'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuArrowLeft, LuSave, LuTrash2 } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, CodeEditor, Form, FormActions, FormField, TextInput } from '@/components/sk'
import { estimatePromptTokens } from '@/lib/agent/model-context-window'
import { PRESET_COMPACT_PROMPT_ID, PRESET_STANDARD_PROMPT_ID } from '@/lib/agent/system-prompt'
import {
  type AgentSystemPromptRecord,
  createCustomSystemPrompt,
  deleteCustomSystemPrompt,
  getSystemPromptById,
  subscribeSystemPrompts,
  updateSystemPrompt,
} from '@/lib/agent/system-prompts'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'

import { SettingsSectionCard } from './SettingsSectionCard'
import { useInlinePromptAssist } from './useInlinePromptAssist'
import { usePromptEditorWebMcp } from './usePromptEditorWebMcp'

interface SystemPromptDetailEditorProps {
  promptId: string
  onBack?: () => void
  onSelectPrompt?: (id: string) => void
}

function formatCompactCount(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}K`
  }
  return String(count)
}

export function SystemPromptDetailEditor({ promptId, onBack, onSelectPrompt }: SystemPromptDetailEditorProps) {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const modeHref = useModeHref()
  let router: ReturnType<typeof useRouter> | null = null
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    router = useRouter()
  } catch {
    // Allow isolated rendering in unit tests without Next router context
  }

  const isNew = promptId === 'new'
  const [record, setRecord] = useState<AgentSystemPromptRecord | undefined>(() => (isNew ? undefined : getSystemPromptById(promptId)))
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [content, setContent] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const syncRecord = () => {
      if (isNew) {
        setRecord(undefined)
        setName('')
        setDescription('')
        setContent('')
        setError('')
        return
      }
      const found = getSystemPromptById(promptId)
      setRecord(found)
      if (found) {
        const displayName =
          found.id === PRESET_STANDARD_PROMPT_ID
            ? t('gitAgent.promptsPresetStandardName') || found.name
            : found.id === PRESET_COMPACT_PROMPT_ID
              ? t('gitAgent.promptsPresetCompactName') || found.name
              : found.name
        const displayDesc =
          found.id === PRESET_STANDARD_PROMPT_ID
            ? t('gitAgent.promptsPresetStandardDesc') || found.description
            : found.id === PRESET_COMPACT_PROMPT_ID
              ? t('gitAgent.promptsPresetCompactDesc') || found.description
              : found.description
        setName(displayName)
        setDescription(displayDesc)
        setContent(found.content)
      }
      setError('')
    }

    syncRecord()
    return subscribeSystemPrompts(syncRecord)
  }, [isNew, promptId, t])

  const isPreset = Boolean(record && record.kind === 'preset')
  const editorMode: 'new' | 'edit' | 'preset_readonly' = isPreset ? 'preset_readonly' : isNew ? 'new' : 'edit'

  const handleWebMcpDraftUpdate = useCallback(
    (patch: { name?: string; description?: string; content?: string }) => {
      if (isPreset) return
      if (patch.name !== undefined) setName(patch.name)
      if (patch.description !== undefined) setDescription(patch.description)
      if (patch.content !== undefined) setContent(patch.content)
      setError('')
    },
    [isPreset]
  )

  usePromptEditorWebMcp({
    enabled: isNew || Boolean(record),
    scopeKey: promptId,
    mode: editorMode,
    promptId,
    name,
    description,
    content,
    onUpdateDraft: handleWebMcpDraftUpdate,
  })

  const inlineAssist = useInlinePromptAssist({
    promptId,
    name,
    description,
    content,
    onApplyContent: (next) => {
      setContent(next)
      if (error) setError('')
    },
  })

  const navigateBack = () => {
    if (onBack) {
      onBack()
      return
    }
    router?.replace(modeHref('/settings/prompts'))
  }

  const navigateToPrompt = (id: string) => {
    if (onSelectPrompt) {
      onSelectPrompt(id)
      return
    }
    router?.replace(modeHref(`/settings/prompts/${encodeURIComponent(id)}`))
  }

  if (!isNew && !record) {
    return (
      <div className="max-w-4xl">
        <SettingsSectionCard
          title={t('gitAgent.promptsModalEditTitle') || 'System Prompt Details'}
          description={t('gitAgent.promptsDetailNotFound') || 'System prompt not found or has been removed.'}
        >
          <div className="flex justify-start">
            <Button type="button" variant="default" onClick={navigateBack} data-testid="prompt-detail-back-to-list-btn">
              <LuArrowLeft aria-hidden="true" />
              {t('workdesk.customTasks.backToListBtn' as MessageKey) || t('gitAgent.backToModels') || 'Back to List'}
            </Button>
          </div>
        </SettingsSectionCard>
      </div>
    )
  }

  const trimmedContent = content.trim()
  const charCount = trimmedContent.length
  const tokenEstimate = trimmedContent ? estimatePromptTokens([{ content: trimmedContent }]) : 0
  const statsText = (t('gitAgent.promptsFieldStats') || '{chars} chars · ~{tokens} tokens')
    .replace('{chars}', formatCompactCount(charCount))
    .replace('{tokens}', formatCompactCount(tokenEstimate))

  const handleDelete = () => {
    if (!record || record.kind !== 'custom') return
    const performDelete = () => {
      deleteCustomSystemPrompt(record.id)
      notify.success(t('gitAgent.promptsDeletedSuccess') || 'Deleted custom system prompt')
      navigateBack()
    }
    if (!confirm) {
      performDelete()
      return
    }
    void confirm({
      title: t('gitAgent.promptsDeleteConfirmTitle') || 'Delete custom system prompt?',
      description: (t('gitAgent.promptsDeleteConfirmDesc') || 'Delete "{name}"?').replace('{name}', record.name),
      confirmLabel: t('gitAgent.promptsActionDelete') || 'Delete',
      confirmVariant: 'fail',
      onConfirm: async () => {
        performDelete()
      },
    })
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (isPreset) return
    if (!name.trim() || !trimmedContent) {
      setError(t('gitAgent.requiredFields') || 'Please enter both name and system prompt instructions.')
      return
    }
    if (isNew) {
      const created = createCustomSystemPrompt({
        name: name.trim(),
        description: description.trim(),
        content: trimmedContent,
      })
      notify.success(t('gitAgent.promptsCreatedSuccess') || 'Created custom system prompt')
      navigateToPrompt(created.id)
    } else if (record) {
      updateSystemPrompt(record.id, {
        name: name.trim(),
        description: description.trim(),
        content: trimmedContent,
      })
      notify.success(t('gitAgent.promptsSavedSuccess') || 'System prompt saved')
    }
  }

  if (isPreset && record) {
    return (
      <div className="max-w-4xl flex flex-col gap-4">
        <SettingsSectionCard title={name} description={description}>
          <div data-testid="preset-prompt-readonly-content">
            <CodeEditor
              value={record.content}
              readOnly
              copyable
              clearable={false}
              editorLabel={t('gitAgent.promptsEditorLabel') || 'Prompt'}
              languageLabel="Markdown"
              statsText={statsText}
              copyLabel={t('common.copy') || 'Copy'}
              copiedLabel={t('common.copied') || 'Copied'}
              className="h-[clamp(340px,48vh,540px)]"
            />
          </div>

          <FormActions className="justify-start">
            <Button type="button" variant="default" onClick={navigateBack} data-testid="prompt-detail-back-to-list-btn">
              <LuArrowLeft aria-hidden="true" />
              {t('workdesk.customTasks.backToListBtn' as MessageKey) || t('gitAgent.backToModels') || 'Back to List'}
            </Button>
          </FormActions>
        </SettingsSectionCard>
      </div>
    )
  }

  return (
    <div className="max-w-4xl">
      <form id="system-prompt-detail-form" onSubmit={handleSubmit}>
        <SettingsSectionCard
          title={isNew ? t('gitAgent.promptsModalCreateTitle') || 'New Custom System Prompt' : name || t('gitAgent.promptsModalEditTitle') || 'Edit Custom System Prompt'}
          description={isNew ? t('gitAgent.promptsCustomCardDesc') || 'Create a custom system prompt.' : t('gitAgent.promptsDetailEditDesc') || 'Edit prompt details and content.'}
        >
          <Form as="div" layout="vertical">
            <FormField layout="vertical" htmlFor="prompt-editor-name" label={t('gitAgent.promptsFieldName') || 'Prompt Name'}>
              <TextInput
                id="prompt-editor-name"
                className="w-full"
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  if (error) setError('')
                }}
                placeholder={t('gitAgent.promptsFieldNamePlaceholder') || 'e.g. Concise Reviewer'}
              />
            </FormField>

            <FormField
              layout="vertical"
              htmlFor="prompt-editor-desc"
              label={t('gitAgent.promptsFieldDesc') || 'Description'}
              optionalLabel={t('gitAgent.promptsOptionalTag') || 'Optional'}
            >
              <TextInput
                id="prompt-editor-desc"
                className="w-full"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t('gitAgent.promptsFieldDescPlaceholder') || 'Optional note describing when to bind this prompt...'}
              />
            </FormField>

            <FormField layout="vertical" labelId="prompt-editor-content-label" label={t('gitAgent.promptsFieldContent') || 'System Prompt'}>
              <CodeEditor
                id="prompt-editor-content"
                value={content}
                onChange={(next) => {
                  setContent(next)
                  if (error) setError('')
                }}
                editorLabel={t('gitAgent.promptsEditorLabel') || 'Prompt'}
                languageLabel="Markdown"
                statsText={statsText}
                copyable
                clearable
                copyLabel={t('common.copy') || 'Copy'}
                copiedLabel={t('common.copied') || 'Copied'}
                clearLabel={t('common.clear') || 'Clear'}
                className="h-[clamp(340px,46vh,540px)]"
                placeholder={t('gitAgent.promptsFieldContentPlaceholder') || 'Enter system prompt instructions...'}
                inlineAssist={inlineAssist}
              />
            </FormField>

            {error && (
              <p role="alert" className="text-xs text-fail">
                {error}
              </p>
            )}

            <FormActions>
              <div className="flex items-center gap-2">
                <Button type="button" variant="default" onClick={navigateBack} data-testid="prompt-detail-back-to-list-btn">
                  <LuArrowLeft aria-hidden="true" />
                  {t('workdesk.customTasks.backToListBtn' as MessageKey) || t('gitAgent.backToModels') || 'Back to List'}
                </Button>
                {!isNew && record && (
                  <Button type="button" variant="ghost" className="text-fail hover:text-fail" onClick={handleDelete}>
                    <LuTrash2 aria-hidden="true" />
                    {t('gitAgent.promptsActionDelete') || 'Delete'}
                  </Button>
                )}
              </div>

              <Button type="submit" variant="accent" gradient>
                <LuSave aria-hidden="true" />
                {t('common.save')}
              </Button>
            </FormActions>
          </Form>
        </SettingsSectionCard>
      </form>
    </div>
  )
}
