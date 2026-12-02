'use client'

import type React from 'react'
import { LuCrosshair } from 'react-icons/lu'

import { Button } from '@/components/sk'
import { cn } from '@/lib/utils'

/** Shared icon button for locating the current branch or selected file with uniform hover styling. */
export function GitLocateButton({
  label,
  tooltip,
  shortcut,
  className,
  onLocate,
}: {
  label: string
  tooltip?: string
  shortcut?: string
  className?: string
  onLocate: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <Button
      variant="plain"
      size="icon"
      className={cn('size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-accent', className)}
      aria-label={label}
      aria-keyshortcuts={shortcut}
      tooltip={tooltip ?? label}
      onClick={onLocate}
    >
      <LuCrosshair className="size-3.5" aria-hidden="true" />
    </Button>
  )
}
