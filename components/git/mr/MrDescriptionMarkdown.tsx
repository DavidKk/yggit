'use client'

import { Marked } from 'marked'
import { useEffect, useRef, useState } from 'react'

import { renderMarkdownWithHighlight } from '@/components/git/gitHighlight'
import { markdownBody } from '@/components/git/markdown'
import { installTableResizers } from '@/components/git/markdownTableResizer'
import { useThemeMode } from '@/components/theme/ThemeProvider'
import { sanitizeMrMarkdownHtml } from '@/lib/git/mr-links'
import { cn } from '@/lib/utils'

function renderSyncMarkdown(value: string): string {
  if (!value.trim()) return ''
  try {
    const parser = new Marked({ gfm: true, breaks: true, async: false })
    const parsed = parser.parse(value, { async: false })
    return typeof parsed === 'string' ? sanitizeMrMarkdownHtml(parsed) : ''
  } catch {
    return ''
  }
}

/**
 * Renders PR/MR description Markdown with world-tree typography, GitHub/GitLab line breaks,
 * Shiki code fence highlighting, resizable tables, and sanitized external links.
 */
export function MrDescriptionMarkdown({ value, className }: { value: string; className?: string }) {
  const theme = useThemeMode()
  const containerRef = useRef<HTMLDivElement>(null)
  const [html, setHtml] = useState<string>(() => renderSyncMarkdown(value))

  useEffect(() => {
    setHtml(renderSyncMarkdown(value))
    if (!value.trim()) return
    let cancelled = false
    void renderMarkdownWithHighlight(value, theme, { breaks: true })
      .then((rendered) => {
        if (!cancelled && typeof rendered === 'string') {
          setHtml(sanitizeMrMarkdownHtml(rendered))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [value, theme])

  useEffect(() => {
    if (!containerRef.current) return
    return installTableResizers(containerRef.current)
  }, [html])

  if (!html) {
    return (
      <div data-testid="mr-description-markdown" className={cn('whitespace-pre-wrap break-words text-[13px] leading-[1.7] text-ink', className)}>
        {value}
      </div>
    )
  }

  return (
    <article
      ref={containerRef}
      data-testid="mr-description-markdown"
      className={cn(
        markdownBody,
        'text-[13px] leading-[1.7] [&_p:first-child]:mt-0 [&_h1:first-child]:mt-0 [&_h2:first-child]:mt-0 [&_ul:first-child]:mt-0',
        // Hang heading decorations into the left gutter so heading text aligns flush with body paragraphs.
        '[&_h1]:relative [&_h1]:border-l-0 [&_h1]:pl-0 [&_h1]:before:content-[""] [&_h1]:before:absolute [&_h1]:before:-left-3.5 [&_h1]:before:top-[0.18em] [&_h1]:before:bottom-[0.18em] [&_h1]:before:w-[3.5px] [&_h1]:before:rounded-full [&_h1]:before:bg-accent',
        '[&_h3]:relative [&_h3]:block [&_h3]:before:absolute [&_h3]:before:-left-3.5 [&_h3]:before:top-[0.55em] [&_h3]:before:block',
        className
      )}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
