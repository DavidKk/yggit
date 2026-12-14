'use client'

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuArrowLeft, LuLoaderCircle, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk/Button'
import { controlDisabled, controlDisabledShell, formControlChrome } from '@/components/sk/control'
import { InputSuggestion } from '@/components/sk/InputSuggestion'
import { Tooltip } from '@/components/sk/Tooltip'
import { cn } from '@/lib/utils'

export interface AiAssistResult {
  primary: string
  suggestions?: string[]
  /** Optional informational status shown below the input after generation (e.g. heuristic fallback notice). */
  note?: string
}

export interface AiAssistedTextInputLabels {
  aiToggleTooltip?: string
  aiPromptTitle?: string
  aiPromptPlaceholder?: string
  aiPromptRequired?: string
  aiGenerateLabel?: string
  aiGeneratingLabel?: string
  backToManualLabel?: string
  shortcutHint?: string
}

export interface AiAssistedTextInputProps {
  id?: string
  value: string
  onValueChange: (nextValue: string) => void
  onGenerate: (description: string) => Promise<AiAssistResult>
  onAiModeChange?: (active: boolean) => void
  /** Changing this value resets AI mode, prompt draft, candidates, and inline notes (e.g. modal `open` flag). */
  resetKey?: string | number | boolean
  placeholder?: string
  autoFocus?: boolean
  disabled?: boolean
  invalid?: boolean
  error?: ReactNode
  warn?: ReactNode
  promptRows?: number
  allowEmptyPrompt?: boolean
  labels?: AiAssistedTextInputLabels
  className?: string
  inputClassName?: string
  'aria-label'?: string
  'data-testid'?: string
}

/**
 * Reusable single-line text input with an inline right-side toggle that expands into a multi-line
 * Agent description box. On confirmation (`Cmd/Ctrl+Enter` or Generate button), populates the primary
 * suggestion back into `<InputSuggestion filterable={false}>` so all candidates open in a non-reflowing
 * dropdown list while clicking the Agent icon re-opens the saved description draft.
 */
export function AiAssistedTextInput({
  id,
  value,
  onValueChange,
  onGenerate,
  onAiModeChange,
  resetKey,
  placeholder,
  autoFocus = false,
  disabled = false,
  invalid = false,
  error,
  warn,
  promptRows = 3,
  allowEmptyPrompt = false,
  labels,
  className,
  inputClassName,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}: AiAssistedTextInputProps) {
  const t = useT()
  const [aiMode, setAiMode] = useState(false)
  const [promptDraft, setPromptDraft] = useState('')
  const [generating, setGenerating] = useState(false)
  const [promptError, setPromptError] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [aiNote, setAiNote] = useState('')
  const [dropdownOpenKey, setDropdownOpenKey] = useState(0)

  const promptInputRef = useRef<HTMLTextAreaElement | null>(null)
  const onAiModeChangeRef = useRef(onAiModeChange)
  onAiModeChangeRef.current = onAiModeChange

  const resolvedLabels = useMemo(
    () => ({
      aiToggleTooltip: labels?.aiToggleTooltip || t('git.operations.aiInputToggleTip') || 'Generate with Agent from description',
      aiPromptTitle: labels?.aiPromptTitle || t('git.operations.aiInputPromptTitle') || 'Describe what you want Agent to name',
      aiPromptPlaceholder: labels?.aiPromptPlaceholder || t('git.operations.aiInputPromptPlaceholder') || 'Describe the goal, ticket, or context…',
      aiPromptRequired: labels?.aiPromptRequired || t('git.operations.aiInputPromptRequired') || 'Please enter a short description first',
      aiGenerateLabel: labels?.aiGenerateLabel || t('git.operations.aiInputGenerateBtn') || 'Generate',
      aiGeneratingLabel: labels?.aiGeneratingLabel || t('git.operations.aiInputGeneratingBtn') || 'Generating…',
      backToManualLabel: labels?.backToManualLabel || t('git.operations.aiInputBackManual') || 'Back to input',
      shortcutHint: labels?.shortcutHint || '⌘↵',
    }),
    [labels, t]
  )

  const suggestionOptions = useMemo(
    () =>
      suggestions.map((candidate) => ({
        value: candidate,
        label: candidate,
      })),
    [suggestions]
  )

  const updateAiMode = useCallback((next: boolean, focusTarget: 'prompt' | 'none' = 'none') => {
    setAiMode(next)
    setPromptError('')
    onAiModeChangeRef.current?.(next)
    if (focusTarget === 'prompt') {
      queueMicrotask(() => {
        promptInputRef.current?.focus()
      })
    }
  }, [])

  useEffect(() => {
    setAiMode(false)
    setPromptDraft('')
    setPromptError('')
    setSuggestions([])
    setAiNote('')
    setDropdownOpenKey(0)
    setGenerating(false)
    onAiModeChangeRef.current?.(false)
  }, [resetKey])

  const enterAiMode = useCallback(() => {
    if (disabled || generating) return
    if (!promptDraft.trim() && value.trim()) {
      setPromptDraft(value.trim())
    }
    updateAiMode(true, 'prompt')
  }, [disabled, generating, promptDraft, updateAiMode, value])

  const exitAiMode = useCallback(() => {
    if (generating) return
    updateAiMode(false)
  }, [generating, updateAiMode])

  const runGenerate = useCallback(async () => {
    if (disabled || generating) return
    const trimmed = promptDraft.trim()
    if (!allowEmptyPrompt && !trimmed) {
      setPromptError(resolvedLabels.aiPromptRequired)
      promptInputRef.current?.focus()
      return
    }
    setPromptError('')
    setGenerating(true)
    try {
      const result = await onGenerate(trimmed)
      const primary = (result.primary || '').trim()
      if (!primary) {
        setPromptError(t('git.operations.aiInputEmptyResult') || 'Agent did not return a valid suggestion')
        return
      }
      const uniqueCandidates = Array.from(new Set([primary, ...(result.suggestions || []).map((s) => s.trim()).filter(Boolean)]))
      setSuggestions(uniqueCandidates)
      setAiNote(result.note || '')
      onValueChange(primary)
      updateAiMode(false)
      setDropdownOpenKey((k) => k + 1)
    } catch (err) {
      setPromptError(err instanceof Error ? err.message : t('git.errors.operationFailed') || 'Generation failed')
    } finally {
      setGenerating(false)
    }
  }, [allowEmptyPrompt, disabled, generating, onGenerate, onValueChange, promptDraft, resolvedLabels.aiPromptRequired, t, updateAiMode])

  const hasError = Boolean(error)
  const hasWarn = !hasError && Boolean(warn)

  return (
    <div className={cn('flex w-full min-w-0 flex-col gap-1.5', className)} data-testid={dataTestId}>
      {aiMode ? (
        <div
          data-ai-prompt-panel=""
          className={cn(
            formControlChrome,
            'relative flex h-auto w-full min-w-0 flex-col p-0 focus-within:border-accent',
            promptError && 'border-fail',
            disabled && controlDisabledShell
          )}
        >
          <textarea
            ref={promptInputRef}
            rows={promptRows}
            autoFocus
            disabled={disabled || generating}
            value={promptDraft}
            placeholder={resolvedLabels.aiPromptPlaceholder}
            aria-label={resolvedLabels.aiPromptTitle}
            aria-invalid={Boolean(promptError) || undefined}
            className={cn(
              'm-0 w-full min-w-0 resize-none appearance-none border-none bg-transparent px-2.5 pt-2 pr-10 pb-1 font-inherit text-xs leading-relaxed text-ink placeholder:text-ink-soft/70 outline-none',
              controlDisabled
            )}
            onChange={(e) => {
              setPromptDraft(e.target.value)
              if (promptError) setPromptError('')
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void runGenerate()
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                exitAiMode()
              }
            }}
            onKeyUp={(e) => e.stopPropagation()}
          />

          <div className="pointer-events-none absolute top-1.5 right-2 z-10">
            <Tooltip content={resolvedLabels.backToManualLabel}>
              <button
                type="button"
                data-ai-toggle="exit"
                aria-label={resolvedLabels.backToManualLabel}
                disabled={generating}
                onClick={exitAiMode}
                className="pointer-events-auto inline-flex size-6 cursor-pointer items-center justify-center rounded bg-[var(--overlay-08)] text-ink-soft transition-colors hover:bg-[var(--overlay-14)] hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                <LuArrowLeft className="size-3.5" aria-hidden="true" />
              </button>
            </Tooltip>
          </div>

          <div className="flex min-h-7 items-center justify-between gap-2 px-2 pb-1.5">
            <span className="min-w-0 truncate text-[11px] text-fail">{promptError || ''}</span>
            <Tooltip content={`${generating ? resolvedLabels.aiGeneratingLabel : resolvedLabels.aiGenerateLabel} (${resolvedLabels.shortcutHint})`}>
              <Button type="button" size="xs" variant="accent" data-ai-generate="" disabled={disabled || generating} onClick={() => void runGenerate()}>
                {generating ? <LuLoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <LuSparkles className="size-3.5" aria-hidden="true" />}
                <span>{generating ? resolvedLabels.aiGeneratingLabel : resolvedLabels.aiGenerateLabel}</span>
              </Button>
            </Tooltip>
          </div>
        </div>
      ) : (
        <>
          <InputSuggestion
            id={id}
            autoFocus={autoFocus}
            disabled={disabled}
            invalid={invalid || hasError}
            value={value}
            options={suggestionOptions}
            filterable={false}
            allowCustom={false}
            hideDropdown={suggestionOptions.length === 0}
            autoOpenKey={dropdownOpenKey}
            placeholder={placeholder}
            aria-label={ariaLabel}
            className={inputClassName}
            onChange={onValueChange}
            action={{
              icon: <LuSparkles className="size-3.5" aria-hidden="true" />,
              title: resolvedLabels.aiToggleTooltip,
              ariaLabel: resolvedLabels.aiToggleTooltip,
              dataAiToggle: 'enter',
              tone: 'accent',
              tinted: true,
              onClick: enterAiMode,
            }}
          />

          {hasError ? <span className="text-xs text-fail">{error}</span> : hasWarn ? <span className="text-xs text-warn">{warn}</span> : null}

          {aiNote ? <p className="m-0 text-[11px] text-ink-soft">{aiNote}</p> : null}
        </>
      )}
    </div>
  )
}
