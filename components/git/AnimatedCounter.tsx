'use client'

import React, { useEffect, useRef, useState } from 'react'

export interface AnimatedCounterProps {
  value: number | undefined | null
  durationMs?: number
  max?: number
  prefix?: string
  suffix?: string
  className?: string
  title?: string
}

export function useAnimatedCounter(
  targetValue: number | undefined | null,
  options: {
    durationMs?: number
    max?: number
    prefix?: string
    suffix?: string
  } = {}
) {
  const { durationMs = 360, max, prefix = '', suffix = '' } = options
  const numericTarget = typeof targetValue === 'number' && !Number.isNaN(targetValue) ? targetValue : 0

  const [currentVal, setCurrentVal] = useState<number>(numericTarget)
  const [isAnimating, setIsAnimating] = useState(false)
  const prevTargetRef = useRef(numericTarget)
  const currentValRef = useRef(numericTarget)

  useEffect(() => {
    currentValRef.current = currentVal
  }, [currentVal])

  useEffect(() => {
    const fromVal = currentValRef.current
    const toVal = numericTarget

    if (fromVal === toVal) return
    if (typeof document !== 'undefined' && document.hidden) {
      setCurrentVal(toVal)
      setIsAnimating(false)
      return
    }

    prevTargetRef.current = toVal
    setIsAnimating(true)

    const startTime = performance.now()
    let rafId: number
    const settle = () => {
      setCurrentVal(toVal)
      setIsAnimating(false)
    }
    // Ensure occluded/throttled tabs never remain stuck before the final target value.
    const fallbackTimer = window.setTimeout(settle, durationMs + 60)

    const tick = (now: number) => {
      const elapsed = now - startTime
      const t = Math.min(1, Math.max(0, elapsed / durationMs))
      // Cubic ease-out
      const ease = 1 - Math.pow(1 - t, 3)
      const nextVal = Math.round(fromVal + (toVal - fromVal) * ease)

      setCurrentVal(nextVal)

      if (t < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        window.clearTimeout(fallbackTimer)
        settle()
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => {
      window.clearTimeout(fallbackTimer)
      cancelAnimationFrame(rafId)
    }
  }, [numericTarget, durationMs])

  const isCapped = max !== undefined && currentVal >= max
  const formattedNumber = isCapped ? `${max}+` : String(currentVal)
  const displayText = `${prefix}${formattedNumber}${suffix}`

  return {
    value: currentVal,
    displayText,
    isAnimating,
  }
}

export function AnimatedCounter({ value, durationMs = 360, max, prefix = '', suffix = '', className, title }: AnimatedCounterProps) {
  const { displayText, isAnimating } = useAnimatedCounter(value, {
    durationMs,
    max,
    prefix,
    suffix,
  })

  return (
    <span className={className} title={title} data-animating={isAnimating ? 'true' : undefined} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {displayText}
    </span>
  )
}
