'use client'

import React, { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/utils'

import { UndoToastBar } from './UndoToastBar'

export type UndoToastPosition = 'top' | 'bottom'

export interface ShowUndoToastOptions {
  message: string
  undoLabel?: string
  durationMs?: number
  position?: UndoToastPosition
  onUndo: () => void | Promise<void>
}

interface ActiveUndoToast extends ShowUndoToastOptions {
  id: string
  durationMs: number
  position: UndoToastPosition
}

interface UndoToastContextValue {
  showUndo: (options: ShowUndoToastOptions) => void
  dismissUndo: (id?: string) => void
  activeToast: ActiveUndoToast | null
  registerViewport: (node: HTMLElement | null) => void
}

const DEFAULT_UNDO_DURATION_MS = 6000
const UndoToastContext = createContext<UndoToastContextValue | null>(null)

function UndoToastRenderer({ toast, onDismiss }: { toast: ActiveUndoToast; onDismiss: (id?: string) => void }) {
  const [hovered, setHovered] = useState(false)
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss

  useEffect(() => {
    if (hovered || toast.durationMs <= 0) return
    const timer = setTimeout(() => {
      onDismissRef.current(toast.id)
    }, toast.durationMs)
    return () => clearTimeout(timer)
  }, [hovered, toast.durationMs, toast.id])

  const handleUndo = () => {
    const run = toast.onUndo
    onDismiss(toast.id)
    void run()
  }

  return (
    <UndoToastBar
      message={toast.message}
      undoLabel={toast.undoLabel}
      placement={toast.position}
      onUndo={handleUndo}
      onClose={() => onDismiss(toast.id)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    />
  )
}

export function UndoToastProvider({ children }: { children: ReactNode }) {
  const [activeToast, setActiveToast] = useState<ActiveUndoToast | null>(null)
  const [viewportNode, setViewportNode] = useState<HTMLElement | null>(null)

  const registerViewport = useCallback((node: HTMLElement | null) => {
    setViewportNode(node)
  }, [])

  const showUndo = useCallback((options: ShowUndoToastOptions) => {
    setActiveToast({
      ...options,
      id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      durationMs: options.durationMs ?? DEFAULT_UNDO_DURATION_MS,
      position: options.position ?? 'top',
    })
  }, [])

  const dismissUndo = useCallback((id?: string) => {
    setActiveToast((curr) => {
      if (!curr) return null
      if (id && curr.id !== id) return curr
      return null
    })
  }, [])

  const value = useMemo<UndoToastContextValue>(
    () => ({
      showUndo,
      dismissUndo,
      activeToast,
      registerViewport,
    }),
    [activeToast, dismissUndo, registerViewport, showUndo]
  )

  return (
    <UndoToastContext.Provider value={value}>
      {children}
      {activeToast && viewportNode ? createPortal(<UndoToastRenderer toast={activeToast} onDismiss={dismissUndo} />, viewportNode) : null}
      {activeToast && !viewportNode && typeof document !== 'undefined'
        ? createPortal(
            <div className={cn('pointer-events-none fixed inset-x-4 z-toast flex justify-center', activeToast.position === 'bottom' ? 'bottom-20' : 'top-14')}>
              <UndoToastRenderer toast={activeToast} onDismiss={dismissUndo} />
            </div>,
            document.body
          )
        : null}
    </UndoToastContext.Provider>
  )
}

/**
 * Centered undo-toast anchor placed inside the non-sidebar workspace canvas
 * so undo pills stay horizontally centered and never cover sidebars.
 */
export function UndoToastViewport({ className }: { className?: string }) {
  const ctx = useContext(UndoToastContext)
  const register = ctx?.registerViewport

  const refCallback = useCallback(
    (node: HTMLDivElement | null) => {
      register?.(node)
    },
    [register]
  )

  const activePosition: UndoToastPosition = ctx?.activeToast?.position ?? 'top'

  return (
    <div
      ref={refCallback}
      data-testid="undo-toast-viewport"
      data-position={activePosition}
      className={cn('pointer-events-none absolute inset-x-4 z-toast flex justify-center', activePosition === 'bottom' ? 'bottom-20' : 'top-14', className)}
    />
  )
}

export function useOptionalUndoToast(): Pick<UndoToastContextValue, 'showUndo' | 'dismissUndo'> | null {
  const ctx = useContext(UndoToastContext)
  if (!ctx) return null
  return { showUndo: ctx.showUndo, dismissUndo: ctx.dismissUndo }
}

export function useUndoToast(): Pick<UndoToastContextValue, 'showUndo' | 'dismissUndo'> {
  const ctx = useOptionalUndoToast()
  return ctx ?? { showUndo: () => {}, dismissUndo: () => {} }
}
