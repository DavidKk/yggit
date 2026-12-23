'use client'

import { type InputHTMLAttributes, type ReactNode, useId } from 'react'

import { controlDisabledShell } from '@/components/sk/control'
import { cn } from '@/lib/utils'

export type RadioSize = 'sm' | 'md'
export type RadioTone = 'accent' | 'warn' | 'fail'

export type RadioProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'onChange'> & {
  checked: boolean
  onSelect: () => void
  label?: ReactNode
  size?: RadioSize
  tone?: RadioTone
  labelClassName?: string
}

const ACTIVE_BORDER_CLASS: Record<RadioTone, string> = {
  accent: 'border-accent',
  warn: 'border-warn',
  fail: 'border-fail',
}

const ACTIVE_DOT_CLASS: Record<RadioTone, string> = {
  accent: 'bg-accent',
  warn: 'bg-warn',
  fail: 'bg-fail',
}

const HOVER_TONE_CLASS: Record<RadioTone, string> = {
  accent: 'group-hover/radio:border-[color-mix(in_oklab,var(--accent)_45%,var(--line))]',
  warn: 'group-hover/radio:border-[color-mix(in_oklab,var(--warn)_50%,var(--line))]',
  fail: 'group-hover/radio:border-[color-mix(in_oklab,var(--fail)_50%,var(--line))]',
}

const FOCUS_TONE_CLASS: Record<RadioTone, string> = {
  accent: 'peer-focus-visible:outline-[color-mix(in_oklab,var(--accent)_55%,transparent)]',
  warn: 'peer-focus-visible:outline-[color-mix(in_oklab,var(--warn)_55%,transparent)]',
  fail: 'peer-focus-visible:outline-[color-mix(in_oklab,var(--fail)_55%,transparent)]',
}

/**
 * Shared themed radio control built on a native `<input type="radio">` for keyboard, form, and screen-reader fidelity.
 */
export function Radio({ checked, onSelect, label, size = 'md', tone = 'accent', className, labelClassName, disabled, id, ...rest }: RadioProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const ringSize = size === 'sm' ? 'size-3.5' : 'size-4'
  const dotSize = size === 'sm' ? 'size-1.5' : 'size-2'

  return (
    <label
      htmlFor={inputId}
      className={cn('group/radio inline-flex items-center gap-2 select-none text-xs text-ink-soft', disabled ? controlDisabledShell : 'cursor-pointer', className)}
    >
      <span className="relative inline-flex shrink-0 items-center justify-center">
        <input id={inputId} type="radio" checked={checked} disabled={disabled} onChange={() => onSelect()} className="peer sr-only" {...rest} />
        <span
          aria-hidden="true"
          data-slot="radio-ring"
          data-state={checked ? 'checked' : 'unchecked'}
          className={cn(
            'inline-flex items-center justify-center rounded-full border bg-panel transition-[background-color,border-color,box-shadow] duration-150 ease-out dark:bg-paper',
            'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2',
            FOCUS_TONE_CLASS[tone],
            ringSize,
            checked ? ACTIVE_BORDER_CLASS[tone] : cn('border-line', HOVER_TONE_CLASS[tone])
          )}
        >
          {checked ? <span className={cn('rounded-full', dotSize, ACTIVE_DOT_CLASS[tone])} /> : null}
        </span>
      </span>
      {label != null ? <span className={cn('min-w-0 leading-snug', labelClassName)}>{label}</span> : null}
    </label>
  )
}
