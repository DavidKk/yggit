'use client'

import { marked } from 'marked'
import React, { useEffect, useRef, useState } from 'react'

import { renderMarkdownWithHighlight } from '@/components/git/gitHighlight'
import { markdownBody } from '@/components/git/markdown'
import { installTableResizers } from '@/components/git/markdownTableResizer'
import { sanitizeMrMarkdownHtml } from '@/lib/git/mr-links'
import { cn } from '@/lib/utils'

interface CodeEditorMarkdownPreviewProps {
  value: string
  themeMode: 'light' | 'dark'
  placeholder?: string
  sanitize?: boolean
  breaks?: boolean
  compact?: boolean
  className?: string
}

const COMPACT_MARKDOWN_OVERRIDES = cn(
  'text-xs leading-[1.55]',
  '[&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
  '[&_h1]:mt-0 [&_h1]:mb-2 [&_h1]:text-[14px] [&_h1]:before:-left-[14px] [&_h1]:before:w-[3px]',
  '[&_h2]:mt-2.5 [&_h2]:mb-1.5 [&_h2]:text-[13px] [&_h2]:after:mt-1',
  '[&_h3]:mt-2 [&_h3]:mb-1 [&_h3]:text-xs [&_h3]:before:-left-[13px]',
  '[&_h4]:mt-1.5 [&_h4]:mb-1 [&_h4]:text-xs',
  '[&_p]:my-1.5 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_li]:my-0.5',
  '[&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0 [&_:not(pre)>code]:text-[11px]',
  '[&_pre]:my-2 [&_pre]:p-2 [&_pre]:text-[11px] [&_pre]:leading-[1.5]',
  '[&_blockquote]:my-2 [&_blockquote]:px-3 [&_blockquote]:py-1.5',
  '[&_hr]:my-3'
)

/**
 * In-pane Markdown preview rendered inside the unified `CodeEditor` surface.
 */
export function CodeEditorMarkdownPreview({ value, themeMode, placeholder, sanitize = false, breaks = false, compact = false, className }: CodeEditorMarkdownPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const applySanitize = (raw: string) => (sanitize ? sanitizeMrMarkdownHtml(raw) : raw)
  const [html, setHtml] = useState<string>(() => {
    if (!value.trim()) return ''
    try {
      marked.setOptions({ gfm: true, breaks })
      return applySanitize(marked.parse(value, { async: false }) as string)
    } catch {
      return ''
    }
  })

  useEffect(() => {
    if (!value.trim()) {
      setHtml('')
      return
    }
    let cancelled = false
    renderMarkdownWithHighlight(value, themeMode, { breaks })
      .then((rendered) => {
        if (!cancelled) setHtml(applySanitize(rendered))
      })
      .catch(() => {
        if (!cancelled) {
          try {
            marked.setOptions({ gfm: true, breaks })
            setHtml(applySanitize(marked.parse(value, { async: false }) as string))
          } catch {
            // Keep existing html on fallback error
          }
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [breaks, sanitize, themeMode, value])

  useEffect(() => {
    if (!containerRef.current) return
    return installTableResizers(containerRef.current)
  }, [html])

  if (!value.trim()) {
    return (
      <div
        data-testid="code-editor-markdown-preview"
        className={cn('h-full w-full overflow-y-auto text-xs text-ink-soft/70', compact ? 'pl-8 pr-4 py-2.5' : 'px-4 py-3', className)}
      >
        {placeholder || ''}
      </div>
    )
  }

  return (
    <div data-testid="code-editor-markdown-preview" className={cn('h-full w-full overflow-y-auto', compact ? 'pl-8 pr-4 py-2.5' : 'px-4 py-3', className)}>
      <article ref={containerRef} className={cn(markdownBody, compact ? COMPACT_MARKDOWN_OVERRIDES : 'text-xs')} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
