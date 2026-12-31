'use client'

import React, { useEffect, useRef, useState } from 'react'

import { AgentWorkspace } from '@/components/git/agent/AgentWorkspace'
import { useT } from '@/components/i18n/LocaleProvider'
import { useAgent } from '@/lib/agent/agent-context'
import { cn } from '@/lib/utils'

const DISMISS_DISTANCE_PX = 72
const DISMISS_VELOCITY_PX_PER_MS = 0.45

/**
 * Full-screen mobile Agent drawer wrapping `AgentWorkspace`.
 * Fills 100% of the mobile viewport by default (rather than a narrow side column)
 * and provides a sleek left-edge drag handle bar so users can swipe/drag right to dismiss it.
 */
export function MobileAgentSidebarOverlay() {
  const t = useT()
  const { dockMode, setDockMode } = useAgent()
  const isOpen = dockMode !== 'collapsed'

  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const dragStateRef = useRef<{ active: boolean; startX: number; lastX: number; lastTime: number; velocity: number }>({
    active: false,
    startX: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
  })

  useEffect(() => {
    if (!isOpen) {
      setDragX(0)
      setDragging(false)
      dragStateRef.current.active = false
    }
  }, [isOpen])

  const finishDrag = (currentDx: number) => {
    const state = dragStateRef.current
    if (!state.active) return
    state.active = false
    setDragging(false)
    const shouldDismiss = currentDx >= DISMISS_DISTANCE_PX || (state.velocity >= DISMISS_VELOCITY_PX_PER_MS && currentDx >= 28)
    setDragX(0)
    if (shouldDismiss) {
      setDockMode('collapsed')
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOpen) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const now = performance.now()
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      lastX: e.clientX,
      lastTime: now,
      velocity: 0,
    }
    setDragging(true)
    setDragX(0)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current
    if (!state.active) return
    const now = performance.now()
    const dt = Math.max(1, now - state.lastTime)
    state.velocity = (e.clientX - state.lastX) / dt
    state.lastX = e.clientX
    state.lastTime = now
    const dx = Math.max(0, e.clientX - state.startX)
    setDragX(dx)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const dx = Math.max(0, e.clientX - dragStateRef.current.startX)
    finishDrag(dx)
  }

  const handlePointerCancel = () => {
    finishDrag(0)
  }

  return (
    <div
      data-testid="mobile-agent-fullscreen-drawer"
      aria-hidden={!isOpen || undefined}
      style={{
        transform: isOpen ? `translateX(${dragX}px)` : 'translateX(100%)',
      }}
      className={cn(
        'fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-panel',
        dragging ? 'transition-none' : 'transition-transform duration-200 ease-out',
        isOpen ? 'pointer-events-auto shadow-2xl' : 'pointer-events-none'
      )}
    >
      {/* Left-edge drag handle bar: swipe/drag right to dismiss back to the underlying view */}
      <div
        role="slider"
        tabIndex={isOpen ? 0 : -1}
        aria-label={t('gitAgent.collapseYggi') || 'Drag right to close Yggi'}
        aria-valuemin={0}
        aria-valuemax={DISMISS_DISTANCE_PX}
        aria-valuenow={Math.min(DISMISS_DISTANCE_PX, Math.round(dragX))}
        data-testid="mobile-agent-drag-handle"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'ArrowRight') {
            setDockMode('collapsed')
          }
        }}
        className="absolute inset-y-0 left-0 z-50 flex w-4 touch-pan-y cursor-grab items-center justify-center pl-0.5 active:cursor-grabbing"
      >
        <span aria-hidden="true" className={cn('h-12 w-1 rounded-full transition-colors', dragging ? 'bg-accent' : 'bg-ink-soft/35')} />
      </div>

      {/* Inner full-width AgentWorkspace (overrides inline desktop width & hides desktop splitter) */}
      <div className="relative flex min-h-0 flex-1 flex-row overflow-hidden [&_[data-desktop-titlebar]]:pl-5 [&_[role=separator]]:!hidden [&>aside]:!h-full [&>aside]:!w-full [&>aside]:!max-w-none [&>aside]:!border-l-0 [&>aside]:!shadow-none [&>aside>div]:!w-full">
        <AgentWorkspace className="!h-full !w-full !max-w-none !border-l-0 !shadow-none" />
      </div>
    </div>
  )
}
