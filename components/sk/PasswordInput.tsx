'use client'

import { forwardRef, useCallback, useEffect, useRef, useState } from 'react'
import { LuEye, LuEyeOff } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { TextInput, type TextInputProps } from '@/components/sk/TextInput'
import { cn } from '@/lib/utils'

export type PasswordInputProps = Omit<TextInputProps, 'type' | 'search' | 'clearable'> & {
  /** Override accessible label when password is hidden. */
  showLabel?: string
  /** Override accessible label when password is revealed. */
  hideLabel?: string
  /** Optional class name for the outer relative wrapper. */
  wrapperClassName?: string
}

/**
 * Shared password field with a right-side visibility toggle button.
 * Forces the underlying input type back to `password` before any ancestor form submits or when disabled.
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  { className, wrapperClassName, fullWidth = true, disabled, showLabel, hideLabel, form: formAttr, ...rest },
  forwardedRef
) {
  const t = useT()
  const [revealed, setRevealed] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const setRefs = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node
      if (typeof forwardedRef === 'function') {
        forwardedRef(node)
      } else if (forwardedRef) {
        forwardedRef.current = node
      }
    },
    [forwardedRef]
  )

  const effectiveRevealed = revealed && !disabled

  useEffect(() => {
    const input = inputRef.current
    const targetForm = input?.form
    if (!targetForm) return

    // Capture-phase listener guarantees type="password" is restored before React onSubmit handlers execute.
    const handleFormSubmitCapture = () => {
      if (inputRef.current) {
        inputRef.current.type = 'password'
      }
      setRevealed(false)
    }

    targetForm.addEventListener('submit', handleFormSubmitCapture, true)
    return () => {
      targetForm.removeEventListener('submit', handleFormSubmitCapture, true)
    }
  }, [formAttr])

  const toggleLabel = effectiveRevealed ? hideLabel || t('gitAgent.authHidePassword') || 'Hide password' : showLabel || t('gitAgent.authShowPassword') || 'Show password'

  return (
    <div className={cn('relative flex min-w-[5.5rem] items-center', fullWidth && 'w-full min-w-0', wrapperClassName)}>
      <TextInput
        {...rest}
        ref={setRefs}
        form={formAttr}
        type={effectiveRevealed ? 'text' : 'password'}
        fullWidth={fullWidth}
        disabled={disabled}
        className={cn('pr-8', className)}
      />
      <button
        type="button"
        disabled={disabled}
        aria-label={toggleLabel}
        aria-pressed={effectiveRevealed}
        onClick={() => setRevealed((prev) => !prev)}
        className="absolute right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded p-1 text-ink-soft transition-colors hover:bg-mist hover:text-ink disabled:pointer-events-none disabled:opacity-45"
      >
        {effectiveRevealed ? <LuEyeOff className="size-3.5" aria-hidden="true" /> : <LuEye className="size-3.5" aria-hidden="true" />}
      </button>
    </div>
  )
})
