'use client'

import React, { type ReactNode } from 'react'

import { MarkdownComposer } from '@/components/sk'

export interface SkillMarkdownComposerProps {
  id?: string
  value: string
  onChange: (next: string) => void
  editorLabel?: string
  languageLabel?: string
  statsText?: string
  placeholder?: string
  autoFocus?: boolean
  readOnly?: boolean
  disabled?: boolean
  copyable?: boolean
  clearable?: boolean
  height?: number | string
  headerActions?: ReactNode
  className?: string
}

/**
 * Specialized SKILL.md composer layered over shared `MarkdownComposer`
 * (compact YAML frontmatter header strip + frontmatter line-offset click-to-edit).
 */
export function SkillMarkdownComposer({ editorLabel = 'SKILL.md', languageLabel = 'Markdown', copyable = true, height = 380, ...rest }: SkillMarkdownComposerProps) {
  return (
    <MarkdownComposer
      {...rest}
      editorLabel={editorLabel}
      languageLabel={languageLabel}
      copyable={copyable}
      height={height}
      compactPreview
      frontmatterChips
      previewBreaks={false}
      resetEditingOnExternalChange
      codePinTestId="skill-code-pin-btn"
      wrapperProps={{ 'data-testid': 'skill-markdown-composer' } as React.HTMLAttributes<HTMLDivElement>}
    />
  )
}
