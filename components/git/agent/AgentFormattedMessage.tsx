'use client'

import React, { useMemo } from 'react'

import { StashTooltipContent } from '@/components/git/sidebar/StashTooltipContent'
import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'

const STASH_REF_EXACT_RE = /^stash@\{\d+\}$/
const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\bstash@\{\d+\})/g
const STASH_TEXT_RE = /(\bstash@\{\d+\})/g

const JSON_SUFFIX_RE = /(\{\s*"(?:ok|total|matching|returned|items|error|data)"\s*:[\s\S]*)$/

function isRawJsonLikeLine(line: string): boolean {
  const trimmed = line.trim()
  return (trimmed.startsWith('{') || trimmed.startsWith('[')) && /"[^"]+"\s*:/.test(trimmed)
}

function renderInlineWithOptionalJsonSuffix(text: string): React.ReactNode {
  const match = JSON_SUFFIX_RE.exec(text)
  if (!match || match.index <= 0) {
    return <InlineFormatted text={text} />
  }
  const prefix = text.slice(0, match.index)
  const jsonPart = match[1]
  return (
    <>
      <InlineFormatted text={prefix} />
      <code className="font-mono text-[11px] text-ink-soft break-all whitespace-pre-wrap">{jsonPart}</code>
    </>
  )
}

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
            ? 'mx-0.5 inline m-0 border-0 bg-accent/12 rounded px-1.5 py-0.5 text-left whitespace-normal break-words [overflow-wrap:anywhere] [box-decoration-clone] [font-size:inherit] [line-height:inherit] align-baseline font-medium text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:bg-accent/20 hover:decoration-accent transition-colors cursor-pointer'
            : `inline m-0 border-0 bg-transparent p-0 text-left whitespace-normal break-words [overflow-wrap:anywhere] [font-size:inherit] [line-height:inherit] align-baseline ${bold ? 'font-semibold' : 'font-medium'} text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:text-accent/85 hover:decoration-accent transition-colors cursor-pointer`
        }
        aria-label={ariaLabel}
      >
        <span className="break-words [overflow-wrap:anywhere]">{displayName}</span>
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
      if (isRawJsonLikeLine(line)) {
        return (
          <p key={index} className="my-0.5 font-mono text-[11px] text-ink-soft break-all whitespace-pre-wrap">
            {line}
          </p>
        )
      }
      if (/^[-*]\s+/.test(line)) {
        return (
          <li key={index} className="ml-3.5 list-disc my-0.5 break-words [overflow-wrap:anywhere]">
            {renderInlineWithOptionalJsonSuffix(line.replace(/^[-*]\s+/, ''))}
          </li>
        )
      }
      if (/^\d+\.\s+/.test(line)) {
        return (
          <li key={index} className="ml-3.5 list-decimal my-0.5 break-words [overflow-wrap:anywhere]">
            {renderInlineWithOptionalJsonSuffix(line.replace(/^\d+\.\s+/, ''))}
          </li>
        )
      }
      if (/^#{1,3}\s+/.test(line)) {
        return (
          <p key={index} className="font-semibold text-ink my-1 break-words [overflow-wrap:anywhere]">
            <InlineFormatted text={line.replace(/^#{1,3}\s+/, '')} />
          </p>
        )
      }
      if (!line.trim()) {
        return <div key={index} className="h-1.5" />
      }
      return (
        <p key={index} className="my-0.5 break-words [overflow-wrap:anywhere]">
          {renderInlineWithOptionalJsonSuffix(line)}
        </p>
      )
    })
  }, [content])

  return <div className="min-w-0 space-y-0.5 leading-relaxed break-words [overflow-wrap:anywhere]">{parts}</div>
}
