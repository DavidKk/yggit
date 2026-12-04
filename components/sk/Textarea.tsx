'use client'

import { forwardRef, type ReactNode, type TextareaHTMLAttributes } from 'react'

import { controlDisabled, formControlChrome, formControlPadX } from '@/components/sk/control'
import { FormMessageDropdown } from '@/components/sk/FormMessageDropdown'
import { cn } from '@/lib/utils'

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  invalid?: boolean
  error?: ReactNode
  warn?: ReactNode
  /** Stretch to fill parent width inside flex/grid containers. */
  fullWidth?: boolean
  /** Allow browser resize handle; disabled (`resize-none`) by default to preserve layout geometry. */
  resize?: boolean
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, invalid = false, error, warn, fullWidth = false, resize = false, disabled, rows = 6, ...rest },
  ref
) {
  const resolvedInvalid = invalid || Boolean(error)
  const resolvedWarn = !resolvedInvalid && Boolean(warn)

  const element = (
    <textarea
      ref={ref}
      rows={rows}
      disabled={disabled}
      aria-invalid={resolvedInvalid || undefined}
      className={cn(
        formControlChrome,
        formControlPadX,
        'h-auto py-2 leading-relaxed',
        !resize && 'resize-none',
        fullWidth && 'w-full min-w-0',
        'focus:border-accent',
        controlDisabled,
        resolvedInvalid && 'border-fail',
        resolvedWarn && 'border-warn',
        className
      )}
      {...rest}
      onKeyDown={(e) => {
        e.stopPropagation()
        rest.onKeyDown?.(e)
      }}
      onKeyUp={(e) => {
        e.stopPropagation()
        rest.onKeyUp?.(e)
      }}
    />
  )

  if (!error && !warn) return element

  return (
    <div className={cn('relative inline-block min-w-0', fullWidth && 'w-full', className)}>
      {element}
      <FormMessageDropdown error={error} warn={warn} />
    </div>
  )
})
