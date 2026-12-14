'use client'

import { marked } from 'marked'
import React, { useEffect, useRef, useState } from 'react'

import { renderMarkdownWithHighlight } from '@/components/git/gitHighlight'
import { markdownBody } from '@/components/git/markdown'
import { installTableResizers } from '@/components/git/markdownTableResizer'
import { ScrollArea } from '@/components/sk/ScrollArea'
import { sanitizeMrMarkdownHtml } from '@/lib/git/mr-links'
import { cn } from '@/lib/utils'

interface CodeEditorMarkdownPreviewProps {
  value: string
  themeMode: 'light' | 'dark'
  placeholder?: string
  sanitize?: boolean
  breaks?: boolean
  compact?: boolean
  frontmatterChips?: boolean
  className?: string
}

export interface MarkdownFrontmatterEntry {
  key: string
  value: string
}

export function splitMarkdownFrontmatter(raw: string): {
  frontmatter: MarkdownFrontmatterEntry[]
  body: string
  prefixLineCount: number
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return { frontmatter: [], body: raw, prefixLineCount: 0 }

  const frontmatter: MarkdownFrontmatterEntry[] = []
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx > 0) {
      const key = line.slice(0, idx).trim()
      const val = line
        .slice(idx + 1)
        .trim()
        .replace(/^["']|["']$/g, '')
      if (key && val) frontmatter.push({ key, value: val })
    }
  }
  const body = match[2]
  const prefix = raw.slice(0, raw.length - body.length)
  const prefixLineCount = (prefix.match(/\n/g) || []).length
  return { frontmatter, body, prefixLineCount }
}

const COMPACT_MARKDOWN_OVERRIDES = cn(
  'text-xs leading-[1.55]',
  '[&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
  '[&_h1]:mt-0 [&_h1]:mb-2 [&_h1]:text-[14px] [&_h1]:before:-left-[9px] [&_h1]:before:w-[3px]',
  '[&_h2]:mt-2.5 [&_h2]:mb-1.5 [&_h2]:text-[13px] [&_h2]:after:mt-1',
  '[&_h3]:mt-2 [&_h3]:mb-1 [&_h3]:text-xs [&_h3]:before:-left-[9px]',
  '[&_h4]:mt-1.5 [&_h4]:mb-1 [&_h4]:text-xs',
  '[&_p]:my-1.5 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_li]:my-0.5',
  '[&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0 [&_:not(pre)>code]:text-[11px] [&_:not(pre)>code]:break-words',
  '[&_pre]:my-2 [&_pre]:p-2 [&_pre]:text-[11px] [&_pre]:leading-[1.5]',
  '[&_blockquote]:my-2 [&_blockquote]:px-3 [&_blockquote]:py-1.5',
  '[&_hr]:my-3'
)

/**
 * In-pane Markdown preview rendered inside the unified `CodeEditor` surface.
 */
export function CodeEditorMarkdownPreview({
  value,
  themeMode,
  placeholder,
  sanitize = false,
  breaks = false,
  compact = false,
  frontmatterChips = false,
  className,
}: CodeEditorMarkdownPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const applySanitize = (raw: string) => (sanitize ? sanitizeMrMarkdownHtml(raw) : raw)
  const { frontmatter, body } = React.useMemo(() => (frontmatterChips ? splitMarkdownFrontmatter(value) : { frontmatter: [], body: value }), [frontmatterChips, value])
  const [html, setHtml] = useState<string>(() => {
    if (!body.trim()) return ''
    try {
      marked.setOptions({ gfm: true, breaks })
      return applySanitize(marked.parse(body, { async: false }) as string)
    } catch {
      return ''
    }
  })

  useEffect(() => {
    if (!body.trim()) {
      setHtml('')
      return
    }
    let cancelled = false
    renderMarkdownWithHighlight(body, themeMode, { breaks })
      .then((rendered) => {
        if (!cancelled) setHtml(applySanitize(rendered))
      })
      .catch(() => {
        if (!cancelled) {
          try {
            marked.setOptions({ gfm: true, breaks })
            setHtml(applySanitize(marked.parse(body, { async: false }) as string))
          } catch {
            // Keep existing html on fallback error
          }
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, breaks, sanitize, themeMode])

  useEffect(() => {
    if (!containerRef.current) return
    return installTableResizers(containerRef.current)
  }, [html])

  const paddingClass = compact ? 'pl-5 pr-4 py-2.5' : 'px-4 py-3'

  if (!value.trim()) {
    return (
      <ScrollArea className={cn('h-full min-h-0 w-full flex-1', className)} scrollProps={{ 'data-testid': 'code-editor-markdown-preview' } as React.HTMLAttributes<HTMLDivElement>}>
        <div className={cn('text-xs text-ink-soft/70', paddingClass)}>{placeholder || ''}</div>
      </ScrollArea>
    )
  }

  return (
    <ScrollArea className={cn('h-full min-h-0 w-full flex-1', className)} scrollProps={{ 'data-testid': 'code-editor-markdown-preview' } as React.HTMLAttributes<HTMLDivElement>}>
      {frontmatter.length > 0 && (
        <dl
          data-frontmatter-strip="true"
          className={cn(
            'grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-line/60 bg-panel-2/35 text-[11px]',
            compact ? 'pl-5 pr-4 py-2.5' : 'px-4 py-2.5'
          )}
        >
          {frontmatter.map((item) => (
            <React.Fragment key={item.key}>
              <dt className="font-mono text-ink-soft/85 select-none leading-relaxed">{item.key}</dt>
              <dd className="min-w-0 font-mono text-ink break-words leading-relaxed">{item.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      {body.trim() ? (
        <div className={paddingClass}>
          <article ref={containerRef} className={cn(markdownBody, 'break-words', compact ? COMPACT_MARKDOWN_OVERRIDES : 'text-xs')} dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      ) : null}
    </ScrollArea>
  )
}
