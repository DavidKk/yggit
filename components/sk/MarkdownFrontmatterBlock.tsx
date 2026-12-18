'use client'

import React from 'react'

import type { MarkdownFrontmatterEntry } from '@/lib/markdown-frontmatter'
import { cn } from '@/lib/utils'

interface MarkdownFrontmatterBlockProps {
  entries: MarkdownFrontmatterEntry[]
  variant?: 'card' | 'strip'
  compact?: boolean
  className?: string
}

const ACCENT_BADGE_KEYS = new Set(['name', 'id'])
const MONO_PILL_KEYS = new Set(['version', 'model', 'license', 'status', 'author', 'type', 'category', 'trigger'])

function isShortCodeScalar(key: string, value: string): boolean {
  const lowerKey = key.toLowerCase()
  if (MONO_PILL_KEYS.has(lowerKey)) return value.length <= 64
  if (value === 'true' || value === 'false') return true
  return false
}

export function MarkdownFrontmatterBlock({ entries, variant = 'card', compact = false, className }: MarkdownFrontmatterBlockProps) {
  if (entries.length === 0) return null

  const isStrip = variant === 'strip'

  return (
    <dl
      data-frontmatter-strip={isStrip ? 'true' : undefined}
      data-frontmatter-card={!isStrip ? 'true' : undefined}
      className={cn(
        'grid grid-cols-[max-content_minmax(0,1fr)] items-baseline',
        isStrip
          ? cn('gap-x-3 gap-y-1.5 border-b border-line/60 bg-panel-2/35 text-[11px]', compact ? 'pl-5 pr-4 py-2.5' : 'px-4 py-2.5')
          : 'mb-6 gap-x-4 gap-y-2 rounded-lg border border-line/75 bg-paper-2/55 px-4 py-3 text-xs',
        className
      )}
    >
      {entries.map((item) => {
        const lowerKey = item.key.toLowerCase()
        const isAccentBadge = ACCENT_BADGE_KEYS.has(lowerKey) && !item.items && !item.nestedEntries && item.value.length <= 80
        const isMonoPill = !isAccentBadge && !item.items && !item.nestedEntries && isShortCodeScalar(item.key, item.value)

        return (
          <React.Fragment key={item.key}>
            <dt className="font-mono text-[11px] font-medium text-ink-soft/85 select-none leading-relaxed">{item.key}</dt>
            <dd className="min-w-0 break-words leading-relaxed text-ink">
              {item.items && item.items.length > 0 ? (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {item.items.map((chip) => (
                    <span key={chip} className="inline-flex items-center rounded border border-line/75 bg-panel px-1.5 py-0.5 font-mono text-[11px] leading-snug text-ink">
                      {chip}
                    </span>
                  ))}
                </span>
              ) : item.nestedEntries && item.nestedEntries.length > 0 ? (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {item.nestedEntries.map((sub) => (
                    <span key={sub.key} className="inline-flex items-center gap-1 rounded border border-line/75 bg-panel px-1.5 py-0.5 font-mono text-[11px] leading-snug text-ink">
                      <span className="text-ink-soft">{sub.key}:</span>
                      <span>{sub.value}</span>
                    </span>
                  ))}
                </span>
              ) : isAccentBadge ? (
                <span className="inline-flex items-center rounded border border-accent/25 bg-accent/10 px-2 py-0.5 font-mono text-[11px] font-semibold leading-snug text-accent">
                  {item.value}
                </span>
              ) : isMonoPill ? (
                <span className="inline-flex items-center rounded border border-line/75 bg-panel px-1.5 py-0.5 font-mono text-[11px] leading-snug text-ink">{item.value}</span>
              ) : (
                <span className={cn(isStrip ? 'text-[11.5px]' : 'font-sans text-[13px] text-ink/90', item.preserveLineBreaks && 'whitespace-pre-line')}>{item.value}</span>
              )}
            </dd>
          </React.Fragment>
        )
      })}
    </dl>
  )
}
