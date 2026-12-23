'use client'

import { type InputHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react'
import { LuCheck, LuMinus } from 'react-icons/lu'

import { controlDisabledShell } from '@/components/sk/control'
import { cn } from '@/lib/utils'

export type CheckboxSize = 'sm' | 'md'
export type CheckboxTone = 'accent' | 'warn' | 'fail'

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'onChange'> & {
  checked: boolean
  indeterminate?: boolean
  onCheckedChange: (checked: boolean) => void
  label?: ReactNode
  size?: CheckboxSize
  tone?: CheckboxTone
  labelClassName?: string
}

const ACTIVE_TONE_CLASS: Record<CheckboxTone, string> = {
  accent: 'border-accent bg-accent text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)]',
  warn: 'border-warn bg-warn text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)]',
  fail: 'border-fail bg-fail text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)]',
}

const HOVER_TONE_CLASS: Record<CheckboxTone, string> = {
  accent: 'group-hover/checkbox:border-[color-mix(in_oklab,var(--accent)_45%,var(--line))]',
  warn: 'group-hover/checkbox:border-[color-mix(in_oklab,var(--warn)_50%,var(--line))]',
  fail: 'group-hover/checkbox:border-[color-mix(in_oklab,var(--fail)_50%,var(--line))]',
}

const FOCUS_TONE_CLASS: Record<CheckboxTone, string> = {
  accent: 'peer-focus-visible:outline-[color-mix(in_oklab,var(--accent)_55%,transparent)]',
  warn: 'peer-focus-visible:outline-[color-mix(in_oklab,var(--warn)_55%,transparent)]',
  fail: 'peer-focus-visible:outline-[color-mix(in_oklab,var(--fail)_55%,transparent)]',
}

/**
 * Shared themed checkbox built on a native `<input type="checkbox">` for keyboard, form, and screen-reader fidelity.
 */
export function Checkbox({
  checked,
  indeterminate = false,
  onCheckedChange,
  label,
  size = 'md',
  tone = 'accent',
  className,
  labelClassName,
  disabled,
  id,
  ...rest
}: CheckboxProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate
    }
  }, [indeterminate])

  const active = checked || indeterminate
  const boxSize = size === 'sm' ? 'size-3.5' : 'size-4'
  const iconSize = size === 'sm' ? 'size-2.5' : 'size-3'

  return (
    <label
      htmlFor={inputId}
      className={cn('group/checkbox inline-flex items-center gap-2 select-none text-xs text-ink-soft', disabled ? controlDisabledShell : 'cursor-pointer', className)}
    >
      <span className="relative inline-flex shrink-0 items-center justify-center">
        <input
          ref={inputRef}
          id={inputId}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onCheckedChange(e.target.checked)}
          className="peer sr-only"
          {...rest}
        />
        <span
          aria-hidden="true"
          data-slot="checkbox-box"
          data-state={indeterminate ? 'indeterminate' : checked ? 'checked' : 'unchecked'}
          className={cn(
            'inline-flex items-center justify-center rounded-[4px] border transition-[background-color,border-color,box-shadow] duration-150 ease-out',
            'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2',
            FOCUS_TONE_CLASS[tone],
            boxSize,
            active ? ACTIVE_TONE_CLASS[tone] : cn('border-line bg-panel dark:bg-paper', HOVER_TONE_CLASS[tone])
          )}
        >
          {indeterminate ? (
            <LuMinus className={cn(iconSize, 'stroke-[2.75]')} aria-hidden="true" />
          ) : checked ? (
            <LuCheck className={cn(iconSize, 'stroke-[2.75]')} aria-hidden="true" />
          ) : null}
        </span>
      </span>
      {label != null ? <span className={cn('min-w-0 leading-snug', labelClassName)}>{label}</span> : null}
    </label>
  )
}
