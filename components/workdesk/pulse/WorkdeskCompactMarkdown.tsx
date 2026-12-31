'use client'

import React, { useMemo } from 'react'

import { cn } from '@/lib/utils'

export interface WorkdeskCompactMarkdownProps {
  value: string
  maxChars?: number
  maxBullets?: number
  size?: 'xs' | 'sm'
  className?: string
}

export interface CompactListNode {
  text: string
  children: string[]
}

export type CompactMarkdownBlock = { kind: 'paragraph'; text: string } | { kind: 'list'; ordered: boolean; items: CompactListNode[] }

/**
 * Split inline dash/bullet sequences (e.g. `"要点A。 - 要点B。 - 要点C"` or `"要点A — 要点B"`)
 * into clean multi-line Markdown list items while preserving 2nd-level nested indentation (`  - subitem`)
 * and never splitting hyphenated identifiers (`sl-ec-seo-go`, `in-flight`).
 */
export function normalizeInlineMarkdownLists(raw: string): string {
  let text = raw.replace(/\r\n/g, '\n').trim()
  if (!text) return ''

  // 1) Split inline em/en-dash separators (` — ` / ` – `) into bullet lines
  if (/\s+[—–]\s+/.test(text) && !text.includes('\n')) {
    text = text
      .split(/\s+[—–]\s+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (/^(?:[-*+]|\d+\.)\s+/.test(s) ? s : `- ${s}`))
      .join('\n')
  }

  // 2) Split inline ASCII bullet markers preceded by sentence punctuation (`。 - `, `； - `, `. - `, `; - `)
  if (/[。；;！!?.]\s+[-*]\s+\S/.test(text)) {
    const expandedLines: string[] = []
    for (const rawLine of text.split('\n')) {
      if (!/[。；;！!?.]\s+[-*]\s+\S/.test(rawLine)) {
        expandedLines.push(rawLine)
        continue
      }
      const leadingIndent = /^(\s{2,})/.exec(rawLine)?.[1] ? '  ' : ''
      const strippedLead = rawLine.trim().replace(/^[-*+]\s+/, '')
      const parts = strippedLead
        .split(/(?<=[。；;！!?.])\s+[-*]\s+/)
        .map((p) => p.trim())
        .filter(Boolean)
      for (const part of parts) {
        expandedLines.push(`${leadingIndent}- ${part}`)
      }
    }
    text = expandedLines.join('\n')
  }

  return text
}

/**
 * Prepare compact Markdown within character & bullet budgets while keeping nested 2nd-level indentation
 * (`  - ...`) and inline backticks balanced.
 */
export function prepareCompactMarkdown(raw: string, maxChars = 96, maxBullets = 3): string {
  const normalized = normalizeInlineMarkdownLists(raw)
  if (!normalized) return ''

  const rawLines = normalized.split('\n')
  const selectedLines: string[] = []
  let bulletCount = 0
  let usedChars = 0

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    const isNestedBullet = /^\s{2,}(?:[-*+]|\d+\.)\s+/.test(rawLine)
    const isTopBullet = !isNestedBullet && /^(?:[-*+]|\d+\.)\s+/.test(trimmed)

    if (isTopBullet || isNestedBullet) {
      if (bulletCount >= maxBullets) break
      bulletCount += 1
    }

    const indent = isNestedBullet ? '  ' : ''
    const line = `${indent}${trimmed}`
    const remaining = maxChars - usedChars
    if (remaining <= 4) break

    if (trimmed.length <= remaining) {
      selectedLines.push(line)
      usedChars += trimmed.length
    } else {
      let sliced = trimmed.slice(0, Math.max(4, remaining - 1)).trimEnd()
      const backtickCount = (sliced.match(/`/g) || []).length
      if (backtickCount % 2 === 1) {
        sliced += '`'
      }
      selectedLines.push(`${indent}${sliced}…`)
      break
    }
  }

  return selectedLines.join('\n')
}

/**
 * Parse prepared compact Markdown into structured paragraph & 2-level list blocks (zero `dangerouslySetInnerHTML`).
 */
export function parseCompactMarkdownTree(prepared: string): CompactMarkdownBlock[] {
  if (!prepared) return []
  const blocks: CompactMarkdownBlock[] = []

  for (const rawLine of prepared.split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    const isNested = /^\s{2,}(?:[-*+]|\d+\.)\s+/.test(rawLine)
    const orderedMatch = /^(\d+)\.\s+(.+)$/.exec(trimmed)
    const bulletMatch = /^[-*+]\s+(.+)$/.exec(trimmed)

    if (isNested && (bulletMatch || orderedMatch)) {
      const childText = (bulletMatch?.[1] || orderedMatch?.[2] || '').trim()
      const lastBlock = blocks[blocks.length - 1]
      if (lastBlock && lastBlock.kind === 'list' && lastBlock.items.length > 0) {
        lastBlock.items[lastBlock.items.length - 1]!.children.push(childText)
        continue
      }
    }

    if (bulletMatch || orderedMatch) {
      const isOrdered = Boolean(orderedMatch)
      const itemText = (bulletMatch?.[1] || orderedMatch?.[2] || '').trim()
      const lastBlock = blocks[blocks.length - 1]
      if (lastBlock && lastBlock.kind === 'list' && lastBlock.ordered === isOrdered) {
        lastBlock.items.push({ text: itemText, children: [] })
      } else {
        blocks.push({ kind: 'list', ordered: isOrdered, items: [{ text: itemText, children: [] }] })
      }
      continue
    }

    blocks.push({ kind: 'paragraph', text: trimmed })
  }

  return blocks
}

function renderInlineSpans(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return tokens
    .filter((tok) => tok.length > 0)
    .map((tok, i) => {
      if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
        return (
          <code key={i} className="rounded border border-accent/20 bg-accent/10 px-1 py-0 font-mono text-[10px] text-ink">
            {tok.slice(1, -1)}
          </code>
        )
      }
      if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
        return (
          <strong key={i} className="font-semibold text-ink">
            {tok.slice(2, -2)}
          </strong>
        )
      }
      return <React.Fragment key={i}>{tok}</React.Fragment>
    })
}

/**
 * Pure React JSX compact Markdown preview for Treemap tiles, hover Tooltips, and Focus briefs.
 * Supports 1st-level & 2nd-level nested lists, **bold**, and inline `code` chips with zero HTML injection or extra whitespace.
 */
export function WorkdeskCompactMarkdown({ value, maxChars = 96, maxBullets = 3, size = 'xs', className }: WorkdeskCompactMarkdownProps) {
  const blocks = useMemo(() => parseCompactMarkdownTree(prepareCompactMarkdown(value, maxChars, maxBullets)), [maxBullets, maxChars, value])

  if (blocks.length === 0) return null

  return (
    <div
      data-testid="workdesk-compact-markdown"
      className={cn('flex min-w-0 flex-col gap-0.5 break-words whitespace-normal text-ink-muted', size === 'xs' ? 'text-[11px] leading-[1.35]' : 'text-xs leading-snug', className)}
    >
      {blocks.map((block, bIdx) => {
        if (block.kind === 'paragraph') {
          return (
            <p key={bIdx} className="m-0">
              {renderInlineSpans(block.text)}
            </p>
          )
        }
        const ListTag = block.ordered ? 'ol' : 'ul'
        return (
          <ListTag key={bIdx} className={cn('m-0 space-y-0.5', block.ordered ? 'list-decimal pl-4 marker:text-ink-soft' : 'list-disc pl-3.5 marker:text-accent')}>
            {block.items.map((item, idx) => (
              <li key={idx} className="m-0">
                <span>{renderInlineSpans(item.text)}</span>
                {item.children.length > 0 ? (
                  <ul className="m-0 mt-0.5 list-[circle] space-y-0.5 pl-3.5 marker:text-ink-soft">
                    {item.children.map((sub, sIdx) => (
                      <li key={sIdx} className="m-0">
                        {renderInlineSpans(sub)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ListTag>
        )
      })}
    </div>
  )
}
