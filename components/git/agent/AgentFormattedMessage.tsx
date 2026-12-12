'use client'

import { useRouter } from 'next/navigation'
import React, { useMemo } from 'react'

import { StashTooltipContent } from '@/components/git/sidebar/StashTooltipContent'
import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { useModeHref } from '@/lib/git/driver'
import { stripLocalPrefix } from '@/lib/git/route-mode'

const STASH_REF_EXACT_RE = /^stash@\{\d+\}$/
const COMMIT_HASH_EXACT_RE = /^[0-9a-f]{7,40}$/i
const COMMIT_HASH_WITH_ALPHA_RE = /^(?=.*[a-f])[0-9a-f]{7,40}$/i
const MARKDOWN_LINK_EXACT_RE = /^\[([^\]]+)\]\(([^)\s]+)\)$/
const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|\bstash@\{\d+\})/g
const STASH_TEXT_RE = /(\bstash@\{\d+\})/g
const BRANCH_DELIM_RE = /([\s,，。；;：:（）()[\]【】「」"'<>、]+)/

const JSON_SUFFIX_RE = /(\{\s*"(?:ok|total|matching|returned|items|error|data)"\s*:[\s\S]*)$/

type BranchLookupTarget = { section: 'local' | 'remote'; name: string }

function locateChipClassName(inlineCode: boolean, bold: boolean): string {
  return inlineCode
    ? 'mx-0.5 inline m-0 border-0 bg-accent/12 rounded px-1.5 py-0.5 text-left whitespace-normal break-words [overflow-wrap:anywhere] [box-decoration-clone] [font-size:inherit] [line-height:inherit] align-baseline font-medium text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:bg-accent/20 hover:decoration-accent transition-colors cursor-pointer'
    : `inline m-0 border-0 bg-transparent p-0 text-left whitespace-normal break-words [overflow-wrap:anywhere] [font-size:inherit] [line-height:inherit] align-baseline ${bold ? 'font-semibold' : 'font-medium'} text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:text-accent/85 hover:decoration-accent transition-colors cursor-pointer`
}

function triggerSidebarLocate(spotlight: ReturnType<typeof useOptionalSpotlight>, section: 'local' | 'remote' | 'stash', id: string) {
  if (spotlight?.locateSidebarItem) {
    spotlight.locateSidebarItem(section, id)
  } else if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yggit:locate_sidebar_item', { detail: { section, id } }))
  }
}

function triggerCommitLocate(spotlight: ReturnType<typeof useOptionalSpotlight>, hash: string) {
  if (spotlight?.focusTarget) {
    spotlight.focusTarget(hash)
  } else if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yggit:locate_commit', { detail: { hash } }))
  }
}

function resolveBranchToken(token: string, branchLookup?: Map<string, BranchLookupTarget>): { match: BranchLookupTarget; suffix: string } | null {
  if (!branchLookup || branchLookup.size === 0 || !token) return null
  const exact = branchLookup.get(token)
  if (exact) return { match: exact, suffix: '' }
  if (token.length > 1 && /[.,:;]$/.test(token)) {
    const trimmed = token.slice(0, -1)
    const hit = branchLookup.get(trimmed)
    if (hit) return { match: hit, suffix: token.slice(-1) }
  }
  return null
}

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
  const isDeleted =
    spotlight?.isSidebarTargetDeleted?.({
      section: 'stash',
      id: stashId,
      role: 'related',
      evidenceGrade: 'Fact',
      reason: '',
    }) ?? false
  const deletedLabel = t('gitAgent.sidebarSpotlightDeleted') || 'Deleted'
  const deletedTooltip = t('gitAgent.sidebarSpotlightDeletedTooltip') || 'Target has been deleted and cannot be located'
  const ariaLabel = isDeleted ? `${stashId} (${deletedLabel})` : t('gitAgent.locateStashTooltip', { stash: stashId }) || `Locate ${stashId} in Stash panel`
  const tooltipNode = isDeleted ? deletedTooltip : resolvedStash ? <StashTooltipContent stash={resolvedStash} /> : ariaLabel

  const handleClick = (e: React.MouseEvent) => {
    if (isDeleted) return
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : ''
    if (sel) return
    e.stopPropagation()
    triggerSidebarLocate(spotlight, 'stash', stashId)
  }

  return (
    <Tooltip content={tooltipNode} placement="top">
      <button
        type="button"
        disabled={isDeleted}
        onClick={handleClick}
        className={
          isDeleted
            ? 'inline-flex max-w-full min-w-0 items-center gap-1 rounded border border-line/60 bg-panel-2/60 px-1 py-0.5 text-[11px] font-mono text-ink-soft/75 line-through cursor-not-allowed opacity-75'
            : locateChipClassName(inlineCode, bold)
        }
        aria-label={ariaLabel}
      >
        <span className="break-words [overflow-wrap:anywhere]">{displayName}</span>
        {isDeleted ? <span className="no-underline text-[10px] font-sans text-fail">({deletedLabel})</span> : null}
      </button>
    </Tooltip>
  )
}

function BranchLocateChip({ branchName, section, bold = false, inlineCode = false }: { branchName: string; section: 'local' | 'remote'; bold?: boolean; inlineCode?: boolean }) {
  const t = useT()
  const spotlight = useOptionalSpotlight()
  const isDeleted =
    spotlight?.isSidebarTargetDeleted?.({
      section,
      id: branchName,
      role: 'related',
      evidenceGrade: 'Fact',
      reason: '',
    }) ?? false
  const deletedLabel = t('gitAgent.sidebarSpotlightDeleted') || 'Deleted'
  const deletedTooltip = t('gitAgent.sidebarSpotlightDeletedTooltip') || 'Target has been deleted and cannot be located'
  const ariaLabel = isDeleted ? `${branchName} (${deletedLabel})` : t('gitAgent.locateBranchTooltip', { branch: branchName }) || `Focus branch ${branchName} in sidebar`

  const handleClick = (e: React.MouseEvent) => {
    if (isDeleted) return
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : ''
    if (sel) return
    e.stopPropagation()
    triggerSidebarLocate(spotlight, section, branchName)
  }

  return (
    <Tooltip content={isDeleted ? deletedTooltip : ariaLabel} placement="top">
      <button
        type="button"
        disabled={isDeleted}
        onClick={handleClick}
        className={
          isDeleted
            ? 'inline-flex max-w-full min-w-0 items-center gap-1 rounded border border-line/60 bg-panel-2/60 px-1 py-0.5 text-[11px] font-mono text-ink-soft/75 line-through cursor-not-allowed opacity-75'
            : locateChipClassName(inlineCode, bold)
        }
        aria-label={ariaLabel}
      >
        <span className="break-words [overflow-wrap:anywhere]">{branchName}</span>
        {isDeleted ? <span className="no-underline text-[10px] font-sans text-fail">({deletedLabel})</span> : null}
      </button>
    </Tooltip>
  )
}

function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter()
  } catch {
    return null
  }
}

function classifySafeHref(rawHref: string): { kind: 'internal' | 'external'; href: string } | null {
  const trimmed = rawHref.trim()
  if (!trimmed) return null
  // Allow same-origin internal paths while blocking protocol-relative `//...`
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return { kind: 'internal', href: trimmed }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return { kind: 'external', href: parsed.toString() }
    }
  } catch {
    // Reject invalid URLs or unsafe schemes (e.g. javascript:, data:)
  }
  return null
}

function MarkdownSafeLink({ label, href }: { label: string; href: string }) {
  const router = useOptionalRouter()
  const modeHref = useModeHref()
  const safe = classifySafeHref(href)

  if (!safe) {
    return <span>{`[${label}](${href})`}</span>
  }

  if (safe.kind === 'external') {
    return (
      <a href={safe.href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={locateChipClassName(false, false)}>
        <span>{label}</span>
      </a>
    )
  }

  const stripped = stripLocalPrefix(safe.href)
  const shouldScopeToMode = /^\/(?:workdesk|git|settings|import|privacy|admin)(?:\/|$|\?)/.test(stripped) || stripped === '/'
  const resolvedHref = shouldScopeToMode ? modeHref(safe.href) : safe.href

  const handleInternalClick = (e: React.MouseEvent) => {
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : ''
    if (sel) return
    e.preventDefault()
    e.stopPropagation()
    if (router) {
      router.push(resolvedHref)
    } else if (typeof window !== 'undefined') {
      window.location.assign(resolvedHref)
    }
  }

  return (
    <a href={resolvedHref} onClick={handleInternalClick} className={locateChipClassName(false, false)}>
      <span>{label}</span>
    </a>
  )
}

function CommitLocateChip({ hash, bold = false, inlineCode = false }: { hash: string; bold?: boolean; inlineCode?: boolean }) {
  const t = useT()
  const spotlight = useOptionalSpotlight()
  const shortLabel = hash.length > 10 ? hash.slice(0, 7) : hash
  const ariaLabel = t('gitAgent.locateCommitTooltip', { commit: shortLabel }) || `Jump to commit ${shortLabel}`

  const handleClick = (e: React.MouseEvent) => {
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : ''
    if (sel) return
    e.stopPropagation()
    triggerCommitLocate(spotlight, hash)
  }

  return (
    <Tooltip content={ariaLabel} placement="top">
      <button type="button" onClick={handleClick} className={`${locateChipClassName(inlineCode, bold)} font-mono`} aria-label={ariaLabel}>
        <span>{hash}</span>
      </button>
    </Tooltip>
  )
}

function isCommitHashToken(token: string, prevDelim?: string, nextDelim?: string): boolean {
  if (!COMMIT_HASH_EXACT_RE.test(token)) return false
  if (prevDelim?.endsWith('[') && nextDelim?.startsWith(']')) return true
  return COMMIT_HASH_WITH_ALPHA_RE.test(token)
}

function TextWithInteractiveRefs({ text, bold = false }: { text: string; bold?: boolean }) {
  const spotlight = useOptionalSpotlight()
  const branchLookup = spotlight?.sidebarBranchLookup
  const chunks = useMemo(() => text.split(STASH_TEXT_RE).filter(Boolean), [text])

  const renderPlain = (keyPrefix: string, segment: string) => {
    const parts = segment.split(BRANCH_DELIM_RE).filter(Boolean)
    return parts.map((part, pIdx) => {
      const resolved = resolveBranchToken(part, branchLookup)
      if (resolved) {
        return (
          <React.Fragment key={`${keyPrefix}-${pIdx}`}>
            <BranchLocateChip branchName={resolved.match.name} section={resolved.match.section} bold={bold} />
            {resolved.suffix}
          </React.Fragment>
        )
      }
      if (isCommitHashToken(part, parts[pIdx - 1], parts[pIdx + 1])) {
        return <CommitLocateChip key={`${keyPrefix}-${pIdx}`} hash={part} bold={bold} />
      }
      return bold ? (
        <strong key={`${keyPrefix}-${pIdx}`} className="font-semibold text-ink">
          {part}
        </strong>
      ) : (
        <span key={`${keyPrefix}-${pIdx}`}>{part}</span>
      )
    })
  }

  return <>{chunks.map((chunk, idx) => (STASH_REF_EXACT_RE.test(chunk) ? <StashLocateChip key={idx} stashId={chunk} bold={bold} /> : renderPlain(`seg-${idx}`, chunk)))}</>
}

/** Formats inline bold, inline code, and clickable stash / branch / commit locate chips. */
function InlineFormatted({ text }: { text: string }) {
  const spotlight = useOptionalSpotlight()
  const branchLookup = spotlight?.sidebarBranchLookup
  const tokens = useMemo(() => text.split(INLINE_TOKEN_RE).filter(Boolean), [text])

  return (
    <>
      {tokens.map((token, idx) => {
        if (token.startsWith('`') && token.endsWith('`')) {
          const inner = token.slice(1, -1)
          const trimmedInner = inner.trim()
          if (STASH_REF_EXACT_RE.test(trimmedInner)) {
            return <StashLocateChip key={idx} stashId={trimmedInner} inlineCode />
          }
          const branchHit = branchLookup?.get(trimmedInner)
          if (branchHit) {
            return <BranchLocateChip key={idx} branchName={branchHit.name} section={branchHit.section} inlineCode />
          }
          if (COMMIT_HASH_EXACT_RE.test(trimmedInner) && !/^20\d{6}$/.test(trimmedInner)) {
            return <CommitLocateChip key={idx} hash={trimmedInner} inlineCode />
          }
          return (
            <code key={idx} className="rounded bg-[var(--overlay-10)] px-1 py-0.5 font-mono text-[11px] text-accent font-medium mx-0.5">
              {inner}
            </code>
          )
        }
        if (token.startsWith('**') && token.endsWith('**')) {
          return <TextWithInteractiveRefs key={idx} text={token.slice(2, -2)} bold />
        }
        const mdLinkMatch = MARKDOWN_LINK_EXACT_RE.exec(token)
        if (mdLinkMatch) {
          return <MarkdownSafeLink key={idx} label={mdLinkMatch[1]} href={mdLinkMatch[2]} />
        }
        if (STASH_REF_EXACT_RE.test(token)) {
          return <StashLocateChip key={idx} stashId={token} />
        }
        return <TextWithInteractiveRefs key={idx} text={token} />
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
