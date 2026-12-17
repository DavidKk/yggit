'use client'

import React, { type ReactNode, useRef } from 'react'
import { LuFolderOpen } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, MarkdownComposer } from '@/components/sk'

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
  /** Optional handler invoked when user imports a local SKILL.md file from the editor toolbar. */
  onImportFile?: (text: string, fileName: string) => void
  importLabel?: string
  importTooltip?: string
  className?: string
}

/**
 * Specialized SKILL.md composer layered over shared `MarkdownComposer`
 * (compact YAML frontmatter header strip, frontmatter line-offset click-to-edit, and optional toolbar SKILL.md import).
 */
export function SkillMarkdownComposer({
  editorLabel = 'SKILL.md',
  languageLabel = 'Markdown',
  copyable = true,
  height = 380,
  headerActions,
  onImportFile,
  importLabel,
  importTooltip,
  ...rest
}: SkillMarkdownComposerProps) {
  const t = useT()
  const notify = useNotification()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !onImportFile) return
    try {
      const text = await file.text()
      onImportFile(text, file.name)
    } catch {
      notify.error(t('gitAgent.skillReadFailed') || 'Failed to read SKILL.md')
    }
  }

  const canImport = Boolean(onImportFile && !rest.readOnly && !rest.disabled)
  const resolvedLabel = importLabel || t('gitAgent.teamAdminSkillChooseFileBtn') || 'Import SKILL.md'
  const resolvedTooltip = importTooltip || t('gitAgent.teamAdminSkillQuickLoadDesc') || 'Import a local SKILL.md file'

  const mergedHeaderActions =
    canImport || headerActions ? (
      <>
        {canImport ? (
          <>
            <input ref={fileInputRef} type="file" accept=".md,text/markdown" onChange={(e) => void handleFileChange(e)} className="hidden" />
            <Button
              type="button"
              variant="plain"
              size="mini"
              tooltip={resolvedTooltip}
              aria-label={resolvedTooltip}
              data-testid="skill-import-file-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <LuFolderOpen className="size-3.5" aria-hidden="true" />
              <span>{resolvedLabel}</span>
            </Button>
          </>
        ) : null}
        {headerActions}
      </>
    ) : undefined

  return (
    <MarkdownComposer
      {...rest}
      editorLabel={editorLabel}
      languageLabel={languageLabel}
      copyable={copyable}
      height={height}
      headerActions={mergedHeaderActions}
      compactPreview
      frontmatterChips
      previewBreaks={false}
      resetEditingOnExternalChange
      codePinTestId="skill-code-pin-btn"
      wrapperProps={{ 'data-testid': 'skill-markdown-composer' } as React.HTMLAttributes<HTMLDivElement>}
    />
  )
}
