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
  /** Render the native textarea without default sk border/padding chrome (for integrated composer shells). */
  unstyled?: boolean
  /** Stop keydown/keyup bubbling to global shortcut listeners. Defaults to true. */
  stopKeyPropagation?: boolean
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, invalid = false, error, warn, fullWidth = false, resize = false, unstyled = false, stopKeyPropagation = true, disabled, rows = 6, ...rest },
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
        unstyled
          ? cn('disabled:cursor-not-allowed', !resize && 'resize-none')
          : cn(
              formControlChrome,
              formControlPadX,
              'h-auto py-2 leading-relaxed',
              !resize && 'resize-none',
              'focus:border-accent',
              controlDisabled,
              resolvedInvalid && 'border-fail',
              resolvedWarn && 'border-warn'
            ),
        fullWidth && 'w-full min-w-0',
        className
      )}
      {...rest}
      onKeyDown={(e) => {
        if (stopKeyPropagation) e.stopPropagation()
        rest.onKeyDown?.(e)
      }}
      onKeyUp={(e) => {
        if (stopKeyPropagation) e.stopPropagation()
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
