'use client'

import Editor, { type BeforeMount, DiffEditor, type OnMount } from '@monaco-editor/react'
import React, { type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { LuCheck, LuCodeXml, LuCopy, LuEraser, LuEye, LuWrapText } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk/Button'
import { type CodeEditorInlineAssistConfig, CodeEditorInlineAssistDrawer, CodeEditorStatusBar } from '@/components/sk/CodeEditorInlineAssist'
import { CodeEditorMarkdownPreview } from '@/components/sk/CodeEditorMarkdownPreview'
import { controlDisabledShell } from '@/components/sk/control'
import { FormMessageDropdown } from '@/components/sk/FormMessageDropdown'
import { Spinner } from '@/components/sk/Spinner'
import { cn } from '@/lib/utils'

export type CodeEditorViewMode = 'source' | 'preview'
export type CodeEditorWordWrap = 'on' | 'off'

export type CodeEditorProps = {
  id?: string
  value: string
  onChange?: (next: string) => void
  language?: string
  /** Header label on left of toolbar (e.g. "Prompt"). */
  editorLabel?: string
  /** Language tag on right of toolbar (e.g. "Markdown"). */
  languageLabel?: string
  /** Optional footer stats text displayed at bottom-right (e.g. "1.2K chars · ~310 tokens"). */
  statsText?: string
  copyable?: boolean
  copyLabel?: string
  copiedLabel?: string
  clearable?: boolean
  clearLabel?: string
  /** Show word-wrap toggle (`on` / `off`) in the editor toolbar. */
  allowWordWrapToggle?: boolean
  wordWrap?: CodeEditorWordWrap
  defaultWordWrap?: CodeEditorWordWrap
  onWordWrapChange?: (next: CodeEditorWordWrap) => void
  /** Show Source / Markdown Preview view switch in the toolbar (defaults to true for `markdown`). */
  allowPreviewToggle?: boolean
  /** Control visibility of the Source / Preview toggle buttons independently from preview support. */
  showViewModeTabs?: boolean
  /** Control Monaco line numbers visibility (`on` by default). */
  lineNumbers?: 'on' | 'off'
  viewMode?: CodeEditorViewMode
  defaultViewMode?: CodeEditorViewMode
  onViewModeChange?: (next: CodeEditorViewMode) => void
  /** Custom action controls placed at the right side of the toolbar. */
  headerActions?: ReactNode
  /** Custom footer rendered inside the unified editor border (replaces empty status bar). */
  footerContent?: ReactNode
  /** Click handler when viewing Markdown preview (e.g., click preview to switch back to Markdown source). */
  onPreviewClick?: (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => void
  previewHint?: string
  sanitizePreview?: boolean
  previewBreaks?: boolean
  compactPreview?: boolean
  frontmatterChips?: boolean
  onBlur?: (e: FocusEvent<HTMLDivElement>) => void
  onEditorMount?: OnMount
  readOnly?: boolean
  disabled?: boolean
  height?: number | string
  placeholder?: string
  invalid?: boolean
  error?: ReactNode
  warn?: ReactNode
  className?: string
  /** Optional inline Agent assist controller rendered inside the same unified border. */
  inlineAssist?: CodeEditorInlineAssistConfig
}

const YGGIT_EDITOR_LIGHT_THEME = 'yggit-editor-light'
const YGGIT_EDITOR_DARK_THEME = 'yggit-editor-dark'
const IS_TEST_ENV = process.env.NODE_ENV === 'test'

let localMonacoReady = IS_TEST_ENV
let localMonacoPromise: Promise<void> | null = null

function ensureLocalMonacoBundle(): Promise<void> {
  if (localMonacoReady || typeof window === 'undefined') return Promise.resolve()
  if (!localMonacoPromise) {
    localMonacoPromise = Promise.all([import('@monaco-editor/react'), import('@/lib/monaco-local')])
      .then(([reactMonaco, monacoMod]) => {
        if (reactMonaco?.loader && typeof reactMonaco.loader.config === 'function') {
          reactMonaco.loader.config({ monaco: monacoMod.default as unknown as Parameters<typeof reactMonaco.loader.config>[0]['monaco'] })
        }
        localMonacoReady = true
      })
      .catch(() => {
        localMonacoReady = true
      })
  }
  return localMonacoPromise
}

function readEditorThemeMode(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'dark'
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

const registerYggitEditorThemes: BeforeMount = (monaco) => {
  monaco.editor.defineTheme(YGGIT_EDITOR_LIGHT_THEME, {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'keyword.md', foreground: '12a884', fontStyle: 'bold' },
      { token: 'markup.heading', foreground: '0f7a60', fontStyle: 'bold' },
      { token: 'string.link.md', foreground: '0284c7' },
      { token: 'variable.md', foreground: '0f7a60' },
      { token: 'strong.md', foreground: '1b232c', fontStyle: 'bold' },
      { token: 'emphasis.md', foreground: '5b6673', fontStyle: 'italic' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#1b232c',
      'editorCursor.foreground': '#12a884',
      'editor.selectionBackground': '#12a88426',
      'editor.inactiveSelectionBackground': '#12a88414',
      'editorGutter.background': '#ffffff',
      'editorLineNumber.foreground': '#8b949e',
      'editorLineNumber.activeForeground': '#1b232c',
      'editor.lineHighlightBackground': '#00000000',
      'editor.lineHighlightBorder': '#00000000',
      focusBorder: '#00000000',
      'editorWidget.background': '#f7f9fb',
      'editorWidget.border': '#d5dde8',
      'diffEditor.insertedTextBackground': '#2dd4a82e',
      'diffEditor.removedTextBackground': '#ec489929',
      'diffEditor.insertedLineBackground': '#2dd4a81a',
      'diffEditor.removedLineBackground': '#ec48991a',
    },
  })

  monaco.editor.defineTheme(YGGIT_EDITOR_DARK_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword.md', foreground: '3cd2a8', fontStyle: 'bold' },
      { token: 'markup.heading', foreground: '3cd2a8', fontStyle: 'bold' },
      { token: 'string.link.md', foreground: '38bdf8' },
      { token: 'variable.md', foreground: '3cd2a8' },
      { token: 'strong.md', foreground: 'e6edf3', fontStyle: 'bold' },
      { token: 'emphasis.md', foreground: '8b949e', fontStyle: 'italic' },
    ],
    colors: {
      'editor.background': '#14171c',
      'editor.foreground': '#e6edf3',
      'editorCursor.foreground': '#3cd2a8',
      'editor.selectionBackground': '#3cd2a82b',
      'editor.inactiveSelectionBackground': '#3cd2a816',
      'editorGutter.background': '#14171c',
      'editorLineNumber.foreground': '#6e7681',
      'editorLineNumber.activeForeground': '#e6edf3',
      'editor.lineHighlightBackground': '#00000000',
      'editor.lineHighlightBorder': '#00000000',
      focusBorder: '#00000000',
      'editorWidget.background': '#1b1f26',
      'editorWidget.border': '#232933',
      'diffEditor.insertedTextBackground': '#2dd4a82e',
      'diffEditor.removedTextBackground': '#ec489929',
      'diffEditor.insertedLineBackground': '#2dd4a81a',
      'diffEditor.removedLineBackground': '#ec48991a',
    },
  })
}

const SHARED_MONACO_OPTIONS = {
  minimap: { enabled: false },
  glyphMargin: false,
  folding: false,
  lineNumbers: 'on' as const,
  lineNumbersMinChars: 3,
  lineDecorationsWidth: 6,
  renderLineHighlight: 'none' as const,
  renderLineHighlightOnlyWhenFocus: false,
  guides: { indentation: false, highlightActiveIndentation: false },
  overviewRulerLanes: 0,
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
  scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
  fontSize: 12,
  lineHeight: 20,
  scrollBeyondLastLine: false,
  automaticLayout: true,
  tabSize: 2,
  padding: { top: 12, bottom: 12 },
}

/**
 * Unified IDE-style multiline editor built on Monaco:
 * - Single outer border with flat internal hairline dividers (toolbar / canvas / inline AI drawer / statusbar)
 * - Supports Source / Markdown Preview view switching and Word Wrap / No Wrap toggling
 * - Supports integrated inline AI streaming preview & Monaco DiffEditor review
 */
export function CodeEditor({
  id,
  value,
  onChange,
  language = 'markdown',
  editorLabel,
  languageLabel,
  statsText,
  copyable = true,
  copyLabel,
  copiedLabel,
  clearable = true,
  clearLabel,
  allowWordWrapToggle = true,
  wordWrap: controlledWordWrap,
  defaultWordWrap = 'on',
  onWordWrapChange,
  allowPreviewToggle,
  showViewModeTabs,
  lineNumbers = 'on',
  viewMode: controlledViewMode,
  defaultViewMode = 'source',
  onViewModeChange,
  headerActions,
  footerContent,
  onPreviewClick,
  previewHint,
  sanitizePreview = false,
  previewBreaks = false,
  compactPreview = false,
  frontmatterChips = false,
  onBlur,
  onEditorMount,
  readOnly = false,
  disabled = false,
  height,
  placeholder,
  invalid = false,
  error,
  warn,
  className,
  inlineAssist,
}: CodeEditorProps) {
  const t = useT()
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>(readEditorThemeMode)
  const [monacoReady, setMonacoReady] = useState(localMonacoReady)
  const editorInstanceRef = useRef<Parameters<OnMount>[0] | null>(null)
  const [copied, setCopied] = useState(false)
  const [internalWordWrap, setInternalWordWrap] = useState<CodeEditorWordWrap>(defaultWordWrap)
  const [internalViewMode, setInternalViewMode] = useState<CodeEditorViewMode>(defaultViewMode)

  const resolvedWordWrap = controlledWordWrap ?? internalWordWrap
  const supportsPreview = allowPreviewToggle ?? language.toLowerCase() === 'markdown'
  const renderViewModeTabs = showViewModeTabs ?? supportsPreview
  const phase = inlineAssist?.phase ?? 'idle'
  // Always keep source canvas visible during active streaming generation
  const effectiveViewMode: CodeEditorViewMode = !supportsPreview || phase === 'generating' ? 'source' : (controlledViewMode ?? internalViewMode)

  const resolvedInvalid = invalid || Boolean(error)
  const resolvedWarn = !resolvedInvalid && Boolean(warn)

  useEffect(() => {
    setThemeMode(readEditorThemeMode())
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return
    const observer = new MutationObserver(() => {
      setThemeMode(readEditorThemeMode())
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (effectiveViewMode !== 'source' || monacoReady) return
    let active = true
    void ensureLocalMonacoBundle().then(() => {
      if (active) setMonacoReady(true)
    })
    return () => {
      active = false
    }
  }, [effectiveViewMode, monacoReady])

  useEffect(() => {
    return () => {
      const editor = editorInstanceRef.current
      editorInstanceRef.current = null
      try {
        editor?.getModel()?.dispose()
      } catch {
        // Editor may have already disposed its internal model
      }
    }
  }, [])

  const setWordWrap = (next: CodeEditorWordWrap) => {
    if (controlledWordWrap === undefined) setInternalWordWrap(next)
    onWordWrapChange?.(next)
  }

  const setViewMode = (next: CodeEditorViewMode) => {
    if (controlledViewMode === undefined) setInternalViewMode(next)
    onViewModeChange?.(next)
  }

  const resolvedCopyLabel = copyLabel ?? (t('common.copy') || 'Copy')
  const resolvedCopiedLabel = copiedLabel ?? (t('common.copied') || 'Copied')
  const resolvedClearLabel = clearLabel ?? (t('common.clear') || 'Clear')
  const sourceLabel = t('git.diff.source') || 'Source'
  const previewLabel = t('git.diff.preview') || 'Preview'
  const wrapLabel = resolvedWordWrap === 'on' ? t('git.diff.wrap') || 'Wrap' : t('git.diff.noWrap') || 'No wrap'

  const showToolbar = Boolean(editorLabel || languageLabel || copyable || clearable || allowWordWrapToggle || renderViewModeTabs || headerActions)
  const showClear = Boolean(clearable && !readOnly && !disabled && value.length > 0 && phase !== 'generating' && phase !== 'review' && onChange)
  const monacoTheme = themeMode === 'light' ? YGGIT_EDITOR_LIGHT_THEME : YGGIT_EDITOR_DARK_THEME
  const editorLoading = (
    <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-soft">
      <Spinner className="size-4" />
    </div>
  )

  const handleCopy = () => {
    const textToCopy = phase === 'review' || phase === 'generating' ? inlineAssist?.candidate || value : value
    if (!textToCopy) return
    void navigator.clipboard?.writeText(textToCopy)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  const resolvedLanguageTag = languageLabel ?? (language ? `${language.charAt(0).toUpperCase()}${language.slice(1)}` : '')
  const activeContent = phase === 'review' && inlineAssist ? inlineAssist.candidate : value

  const editorBox = (
    <div
      id={id}
      data-slot="code-editor"
      className={cn(
        'flex w-full min-w-0 flex-col overflow-hidden rounded-md border border-line bg-panel text-xs text-ink transition-colors duration-100 dark:bg-paper',
        !disabled && 'hover:border-[color-mix(in_oklab,var(--accent)_38%,var(--line))] focus-within:border-accent',
        disabled && controlDisabledShell,
        resolvedInvalid && 'border-fail',
        resolvedWarn && 'border-warn',
        '[&_.monaco-editor]:!bg-transparent [&_.monaco-editor]:outline-none [&_.monaco-editor]:![--vscode-focusBorder:transparent]',
        '[&_.monaco-editor-background]:!bg-transparent [&_.monaco-editor_.margin]:!bg-transparent',
        '[&_.monaco-editor_.monaco-scrollable-element]:outline-none [&_.monaco-editor_.view-overlays_.current-line]:!border-0',
        className ?? 'h-[380px]'
      )}
      style={height !== undefined ? { height } : undefined}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
      onBlur={onBlur}
    >
      {showToolbar && (
        <div data-slot="code-editor-toolbar" className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-b border-line bg-panel-2/65 px-3 dark:bg-panel-2/55">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink">
            <LuCodeXml className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
            <span className="truncate">{editorLabel || resolvedLanguageTag}</span>
            {editorLabel && resolvedLanguageTag ? <span className="text-[11px] font-normal text-ink-soft">{resolvedLanguageTag}</span> : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {allowWordWrapToggle && effectiveViewMode === 'source' ? (
              <Button
                type="button"
                size="xs"
                variant="plain"
                disabled={disabled}
                aria-pressed={resolvedWordWrap === 'on'}
                aria-label={wrapLabel}
                tooltip={t('git.diff.wrapMode') || 'Word wrap'}
                onClick={() => setWordWrap(resolvedWordWrap === 'on' ? 'off' : 'on')}
                className={cn('h-6 px-1.5 text-[11px]', resolvedWordWrap === 'on' ? 'text-accent hover:text-accent' : 'text-ink-soft')}
              >
                <LuWrapText className="size-3.5" aria-hidden="true" />
                <span>{wrapLabel}</span>
              </Button>
            ) : null}

            {renderViewModeTabs && phase !== 'generating' ? (
              <div
                role="group"
                aria-label={t('git.diff.contentMode') || 'Editor view mode'}
                className="inline-flex h-6 items-center rounded border border-line/70 bg-panel p-0.5 dark:bg-paper"
              >
                <button
                  type="button"
                  data-editor-view="source"
                  aria-pressed={effectiveViewMode === 'source'}
                  disabled={disabled}
                  onClick={() => setViewMode('source')}
                  className={cn(
                    'inline-flex h-full cursor-pointer items-center gap-1 rounded-[3px] px-1.5 text-[11px] font-medium leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                    effectiveViewMode === 'source' ? 'bg-accent/12 text-accent' : 'text-ink-soft hover:text-ink'
                  )}
                >
                  <LuCodeXml className="size-3" aria-hidden="true" />
                  <span>{sourceLabel}</span>
                </button>
                <button
                  type="button"
                  data-editor-view="preview"
                  aria-pressed={effectiveViewMode === 'preview'}
                  disabled={disabled}
                  onClick={() => setViewMode('preview')}
                  className={cn(
                    'inline-flex h-full cursor-pointer items-center gap-1 rounded-[3px] px-1.5 text-[11px] font-medium leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                    effectiveViewMode === 'preview' ? 'bg-accent/12 text-accent' : 'text-ink-soft hover:text-ink'
                  )}
                >
                  <LuEye className="size-3" aria-hidden="true" />
                  <span>{previewLabel}</span>
                </button>
              </div>
            ) : null}

            {(copyable || showClear) && (allowWordWrapToggle || (renderViewModeTabs && phase !== 'generating')) ? (
              <span className="mx-0.5 h-3.5 w-px bg-line/80" aria-hidden="true" />
            ) : null}

            {copyable ? (
              <Button
                type="button"
                size="mini"
                variant="plain"
                disabled={disabled || (!value && !inlineAssist?.candidate)}
                aria-label={copied ? resolvedCopiedLabel : resolvedCopyLabel}
                tooltip={copied ? resolvedCopiedLabel : resolvedCopyLabel}
                onClick={handleCopy}
              >
                {copied ? <LuCheck className="size-3.5 text-accent" aria-hidden="true" /> : <LuCopy className="size-3.5" aria-hidden="true" />}
              </Button>
            ) : null}
            {showClear ? (
              <Button type="button" size="mini" variant="plain" disabled={disabled} aria-label={resolvedClearLabel} tooltip={resolvedClearLabel} onClick={() => onChange?.('')}>
                <LuEraser className="size-3.5" aria-hidden="true" />
              </Button>
            ) : null}
            {headerActions}
          </div>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
        {effectiveViewMode === 'preview' ? (
          onPreviewClick ? (
            <div
              role="button"
              tabIndex={0}
              data-testid="code-editor-preview-trigger"
              title={previewHint}
              onClick={(e) => onPreviewClick(e)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onPreviewClick(e)
                }
              }}
              className="flex min-h-0 w-full flex-1 flex-col cursor-text outline-none"
            >
              <CodeEditorMarkdownPreview
                value={activeContent}
                themeMode={themeMode}
                placeholder={placeholder}
                sanitize={sanitizePreview}
                breaks={previewBreaks}
                compact={compactPreview}
                frontmatterChips={frontmatterChips}
              />
            </div>
          ) : (
            <CodeEditorMarkdownPreview
              value={activeContent}
              themeMode={themeMode}
              placeholder={placeholder}
              sanitize={sanitizePreview}
              breaks={previewBreaks}
              compact={compactPreview}
              frontmatterChips={frontmatterChips}
            />
          )
        ) : (
          <>
            {placeholder && !value && phase !== 'generating' && phase !== 'review' && (
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute top-[12px] right-4 z-[5] select-none font-mono text-xs leading-[20px] text-ink-soft/70',
                  lineNumbers === 'off' ? 'left-[12px]' : 'left-[42px]'
                )}
              >
                {placeholder}
              </span>
            )}

            {!monacoReady ? (
              editorLoading
            ) : phase === 'review' && inlineAssist ? (
              <DiffEditor
                height="100%"
                language={language}
                original={value}
                modified={inlineAssist.candidate}
                theme={monacoTheme}
                beforeMount={registerYggitEditorThemes}
                loading={editorLoading}
                options={{
                  ...SHARED_MONACO_OPTIONS,
                  lineNumbers,
                  ...(lineNumbers === 'off' ? { lineNumbersMinChars: 0, lineDecorationsWidth: 12 } : {}),
                  readOnly: true,
                  renderSideBySide: false,
                  renderOverviewRuler: false,
                  wordWrap: resolvedWordWrap,
                  diffWordWrap: resolvedWordWrap,
                }}
              />
            ) : (
              <Editor
                height="100%"
                language={language}
                theme={monacoTheme}
                beforeMount={registerYggitEditorThemes}
                onMount={(editor, monaco) => {
                  editorInstanceRef.current = editor
                  onEditorMount?.(editor, monaco)
                }}
                value={phase === 'generating' && inlineAssist?.candidate ? inlineAssist.candidate : value}
                onChange={(next) => {
                  if (!disabled && !readOnly && phase !== 'generating' && phase !== 'review') {
                    onChange?.(next ?? '')
                  }
                }}
                loading={editorLoading}
                options={{
                  ...SHARED_MONACO_OPTIONS,
                  lineNumbers,
                  ...(lineNumbers === 'off' ? { lineNumbersMinChars: 0, lineDecorationsWidth: 12 } : {}),
                  wordWrap: resolvedWordWrap,
                  readOnly: readOnly || disabled || phase === 'generating',
                }}
              />
            )}
          </>
        )}
      </div>

      {inlineAssist && !readOnly && !disabled ? <CodeEditorInlineAssistDrawer assist={inlineAssist} /> : null}
      <CodeEditorStatusBar assist={inlineAssist && !readOnly && !disabled ? inlineAssist : undefined} statsText={statsText} />
      {footerContent ? (
        <div
          data-slot="code-editor-footer"
          className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-panel-2/65 px-2.5 py-1.5 text-xs dark:bg-panel-2/55"
        >
          {footerContent}
        </div>
      ) : null}
    </div>
  )

  if (!error && !warn) return editorBox

  return (
    <div className="relative w-full min-w-0">
      {editorBox}
      <FormMessageDropdown error={error} warn={warn} />
    </div>
  )
}
