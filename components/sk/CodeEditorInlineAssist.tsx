'use client'

import React from 'react'
import { LuArrowUp, LuChevronDown, LuChevronUp, LuGitCompare, LuSparkles, LuSquare } from 'react-icons/lu'

import { Button } from '@/components/sk/Button'
import { Spinner } from '@/components/sk/Spinner'
import { cn } from '@/lib/utils'

export type CodeEditorInlinePhase = 'idle' | 'assist' | 'generating' | 'review'
export type CodeEditorInlinePresetAction = 'generate' | 'optimize' | 'concise'

export interface CodeEditorInlineAssistLabels {
  assistLabel?: string
  generate?: string
  optimize?: string
  concise?: string
  inputPlaceholder?: string
  submit?: string
  running?: string
  stop?: string
  reviewTitle?: string
  reject?: string
  accept?: string
}

export interface CodeEditorInlineAssistConfig {
  phase: CodeEditorInlinePhase
  instruction: string
  onInstructionChange: (next: string) => void
  candidate: string
  runningLabel?: string
  error?: string
  disabled?: boolean
  hasContent?: boolean
  onToggle: () => void
  onRunPreset: (action: CodeEditorInlinePresetAction) => void
  onSubmitCustom: () => void
  onStop: () => void
  onAccept: () => void
  onReject: () => void
  labels?: CodeEditorInlineAssistLabels
}

const DEFAULT_LABELS: Required<CodeEditorInlineAssistLabels> = {
  assistLabel: 'AI Assist',
  generate: 'Generate',
  optimize: 'Optimize',
  concise: 'Concise',
  inputPlaceholder: 'Describe what to generate or change...',
  submit: 'Run AI assist',
  running: 'Generating...',
  stop: 'Stop',
  reviewTitle: 'Review AI changes',
  reject: 'Reject',
  accept: 'Accept Changes',
}

export function resolveInlineLabels(labels?: CodeEditorInlineAssistLabels): Required<CodeEditorInlineAssistLabels> {
  return { ...DEFAULT_LABELS, ...labels }
}

/**
 * Expandable inline prompt drawer docked directly above the editor status bar inside the unified editor border.
 */
export function CodeEditorInlineAssistDrawer({ assist }: { assist: CodeEditorInlineAssistConfig }) {
  if (assist.phase !== 'assist') return null
  const labels = resolveInlineLabels(assist.labels)
  const hasContent = Boolean(assist.hasContent)

  return (
    <div data-slot="code-editor-inline-drawer" className="flex flex-col gap-2 border-t border-line bg-[var(--paper-2)]/75 px-3 py-2 dark:bg-paper/70">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <LuSparkles className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
        <button
          type="button"
          disabled={assist.disabled}
          onClick={() => assist.onRunPreset('generate')}
          className="cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium text-ink transition-colors hover:bg-accent/10 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
        >
          {labels.generate}
        </button>
        <span className="text-ink-soft/50" aria-hidden="true">
          ·
        </span>
        <button
          type="button"
          disabled={assist.disabled || !hasContent}
          onClick={() => assist.onRunPreset('optimize')}
          className="cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium text-ink transition-colors hover:bg-accent/10 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
        >
          {labels.optimize}
        </button>
        <span className="text-ink-soft/50" aria-hidden="true">
          ·
        </span>
        <button
          type="button"
          disabled={assist.disabled || !hasContent}
          onClick={() => assist.onRunPreset('concise')}
          className="cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium text-ink transition-colors hover:bg-accent/10 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
        >
          {labels.concise}
        </button>
      </div>

      <div className="flex h-8 items-center gap-1.5 rounded-md border border-line bg-panel pl-2.5 pr-1 transition-colors focus-within:border-accent">
        <input
          type="text"
          value={assist.instruction}
          disabled={assist.disabled}
          placeholder={labels.inputPlaceholder}
          onChange={(event) => assist.onInstructionChange(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              if (assist.instruction.trim() && !assist.disabled) {
                assist.onSubmitCustom()
              }
            }
          }}
          className={cn(
            'min-w-0 flex-1 appearance-none border-none bg-transparent text-xs text-ink outline-none',
            'placeholder:text-ink-soft/70 disabled:cursor-not-allowed disabled:opacity-45'
          )}
        />
        <Button
          type="button"
          size="mini"
          variant="accent"
          gradient
          disabled={assist.disabled || !assist.instruction.trim()}
          aria-label={labels.submit}
          tooltip={labels.submit}
          onClick={assist.onSubmitCustom}
        >
          <LuArrowUp className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      {assist.error ? (
        <p role="alert" className="text-[11px] text-fail">
          {assist.error}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Bottom status bar inside the unified editor frame handling all 4 inline states cleanly.
 */
export function CodeEditorStatusBar({ assist, statsText }: { assist?: CodeEditorInlineAssistConfig; statsText?: string }) {
  if (!assist && !statsText) return null
  const labels = resolveInlineLabels(assist?.labels)

  return (
    <div
      data-slot="code-editor-statusbar"
      className="flex h-8 shrink-0 items-center justify-between gap-2 border-t border-line bg-[var(--paper-2)]/55 px-2.5 text-xs dark:bg-panel/80"
    >
      {assist?.phase === 'generating' ? (
        <>
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
            <Spinner size="sm" />
            <span className="truncate">{assist.runningLabel || labels.running}</span>
          </span>
          <Button type="button" size="mini" variant="plain" aria-label={labels.stop} tooltip={labels.stop} onClick={assist.onStop}>
            <LuSquare className="size-3" aria-hidden="true" />
          </Button>
        </>
      ) : assist?.phase === 'review' ? (
        <>
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
            <LuGitCompare className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate">{labels.reviewTitle}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button type="button" size="xs" variant="plain" onClick={assist.onReject}>
              {labels.reject}
            </Button>
            <Button type="button" size="xs" variant="accent" gradient onClick={assist.onAccept}>
              {labels.accept}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex min-w-0 items-center">
            {assist ? (
              <Button
                type="button"
                size="xs"
                variant="plain"
                aria-expanded={assist.phase === 'assist'}
                disabled={assist.disabled}
                onClick={assist.onToggle}
                className="h-6 px-1.5 font-medium text-accent hover:text-accent"
              >
                <LuSparkles className="size-3.5" aria-hidden="true" />
                <span>{labels.assistLabel}</span>
                {assist.phase === 'assist' ? <LuChevronDown className="size-3" aria-hidden="true" /> : <LuChevronUp className="size-3" aria-hidden="true" />}
              </Button>
            ) : null}
          </div>
          {statsText ? <span className="ml-auto shrink-0 font-mono text-[11px] text-ink-soft">{statsText}</span> : null}
        </>
      )}
    </div>
  )
}
