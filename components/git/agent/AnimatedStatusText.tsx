'use client'

import React, { useEffect, useState } from 'react'

/**
 * Renders active processing status copy with a cycling `.` -> `..` -> `...` animation
 * whenever trailing ellipsis indicates ongoing work.
 */
export function AnimatedStatusText({ text }: { text: string }) {
  const hasTrailingDots = /(?:\.\.\.|…)+\s*$/u.test(text)
  const base = hasTrailingDots ? text.replace(/(?:\.\.\.|…)+\s*$/u, '').trimEnd() : text
  const [dotCount, setDotCount] = useState(1)

  useEffect(() => {
    if (!hasTrailingDots) return
    const timer = window.setInterval(() => {
      setDotCount((prev) => (prev % 3) + 1)
    }, 400)
    return () => window.clearInterval(timer)
  }, [hasTrailingDots])

  if (!hasTrailingDots) return <span>{text}</span>

  return (
    <span aria-label={text}>
      {base}
      <span aria-hidden="true" className="inline-block min-w-[1.1em] text-left">
        {'.'.repeat(dotCount)}
      </span>
    </span>
  )
}
