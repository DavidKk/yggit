'use client'

import React, { forwardRef, type ReactNode, useCallback, useId, useRef, useState } from 'react'
import { LuX } from 'react-icons/lu'

import { controlDisabled, controlDisabledShell, formControlChrome } from '@/components/sk/control'
import { FormMessageDropdown } from '@/components/sk/FormMessageDropdown'
import { cn } from '@/lib/utils'

export interface TagInputProps {
  value: string[]
  onChange: (tags: string[]) => void
  /** Optional controlled draft value for autocomplete integrations. */
  draft?: string
  onDraftChange?: (draft: string) => void
  /** Non-removable tags displayed ahead of editable `value` tags (e.g. auto-detected Git identities). */
  lockedTags?: string[]
  /** Optional formatter mapping stored tag tokens to user-facing labels. */
  formatTagLabel?: (tag: string) => string
  /** Optional clear-all button rendered inline at the right end of the input box. */
  clearable?: boolean
  onClear?: () => void
  clearLabel?: string
  clearTestId?: string
  placeholder?: string
  addPlaceholder?: string
  commitOnSpace?: boolean
  commitOnBlur?: boolean
  compact?: boolean
  disabled?: boolean
  invalid?: boolean
  error?: ReactNode
  warn?: ReactNode
  className?: string
  id?: string
  inputTestId?: string
  'aria-label'?: string
  maxTags?: number
  multiline?: boolean
  rows?: number
  onFocus?: () => void
  onBlur?: () => void
}

/**
 * Public TagInput component for calm, keyboard-friendly multi-item entry.
 * Supports:
 * - Enter / Comma separation
 * - Backspace deletion of the last item
 * - Multi-item paste (comma or newline separated)
 * - Auto-commit on blur
 * - Clickable removal buttons for each tag
 * - Optional multiline / multi-row default height
 */
export const TagInput = forwardRef<HTMLInputElement, TagInputProps>(function TagInput(
  {
    value = [],
    onChange,
    draft,
    onDraftChange,
    lockedTags = [],
    formatTagLabel,
    clearable = false,
    onClear,
    clearLabel = 'Clear',
    clearTestId,
    placeholder = '输入内容后按 Enter 添加...',
    addPlaceholder = '+ 添加...',
    commitOnSpace = false,
    commitOnBlur = true,
    compact = false,
    disabled = false,
    invalid = false,
    error,
    warn,
    className,
    id,
    inputTestId,
    'aria-label': ariaLabel,
    maxTags,
    multiline = false,
    rows,
    onFocus,
    onBlur,
  },
  forwardedRef
) {
  const resolvedInvalid = invalid || Boolean(error)
  const resolvedWarn = !resolvedInvalid && Boolean(warn)
  const generatedId = useId()
  const inputId = id || generatedId
  const internalInputRef = useRef<HTMLInputElement>(null)
  const inputRef = (forwardedRef as React.RefObject<HTMLInputElement>) || internalInputRef

  const [internalDraft, setInternalDraft] = useState('')
  const inputValue = draft !== undefined ? draft : internalDraft

  const isMultiline = multiline || (typeof rows === 'number' && rows > 1)
  const multilineHeightClass = rows ? (rows >= 5 ? 'min-h-36' : rows === 4 ? 'min-h-32' : rows === 3 ? 'min-h-24' : 'min-h-16') : isMultiline ? 'min-h-24' : 'min-h-8'

  const updateDraft = useCallback(
    (next: string) => {
      if (draft === undefined) setInternalDraft(next)
      onDraftChange?.(next)
    },
    [draft, onDraftChange]
  )

  const commitValue = useCallback(
    (raw: string) => {
      const trimmed = raw.trim().replace(/^[,;，；\s]+|[,;，；\s]+$/g, '')
      if (!trimmed) {
        updateDraft('')
        return
      }
      if (maxTags && value.length >= maxTags) return

      // Split by commas, semicolons, newlines (and whitespace when commitOnSpace is enabled)
      const splitter = commitOnSpace ? /[\s,;，；]+/ : /[,;，；\n]+/
      const tokens = trimmed
        .split(splitter)
        .map((t) => t.trim())
        .filter(Boolean)

      const toAdd = tokens.filter((t) => !value.some((tag) => tag.toLowerCase() === t.toLowerCase()))
      if (toAdd.length > 0) {
        onChange([...value, ...toAdd])
      }
      updateDraft('')
    },
    [value, onChange, maxTags, commitOnSpace, updateDraft]
  )

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled || e.nativeEvent.isComposing) return

    if (e.key === 'Enter' || e.key === ',' || e.key === ';' || e.key === '，' || e.key === '；' || (commitOnSpace && e.key === ' ') || (e.key === 'Tab' && inputValue.trim())) {
      if (e.key === 'Tab') {
        commitValue(inputValue)
      } else {
        e.preventDefault()
        commitValue(inputValue)
      }
    } else if (e.key === 'Backspace' && !inputValue && value.length > 0) {
      e.preventDefault()
      onChange(value.slice(0, -1))
    }
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (disabled) return
    const text = e.clipboardData.getData('text')
    if (!text) return

    const hasDelimiter = text.includes(',') || text.includes('，') || text.includes(';') || text.includes('；') || text.includes('\n') || (commitOnSpace && /\s/.test(text))
    if (hasDelimiter) {
      e.preventDefault()
      const splitter = commitOnSpace ? /[\s,;，；]+/ : /[\n,;，；]+/
      const newTags = text
        .split(splitter)
        .map((t) => t.trim())
        .filter(Boolean)

      const merged = [...value]
      for (const item of newTags) {
        if (!merged.some((m) => m.toLowerCase() === item.toLowerCase())) {
          if (!maxTags || merged.length < maxTags) {
            merged.push(item)
          }
        }
      }
      onChange(merged)
      updateDraft('')
    }
  }

  const handleBlur = () => {
    if (commitOnBlur && inputValue.trim()) {
      commitValue(inputValue)
    }
    onBlur?.()
  }

  const removeTag = (indexToRemove: number) => {
    if (disabled) return
    onChange(value.filter((_, idx) => idx !== indexToRemove))
    inputRef.current?.focus()
  }

  const totalTags = lockedTags.length + value.length

  const box = (
    <div
      onClick={() => inputRef.current?.focus()}
      className={cn(
        formControlChrome,
        'h-auto flex flex-wrap cursor-text transition-colors',
        compact ? 'gap-1 px-1.5 py-1' : 'gap-x-2 gap-y-1.5 px-2.5 py-1.5',
        isMultiline ? cn(multilineHeightClass, 'items-start content-start max-h-56 overflow-y-auto') : compact ? 'min-h-8 items-center' : 'min-h-9 items-center',
        resolvedInvalid && 'border-fail',
        resolvedWarn && 'border-warn',
        disabled && controlDisabledShell,
        !error && !warn && className
      )}
    >
      {lockedTags.map((tag, idx) => (
        <span
          key={`locked-${tag}-${idx}`}
          className={cn(
            'inline-flex items-center rounded-md border border-line/70 bg-panel-2/70 py-0 text-ink-muted select-none',
            compact ? 'h-5 px-1.5 text-[11px]' : 'h-6 px-2 text-xs'
          )}
        >
          <span className="max-w-[200px] truncate leading-none">{formatTagLabel ? formatTagLabel(tag) : tag}</span>
        </span>
      ))}

      {value.map((tag, idx) => (
        <span
          key={`${tag}-${idx}`}
          className={cn(
            'inline-flex items-center rounded-md bg-[color-mix(in_oklab,var(--ink)_8%,transparent)] border border-line/70 py-0 text-ink select-none',
            compact ? 'h-5 gap-1 px-1.5 text-[11px]' : 'h-6 gap-1.5 px-2 text-xs'
          )}
        >
          <span className="max-w-[200px] truncate leading-none">{formatTagLabel ? formatTagLabel(tag) : tag}</span>
          {!disabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                removeTag(idx)
              }}
              className="text-ink-soft hover:text-danger hover:bg-danger/10 rounded p-0.5 transition-colors cursor-pointer"
              aria-label={`Remove ${formatTagLabel ? formatTagLabel(tag) : tag}`}
            >
              <LuX className="size-3" aria-hidden="true" />
            </button>
          )}
        </span>
      ))}

      <input
        ref={inputRef}
        id={inputId}
        type="text"
        autoComplete="off"
        data-testid={inputTestId}
        disabled={disabled}
        value={inputValue}
        onFocus={onFocus}
        onChange={(e) => updateDraft(e.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={handleBlur}
        placeholder={totalTags === 0 ? placeholder : addPlaceholder}
        aria-label={ariaLabel || placeholder}
        className={cn(
          'min-w-[5rem] flex-1 appearance-none border-none bg-transparent px-1 leading-normal text-ink placeholder:text-ink-soft/70 outline-none',
          compact ? 'h-5 text-[11px]' : 'h-6 text-xs',
          controlDisabled
        )}
      />

      {clearable && !disabled && (value.length > 0 || inputValue.length > 0) && (
        <button
          type="button"
          data-testid={clearTestId}
          aria-label={clearLabel}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation()
            updateDraft('')
            if (onClear) {
              onClear()
            } else {
              onChange([])
            }
          }}
          className="ml-auto inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-soft transition-colors hover:bg-panel-2 hover:text-ink"
        >
          <LuX className="size-3" aria-hidden="true" />
        </button>
      )}
    </div>
  )

  if (!error && !warn) return box

  return (
    <div className={cn('relative w-full', className)}>
      {box}
      <FormMessageDropdown error={error} warn={warn} />
    </div>
  )
})
