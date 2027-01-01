'use client'

import React, { forwardRef, type TextareaHTMLAttributes, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { cn } from '@/lib/utils'

const INDICATOR_TRACK_PX = 2
const MIN_THUMB_PX = 12
const SCROLL_IDLE_MS = 800

type ThumbState = { offset: number; size: number }

function computeVerticalThumb(el: HTMLTextAreaElement): ThumbState | null {
  const { scrollHeight, clientHeight, scrollTop } = el
  if (scrollHeight <= clientHeight + 1) return null
  const thumbSize = Math.max(MIN_THUMB_PX, Math.round((clientHeight / scrollHeight) * clientHeight))
  const maxScroll = scrollHeight - clientHeight
  const thumbOffset = maxScroll <= 0 ? 0 : Math.round((scrollTop / maxScroll) * Math.max(0, clientHeight - thumbSize))
  return { offset: thumbOffset, size: thumbSize }
}

function thumbsEqual(a: ThumbState | null, b: ThumbState | null) {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  return a.offset === b.offset && a.size === b.size
}

export type CustomScrollTextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  wrapperClassName?: string
}

/**
 * Shared themed textarea with hidden OS scrollbar and synced 2px ScrollArea-style vertical thumb indicator.
 */
export const CustomScrollTextarea = forwardRef<HTMLTextAreaElement, CustomScrollTextareaProps>(function CustomScrollTextarea(
  { className, wrapperClassName, value, onScroll, ...rest },
  forwardedRef
) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null)
  const lastThumbRef = useRef<ThumbState | null | undefined>(undefined)
  const rafRef = useRef(0)
  const idleTimerRef = useRef(0)
  const [thumb, setThumb] = useState<ThumbState | null>(null)
  const [scrolling, setScrolling] = useState(false)
  const [hovered, setHovered] = useState(false)

  const setTextareaRef = useCallback(
    (el: HTMLTextAreaElement | null) => {
      innerRef.current = el
      if (typeof forwardedRef === 'function') forwardedRef(el)
      else if (forwardedRef && 'current' in forwardedRef) forwardedRef.current = el
    },
    [forwardedRef]
  )

  const syncThumb = useCallback(() => {
    const el = innerRef.current
    if (!el) return
    const next = computeVerticalThumb(el)
    if (!thumbsEqual(lastThumbRef.current ?? null, next) || lastThumbRef.current === undefined) {
      lastThumbRef.current = next
      setThumb(next)
    }
  }, [])

  const scheduleSync = useCallback(() => {
    if (rafRef.current !== 0) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      syncThumb()
    })
  }, [syncThumb])

  const markScrolling = useCallback(() => {
    setScrolling(true)
    if (idleTimerRef.current !== 0) window.clearTimeout(idleTimerRef.current)
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = 0
      setScrolling(false)
    }, SCROLL_IDLE_MS)
  }, [])

  const handleScroll = useCallback(
    (event: React.UIEvent<HTMLTextAreaElement>) => {
      markScrolling()
      scheduleSync()
      onScroll?.(event)
    },
    [markScrolling, scheduleSync, onScroll]
  )

  useLayoutEffect(() => {
    syncThumb()
  }, [syncThumb, value])

  useEffect(() => {
    const el = innerRef.current
    if (!el) return
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => scheduleSync())
    ro?.observe(el)
    return () => {
      ro?.disconnect()
      if (rafRef.current !== 0) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      if (idleTimerRef.current !== 0) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = 0
      }
    }
  }, [scheduleSync])

  const trackOpacity = scrolling || hovered ? 'opacity-100' : 'opacity-30'

  return (
    <div className={cn('relative flex min-h-0 min-w-0 flex-col', wrapperClassName)} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <textarea
        ref={setTextareaRef}
        value={value}
        onScroll={handleScroll}
        className={cn(
          'w-full overflow-x-hidden overflow-y-auto pr-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden [&::-webkit-scrollbar]:h-0 [&::-webkit-scrollbar]:w-0',
          className
        )}
        {...rest}
      />
      {thumb ? (
        <div
          data-custom-scrollbar="vertical"
          className={cn('pointer-events-none absolute top-0 right-0 bottom-0 z-[4] w-0.5 transition-opacity duration-200 ease-out motion-reduce:transition-none', trackOpacity)}
          aria-hidden
        >
          <div
            className="absolute top-0 left-0 rounded-full bg-[color-mix(in_oklab,var(--ink-soft)_70%,transparent)]"
            style={{ width: INDICATOR_TRACK_PX, height: thumb.size, top: thumb.offset }}
          />
        </div>
      ) : null}
    </div>
  )
})
