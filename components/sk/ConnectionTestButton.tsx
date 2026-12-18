'use client'

import { forwardRef, type ReactNode } from 'react'
import { IoCheckmark } from 'react-icons/io5'
import { LuActivity, LuTriangleAlert } from 'react-icons/lu'

import { Button, type ButtonProps } from '@/components/sk/Button'
import { Spinner } from '@/components/sk/Spinner'
import { cn } from '@/lib/utils'

export type ConnectionTestState = 'idle' | 'loading' | 'success' | 'failure'

export type ConnectionTestButtonProps = Omit<ButtonProps, 'variant' | 'loading' | 'children'> & {
  state: ConnectionTestState
  label: ReactNode
  idleIcon?: ReactNode
  waitingTooltip?: string
}

/**
 * Unified connection probe/test button matching ModelChannelEditor:
 * - idle: default button with activity icon + label
 * - loading: compact centered accent Spinner
 * - success: outline-ok button with green IoCheckmark
 * - failure: outline-fail button with red LuTriangleAlert
 */
export const ConnectionTestButton = forwardRef<HTMLButtonElement, ConnectionTestButtonProps>(function ConnectionTestButton(
  { state, label, idleIcon, tooltip, waitingTooltip, disabled, className, size = 'md', type = 'button', ...props },
  ref
) {
  let content: ReactNode = (
    <>
      {idleIcon ?? <LuActivity aria-hidden="true" />}
      <span>{label}</span>
    </>
  )

  let effectiveTooltip = tooltip || (typeof label === 'string' ? label : undefined)
  if (state === 'loading') {
    content = <Spinner className="size-3.5 text-accent" />
    effectiveTooltip = waitingTooltip || effectiveTooltip
  } else if (state === 'success') {
    content = <IoCheckmark className="size-4 text-ok" />
  } else if (state === 'failure') {
    content = <LuTriangleAlert className="size-4 text-fail" />
  }

  const variant = state === 'failure' ? 'outline-fail' : state === 'success' ? 'outline-ok' : 'default'

  return (
    <Button
      {...props}
      ref={ref}
      type={type}
      size={size}
      variant={variant}
      disabled={disabled || state === 'loading'}
      tooltip={effectiveTooltip}
      aria-label={props['aria-label'] || effectiveTooltip}
      className={cn(state !== 'idle' && 'min-w-[40px] px-2.5 justify-center', className)}
    >
      {content}
    </Button>
  )
})
