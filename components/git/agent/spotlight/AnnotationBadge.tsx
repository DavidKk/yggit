'use client'

import React, { useState } from 'react'

import { cn } from '@/lib/utils'

import { type AnnotationDisplayTarget, AnnotationPopover } from './AnnotationPopover'

interface Props {
  target: AnnotationDisplayTarget
  className?: string
  compact?: boolean
  onClear?: () => void
}

export function AnnotationBadge({ target, className, compact = false, onClear }: Props) {
  const [open, setOpen] = useState(false)

  const gradeColors = {
    Fact: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    Derived: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
    Hypothesis: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  }

  const roleLabels = {
    primary: 'Primary',
    related: 'Related',
    candidate: 'Candidate',
  }

  return (
    <div className={cn('relative inline-flex items-center', className)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        title={target.reason}
        aria-label={`Agent Annotation: ${target.role} (${target.evidenceGrade})`}
        className={cn(
          'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider border transition-transform hover:scale-105 active:scale-95 cursor-pointer',
          gradeColors[target.evidenceGrade] || 'bg-panel-2 text-ink-muted border-line'
        )}
      >
        <span>{roleLabels[target.role] || target.role}</span>
        {!compact && (
          <>
            <span className="opacity-70">·</span>
            <span>{target.evidenceGrade}</span>
          </>
        )}
      </button>

      {open && <AnnotationPopover target={target} onClose={() => setOpen(false)} onClear={onClear} />}
    </div>
  )
}
