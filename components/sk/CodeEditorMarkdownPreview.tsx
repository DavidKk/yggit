'use client'

import { marked } from 'marked'
import React, { useEffect, useRef, useState } from 'react'

import { renderMarkdownWithHighlight } from '@/components/git/gitHighlight'
import { markdownBody } from '@/components/git/markdown'
import { installTableResizers } from '@/components/git/markdownTableResizer'
import { cn } from '@/lib/utils'

interface CodeEditorMarkdownPreviewProps {
  value: string
  themeMode: 'light' | 'dark'
  placeholder?: string
  className?: string
}

/**
 * In-pane Markdown preview rendered inside the unified `CodeEditor` surface.
 */
export function CodeEditorMarkdownPreview({ value, themeMode, placeholder, className }: CodeEditorMarkdownPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [html, setHtml] = useState<string>(() => {
    if (!value.trim()) return ''
    try {
      marked.setOptions({ gfm: true, breaks: false })
      return marked.parse(value, { async: false }) as string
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
    renderMarkdownWithHighlight(value, themeMode)
      .then((rendered) => {
        if (!cancelled) setHtml(rendered)
      })
      .catch(() => {
        if (!cancelled) {
          try {
            marked.setOptions({ gfm: true, breaks: false })
            setHtml(marked.parse(value, { async: false }) as string)
          } catch {
            // Keep existing html on fallback error
          }
        }
      })
    return () => {
      cancelled = true
    }
  }, [value, themeMode])

  useEffect(() => {
    if (!containerRef.current) return
    return installTableResizers(containerRef.current)
  }, [html])

  if (!value.trim()) {
    return (
      <div data-testid="code-editor-markdown-preview" className={cn('h-full w-full overflow-y-auto px-4 py-3 text-xs text-ink-soft/70', className)}>
        {placeholder || ''}
      </div>
    )
  }

  return (
    <div data-testid="code-editor-markdown-preview" className={cn('h-full w-full overflow-y-auto px-4 py-3', className)}>
      <article ref={containerRef} className={cn(markdownBody, 'text-xs')} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
