'use client'

import type { OnMount } from '@monaco-editor/react'
import React, { type FocusEvent, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { LuCodeXml } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk/Button'
import { CodeEditor } from '@/components/sk/CodeEditor'
import type { CodeEditorInlineAssistConfig } from '@/components/sk/CodeEditorInlineAssist'
import { splitMarkdownFrontmatter } from '@/components/sk/CodeEditorMarkdownPreview'
import { type MarkdownCursorPosition, resolvePreviewDomClickToMarkdownPosition } from '@/lib/git/markdown-click-locator'
import { cn } from '@/lib/utils'

export interface MarkdownComposerProps {
  id?: string
  value: string
  onChange: (next: string) => void
  editorLabel?: string
  languageLabel?: string
  statsText?: string
  placeholder?: string
  autoFocus?: boolean
  /** Optional controlled editing state (falls back to internal state when omitted). */
  isEditing?: boolean
  onEditingChange?: (editing: boolean) => void
  /** Automatically return to Preview when `value` changes externally (e.g. file import or reset). */
  resetEditingOnExternalChange?: boolean
  readOnly?: boolean
  disabled?: boolean
  /** Prevents blur/Escape/click from changing editing mode (e.g. while submitting or polishing). */
  locked?: boolean
  copyable?: boolean
  clearable?: boolean
  allowWordWrapToggle?: boolean
  allowCodePin?: boolean
  codePinTestId?: string
  sanitizePreview?: boolean
  previewBreaks?: boolean
  compactPreview?: boolean
  frontmatterChips?: boolean
  height?: number | string
  inlineAssist?: CodeEditorInlineAssistConfig
  headerActions?: ReactNode
  footerContent?: ReactNode
  onSubmitShortcut?: () => void
  onEscape?: () => void
  wrapperProps?: Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'>
  className?: string
}

/**
 * Shared click-to-edit Markdown composer built on CodeEditor:
 * - Rests in compact Markdown Preview when content is non-empty.
 * - Clicking Preview enters raw Markdown source scrolled to the clicked line (while preserving drag-to-copy selection).
 * - Blurring outside or pressing Escape returns to Preview unless pinned via the Code active toggle button.
 */
export function MarkdownComposer({
  id,
  value,
  onChange,
  editorLabel = 'Markdown',
  languageLabel = '',
  statsText,
  placeholder,
  autoFocus = false,
  isEditing: controlledIsEditing,
  onEditingChange,
  resetEditingOnExternalChange = false,
  readOnly = false,
  disabled = false,
  locked = false,
  copyable = false,
  clearable = false,
  allowWordWrapToggle = true,
  allowCodePin = true,
  codePinTestId = 'markdown-code-pin-btn',
  sanitizePreview = false,
  previewBreaks = false,
  compactPreview = true,
  frontmatterChips = false,
  height,
  inlineAssist,
  headerActions,
  footerContent,
  onSubmitShortcut,
  onEscape,
  wrapperProps,
  className,
}: MarkdownComposerProps) {
  const t = useT()
  const [internalIsEditing, setInternalIsEditing] = useState(() => !readOnly && (autoFocus || !value.trim()))
  const [codePinned, setCodePinned] = useState(false)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null)
  const pendingFocusRef = useRef(autoFocus)
  const pendingCursorRef = useRef<MarkdownCursorPosition | null>(null)
  const internalChangeRef = useRef(false)
  const valueRef = useRef(value)
  const codePinnedRef = useRef(codePinned)
  const lockedRef = useRef(locked)
  const submitShortcutRef = useRef(onSubmitShortcut)
  const escapeRef = useRef(onEscape)

  valueRef.current = value
  codePinnedRef.current = codePinned
  lockedRef.current = locked
  submitShortcutRef.current = onSubmitShortcut
  escapeRef.current = onEscape

  const effectiveIsEditing = controlledIsEditing ?? internalIsEditing
  const setEditing = (next: boolean) => {
    if (controlledIsEditing === undefined) {
      setInternalIsEditing(next)
    }
    onEditingChange?.(next)
  }

  const assistActive = Boolean(inlineAssist && inlineAssist.phase !== 'idle')
  const showPreview = !codePinned && !assistActive && (readOnly || (!effectiveIsEditing && Boolean(value.trim())))

  useEffect(() => {
    if (!resetEditingOnExternalChange) return
    if (internalChangeRef.current) {
      internalChangeRef.current = false
      return
    }
    if (!codePinnedRef.current && !readOnly && value.trim()) {
      setEditing(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, resetEditingOnExternalChange, value])

  useEffect(() => {
    if (showPreview) {
      // Unmounting Monaco when Preview mounts invalidates the previous instance ref.
      editorRef.current = null
      return
    }
    if (!pendingFocusRef.current) return
    if (editorRef.current) {
      const target = pendingCursorRef.current
      pendingCursorRef.current = null
      pendingFocusRef.current = false
      if (target) {
        editorRef.current.setPosition(target)
        editorRef.current.revealPositionInCenter(target)
      }
      editorRef.current.focus()
      return
    }
    const fallbackInput = wrapperRef.current?.querySelector('textarea')
    if (fallbackInput) {
      fallbackInput.focus()
    }
  }, [showPreview])

  const enterEditModeFromPreview = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if (readOnly || disabled || locked) return

    // Preserve Preview selection when the user dragged across rendered text to copy.
    if ('clientX' in event) {
      const sel = typeof window !== 'undefined' ? window.getSelection() : null
      if (sel && !sel.isCollapsed && sel.toString().length > 0) return

      const targetEl = event.target instanceof HTMLElement ? event.target : null
      if (frontmatterChips && targetEl?.closest('[data-frontmatter-strip="true"]')) {
        pendingCursorRef.current = { lineNumber: 1, column: 1 }
      } else if (frontmatterChips) {
        const { body, prefixLineCount } = splitMarkdownFrontmatter(value)
        const pos = resolvePreviewDomClickToMarkdownPosition({
          source: body,
          previewContainer: event.currentTarget,
          clientX: event.clientX,
          clientY: event.clientY,
          target: event.target,
        })
        pendingCursorRef.current = {
          lineNumber: pos.lineNumber + prefixLineCount,
          column: pos.column,
        }
      } else {
        pendingCursorRef.current = resolvePreviewDomClickToMarkdownPosition({
          source: value,
          previewContainer: event.currentTarget,
          clientX: event.clientX,
          clientY: event.clientY,
          target: event.target,
        })
      }
    } else {
      pendingCursorRef.current = null
    }

    pendingFocusRef.current = true
    setEditing(true)
  }

  const handleContainerBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (codePinned || assistActive || locked || disabled || readOnly) return
    const nextTarget = e.relatedTarget as Node | null
    if (nextTarget && wrapperRef.current?.contains(nextTarget)) return
    if (value.trim()) {
      setEditing(false)
    }
  }

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor
    const targetCursor = pendingCursorRef.current
    if (targetCursor) {
      pendingCursorRef.current = null
      editor.setPosition(targetCursor)
      editor.revealPositionInCenter(targetCursor)
    }
    if (pendingFocusRef.current || autoFocus) {
      pendingFocusRef.current = false
      editor.focus()
    }
    if (monaco?.KeyMod?.CtrlCmd && monaco?.KeyCode?.Enter) {
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        submitShortcutRef.current?.()
      })
    }
    if (monaco?.KeyCode?.Escape) {
      editor.addCommand(monaco.KeyCode.Escape, () => {
        if (escapeRef.current) {
          escapeRef.current()
          return
        }
        if (!codePinnedRef.current && !lockedRef.current && valueRef.current.trim()) {
          setEditing(false)
        }
      })
    }
  }

  const codeToggleLabel = codePinned ? t('gitAgent.skillUnpinCodeView') || 'Unpin Code view' : t('gitAgent.skillPinCodeView') || 'Pin Code view'

  const toggleCodePin = () => {
    if (disabled || locked) return
    setCodePinned((prev) => {
      const next = !prev
      if (next) {
        pendingCursorRef.current = null
        pendingFocusRef.current = !readOnly
        if (!readOnly) setEditing(true)
      } else if (valueRef.current.trim()) {
        setEditing(false)
      }
      return next
    })
  }

  return (
    <div ref={wrapperRef} {...wrapperProps} className="w-full min-w-0">
      <CodeEditor
        id={id}
        language="markdown"
        lineNumbers="off"
        editorLabel={editorLabel}
        languageLabel={languageLabel}
        statsText={statsText}
        value={value}
        onChange={(next) => {
          internalChangeRef.current = true
          onChange(next)
        }}
        placeholder={placeholder}
        readOnly={readOnly}
        disabled={disabled || locked}
        allowWordWrapToggle={allowWordWrapToggle}
        showViewModeTabs={false}
        copyable={copyable}
        clearable={clearable}
        viewMode={showPreview ? 'preview' : 'source'}
        sanitizePreview={sanitizePreview}
        previewBreaks={previewBreaks}
        compactPreview={compactPreview}
        frontmatterChips={frontmatterChips}
        inlineAssist={inlineAssist}
        previewHint={t('git.mr.editorPreviewClickHint') || 'Click to view or edit Markdown source'}
        onPreviewClick={readOnly ? undefined : enterEditModeFromPreview}
        onBlur={handleContainerBlur}
        onEditorMount={handleEditorMount}
        height={height}
        className={cn('shadow-xs', className ?? (height === undefined ? 'h-[380px]' : undefined))}
        headerActions={
          allowCodePin || headerActions ? (
            <>
              {allowCodePin ? (
                <Button
                  type="button"
                  size="mini"
                  variant="plain"
                  disabled={disabled || locked}
                  aria-pressed={codePinned}
                  aria-label={codeToggleLabel}
                  tooltip={codeToggleLabel}
                  data-testid={codePinTestId}
                  onClick={toggleCodePin}
                  className={cn(codePinned ? 'bg-accent/15 text-accent hover:bg-accent/20 hover:text-accent' : 'text-ink-soft hover:text-ink')}
                >
                  <LuCodeXml className="size-3.5" aria-hidden="true" />
                </Button>
              ) : null}
              {headerActions}
            </>
          ) : undefined
        }
        footerContent={footerContent}
      />
    </div>
  )
}
