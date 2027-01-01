'use client'

import React, { useRef } from 'react'
import { LuSparkles } from 'react-icons/lu'

import { Spinner, TextInput, Tooltip } from '@/components/sk'
import { cn } from '@/lib/utils'

import { CustomScrollTextarea } from './CustomScrollTextarea'

export interface GitMessageComposerFieldsProps {
  summary: string
  onSummaryChange: (value: string) => void
  summaryPlaceholder: string
  summaryId?: string
  summaryTestId?: string
  summaryRef?: React.RefObject<HTMLInputElement | null>
  summaryAriaKeyshortcuts?: string
  /** Optional character limit countdown (e.g. 72 for git commit summaries). Omit to hide countdown. */
  maxSummaryLengthHint?: number

  description: string
  onDescriptionChange: (value: string) => void
  descriptionPlaceholder: string
  descriptionId?: string
  descriptionTestId?: string
  descriptionRef?: React.RefObject<HTMLTextAreaElement | null>

  onAiCompose?: () => void
  aiComposing?: boolean
  aiComposeDisabled?: boolean
  aiComposeTooltip?: string
  aiComposeTestId?: string
  aiComposeAriaKeyshortcuts?: string

  onSubmitShortcut?: () => void | Promise<void>
  expandToFill?: boolean
  minRows?: number
  maxRows?: number
  maxHeightClassName?: string
  /** Move horizontal/vertical padding onto inner rows so the divider and scrollbar sit flush against a bordered card edge. */
  flushEdge?: boolean
  className?: string
}

/**
 * Shared integrated Title + Divider + CustomScrollTextarea composer used across
 * the Git Commit box and Quick MR / PR creation modal (no native browser resize handle).
 */
export function GitMessageComposerFields({
  summary,
  onSummaryChange,
  summaryPlaceholder,
  summaryId,
  summaryTestId,
  summaryRef,
  summaryAriaKeyshortcuts,
  maxSummaryLengthHint,
  description,
  onDescriptionChange,
  descriptionPlaceholder,
  descriptionId,
  descriptionTestId,
  descriptionRef,
  onAiCompose,
  aiComposing = false,
  aiComposeDisabled = false,
  aiComposeTooltip,
  aiComposeTestId,
  aiComposeAriaKeyshortcuts,
  onSubmitShortcut,
  expandToFill = false,
  minRows = 3,
  maxRows = 6,
  maxHeightClassName = 'max-h-[140px]',
  flushEdge = false,
  className,
}: GitMessageComposerFieldsProps) {
  const internalDescRef = useRef<HTMLTextAreaElement | null>(null)
  const effectiveDescRef = descriptionRef ?? internalDescRef
  const hasCounter = typeof maxSummaryLengthHint === 'number'
  const hasRightControls = hasCounter || Boolean(onAiCompose)

  return (
    <div className={cn('flex flex-col', flushEdge ? 'gap-0' : 'gap-1.5', expandToFill && 'flex-1 min-h-0', className)}>
      <div className={cn('relative flex items-center', flushEdge && 'px-2.5 py-2')}>
        <TextInput
          ref={summaryRef}
          id={summaryId}
          data-testid={summaryTestId}
          unstyled
          type="text"
          value={summary}
          aria-keyshortcuts={summaryAriaKeyshortcuts}
          placeholder={summaryPlaceholder}
          onChange={(e) => onSummaryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault()
              effectiveDescRef.current?.focus()
            }
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onSubmitShortcut) {
              e.preventDefault()
              void onSubmitShortcut()
            }
          }}
          className={cn(
            'w-full bg-transparent text-xs font-medium text-ink placeholder:font-normal placeholder:text-ink-soft/60 focus:outline-none',
            hasCounter && onAiCompose ? 'pr-14' : hasRightControls ? 'pr-7' : ''
          )}
        />
        {hasRightControls ? (
          <div className={cn('absolute flex items-center gap-1.5', flushEdge ? 'right-2.5' : 'right-0')}>
            {hasCounter ? (
              <span className={cn('text-[10px] tabular-nums select-none', summary.length > maxSummaryLengthHint ? 'text-warn font-semibold' : 'text-ink-soft/70')}>
                {maxSummaryLengthHint - summary.length}
              </span>
            ) : null}
            {onAiCompose ? (
              <Tooltip content={aiComposeTooltip || 'Generate with AI'}>
                <button
                  type="button"
                  tabIndex={-1}
                  data-testid={aiComposeTestId}
                  aria-label={aiComposeTooltip || 'Generate with AI'}
                  aria-keyshortcuts={aiComposeAriaKeyshortcuts}
                  disabled={aiComposing || aiComposeDisabled}
                  onClick={onAiCompose}
                  className={cn(
                    'flex size-5 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-accent/15 hover:text-accent transition-colors disabled:opacity-50',
                    aiComposing ? 'disabled:cursor-wait' : 'disabled:cursor-not-allowed'
                  )}
                >
                  {aiComposing ? <Spinner className="size-3 text-accent" /> : <LuSparkles className="size-3" />}
                </button>
              </Tooltip>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className={cn('h-px w-full bg-line/60', !flushEdge && 'my-0.5')} />

      <CustomScrollTextarea
        ref={effectiveDescRef}
        id={descriptionId}
        data-testid={descriptionTestId}
        rows={expandToFill ? undefined : Math.min(maxRows, Math.max(minRows, description ? description.split('\n').length : minRows))}
        value={description}
        placeholder={descriptionPlaceholder}
        onChange={(e) => onDescriptionChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onSubmitShortcut) {
            e.preventDefault()
            void onSubmitShortcut()
          }
        }}
        wrapperClassName={expandToFill ? 'flex-1 min-h-[56px]' : 'shrink-0'}
        className={cn(
          'resize-none bg-transparent text-xs text-ink placeholder:text-ink-soft/60 focus:outline-none min-h-[56px]',
          flushEdge && 'py-2 pl-2.5 pr-3',
          expandToFill ? 'h-full' : maxHeightClassName
        )}
      />
    </div>
  )
}
