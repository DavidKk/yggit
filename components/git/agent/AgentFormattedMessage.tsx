'use client'

import React, { useMemo } from 'react'

import { StashTooltipContent } from '@/components/git/sidebar/StashTooltipContent'
import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'

const STASH_REF_EXACT_RE = /^stash@\{\d+\}$/
const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\bstash@\{\d+\})/g
const STASH_TEXT_RE = /(\bstash@\{\d+\})/g

function StashLocateChip({ stashId, bold = false, inlineCode = false }: { stashId: string; bold?: boolean; inlineCode?: boolean }) {
  const t = useT()
  const spotlight = useOptionalSpotlight()
  const resolvedStash = spotlight?.sidebarStashesMap?.get(stashId)
  const displayName = resolvedStash?.subject?.trim() || stashId
  const ariaLabel = t('gitAgent.locateStashTooltip', { stash: stashId }) || `Locate ${stashId} in Stash panel`
  const tooltipNode = resolvedStash ? <StashTooltipContent stash={resolvedStash} /> : ariaLabel

  const handleClick = (e: React.MouseEvent) => {
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : ''
    if (sel) return
    e.stopPropagation()
    if (spotlight?.locateSidebarItem) {
      spotlight.locateSidebarItem('stash', stashId)
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:locate_sidebar_item', { detail: { section: 'stash', id: stashId } }))
    }
  }

  return (
    <Tooltip content={tooltipNode} placement="top">
      <button
        type="button"
        onClick={handleClick}
        className={
          inlineCode
            ? 'mx-0.5 inline-flex max-w-full items-center rounded bg-accent/12 px-1.5 py-0.5 text-left text-[11px] font-medium text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:bg-accent/20 hover:decoration-accent transition-colors cursor-pointer'
            : `inline max-w-full items-baseline border-0 bg-transparent p-0 text-left text-xs ${bold ? 'font-semibold' : 'font-medium'} text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:text-accent/85 hover:decoration-accent transition-colors cursor-pointer`
        }
        aria-label={ariaLabel}
      >
        <span className="truncate">{displayName}</span>
      </button>
    </Tooltip>
  )
}

function TextWithStashLinks({ text, bold = false }: { text: string; bold?: boolean }) {
  const chunks = useMemo(() => text.split(STASH_TEXT_RE).filter(Boolean), [text])
  return (
    <>
      {chunks.map((chunk, idx) =>
        STASH_REF_EXACT_RE.test(chunk) ? (
          <StashLocateChip key={idx} stashId={chunk} bold={bold} />
        ) : bold ? (
          <strong key={idx} className="font-semibold text-ink">
            {chunk}
          </strong>
        ) : (
          <span key={idx}>{chunk}</span>
        )
      )}
    </>
  )
}

/** Formats inline bold, inline code, and clickable `stash@{N}` panel locate chips. */
function InlineFormatted({ text }: { text: string }) {
  const tokens = useMemo(() => text.split(INLINE_TOKEN_RE).filter(Boolean), [text])

  return (
    <>
      {tokens.map((token, idx) => {
        if (token.startsWith('`') && token.endsWith('`')) {
          const inner = token.slice(1, -1)
          if (STASH_REF_EXACT_RE.test(inner.trim())) {
            return <StashLocateChip key={idx} stashId={inner.trim()} inlineCode />
          }
          return (
            <code key={idx} className="rounded bg-[var(--overlay-10)] px-1 py-0.5 font-mono text-[11px] text-accent font-medium mx-0.5">
              {inner}
            </code>
          )
        }
        if (token.startsWith('**') && token.endsWith('**')) {
          return <TextWithStashLinks key={idx} text={token.slice(2, -2)} bold />
        }
        if (STASH_REF_EXACT_RE.test(token)) {
          return <StashLocateChip key={idx} stashId={token} />
        }
        return <span key={idx}>{token}</span>
      })}
    </>
  )
}

/** Formats LLM responses with simple markdown parsing and clickable stash references. */
export function AgentFormattedMessage({ content }: { content: string }) {
  const parts = useMemo(() => {
    const lines = content.split('\n')
    return lines.map((line, index) => {
      if (/^[-*]\s+/.test(line)) {
        return (
          <li key={index} className="ml-3.5 list-disc my-0.5">
            <InlineFormatted text={line.replace(/^[-*]\s+/, '')} />
          </li>
        )
      }
      if (/^\d+\.\s+/.test(line)) {
        return (
          <li key={index} className="ml-3.5 list-decimal my-0.5">
            <InlineFormatted text={line.replace(/^\d+\.\s+/, '')} />
          </li>
        )
      }
      if (/^#{1,3}\s+/.test(line)) {
        return (
          <p key={index} className="font-semibold text-ink my-1">
            <InlineFormatted text={line.replace(/^#{1,3}\s+/, '')} />
          </p>
        )
      }
      if (!line.trim()) {
        return <div key={index} className="h-1.5" />
      }
      return (
        <p key={index} className="my-0.5">
          <InlineFormatted text={line} />
        </p>
      )
    })
  }, [content])

  return <div className="space-y-0.5 leading-relaxed">{parts}</div>
}
